import { buildProject, createProject, isTemplateName, previewProject, TEMPLATES, validateProject, type TemplateName } from './commands.js';
import { buildDescribe, writeSchemas } from './describe.js';

export type { CreateOptions, CreateResult, TemplateName, ValidateIssue, ValidateResult } from './commands.js';
export { buildProject, createProject, formatIssue, isTemplateName, previewProject, TEMPLATES, validateProject } from './commands.js';
export type { DescribeDoc } from './describe.js';
export { buildDescribe, writeSchemas } from './describe.js';

const USAGE = `loongbones <command> [options]

命令：
  create <dir>        生成一个可运行的工程
      --template <name>  品类模板：${TEMPLATES.join(' | ')}（默认 shooter）
      --workspace        依赖写成 workspace:*（放进 monorepo 时用）
      --name <name>      指定 package 名
  validate [dir]      校验 game.config.json（平台工程连带校验 level.json）
      --json             输出结构化结果 {ok, issues:[{code,file,path,severity,message}]}
  preview [dir]       起 vite 开发服务器（--port 指定端口）
  build [dir]         产出 dist
  describe            输出引擎全部机器可读信息（能力/模板/schema/规则），默认 JSON
      --write <dir>      把 config/level schema 落成 .json 文件（编辑器用）

示例：
  loongbones create examples/my-shooter --workspace
  loongbones create examples/my-platformer --template platformer --workspace
  loongbones validate
  loongbones preview --port 5180
  loongbones describe > engine.json
  loongbones describe --write schemas/
`;

function takeFlag(args: string[], flag: string): boolean {
    const index = args.indexOf(flag);
    if (index < 0) return false;
    args.splice(index, 1);
    return true;
}

function takeOption(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag);
    if (index < 0) return undefined;
    const value = args[index + 1];
    args.splice(index, 2);
    return value;
}

/** 返回进程退出码；找不到命令或参数错误返回 1 */
export async function run(argv: readonly string[], log: (line: string) => void = console.log): Promise<number> {
    const args = [...argv];
    const command = args.shift();

    if (!command || command === '-h' || command === '--help' || command === 'help') {
        log(USAGE);
        return command ? 0 : 1;
    }

    if (command === 'create') {
        const workspace = takeFlag(args, '--workspace');
        const name = takeOption(args, '--name');
        const template = takeOption(args, '--template');
        const target = args[0];
        if (!target) {
            log('create 需要目标目录，例如：loongbones create examples/my-game --template platformer --workspace');
            return 1;
        }
        if (template && !isTemplateName(template)) {
            log(`--template 只支持：${TEMPLATES.join(' / ')}，收到 ${template}`);
            return 1;
        }
        const result = await createProject({
            target,
            workspace,
            packageName: name,
            template: template as TemplateName | undefined,
        });
        log(`已生成 ${result.files.length} 个文件 → ${result.dir}`);
        for (const file of result.files) log(`  ${file}`);
        log('下一步：安装依赖后运行 loongbones preview');
        return 0;
    }
    if (command === 'describe') {
        const writeDir = takeOption(args, '--write');
        if (writeDir) {
            const files = writeSchemas(writeDir);
            log(`已写出 ${files.length} 个 schema 文件：`);
            for (const file of files) log(`  ${file}`);
            return 0;
        }
        log(JSON.stringify(buildDescribe(), null, 2));
        return 0;
    }

    if (command === 'validate') {
        const json = takeFlag(args, '--json');
        const dir = args[0] ?? '.';
        const result = await validateProject(dir);
        if (json) {
            // 给编辑器 / 模型用：字段路径与 code 分开，不用再解析人读行
            log(JSON.stringify({ ok: result.ok, dir, issues: result.issues }, null, 2));
            return result.ok ? 0 : 1;
        }
        if (result.ok) {
            log(`配置校验通过：${dir}`);
            return 0;
        }
        log(`配置有问题（${result.errors.length} 处）：`);
        for (const error of result.errors) log(`  ${error}`);
        return 1;
    }

    if (command === 'preview') {
        const portText = takeOption(args, '--port');
        const dir = args[0] ?? '.';
        const port = portText ? Number(portText) : undefined;
        if (portText && (!Number.isFinite(port) || (port as number) <= 0)) {
            log(`--port 需要正整数，收到 ${portText}`);
            return 1;
        }
        return previewProject(dir, port);
    }

    if (command === 'build') {
        const dir = args[0] ?? '.';
        return buildProject(dir);
    }

    log(`未知命令：${command}\n`);
    log(USAGE);
    return 1;
}
