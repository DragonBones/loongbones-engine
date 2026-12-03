import { copyFile, cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createPlatformerConfig, parseLevel as parsePlatformerLevel } from '@loongbones-engine/template-platformer';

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
export const TEMPLATES = ['shooter', 'platformer'] as const;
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

export interface ValidateResult {
    ok: boolean;
    errors: string[];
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
    } catch {
        /* 没有 package.json 就按默认模板 */
    }
    return 'shooter';
}

/** 关卡文件相对 public/ 解析（level.url 是页面根路径） */
async function validateLevel(root: string, levelUrl: string): Promise<string[]> {
    const levelPath = path.join(root, 'public', levelUrl.replace(/^\//, ''));
    const where = path.relative(root, levelPath).split(path.sep).join('/');
    if (!existsSync(levelPath)) return [`${where}: 找不到关卡文件`];
    try {
        const raw = JSON.parse(await readFile(levelPath, 'utf8'));
        parsePlatformerLevel(raw);
        return [];
    } catch (error) {
        const issues = (error as { issues?: { path: string; message: string }[] }).issues;
        if (issues) return issues.map((i) => `${where} ${i.path}: ${i.message}`);
        return [`${where}: ${(error as Error).message}`];
    }
}

/** 读工程的 game.config.json，按品类模板的 schema 校验；平台工程还会校验关卡文件 */
export async function validateProject(dir: string): Promise<ValidateResult> {
    const root = path.resolve(dir);
    const configPath = path.join(root, 'game.config.json');
    if (!existsSync(configPath)) {
        return { ok: false, errors: [`找不到 ${configPath}`] };
    }

    let source: unknown;
    try {
        source = JSON.parse(await readFile(configPath, 'utf8'));
    } catch (error) {
        return { ok: false, errors: [`game.config.json 不是合法 JSON：${(error as Error).message}`] };
    }

    const template = await detectTemplate(root);
    if (template === 'platformer') {
        try {
            const config = createPlatformerConfig(source).get<{ level: { url: string } }>();
            const levelErrors = await validateLevel(root, config.level.url);
            return { ok: levelErrors.length === 0, errors: levelErrors };
        } catch (error) {
            return { ok: false, errors: formatIssues(error) };
        }
    }

    const { createShooterConfig } = await import('@loongbones-engine/template-shoot-em-up/config');
    try {
        createShooterConfig(source);
        return { ok: true, errors: [] };
    } catch (error) {
        return { ok: false, errors: formatIssues(error) };
    }
}

function formatIssues(error: unknown): string[] {
    const issues = (error as { issues?: { path: string; message: string }[] }).issues;
    if (issues) return issues.map((i) => `${i.path}: ${i.message}`);
    return [(error as Error).message];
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
