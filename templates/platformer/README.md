# @loongbones-engine/template-platformer

横版平台（side-scrolling platformer）品类模板。角色运动**自己算**，不交给物理求解器——这不是"没有物理"，而是把物理退到查询层，业内叫 kinematic character controller / geometric mover。

## 为什么不用刚体驱动角色

刚体（Box2D dynamic body）做主角会遇到：跳跃高度依赖迭代与接触点、贴墙滑落不稳定、高速下落撞薄平台要 CCD、调一个参数连带改变十几个行为。平台跳跃要的是"可预期"：同样的输入必须得到同样的落点。所以：

- 重力、加速、摩擦、跳跃曲线全部由 `controller.ts` 按固定步长积分
- 位移按 `maxSubStep`（默认 1px）拆成子步，**先 X 后 Y** 分别扫掠——斜着撞角时不会两个轴同时被挡
- 地形只做"这里有没有实心块"的查询，跟 aabb / box2d / 纯格子索引都无关

Celeste / TowerFall 是把这层做到极致的代表（整数像素 + remainder，逐像素挪），本模板用浮点坐标但保留同样的分离轴与子步结构，兼顾与引擎现有浮点实体的兼容。

## 地形三样

| 类型 | 数据 | 行为 |
|---|---|---|
| 矩形平台 | `solids[]` | 实心，四面都挡 |
| 单向平台 | `solids[]` + `"oneWay": true` | 只在下落、且移动前脚底在平台顶之上时才接住；上升可直接穿过 |
| 移动平台 | `moving[]` | 按正弦往返；站在上面的角色会被一起带走（`body.standingOn` 记录） |

## 手感参数（`config.player`）

| 参数 | 默认 | 说明 |
|---|---|---|
| `runSpeed` | 260 | 水平最大速度（px/s） |
| `groundAccel` / `airAccel` | 1400 / 700 | 地面/空中加速度，空中更小便于微调 |
| `groundFriction` | 1100 | 松开方向键后的减速度 |
| `gravity` | 1000 | px/s² |
| `jumpSpeed` | 420 | 起跳初速，跳高约 `jumpSpeed² / 2g` ≈ 88px |
| `jumpHoldGravityScale` | 0.55 | 按住跳且上升时的重力倍率，<1 跳更高（可变跳跃） |
| `coyoteMs` | 100 | 离开平台后仍可起跳的窗口 |
| `jumpBufferMs` | 120 | 落地前提前按跳，落地当帧起跳 |
| `cornerCorrection` | 4 | 头顶擦到砖角时允许的水平微调像素 |
| `maxSubStep` | 1 | 单次扫掠子步上限，越小越不会穿 |

## 关卡 JSON

```json
{
  "bounds": { "x": 0, "y": 0, "w": 2400, "h": 900 },
  "killY": 1000,
  "spawn": { "x": 120, "y": 682 },
  "goal": { "x": 2100, "y": 520, "w": 80, "h": 180 },
  "solids": [{ "x": 0, "y": 700, "w": 2400, "h": 200 }],
  "moving": [{ "x": 1120, "y": 640, "w": 120, "h": 18, "dx": 0, "dy": -280, "periodMs": 4200 }],
  "hazards": [{ "x": 1400, "y": 680, "w": 140, "h": 20 }],
  "coins": [{ "x": 960, "y": 682 }]
}
```

- `spawn` 是**玩家中心**；`coins` 坐标也是中心
- `bounds` 用于相机 clamp；不给就取所有矩形的包围盒
- `killY` 以下算摔死；不给就取 `bounds` 底部 + 120

## 表现层

角色的运动是手感，表现是反馈。这一层全部可选，缺模块时自动降级（没有 `audio` 就静音，不报错）。

**角色姿态**（`view.ts`，纯代码绘制，无美术资源）：

| 姿态 | 触发 | 动作 |
|---|---|---|
| `idle` | 地面静止 | 呼吸浮动 |
| `run` | 地面速度 > 40px/s | 腿交替摆动，手臂反相，身体轻微上下 |
| `jump` | 离地且上升 | 收腿、双臂上举 |
| `fall` | 离地下落 | 手脚张开 |
| `hurt` | 死亡演出 | 倒地旋转 + 闪烁 |

姿态切换有 14/s 的插值，不会硬切；落地按冲击速度压扁（`impact`），起跳拉长（`stretch`），由 `SQUASH_RECOVER` 自动回弹。

**粒子**（`fx.ts`）：一个 Graphics 重绘全部粒子，池上限 `fx.maxParticles`。起跳/落地/撞墙的尘土、金币爆星、死亡飞散、通关礼花都走它。

**死亡演出**：碰到尖刺或掉出 `killY` 后不是立刻扣命，而是先倒地 520ms（`DEATH_MS`）、飞散粒子、震屏，然后才复活或 `dead`。这段时间输入被冻结。

**相机**：直接用 `render.camera`（引擎唯一一套相机：跟随 + 死区 + 关卡边界 clamp + 震屏）；落地/受击按冲击强度调 `camera.kick(0~1.5)`，按秒衰减。调试图里那条紫色虚线框就是当前死区。

**背景**：`fx.parallax` 打开时绘制星空 + 两排山丘剪影，挂在 `render.screen`（屏幕层，不吃相机变换），横向按 0.22 倍相机位移滚动（竖向固定，避免和地面之间露缝）。

**音效**：`assets/sfx/*.wav` 由 `tools/make-sfx.mjs` 用公式合成（无版权问题、可重跑）。文件名固定：`jump / land / coin / hurt / win / pause`，插件按 `audio.baseUrl` 拼 URL，音量取 `audio.volume`。

**背景音乐**：同一目录下的 `bgm.wav` 作为循环 BGM，走 `audio.music()` 的独立增益（`audio.musicVolume`）。`audio.music=false` 就不请求它；暂停时自动挂起、继续时从原位接着放，删掉文件也不影响其他音效。

```json
// game.config.json
{ "audio": { "enabled": true, "baseUrl": "/assets/sfx/", "volume": 0.65, "music": true, "musicVolume": 0.35 },
  "fx": { "particles": true, "maxParticles": 120, "screenShake": 1, "parallax": true } }
```

## 调试绘制

`debug.enabled` 打开后，模板会在世界层上叠一层线框（`createDebugDraw`）：地形绿框、单向平台青虚线、移动平台连同它的往返轨迹、尖刺红框、金币与终点的外框、玩家碰撞盒 + 脚底探测点 + 速度矢量。右上角一块数值面板显示 fps / 位置 / 速度 / onGround / coyote / jumpBuffer / 金币 / 状态。

```json
{ "debug": { "enabled": true, "hud": true } }
```

宿主在 `input` 里给一个 `debug` 动作就能热切换（示例绑 F1）：

```ts
actions: { debug: ['F1'] }
```

关掉时零开销：不创建 Graphics、不挂 ticker 回调、不解析面板文本。

## 触摸操作

模板不内置摇杆界面，宿主接一行就有：

```ts
import { KeyboardInput, VirtualPad } from '@loongbones-engine/input';

const input = new KeyboardInput({ actions, axes });
new VirtualPad(input);        // 触摸设备自动出现，桌面端不出现
```

摇杆推的是 `axes` 里的 `move`，右下两个按钮映射到 `jump` / `pause`，和键盘走同一套 `justPressed` 管线。桌面端想预览可以用 `?pad=1` 强制显示。

## 用龙骨骨架当角色

内置几何体只是兜底。给 `player.skin` 并在宿主装配 `createDragonBonesModule()`，角色就换成骨骼动画：

```jsonc
"player": {
  "jumpSpeed": 430,
  "skin": {
    "skeleton": "dragon/Dragon.json",   // 骨骼数据
    "armature": "Dragon",               // 骨架名
    "atlas": "dragon/texture.json",     // 贴图集描述（命名不符合 _tex 约定时显式给）
    "texture": "dragon/texture.png",
    "nativeHeight": 700                 // 骨骼原始高度，仅首帧估算缩放用
  }
}
```

- **自动贴合**：加载完成后用 stand 帧的包围盒算缩放，把骨架"水平居中 + 脚底对齐"到角色碰撞框（20×36），不需要手工调 scale/offset。个别骨架脚底不在包围盒底部时，用 `offsetX / offsetY` 微调。
- **朝向**：骨架本身是朝左的给 `"flipX": true`，内部先水平镜像一次，`facing=1` 就表示朝右；外层的左右翻转照常工作。
- **姿态映射**：`idle→stand`、`run→walk`、`jump→jump`、`fall→fall`、`hurt→fail`。判定口径是"离地且 `vy<0` 就是上升 → jump，其余离地 → fall"，所以上升全程都用 jump，落地前才切 fall。美术命名不同就在 skin 里写 `idle/run/jump/fall/hurt` 覆盖（想让下落也用 jump，把 `fall` 写成 `"jump"` 即可）。
- **不重置动画**：只有姿态变化才切动画，walk 不会每帧回到第一帧。
- **降级**：没装 `anim` 模块、资源 404、骨架名写错，都会 `log.warn` 后回退几何体，不会黑屏。
- 骨骼模式下关掉了"倒地旋转"（由 fail 动画自己演），挤压回弹和受击闪烁仍由外层负责。

`PlayerView` 的外壳（位置/朝向/挤压/闪烁）和美术层（`ArtLayer`）是分开的：贴图序列帧也能按同样方式接进来。

## 接入

```ts
import { createPlatformerConfig, createPlatformerPlugin, PLATFORMER_HUD } from '@loongbones-engine/template-platformer';

const game = await createGame({
  config: createPlatformerConfig(gameConfig), // game.config.json 里写 player/camera/level.url
  input, // actions: left/right/jump/pause/restart，axes: move.x
  modules: [createStorageModule({ namespace: 'platformer' })],
  plugins: [createPlatformerPlugin({ width: 960, height: 540 })],
  engine: { stepMs: 1000 / 60 },
});
game.ctx.events.on(PLATFORMER_HUD, (state) => { /* 画 HUD */ });
```

`PLATFORMER_HUD` 广播：金币、生命、最高分、状态（playing/dead/cleared/paused）、进度、用时、逻辑帧。

## 已知边界

- 第一版只有矩形/单向/移动平台三样地形，**没有斜坡、梯子、可推箱**
- 角色是代码绘制的分部件图形；要换成贴图序列帧或龙骨骨骼动画，替换点是 `PlayerView` 的 `art` 容器，外层的位移/翻转/挤压/粒子/震屏都不用动
- 需要真实物理交互（堆叠、可破坏物）时，适合另立 `dynamics` 能力，而不是把角色控制器换成刚体
