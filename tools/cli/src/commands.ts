import { copyFile, cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createPlatformerConfig, levelSchema as platformerLevelSchema } from '@loongbones-engine/template-platformer';
import { createTowerDefenseConfig, levelDocumentSchema as towerDefenseLevelSchema } from '@loongbones-engine/template-tower-defense';

/** 脚手架模板根目录：dist/../templates 与 src/../templates 都指向 tools/cli/templates */
const TEMPLATE_ROOT = fileURLToPath(new URL('../templates', import.meta.url));

/**
 * 脚手架写进 package.json 的依赖版本。
 *
 * 读自己 package.json 的 version，升版时不用再手改常量；预发布/跨大版本可以用
 * LOONGBONES_DEP_VERSION 覆盖（例如 '^0.2.0-beta.1'）。
 */
const SHIPPED_VERSION =
    process.env.LOONGBONES_DEP_VERSION ??
    `^${(JSON.parse(
        readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
    ) as { version: string }).version}`;

/** 这些扩展名按二进制原样复制：走 utf8 读会被解码再编码，图片直接坏掉 */
const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp',
    '.ogg', '.mp3', '.wav', '.m4a', '.mp4', '.webm',
    '.ttf', '.otf', '.woff', '.woff2', '.fnt',
]);

/** 品类模板：每个模板对应 templates/<name> 脚手架 + 一个玩法包 */
export const TEMPLATES = ['shooter', 'platformer', 'tower-defense'] as const;
export type TemplateName = (typeof TEMPLATES)[number];

export function isTemplateName(value: string): value is TemplateName {
    return (TEMPLATES as readonly string[]).includes(value);
}

export interface CreateOptions {
    target: string;
    /** 生成的工程用 workspace:* 依赖，可直接放进 monorepo 的 examples 下 */
    workspace?: boolean;
    packageName?: string;
    /** 品类模板，默认 shooter */
    template?: TemplateName;
}

export interface CreateResult {
    dir: string;
    files: string[];
}

function defaultPackageName(target: string): string {
    const base = path.basename(path.resolve(target));
    return base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'my-game';
}

async function walk(dir: string): Promise<string[]> {
    const entries = await readdir(dir);
    const files: string[] = [];
    for (const entry of entries) {
        const full = path.join(dir, entry);
        const info = await stat(full);
        if (info.isDirectory()) files.push(...(await walk(full)));
        else files.push(full);
    }
    return files;
}

/** 把模板渲染进目标目录；不做文本模板引擎，只替换三个占位符 */
export async function createProject(options: CreateOptions): Promise<CreateResult> {
    const target = path.resolve(options.target);
    if (existsSync(target)) {
        const entries = await readdir(target);
        if (entries.length > 0) {
            throw new Error(`目录已存在且不为空：${target}`);
        }
    }

    const packageName = options.packageName ?? defaultPackageName(target);
    const template = options.template ?? 'shooter';
    const templateDir = path.join(TEMPLATE_ROOT, template);
    if (!existsSync(templateDir)) {
        throw new Error(`找不到脚手架模板：${templateDir}（可用：${TEMPLATES.join(' / ')}）`);
    }

    await mkdir(target, { recursive: true });

    const sources = await walk(templateDir);
    const written: string[] = [];
    for (const source of sources) {
        const relative = path.relative(templateDir, source).split(path.sep).join('/');
        const destination = path.join(target, relative);
        await mkdir(path.dirname(destination), { recursive: true });

        if (BINARY_EXTENSIONS.has(path.extname(source).toLowerCase())) {
            await copyFile(source, destination);
            written.push(relative);
            continue;
        }

        const text = await readFile(source, 'utf8');
        const rendered = text
            .replaceAll('__PACKAGE_NAME__', packageName)
            .replaceAll('__PROJECT_TITLE__', packageName)
            .replaceAll('__DEP_VERSION__', options.workspace ? 'workspace:*' : SHIPPED_VERSION);

        await writeFile(destination, rendered, 'utf8');
        written.push(relative);
    }

    return { dir: target, files: written };
}

/**
 * 一条校验问题。字段分开存是为了让编辑器和模型能直接跳转：
 * `file` 找文件、`path` 找字段、`code` 决定给什么修复提示，`message` 只给人看。
 */
export interface ValidateIssue {
    severity: 'error' | 'warning';
    /** zod 的 issue code（invalid_type / too_small / unrecognized_keys …）或 CLI 自己的（config-missing / level-json …） */
    code: string;
    /** 相对工程根的路径，如 game.config.json / public/level.json */
    file: string;
    /** 字段路径，数组用 [i]：waves[0].count；空串表示整份文件 */
    path: string;
    message: string;
}

export interface ValidateResult {
    ok: boolean;
    /** 渲染好的人读行，保持旧格式：「file path: message」 */
    errors: string[];
    /** 结构化的同一批问题（`validate --json` 直接输出它） */
    issues: ValidateIssue[];
}

/**
 * 字段路径统一渲染成编辑器喜欢的 `waves[0].count`。
 * 两种来源都要吃：zod 原生给 `(string|number)[]`，本仓库模板层抛的已经是点号字符串。
 */
function formatPath(parts: readonly (string | number)[] | string | undefined): string {
    if (!parts) return '';
    if (typeof parts === 'string') return parts;
    return parts.reduce<string>(
        (acc, part) => (typeof part === 'number' ? `${acc}[${part}]` : acc ? `${acc}.${part}` : String(part)),
        '',
    );
}

export function formatIssue(issue: ValidateIssue): string {
    const at = issue.path ? `${issue.path}: ` : '';
    return `${issue.file} ${at}${issue.message}`.trimEnd();
}

function result(issues: ValidateIssue[]): ValidateResult {
    return { ok: issues.length === 0, errors: issues.map(formatIssue), issues };
}

/** 把 zod 抛出的错误（或任意异常）统一成 ValidateIssue[]；没有 issues 的异常归到 fallbackCode */
function toIssues(error: unknown, file: string, fallbackCode: string): ValidateIssue[] {
    const issues = (error as { issues?: { code?: string; path?: readonly (string | number)[] | string; message: string }[] })
        .issues;
    if (issues?.length) {
        return issues.map((issue) => ({
            severity: 'error' as const,
            code: issue.code ?? 'invalid',
            file,
            path: formatPath(issue.path ?? []),
            message: issue.message,
        }));
    }
    return [{ severity: 'error', code: fallbackCode, file, path: '', message: (error as Error).message }];
}

/** 按 package.json 依赖判断工程用了哪个品类模板，缺省按 shooter 处理 */
async function detectTemplate(root: string): Promise<TemplateName> {
    try {
        const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
        };
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        if (deps['@loongbones-engine/template-platformer']) return 'platformer';
        if (deps['@loongbones-engine/template-tower-defense']) return 'tower-defense';
    } catch {
        /* 没有 package.json 就按默认模板 */
    }
    return 'shooter';
}

/**
 * 关卡校验直接用模板导出的 zod schema，而不是调 `parseLevel`：
 * 后者只抛一段拼好的字符串（`关卡数据不合法：spawn.x: ...`），字段路径就丢了；
 * safeParse 的 issues 是机器可读的，编辑器点一条能跳到字段。schema 是同一个对象，不会漂。
 */
interface SchemaLike {
    safeParse(value: unknown): { success: true } | { success: false; error: unknown };
}

/** 关卡文件相对 public/ 解析（level.url 是页面根路径），schema 由模板提供 */
async function validateLevel(root: string, levelUrl: string, schema: SchemaLike): Promise<ValidateIssue[]> {
    const levelPath = path.join(root, 'public', levelUrl.replace(/^\//, ''));
    const file = path.relative(root, levelPath).split(path.sep).join('/');
    if (!existsSync(levelPath)) {
        return [{ severity: 'error', code: 'level-missing', file, path: '', message: '找不到关卡文件' }];
    }
    let raw: unknown;
    try {
        raw = JSON.parse(await readFile(levelPath, 'utf8'));
    } catch (error) {
        return [{ severity: 'error', code: 'level-json', file, path: '', message: `不是合法 JSON：${(error as Error).message}` }];
    }
    const parsed = schema.safeParse(raw);
    // code 直接沿用 zod 的（invalid_type / too_small …），模型据此知道该补字段还是改数值
    return parsed.success ? [] : toIssues(parsed.error, file, 'level-invalid');
}

/** 读工程的 game.config.json，按品类模板的 schema 校验；平台工程还会校验关卡文件 */
export async function validateProject(dir: string): Promise<ValidateResult> {
    const root = path.resolve(dir);
    const configPath = path.join(root, 'game.config.json');
    if (!existsSync(configPath)) {
        return result([
            { severity: 'error', code: 'config-missing', file: 'game.config.json', path: '', message: `找不到 ${configPath}` },
        ]);
    }

    let source: unknown;
    try {
        source = JSON.parse(await readFile(configPath, 'utf8'));
    } catch (error) {
        return result([
            {
                severity: 'error',
                code: 'config-json',
                file: 'game.config.json',
                path: '',
                message: `不是合法 JSON：${(error as Error).message}`,
            },
        ]);
    }

    const template = await detectTemplate(root);
    if (template === 'platformer') {
        let config: { level: { url: string } };
        try {
            config = createPlatformerConfig(source).get<{ level: { url: string } }>();
        } catch (error) {
            return result(toIssues(error, 'game.config.json', 'config-invalid'));
        }
        return result(await validateLevel(root, config.level.url, platformerLevelSchema));
    }

    if (template === 'tower-defense') {
        let config: { level: { url: string } };
        try {
            config = createTowerDefenseConfig(source).get<{ level: { url: string } }>();
        } catch (error) {
            return result(toIssues(error, 'game.config.json', 'config-invalid'));
        }
        return result(await validateLevel(root, config.level.url, towerDefenseLevelSchema));
    }

    const { createShooterConfig } = await import('@loongbones-engine/template-shoot-em-up/config');
    try {
        createShooterConfig(source);
        return result([]);
    } catch (error) {
        return result(toIssues(error, 'game.config.json', 'config-invalid'));
    }
}

function runCommand(command: string, args: string[], cwd: string): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, stdio: 'inherit', shell: true });
        child.on('error', reject);
        child.on('close', (code) => resolve(code ?? 1));
    });
}

/**
 * 优先走 corepack：pnpm 未进 PATH 的机器（本仓库就是）上直接 spawn('pnpm') 会
 * 报 "not recognized"。npm_execpath 存在时（比如从 pnpm script 里调用）直接用它。
 */
async function runPnpm(args: string[], cwd: string): Promise<number> {
    const execPath = process.env.npm_execpath;
    if (execPath && execPath.toLowerCase().includes('pnpm')) {
        return runCommand(process.execPath, [execPath, ...args], cwd);
    }
    try {
        return await runCommand('corepack', ['pnpm', ...args], cwd);
    } catch {
        return runCommand('pnpm', args, cwd);
    }
}

export async function previewProject(dir: string, port?: number): Promise<number> {
    const args = ['exec', 'vite'];
    if (port) args.push('--port', String(port), '--strictPort');
    return runPnpm(args, path.resolve(dir));
}

export async function buildProject(dir: string): Promise<number> {
    return runPnpm(['exec', 'vite', 'build'], path.resolve(dir));
}
