# @loongbones-engine/fluid2d

2D 粒子流体（LiquidFun）封装。基于 `@box2d/core` + `@box2d/particles`，把
Box2D 米制 / y 向上的内部坐标藏在边界里，对外一律用**设计像素、y 向下**，
和引擎其它模块（physics-box2d、renderer-pixi）的坐标口径一致。

## 能做什么

- 液体粒子：水、油、糖浆（`viscous` / `repulsive` / `colorMixing` 等 flag 组合）
- 粒子与刚体双向耦合：船会吃水、浮标会随波起伏、木箱会被水推走
- 静态/运动学边界：水槽、台阶、造波机桨板
- 每帧读取粒子位置，交给任意渲染器（配套的 metaball 渲染在 `examples/fluid-lab`）

## 用法

```ts
import { b2ParticleFlag, createFluidWorld } from '@loongbones-engine/fluid2d';

const fluid = createFluidWorld({
    width: 960,          // 设计分辨率
    height: 600,
    pixelsPerMeter: 60,  // 60px = 1m，粒子和刚体的尺度都对它敏感
    particleRadius: 0.1, // 米
});

fluid.addStaticRect({ x: 0, y: 560, w: 960, h: 40 });      // 地面
fluid.addDynamicRect({ x: 420, y: 300, w: 120, h: 40, density: 0.3 }); // 浮体

const water = fluid.addGroup({
    x: 20, y: 380, w: 920, h: 170,
    flags: b2ParticleFlag.b2_waterParticle | b2ParticleFlag.b2_tensileParticle,
});

// 固定步长循环里：
fluid.step(1 / 60);
fluid.readPositions(outX, outY);  // 像素坐标，直接给渲染层
```

## 坐标与角度

- 入参、出参都是像素，y 向下。
- 角度单位是弧度，顺时针为正（内部对 Box2D 取负）。
- `setBodyTransform(body, x, y, angle)` 直接摆刚体位姿，运动学边界每帧调用它。

## 密度怎么定（重要）

粒子的浮力是"接触冲量"而不是解析浮力，所以刚体密度不是物理密度，是
**手感参数**：

| 密度 | 表现 |
| --- | --- |
| 0.05 ~ 0.1 | 几乎浮在水面上，很轻，容易被浪打飞 |
| 0.22 ~ 0.3 | 半沉，像船/木头（`examples/fluid-lab` 的浮船就是 0.22） |
| 0.45 ~ 0.6 | 大半沉在水里，随波上下但不漂走 |

体积越大越容易稳：120×40 的方块用 0.3 会沉到水下较深，300×56 的船壳用 0.22
就刚好半沉。想让它不翻，可以 `body.SetFixedRotation(true)`。

`b2_staticPressureParticle` 能让粒子压力真正作用到刚体（更接近解析浮力），
但开销是 O(n²)：1500 粒子会从 8ms/步 掉到 200ms/步，不建议在实时场景里用。

## 粒子 flag 怎么选（重要）

水面"一直在抖、停不下来、表面全是尖刺"，几乎都是因为加了 `b2_tensileParticle`。
它会让粒子之间像一层弹性膜，压力波被反复弹回来，高频振荡永远不衰减。实测同一个
溃坝场景，液面起伏的标准差：

| flags | t=3s | t=6s | t=9s | t=12s | 每步耗时 |
| --- | --- | --- | --- | --- | --- |
| `water` | 29.2 | 42.8 | 26.5 | **2.1** | 14 ms |
| `water \| tensile` | 66.1 | 45.5 | 45.7 | **45.0**（不收敛） | 31 ms |
| `water \| viscous` | 0.3 | 0 | 0.1 | 0.1（像果冻） | 37 ms |

所以：想要"水会流动但会平静下来"→ 只用 `b2_waterParticle`；想要糖浆/油 →
再加 `b2_viscousParticle`（但会很慢且几乎不流动，适合对比演示，不适合大面积水体）。

`damping` 默认 0.4，调大只会让流动变黏，并不会解决 tensile 制造的振荡。

## 性能参考（960×600，pixelsPerMeter 60，particleRadius 0.1）

| flags | 粒子数 | 每步耗时 |
| --- | --- | --- |
| water | 1431 | 14 ms |
| water + tensile | 1431 | 31 ms |
| water + viscous | 1431 | 37 ms |

16.7ms 是 60fps 的预算，纯水 1431 粒子已经接近上限；再加水体就先考虑把
`particleRadius` 提到 0.12（粒子数约减 30%）。

## 已知限制

- 没有实现的：`@box2d/particles` 的 npm 入口是坏的（`main` 指向不存在的
  `dist/index.js`），本包用 deep import 加载
  `dist/particles/src/dynamics/b2_world.js` 做原型增强。上游修好之前不要改这段。
- `GetPositionBuffer()` 的长度是 capacity，超出 `GetParticleCount()` 的部分是
  `undefined`，必须按 count 截断（`readPositions` 已经处理）。
- 粒子会从没有侧壁的场景漏出去并且无限下坠，水体场景一定要加左右侧壁。
- 渲染需要自己写：本包只出数据，metaball 液面渲染见 `examples/fluid-lab/src/renderer.ts`。
