# @loongbones-engine/utility-ai

需求计量 + 效用评分。纯逻辑包，不提供 `Module`，不进 `capabilities`——它跟 `fsm` 一样是"拿来就能用的库"。

## 它解决什么问题

带"自己会变坏的状态"的游戏都有同一套骨架：

- 宠物三围、角色体力、基地粮食、庄稼水分：**一个当前值、一个上限、一个随时间变坏的速度**，低于某条线就算糟糕。
- 一堆可以去做的事（家具、工作台、巡逻点）：每件事有**兴趣值**，随时间上涨，做过就掉；离得近加分，过阈值才值得动手。

`meters` 管前半段，`utility` 管后半段。两者都可以单独用。

## Meters

```ts
import { createMeters } from '@loongbones-engine/utility-ai';

const meters = createMeters([
  { id: 'hunger', initial: 75, decayPerHour: 120, lowAt: 50, criticalAt: 40 },
  { id: 'clean', initial: 75, decayPerHour: 100, lowAt: 50, criticalAt: 40 },
  { id: 'fun', initial: 75, decayPerHour: 150, lowAt: 50, criticalAt: 40 },
], { onChange: (state) => refreshBar(state.id, state.value) });

meters.add('hunger', 26);        // 喂食，夹在 0~100
meters.level('fun');             // 'good' | 'low' | 'critical'
meters.tick(dtMs / 3_600_000);   // 按各自速率衰减
meters.tick(3.5, { clean: 0 });  // 临时覆盖速率：离线补算常用
meters.snapshot();               // { hunger: 88.2, ... } 直接进存档
meters.restore(save.meters);     // 缺项保留初始值，脏值忽略，不抛错
```

要点：

- **`tick` 用小时为单位**，游戏自己换算（`dtMs / 3_600_000`）。想加速时间就乘倍率，别改库。
- `snapshot()` 保留两位小数；`restore()` 遇到非有限数、字符串一律跳过，坏存档不会把游戏卡死。
- 重复的 `id` 直接抛错——存档键撞车比运行时悄悄打架更难查。

## Utility

```ts
import { createUtility } from '@loongbones-engine/utility-ai';

const utility = createUtility<Furniture>({
  threshold: 100,                 // 低于这个分不动手
  interestMax: 100,
  proximity: { distance: 800, deadzone: 40, weight: 12 },
  growthPerHour: { critical: 900, low: 400, good: 150 },
  usePenalty: 90,
  cooldownMs: 0,
});

utility.add(item.uid, item, 30);         // 新家具的兴趣起点
utility.tick(hours, (c) => meters.level(c.data.use.need));  // 需求越急，涨得越快
utility.best((c) => Math.abs(c.data.x - petX));             // 过阈值的最高分，没有就 null
utility.use(item.uid);                   // 兴趣 -90（可选冷却）
utility.snapshot();                      // { 'sofa#3': 42.5, ... }
```

评分公式刻意保持可解释：

```
score = interest + max(0, distance - 当前距离 - deadzone) / weight
```

- 满分加成 = `(distance - deadzone) / weight`。宠物案例里 `(800-40)/12 ≈ 63`，所以"兴趣 30 的新家具就在旁边"是 93，不到 100——不会立刻扑上去；用急的那一维成长一段时间后才过线。
- 距离超过 `distance` 就没有加成；`deadzone` 内加成封顶，避免"贴脸"时分数无限大。
- 没有随机噪声：行为可以复盘，调参只动数字。
- `rank` 返回全部（含冷却外的），`best` 才做阈值判定——HUD 想做"宠物最想玩什么"就直接读 `rank`。

## 接进游戏的三条经验（来自 `game/pet`）

1. **决策放状态机的 idle 里**：`idle.onUpdate` 到期时问一次 `best()`，有目标就 `send('go')` 走到家具旁边，到了 `send('act')`。决策和移动分开，拖拽家具打断路径也好处理（目标没了发 `abort`）。
2. **手动操作要先把 AI 目标清掉**：玩家点"喂食"时把 `ctrl.uid = null`，否则状态机 `startAct` 会误以为要代宠物用家具。
3. **时间倍率是游戏的事，不是库的事**：`game/pet` 默认 1 真实秒 = 30 游戏秒（`?timescale=1` 走真实时间）。库里的 `decayPerHour` / `growthPerHour` 保持"每小时"语义，倍率只在调用 `tick` 前乘。

## 边界

- 不做寻路、不做动画、不做存档，只算数。
- 不做"多个需求加权求和"的复杂效用模型；需要就自己包一层，把 `best()` 的分数再改。
- `utility` 的候选生命周期归调用方：家具删了要 `remove(uid)`，否则旧候选还会被评分。
