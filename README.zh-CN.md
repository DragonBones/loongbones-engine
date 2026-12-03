# loongbones-engine

[![npm](https://img.shields.io/npm/v/@loongbones-engine/engine.svg?label=npm)](https://www.npmjs.com/package/@loongbones-engine/engine)
[![CI](https://github.com/DragonBones/loongbones-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/DragonBones/loongbones-engine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

[English](README.md) | **简体中文**

2D 游戏引擎：**基础引擎 + 品类模板插件**。玩法尽量走配置，能力通过显式注册拼装，不靠 import 副作用。

渲染底座是 PixiJS v8，UI 是自研的 FairyGUI 适配层（`ui-fairygui`）。全部依赖走 npm，不 fork 上游。

## 架构

```
contracts（零运行时，只定义能力接口）
   ↑            ↑
 core        各能力模块：renderer-pixi / physics-aabb / ui-fairygui / input / config / assets
   ↑            ↑
 plugin-sdk（把渲染器、模块、玩法插件装配成一个 Game）
   ↑
templates/shoot-em-up（品类模板：玩法全部通过 PluginContext 拿能力）
```

关键约定：

- **能力键**（`render` / `physics` / `ui` / `anim` / `audio` / `storage`）是模块和插件之间的唯一接口，模块用 `provides` 显式声明，不靠 import 触发注册。
- 装配器按**能力依赖**做拓扑排序，所以 `physics-aabb` 换成 `physics-box2d` 时玩法代码一行不用改。
- 缺能力、重复提供、循环依赖都会在启动期报错，并给出要装哪个包。
- `core` 不 import pixi；模板只通过 `ctx` 拿能力。

## 包

| 包 | 作用 |
| --- | --- |
| `@loongbones-engine/contracts` | 能力接口、实体/系统、插件与游戏外壳的类型 |
| `@loongbones-engine/core` | 固定步长循环、场景栈、tag+system 世界、事件、对象池、随机源、错误边界；2D 跟随相机（死区/插值/边界/震屏） |
| `@loongbones-engine/renderer-pixi` | PixiJS v8 渲染器封装，固定设计分辨率与缩放；含 `createDebugDraw` 调试层（碰撞盒/矢量/数值面板） |
| `@loongbones-engine/input` | 动作式键鼠输入 + 虚拟摇杆（触摸设备自动出现），`justPressed` 按逻辑步对齐 |
| `@loongbones-engine/config` | zod 校验、默认值深合并、版本迁移 |
| `@loongbones-engine/assets` | 基于 `@pixi/assets` 的资源清单、引用计数与失败重试（3 次指数退避） |
| `@loongbones-engine/physics-aabb` | 均匀网格 broadphase + 圆/盒查询，零外部物理依赖 |
| `@loongbones-engine/physics-box2d` | 同一 `physics` 契约的 Box2D 实现（kinematic+sensor broadphase、raycast），需要刚体时再换 |
| `@loongbones-engine/ui-fairygui` | FairyGUI 运行时适配层 + `createFairyGuiModule`（含九宫格） |
| `@loongbones-engine/anim-dragonbones` | 龙骨骨骼动画，动画时钟挂在逻辑步上；骨架数据按 URL 引用计数，每个 Game 持有独立时钟 |
| `@loongbones-engine/audio` | WebAudio：音效缓冲缓存、主音量、即发即用 handle；BGM 通道独立音量、可暂停恢复 |
| `@loongbones-engine/splash` | 启动画面：logo + 进度条 + 淡出，纯 DOM、零依赖，WebGL 起来之前就能显示 |
| `@loongbones-engine/storage` | 命名空间化的 JSON 存档，localStorage 不可用时退回内存；可选版本号与逐级迁移 |
| `@loongbones-engine/plugin-sdk` | `planModules` / `assembleModules` / `createGame` / 泄漏快照 |
| `@loongbones-engine/engine` | 元包：一把 re-export 跑打飞机所需的基础包，可选能力仍显式注册 |
| `@loongbones-engine/template-shoot-em-up` | 竖版打飞机玩法模板（波次、对象池、碰撞、压力模式） |
| `@loongbones-engine/template-platformer` | 横版平台跳跃玩法模板（自研角色控制器、三样地形、姿态/粒子/音效表现层） |
| `@loongbones-engine/cli` | `loongbones create/validate/preview/build/describe`（模板：shooter / platformer） |

## 为智能体而设计

这个引擎的第一使用方是编程智能体，不是人。成熟的 2D 引擎已经很多，缺的是「智能体一次调用就能学会、不看画面也能迭代」的那一个。所以 API 按这个目标收：

```bash
npx @loongbones-engine/cli describe                    # 一份 JSON：命令、能力、模板、schema、默认值、硬规则、错误格式
npx @loongbones-engine/cli describe --write schemas/   # 同样内容的 schema 文件，给编辑器读
```

- schema 直接从运行时校验用的 zod 定义生成，`platformer.config.schema.json` / `platformer.level.schema.json` 就是 `validate` 用的那两份对象，不存在手写副本漂移的问题。
- `describe` 把状态空间列全：每个能力键对应哪个包、哪个工厂，每个模板的默认值，以及智能体不许踩的硬规则。
- `validate` 失败时退出码非 0，逐行给 `path: message`，生成错了不用读源码就能修。
- `AGENTS.md` 是入口，`describe` 是真相。

玩法内容只落在两个 JSON 文件（`game.config.json`、`public/level.json`），`src/` 是脚手架。关卡 JSON 的可视化编辑器在计划中，会读同一份 schema。

## 快速开始

```bash
corepack pnpm install
corepack pnpm -r run build   # 先出 dist：CLI 与模板都从 dist 入口调用

# 生成一个可运行的工程（--workspace 用 workspace:* 依赖，方便放进本仓库的 examples 下）
node tools/cli/dist/bin.js create examples/my-shooter --workspace
# 横版平台跳跃：--template platformer，会一并生成关卡与音效
node tools/cli/dist/bin.js create examples/my-platformer --template platformer --workspace
corepack pnpm install
node tools/cli/dist/bin.js validate examples/my-shooter
node tools/cli/dist/bin.js preview examples/my-shooter --port 5179
```

玩法只改工程里的 `game.config.json`：玩家参数、每波敌机数量/间隔/速度/血量、压力模式。

启动画面是单独一层 DOM（不在 canvas 里）。生成的工程已经接好：`main()` 第一行 `createSplash()`，把实例传给 `createGame({ splash })`，装配期推进度、首帧渲染完自动淡出；失败时错误留在画面上而不是白屏。

```ts
const splash = createSplash({ logoSrc: '/brand/loongbones-mark.png', version: 'v0.1.0' });
const game = await createGame({ /* ... */ splash });
```

换品牌只改 `logoSrc` / `title` / `accent`，`logoSrc: null` 就只显示字标；不想要启动画面就别传 `splash`。

进度要反映真实资源加载就把加载函数传给 `preload`：它在渲染器和模块就绪之后、插件 setup 之前执行，`report(ratio, label)` 映射到进度条的中后段，插件装配接着走完剩下的区间。

```ts
const game = await createGame({
    splash,
    preload: async (report) => {
        const files = ['/level.json', '/dragon/texture.png'];
        let settled = 0;
        await Promise.all(files.map(async (url) => {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${url} → ${res.status}`);
            await res.arrayBuffer();
            report(++settled / files.length, 'ASSETS');
        }));
    },
});
```

`preload` 抛错按启动失败处理：错误文案留在启动画面上，渲染器与已装配模块一起回滚，不会半启动。

## 发布

版本用 changesets 管：`corepack pnpm changeset` 记录改动 → `corepack pnpm run version` 落版本号 → `corepack pnpm run release` 构建后按依赖顺序发布到 npm（`workspace:*` 会被替换成实际版本号）。

发布前必查：

- 每个可发布包都有 `files: ["dist"]`（CLI 额外带 `templates`），别把 `src` / `test` 发上去；
- `publishConfig.access = public`——scope 包默认是私有的，漏了就被 registry 拒；
- `corepack pnpm -r publish --dry-run --no-git-checks` 能列全 18 个包；
- CLI 写进脚手架的依赖版本取自它自己的 `package.json`，升版不用改代码；
- 干净目录 `npm i @loongbones-engine/engine @loongbones-engine/cli` 后 `loongbones create` 能装能跑。

## 开发

```bash
corepack pnpm -r run build      # 先 build：包间类型走 dist，干净检出没有 dist
corepack pnpm -r run typecheck
corepack pnpm run test          # 串行跑：并行 vitest 会吃光内存
```

`corepack pnpm` 是必须的：本机 pnpm 不在 PATH 上。

改动 `packages/*/src` 后要重新 build，示例消费的是 `dist`。

推送前的本地门禁：启用仓库内的 hook，push 时会依次跑 build / typecheck / test，不过就不推。

```bash
git config core.hooksPath tools/hooks   # 每个克隆单独启用一次
git push --no-verify                    # 临时跳过
```

远端 CI（`.github/workflows/ci.yml`）跑同一组检查，push 到 master 与提交 PR 时触发。

## 约定

- ESM 相对导入必须带 `.js` 后缀。
- 改过的包要重跑 typecheck / build；`examples/` 与 `docs/` 只在本地验证用，不进 git。
- 渲染帧与逻辑步是两条线：renderer 每帧把 `deltaMS` 喂给 `Engine.advance`，引擎按固定步长推进，掉帧只补有限的步数。

## License

MIT，见 [LICENSE](LICENSE)。
