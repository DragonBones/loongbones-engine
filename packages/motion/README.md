# @loongbones-engine/motion

抛体数学：把"扔出去的东西"从游戏里抽出来。零运行时依赖，纯函数，按毫秒算。

```ts
import {
    DEFAULT_GRAVITY,
    launchVelocity,
    velocityToReach,
    stepBallistic,
    bounceBody,
    landingX,
    speedOf,
} from '@loongbones-engine/motion';

const ball = { x: 100, y: 460, vx: 0, vy: 0 };

// 按速度 + 角度扔（角度是"水平向上"的度数，y 轴向下；facing = -1 向左）
const v = launchVelocity(600, 35, 1);
ball.vx = v.x;
ball.vy = v.y;

// 或者：反算"1 秒后正好落到这个点"的初速
const toHand = velocityToReach(ball, { x: 300, y: 400 }, 1000, DEFAULT_GRAVITY);
ball.vx = toHand.x;
ball.vy = toHand.y;

// 每帧推进（恒定加速度解析积分，单步上限防穿透）
stepBallistic(ball, 16, DEFAULT_GRAVITY);
stepBallistic(ball, 16, DEFAULT_GRAVITY, 50);

// 撞墙/落地
if (ball.y > 500) bounceBody(ball, 'y', 0.6, 0.85);

// 从当前位置飞出后落在哪
const x = landingX(ball, 500, DEFAULT_GRAVITY);
```

## 设计约束（改代码前先看）

- **坐标约定跟屏幕一致**：`y` 向下、重力为正。`angleDeg` 是"水平向上"的角度，不是数学上的逆时针角。
- **`stepBallistic` 必须是解析积分**：`y += vy·dt + ½g·dt²`、`vy += g·dt`。这是它能和 `velocityToReach`
  严格互逆的前提——半隐式欧拉差了 `½g·dt²`，自由落体 1000ms 会落到 503.85 而不是 500，接球这类
  "1 秒后正好到手"的判定会一直差一点点。
- **`timeMs` 必须 > 0**：`velocityToReach` 对 0 或负值直接 `RangeError`（想要瞬移是另一件事，不该走抛体）。
- **`bounceBody` 只改速度、不改位置**：位置由调用方先夹到边界上，否则球会"陷进墙里再弹出来"。
- 单位统一毫秒 + 像素，不做"每秒"换算；调用方要是按秒走时间，自己乘 1000。

## 测试

```bash
corepack pnpm --filter @loongbones-engine/motion run test    # 14 条：可逆性、抛物顶点、落点、反弹、时间分片
corepack pnpm --filter @loongbones-engine/motion run build
```

测试里的 `advance()` 按 16ms 一帧推进、最后一帧吃掉剩余时间——不要改成"总时长 / 步数"的等分，
那样和真实帧序列对不上，误差会掩盖积分问题。
