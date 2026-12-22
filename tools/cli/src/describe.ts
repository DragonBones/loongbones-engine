import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
    levelSchema as platformerLevelSchema,
    platformerDefaults,
    platformerSchema,
} from '@loongbones-engine/template-platformer';
import { shooterDefaults, shooterSchema } from '@loongbones-engine/template-shoot-em-up';
import {
    levelDocumentSchema as towerDefenseLevelSchema,
    towerDefenseDefaults,
    towerDefenseSchema,
} from '@loongbones-engine/template-tower-defense';

/** CLI 自己 package.json 的版本，发布后 describe 里报的版本 */
function cliVersion(): string {
    try {
        const pkg = JSON.parse(
            readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
        ) as { version?: string };
        return pkg.version ?? '0.0.0';
    } catch {
        return '0.0.0';
    }
}

const jsonSchema = (schema: unknown): unknown =>
    zodToJsonSchema(schema as never, { target: 'jsonSchema7', $refStrategy: 'none' });

/** 一条命令的机器可读描述 */
interface CommandDoc {
    name: string;
    usage: string;
    summary: string;
}

const COMMANDS: readonly CommandDoc[] = [
    {
        name: 'create',
        usage: 'loongbones create <dir> --template <shooter|platformer|tower-defense> [--workspace] [--name <pkg>]',
        summary: '生成可直接运行的工程（含 src/main.ts、game.config.json、public/level.json）',
    },
    {
        name: 'validate',
        usage: 'loongbones validate [dir] [--json]',
        summary:
            '校验 game.config.json；platformer / tower-defense 工程连带校验 level.json。退出码 1 表示有错。--json 输出 {ok, issues:[{severity,code,file,path,message}]}',
    },
    {
        name: 'preview',
        usage: 'loongbones preview [dir] [--port <n>]',
        summary: '起 vite 开发服务器，给人看画面用',
    },
    {
        name: 'build',
        usage: 'loongbones build [dir]',
        summary: '产出 dist/，可直接静态托管',
    },
    {
        name: 'describe',
        usage: 'loongbones describe [--write <dir>]',
        summary: '输出本引擎全部机器可读信息（能力/模板/schema/规则）；--write 把 schema 落成文件',
    },
];

/**
 * 能力表：模块工厂与它们「提供」的能力键。
 * 只列公开包；键名与 @loongbones-engine/contracts 的 CapabilityKey 对齐。
 */
const CAPABILITIES = [
    {
        key: 'render',
        role: 'renderer',
        packages: ['@loongbones-engine/renderer-pixi'],
        factories: ['pixiRenderer'],
        note: '异步工厂，返回 RendererHandle；作为 createGame({ renderer }) 传入，不放进 modules',
    },
    {
        key: 'physics',
        role: 'module',
        packages: ['@loongbones-engine/physics-aabb', '@loongbones-engine/physics-box2d'],
        factories: ['createAabbPhysicsModule', 'createBox2dPhysicsModule'],
        note: '二选一。aabb 只做矩形扫掠（模板默认），box2d 有真刚体',
    },
    {
        key: 'ui',
        role: 'module',
        packages: ['@loongbones-engine/ui-fairygui'],
        factories: ['createFairyGuiModule'],
        note: '选项里必须给 fui 资源地址；同一页面可多个 Game（GRoot 已支持多实例）',
    },
    {
        key: 'anim',
        role: 'module',
        packages: ['@loongbones-engine/anim-dragonbones'],
        factories: ['createDragonBonesModule'],
        note: '龙骨骨骼动画；纹理/图集走 assets 预加载',
    },
    {
        key: 'audio',
        role: 'module',
        packages: ['@loongbones-engine/audio'],
        factories: ['createAudioModule'],
        note: 'WebAudio 音效 + 背景音乐；需要用户手势后才真正出声',
    },
    {
        key: 'storage',
        role: 'module',
        packages: ['@loongbones-engine/storage'],
        factories: ['createStorageModule'],
        note: 'localStorage 存档，带版本迁移',
    },
] as const;

/** 不是模块、由宿主直接构造后塞进 createGame 选项的 API */
const SHARED_APIS = [
    { package: '@loongbones-engine/input', exports: ['KeyboardInput', 'VirtualPad'], slot: 'input' },
    { package: '@loongbones-engine/assets', exports: ['AssetLoader'], slot: 'assets' },
    { package: '@loongbones-engine/core', exports: ['createApp/Scene/Entity'], slot: '库函数' },
    {
        package: '@loongbones-engine/contracts',
        exports: ['CameraApi（render.camera：跟随/死区/前瞻/缩放/旋转/边界/震屏）'],
        slot: 'render.camera',
    },
    { package: '@loongbones-engine/splash', exports: ['createSplash'], slot: 'createGame 内部接管' },
    { package: '@loongbones-engine/config', exports: ['defineConfig', 'z'], slot: '配置定义' },
] as const;

/** 模板清单：配置 schema + 默认值，platformer 额外有关卡 schema */
const TEMPLATES = [
    {
        name: 'platformer',
        package: '@loongbones-engine/template-platformer',
        plugin: 'createPlatformerPlugin',
        configSchema: jsonSchema(platformerSchema),
        configDefaults: platformerDefaults,
        levelSchema: jsonSchema(platformerLevelSchema),
        levelFile: 'public/level.json',
    },
    {
        name: 'shooter',
        package: '@loongbones-engine/template-shoot-em-up',
        plugin: 'createShooterPlugin',
        configSchema: jsonSchema(shooterSchema),
        configDefaults: shooterDefaults,
        levelSchema: null,
        levelFile: null,
    },
    {
        name: 'tower-defense',
        package: '@loongbones-engine/template-tower-defense',
        plugin: 'createTowerDefensePlugin',
        configSchema: jsonSchema(towerDefenseSchema),
        configDefaults: towerDefenseDefaults,
        // 塔防的 level.json 是一份「多关文档」：{ levels: { "1": {...}, "2": {...} } }
        levelSchema: jsonSchema(towerDefenseLevelSchema),
        levelFile: 'public/level.json',
    },
] as const;

/**
 * 给智能体的硬约束。写得像规矩，不像文档：
 * 每条都能被 validate / 构建 / 人眼一眼判违反。
 */
const RULES = [
    '游戏内容只落在两个文件：game.config.json 与 public/level.json；src/ 是脚手架，除非用户明确要改代码，否则不动',
    '改完必须跑 loongbones validate；退出码非 0 就把错误原文读回来再改，不要猜',
    '坐标系：设计分辨率像素，y 轴向下。solids/hazards/goal 是左上角 + 宽高；spawn/coins 是点',
    '平台跳跃的可行性靠数值约束：跳跃高度 ≈ jumpSpeed²/(2·gravity)（约 88px），单跳水平距离 ≈ runSpeed·2·jumpSpeed/gravity（约 218px）；新平台的落差与间距必须留余量',
    '不新增依赖；需要新能力时只用 capabilities 表里列出的包，并显式加进 modules',
    '一次只改一类实体（地形 / 危险 / 金币 / 配置），改完 validate，便于定位回滚',
    '塔防（tower-defense）：路径是点列（敌人沿点列走，速度 px/s，节点容差 speed/30+0.1），塔位与集结点都是点；坐标必须是设计像素，底图 700×600 不缩放',
    '塔防的关卡/数值由脚本从原作首次导出，之后归编辑器/人：scripts/extract-*.mjs 默认拒绝覆盖 level.json / balance.json，必须 --force（先备份 .bak 并打印增删改摘要）；美术（public/art/**）仍归脚本',
] as const;

export interface DescribeDoc {
    schemaVersion: number;
    engine: string;
    cli: { version: string };
    commands: readonly CommandDoc[];
    capabilities: typeof CAPABILITIES;
    sharedApis: typeof SHARED_APIS;
    templates: typeof TEMPLATES;
    rules: readonly string[];
    errorFormats: readonly string[];
}

/** 构建 describe 的完整文档（纯数据，可 JSON.stringify） */
export function buildDescribe(): DescribeDoc {
    return {
        schemaVersion: 1,
        engine: 'loongbones-engine',
        cli: { version: cliVersion() },
        commands: COMMANDS,
        capabilities: CAPABILITIES,
        sharedApis: SHARED_APIS,
        templates: TEMPLATES,
        rules: RULES,
        errorFormats: [
            'validate 失败：首行「配置有问题（N 处）」，后续每行「file path: message」；数组下标写成 waves[0].count',
            'validate --json：{ "ok": false, "dir": "<工程目录>", "issues": [{ "severity": "error", "code": "<zod code | config-missing | config-json | level-missing | level-json | level-invalid>", "file": "public/level.json", "path": "levels.1.slots.0.x", "message": "..." }] }',
            'level 解析失败：抛 Error「关卡数据不合法：path: message; path: message」',
            '装配失败：抛「模块 <id> 需要能力 "<key>"，但没有任何已装配模块提供它」并提示装哪个包',
        ],
    };
}

/**
 * 把 schema 落成文件，供可视化编辑器 / 模型读文件而不是解析 stdout。
 * 返回写出的绝对路径。
 */
export function writeSchemas(dir: string): string[] {
    const out = path.resolve(dir);
    mkdirSync(out, { recursive: true });
    const written: string[] = [];
    for (const template of TEMPLATES) {
        const configPath = path.join(out, `${template.name}.config.schema.json`);
        writeFileSync(configPath, `${JSON.stringify(template.configSchema, null, 2)}\n`, 'utf8');
        written.push(configPath);
        if (template.levelSchema) {
            const levelPath = path.join(out, `${template.name}.level.schema.json`);
            writeFileSync(levelPath, `${JSON.stringify(template.levelSchema, null, 2)}\n`, 'utf8');
            written.push(levelPath);
        }
    }
    return written;
}
