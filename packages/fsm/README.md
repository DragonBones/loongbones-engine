# @loongbones-engine/fsm

通用分层状态机。纯逻辑、零渲染依赖，供玩法 AI、场景流程、UI 弹窗与以后编辑器共用。

规格是**可序列化的 JSON**，行为通过 `actions` / `guards` 注册表注入——数据与代码边界清楚，AI 能直接写配置。

## 用法

```ts
import { createFsm } from '@loongbones-engine/fsm';

const fsm = createFsm(
    {
        initial: 'idle',
        states: {
            idle: { transitions: [{ to: 'seek', delayMs: 500 }] },
            seek: {
                onEnter: 'pickTarget',
                transitions: [
                    { to: 'move', when: 'found', guard: 'hasTarget' },
                    { to: 'idle', when: 'none' },
                ],
            },
            move: { transitions: [{ to: 'act', when: 'inRange' }] },
            act: { transitions: [{ to: 'idle', when: 'done' }] },
        },
    },
    {
        context: { hasTarget: false },
        actions: {
            pickTarget: (ctx) => {
                ctx.hasTarget = true;
            },
        },
        guards: {
            hasTarget: (ctx) => ctx.hasTarget,
        },
    },
);

fsm.send('found');   // false（守卫拦下，lastRejections 里有原因）
fsm.update(16);      // 推进时间：跑 onUpdate + 评估自动转移
```

## 语义（有意为之的约定）

- **转移评估顺序**：`priority` 降序 → 深度降序（叶子优先）→ 声明顺序。想让父状态抢占子状态，就把父状态那条转移的 `priority` 设高。
- **事件 vs 时间**：`when` 有值 → 只在 `send()` 时评估；`when` 缺省 → 只在 `update()` 时评估；`when: '*'` → 任意事件都评估。
- **`delayMs`** 从"声明该转移的状态"被进入时开始计时，不是从叶子状态进入时。
- **自转移**会重新跑一遍 `onExit` / `onEnter`。
- **子状态**：复合状态进入后自动下探到 `initial` 子状态；子状态激活期间，父状态的转移依旧生效（这是做"打断"的地方）。
- **动作拿到的第三个参数是 `api`**，可以直接 `api.send(...)`。初始状态的 `onEnter` 在建机构造期就会执行，此时外部变量还没赋值，所以不提供闭包抓句柄这条路。
- 转移过程中再 `send` 会排队，`pump` 最多连跑 8 次后丢弃，避免 `onEnter → send → onEnter` 挂死。

## 可观测

`state` / `statePath` / `timeInStateMs` / `history` / `lastRejections` 都是只读快照，可直接喂给 `?debug` HUD：

```ts
fsm.lastRejections; // [{ to: 'move', reason: 'guard', detail: 'hasTarget', ... }]
```

## 校验

`createFsm` 前会跑 `validateFsm`，规格非法直接抛 `FsmError`（带 `issues`，`path: message` 风格）。能抓：

- 初始状态不存在、子状态入口不存在；
- 转移目标不在同一作用域；
- 守卫/动作未注册；
- 事件不在 `events` 白名单；
- **不可达状态**（永远进不去的死状态）。

JSON 侧另有 `fsmSpecSchema`（zod，`.strict()`），拼错字段不会被静默忽略。

## 挂到 ECS

```ts
world.addSystem(fsm.toSystem('pet-ai', 10));
```

`toSystem` 只把 `update(dtMs)` 接上，不依赖世界实现。

## 边界

- 没有并行状态（不做 "吃 + 走" 同时进行）；需要并行就再挂一台状态机。
- 没有可视化编辑器；示例页 `examples/fsm` 直接读规格画状态图。
