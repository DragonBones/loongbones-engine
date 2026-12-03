/**
 * 给可发布包补齐 npm 元数据：repository / homepage / bugs，以及包内 README。
 *
 * 用法：
 *   node tools/scripts/fill-package-meta.mjs --repo https://github.com/<user>/<repo>
 *   node tools/scripts/fill-package-meta.mjs --repo ... --dry
 *
 * 已有 README 的包不覆盖（ui-fairygui、template-platformer 自带说明）。
 */
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const repoArg = argv[argv.indexOf('--repo') + 1];
if (!repoArg || !repoArg.startsWith('http')) {
    console.error('用法：node tools/scripts/fill-package-meta.mjs --repo https://github.com/<user>/<repo> [--dry]');
    process.exit(1);
}
const repo = repoArg.replace(/\/$/, '').replace(/\.git$/, '');

const roots = ['packages', 'templates'];
const singles = ['tools/cli'];

async function packageDirs() {
    const out = [];
    for (const base of roots) {
        let entries = [];
        try {
            entries = await readdir(join(root, base), { withFileTypes: true });
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            if (!entry.isDirectory())
                continue;
            const dir = join(root, base, entry.name);
            try {
                await stat(join(dir, 'package.json'));
                out.push(dir);
            }
            catch {
                // 不是包
            }
        }
    }
    for (const rel of singles) {
        const dir = join(root, rel);
        try {
            await stat(join(dir, 'package.json'));
            out.push(dir);
        }
        catch {
            // 忽略
        }
    }
    return out;
}

function readmeFor(pkg) {
    const desc = pkg.description ?? 'Part of loongbones-engine.';
    return `# ${pkg.name}

${desc}

Part of [loongbones-engine](${repo}) — a 2D game engine on PixiJS v8 where modules register
capabilities explicitly instead of relying on import side effects.

\`\`\`bash
npm i ${pkg.name}
\`\`\`

MIT © LoongBones Engine contributors. Issues and docs live in the
[main repository](${repo}#readme).
`;
}

const dirs = await packageDirs();
let changed = 0;
for (const dir of dirs) {
    const pkgPath = join(dir, 'package.json');
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
    if (pkg.private)
        continue;

    const relPath = relative(root, dir).split('\\').join('/');
    let touched = false;

    if (pkg.repository?.url !== `git+${repo}.git`) {
        pkg.repository = { type: 'git', url: `git+${repo}.git`, directory: relPath };
        touched = true;
    }
    const homepage = `${repo}/tree/master/${relPath}#readme`;
    if (pkg.homepage !== homepage) {
        pkg.homepage = homepage;
        touched = true;
    }
    const bugs = `${repo}/issues`;
    if (pkg.bugs?.url !== bugs) {
        pkg.bugs = { url: bugs };
        touched = true;
    }
    if (touched) {
        changed += 1;
        if (!dry)
            await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
        console.log(`${dry ? '[dry] ' : ''}meta  ${pkg.name}`);
    }

    const readmePath = join(dir, 'README.md');
    let hasReadme = false;
    try {
        await stat(readmePath);
        hasReadme = true;
    }
    catch {
        // 生成
    }
    if (!hasReadme) {
        if (!dry)
            await writeFile(readmePath, readmeFor(pkg, relPath), 'utf8');
        console.log(`${dry ? '[dry] ' : ''}readme ${relPath}/README.md`);
    }
}

console.log(`\n${changed} 个包的 package.json 需要更新，目录：${dirs.length}`);
