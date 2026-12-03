import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProject, validateProject } from '../src/commands';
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
        expect(pkg).toContain('"@loongbones-engine/plugin-sdk": "^0.1.0"');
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
        expect(result).toEqual({ ok: true, errors: [] });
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
});
