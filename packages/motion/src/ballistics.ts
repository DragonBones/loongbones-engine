/**
 * 抛体运动的最小工具集：纯数学、零依赖、不碰渲染。
 *
 * 引擎里凡是「扔出去的东西」都是同一套公式——排球、投掷道具、掉落物、跳跃弧线、
 * 相机抛掷。放在引擎包里，游戏只写玩法，不再各抄一份积分。
 *
 * 坐标约定：**屏幕坐标，y 轴向下**。因此重力为正数，向上抛出的初速 y 为负。
 */

export interface Vec2 {
    x: number;
    y: number;
}

export interface BallisticState extends Vec2 {
    vx: number;
    vy: number;
}

/** 默认重力（设计像素 / 秒²）。1000 大约让 550px/s 的球飞半秒、横跨 300px */
export const DEFAULT_GRAVITY = 1000;

/**
 * 以 `angleDeg`（水平向上为正，度）和 `speed` 生成初速。
 * `facing` 为 -1 时左右翻转（宠物面朝左时用）。
 */
export function launchVelocity(speed: number, angleDeg: number, facing: 1 | -1 = 1): Vec2 {
    const rad = (angleDeg * Math.PI) / 180;
    return {
        x: Math.cos(rad) * speed * (facing < 0 ? -1 : 1),
        y: -Math.sin(rad) * speed,
    };
}

/**
 * 「在 `timeMs` 之后正好落在 `to`」所需的初速。
 * 玩家把球拍回宠物、AI 把道具丢到某个点，都用这一条反算。
 */
export function velocityToReach(from: Vec2, to: Vec2, timeMs: number, gravity: number = DEFAULT_GRAVITY): Vec2 {
    if (!(timeMs > 0)) throw new RangeError(`velocityToReach: timeMs 必须大于 0，收到 ${timeMs}`);
    const t = timeMs / 1000;
    return {
        x: (to.x - from.x) / t,
        y: (to.y - from.y - 0.5 * gravity * t * t) / t,
    };
}

/** 落点（从当前位置以当前速度抛出，回到 `floorY` 时的 x）。用来预览轨迹 */
export function landingX(body: BallisticState, floorY: number, gravity: number = DEFAULT_GRAVITY): number {
    const a = 0.5 * gravity;
    const b = body.vy;
    const c = body.y - floorY;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return body.x;
    const t = (-b + Math.sqrt(disc)) / (2 * a);
    return body.x + body.vx * t;
}

/**
 * 定加速度积分。重力恒定，所以按解析式推进（位移项带 ½gt²），
 * 与 `velocityToReach` 的可逆关系严格一致；掉帧时也不会像欧拉积分那样越跑越偏。
 */
export function stepBallistic(
    body: BallisticState,
    dtMs: number,
    gravity: number = DEFAULT_GRAVITY,
    maxStepMs = 100,
): void {
    let left = Math.max(0, dtMs);
    while (left > 1e-9) {
        const step = Math.min(left, maxStepMs);
        const dt = step / 1000;
        body.x += body.vx * dt;
        body.y += body.vy * dt + 0.5 * gravity * dt * dt;
        body.vy += gravity * dt;
        left -= step;
    }
}

/** 撞到某条轴上的平面后反弹：法向按恢复系数衰减，切向按摩擦衰减 */
export function bounceBody(
    body: BallisticState,
    axis: 'x' | 'y',
    restitution = 0.6,
    friction = 0.9,
): void {
    if (axis === 'y') {
        body.vy = -body.vy * restitution;
        body.vx *= friction;
    } else {
        body.vx = -body.vx * restitution;
        body.vy *= friction;
    }
}

/** 速度标量，用来判断「是不是已经停下」 */
export function speedOf(body: BallisticState): number {
    return Math.hypot(body.vx, body.vy);
}
