import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TEMPLATES, createProject, validateProject } from '../src/commands';
import { buildDescribe, writeSchemas } from '../src/describe';
import { run } from '../src/index';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'loongbones-cli-'));
    dirs.push(dir);
    return dir;
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('create', () => {
    it('生成可运行骨架并替换占位符', async () => {
        const base = await tempDir();
        const target = path.join(base, 'my-shooter');
        const result = await createProject({ target, workspace: true, packageName: 'demo-game' });

        expect(result.files).toContain('package.json');
        expect(result.files).toContain('src/main.ts');
        expect(result.files).toContain('game.config.json');

        const pkg = await readFile(path.join(target, 'package.json'), 'utf8');
        expect(pkg).toContain('"name": "demo-game"');
        expect(pkg).toContain('"@loongbones-engine/plugin-sdk": "workspace:*"');
        expect(pkg).not.toContain('__DEP_VERSION__');

        const html = await readFile(path.join(target, 'index.html'), 'utf8');
        expect(html).toContain('<title>demo-game</title>');
    });

    it('图片等二进制资源按字节原样复制', async () => {
        const base = await tempDir();
        const target = path.join(base, 'art-game');
        await createProject({ target });

        const png = await readFile(path.join(target, 'public/assets/player.png'));
        // 走 utf8 读会把 0x89 之类非法字节替换成 U+FFFD（EF BF BD），PNG 头就没了
        expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
        expect(png.length).toBeGreaterThan(0);
    });

    it('不带 --workspace 时写发布版本号', async () => {
        const base = await tempDir();
        const target = path.join(base, 'solo');
        await createProject({ target });
        const pkg = await readFile(path.join(target, 'package.json'), 'utf8');
        // 读 CLI 自己的版本号，而不是写死 0.1.0 —— 升版时这条测试不该跟着改
        const cliPkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
        expect(pkg).toContain(`"@loongbones-engine/plugin-sdk": "^${cliPkg.version}"`);
    });

    it('目标目录非空时拒绝覆盖', async () => {
        const base = await tempDir();
        const target = path.join(base, 'busy');
        await createProject({ target });
        await expect(createProject({ target })).rejects.toThrow(/不为空/);
    });
});

describe('validate', () => {
    it('生成的默认配置可以直接通过', async () => {
        const base = await tempDir();
        const target = path.join(base, 'ok-game');
        await createProject({ target });
        const result = await validateProject(target);
        expect(result).toEqual({ ok: true, errors: [], issues: [] });
    });

    it('非法波次指出具体路径', async () => {
        const base = await tempDir();
        const target = path.join(base, 'bad-game');
        await createProject({ target });
        await writeFile(
            path.join(target, 'game.config.json'),
            JSON.stringify({ waves: [{ count: -1, spawnEveryMs: 500, speed: 100, hp: 1 }] }),
            'utf8',
        );
        const result = await validateProject(target);
        expect(result.ok).toBe(false);
        expect(result.errors.join(' ')).toContain('waves[0].count');
    });

    it('JSON 语法错误也能定位', async () => {
        const base = await tempDir();
        const target = path.join(base, 'broken-json');
        await createProject({ target });
        await writeFile(path.join(target, 'game.config.json'), '{ "waves": [', 'utf8');
        const result = await validateProject(target);
        expect(result.ok).toBe(false);
        expect(result.errors[0]).toContain('不是合法 JSON');
    });
});

describe('platformer 模板', () => {
    it('生成关卡、音效与平台依赖', async () => {
        const base = await tempDir();
        const target = path.join(base, 'pf-game');
        const result = await createProject({ target, template: 'platformer', workspace: true });

        expect(result.files).toContain('public/level.json');
        expect(result.files).toContain('public/assets/sfx/jump.wav');
        expect(result.files).toContain('src/main.ts');

        const pkg = await readFile(path.join(target, 'package.json'), 'utf8');
        expect(pkg).toContain('"@loongbones-engine/template-platformer": "workspace:*"');
        expect(pkg).toContain('"@loongbones-engine/audio"');

        const level = JSON.parse(await readFile(path.join(target, 'public/level.json'), 'utf8')) as {
            spawn: { x: number };
            solids: unknown[];
        };
        expect(level.spawn.x).toBeGreaterThan(0);
        expect(level.solids.length).toBeGreaterThan(0);

        // 音效是二进制，不能被 utf8 往返破坏
        const wav = await readFile(path.join(target, 'public/assets/sfx/jump.wav'));
        expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    });

    it('默认配置与关卡一起通过校验', async () => {
        const base = await tempDir();
        const target = path.join(base, 'pf-ok');
        await createProject({ target, template: 'platformer' });
        expect(await validateProject(target)).toEqual({ ok: true, errors: [], issues: [] });
    });

    it('关卡写坏时定位到 level.json 的字段', async () => {
        const base = await tempDir();
        const target = path.join(base, 'pf-bad');
        await createProject({ target, template: 'platformer' });
        await writeFile(
            path.join(target, 'public/level.json'),
            JSON.stringify({ spawn: { x: 100, y: 100 }, solids: [{ x: 'oops', y: 0, w: 10, h: 10 }] }),
            'utf8',
        );
        const result = await validateProject(target);
        expect(result.ok).toBe(false);
        expect(result.errors.join(' ')).toContain('public/level.json');
        expect(result.errors.join(' ')).toContain('solids[0].x');
    });

    it('关卡文件缺失时报出来', async () => {
        const base = await tempDir();
        const target = path.join(base, 'pf-missing');
        await createProject({ target, template: 'platformer' });
        await rm(path.join(target, 'public/level.json'));
        const result = await validateProject(target);
        expect(result.ok).toBe(false);
        expect(result.errors.join(' ')).toContain('找不到关卡文件');
    });

    it('未知模板名返回 1', async () => {
        const base = await tempDir();
        const target = path.join(base, 'nope-game');
        const lines: string[] = [];
        const code = await run(['create', target, '--template', 'nope'], (line) => lines.push(line));
        expect(code).toBe(1);
        expect(lines.join('\n')).toContain('--template 只支持');
    });

    it('命令行 --template platformer 可用', async () => {
        const base = await tempDir();
        const target = path.join(base, 'pf-cli');
        expect(await run(['create', target, '--template', 'platformer'], () => undefined)).toBe(0);
        expect(await run(['validate', target], () => undefined)).toBe(0);
    });
});

describe('describe', () => {
    it('输出可解析的 JSON，覆盖能力、模板与规则', () => {
        const doc = buildDescribe();
        const round = JSON.parse(JSON.stringify(doc)) as typeof doc;

        expect(round.schemaVersion).toBe(1);
        expect(round.cli.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(round.capabilities.map((c) => c.key).sort()).toEqual([
            'anim',
            'audio',
            'physics',
            'render',
            'storage',
            'ui',
        ]);
        // 不从测试里写死模板清单：describe 与 TEMPLATES 是同一份事实，加模板不该改测试
        expect(round.templates.map((t) => t.name).sort()).toEqual([...TEMPLATES].sort());
        expect(round.commands.some((c) => c.name === 'describe')).toBe(true);
        expect(round.rules.length).toBeGreaterThanOrEqual(4);
    });

    it('模板 schema 与 zod 定义一致（required / optional 不漂移）', () => {
        const doc = buildDescribe();
        const platformer = doc.templates.find((t) => t.name === 'platformer');
        if (!platformer?.levelSchema) throw new Error('platformer 缺少 levelSchema');

        const level = platformer.levelSchema as {
            required: string[];
            properties: Record<string, { items?: { required?: string[] } }>;
        };
        expect(level.required).toEqual(['spawn', 'goal', 'solids']);
        expect(Object.keys(level.properties).sort()).toEqual([
            'bounds',
            'coins',
            'goal',
            'hazards',
            'killY',
            'moving',
            'solids',
            'spawn',
        ]);
        // oneWay 是可选字段，不能出现在 required 里
        expect(level.properties.solids.items?.required).toEqual(['x', 'y', 'w', 'h']);
        expect(platformer.configDefaults.player.runSpeed).toBe(260);
    });

    it('--write 把 schema 落成文件', async () => {
        const dir = await tempDir();
        const written = writeSchemas(dir);
        // 每个模板一份 config schema，带 levelSchema 的模板再多一份 level schema
        const expected = buildDescribe().templates.reduce((n, t) => n + (t.levelSchema ? 2 : 1), 0);
        expect(written.length).toBe(expected);

        const level = JSON.parse(await readFile(path.join(dir, 'platformer.level.schema.json'), 'utf8')) as {
            type: string;
            required: string[];
        };
        expect(level.type).toBe('object');
        expect(level.required).toContain('spawn');
        expect(written.every((file) => file.startsWith(path.resolve(dir)))).toBe(true);
    });
});

describe('run', () => {
    it('--help 打印用法并返回 0', async () => {
        const lines: string[] = [];
        const code = await run(['--help'], (line) => lines.push(line));
        expect(code).toBe(0);
        expect(lines.join('\n')).toContain('create <dir>');
    });

    it('未知命令返回 1', async () => {
        const code = await run(['nope'], () => undefined);
        expect(code).toBe(1);
    });

    it('validate 通过时返回 0，失败时返回 1', async () => {
        const base = await tempDir();
        const target = path.join(base, 'run-game');
        await createProject({ target });
        expect(await run(['validate', target], () => undefined)).toBe(0);

        await writeFile(path.join(target, 'game.config.json'), '{"waves":[]}', 'utf8');
        expect(await run(['validate', target], () => undefined)).toBe(1);
    });

    it('validate --json 输出结构化问题（file / path / code 分开）', async () => {
        const base = await tempDir();
        const target = path.join(base, 'json-game');
        await createProject({ target, template: 'platformer' });
        const levelPath = path.join(target, 'public', 'level.json');
        const level = JSON.parse(await readFile(levelPath, 'utf8')) as Record<string, unknown>;
        level.spawn = { x: 'nan' };
        await writeFile(levelPath, JSON.stringify(level), 'utf8');

        const lines: string[] = [];
        const code = await run(['validate', target, '--json'], (line) => lines.push(line));
        expect(code).toBe(1);
        const parsed = JSON.parse(lines.join('\n')) as {
            ok: boolean;
            issues: { code: string; file: string; path: string; severity: string; message: string }[];
        };
        expect(parsed.ok).toBe(false);
        const issue = parsed.issues.find((i) => i.path === 'spawn.x');
        expect(issue?.file).toBe('public/level.json');
        expect(issue?.severity).toBe('error');
        expect(issue?.code).toBeTruthy();
    });
});
