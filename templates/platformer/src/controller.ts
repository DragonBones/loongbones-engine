import type { Solid } from './level.js';

/** 地形查询源：静态网格、移动平台叠加、将来接物理 queryBox 都实现这一个接口 */
export interface TerrainSource {
    queryBox(minX: number, minY: number, maxX: number, maxY: number): readonly Solid[];
}

export interface Body {
    /** 碰撞盒左上角 */
    x: number;
    y: number;
    w: number;
    h: number;
    vx: number;
    vy: number;
    onGround: boolean;
    /** 土狼时间剩余（毫秒） */
    coyoteMs: number;
    /** 跳跃缓冲剩余（毫秒） */
    jumpBufferMs: number;
    /** 这一帧踩在哪个实心矩形上（移动平台携带要用） */
    standingOn: Solid | null;
}

export interface ControllerInput {
    /** -1 / 0 / 1 */
    axisX: number;
    jumpPressed: boolean;
    jumpHeld: boolean;
}

export interface ControllerConfig {
    runSpeed: number;
    groundAccel: number;
    airAccel: number;
    groundFriction: number;
    gravity: number;
    maxFallSpeed: number;
    jumpSpeed: number;
    jumpHoldGravityScale: number;
    coyoteMs: number;
    jumpBufferMs: number;
    cornerCorrection: number;
    maxSubStep: number;
}

export interface StepEvents {
    jumped: boolean;
    landed: boolean;
    leftGround: boolean;
    hitWall: boolean;
    hitCeiling: boolean;
}

export function createBody(x: number, y: number, w: number, h: number): Body {
    return {
        x,
        y,
        w,
        h,
        vx: 0,
        vy: 0,
        onGround: false,
        coyoteMs: 0,
        jumpBufferMs: 0,
        standingOn: null,
    };
}

const EPS = 1e-9;

function overlaps(
    x: number,
    y: number,
    w: number,
    h: number,
    s: Solid,
): boolean {
    // 贴边不算重叠，否则角色会永远被地面"卡住"
    return x < s.x + s.w - EPS && x + w > s.x + EPS && y < s.y + s.h - EPS && y + h > s.y + EPS;
}

/**
 * 找一个阻挡矩形。
 *
 * @param movingDown 本次是不是向下移动；单向平台只在向下时生效
 * @param startBottom 本次垂直移动开始前的脚底 y；单向平台要求它不高过平台顶
 */
function findBlocking(
    terrain: TerrainSource,
    x: number,
    y: number,
    w: number,
    h: number,
    movingDown: boolean,
    startBottom: number,
): Solid | null {
    const candidates = terrain.queryBox(x, y, x + w, y + h);
    for (const s of candidates) {
        if (!overlaps(x, y, w, h, s)) continue;
        if (s.oneWay) {
            if (!movingDown) continue;
            if (startBottom > s.y + 0.6) continue;
        }
        return s;
    }
    return null;
}

/**
 * 推进一帧角色运动。纯函数式的固定步长积分，不依赖任何物理求解器：
 * 重力/加速度自己积分，位移按 `maxSubStep` 拆成子步，先水平后垂直地扫掠。
 *
 * 先 X 后 Y 是关键：斜着撞到角落时，水平先贴边停下、垂直再落下去，
 * 不会出现两个轴同时被挡、角色卡在角上的情况。
 */
export function stepBody(
    body: Body,
    input: ControllerInput,
    dtMs: number,
    terrain: TerrainSource,
    cfg: ControllerConfig,
): StepEvents {
    const events: StepEvents = {
        jumped: false,
        landed: false,
        leftGround: false,
        hitWall: false,
        hitCeiling: false,
    };

    const dt = dtMs / 1000;
    if (dt <= 0) return events;

    // 计时器先衰减，再吃这一帧的输入
    body.coyoteMs = Math.max(0, body.coyoteMs - dtMs);
    body.jumpBufferMs = Math.max(0, body.jumpBufferMs - dtMs);
    if (input.jumpPressed) body.jumpBufferMs = cfg.jumpBufferMs;

    const wasOnGround = body.onGround;

    // 水平：有方向键就加速，没方向键且在地面就摩擦停下；空中保留动量
    if (input.axisX !== 0) {
        const accel = body.onGround ? cfg.groundAccel : cfg.airAccel;
        body.vx += input.axisX * accel * dt;
        body.vx = Math.min(cfg.runSpeed, Math.max(-cfg.runSpeed, body.vx));
    }
    else if (body.onGround) {
        const drop = cfg.groundFriction * dt;
        if (Math.abs(body.vx) <= drop) body.vx = 0;
        else body.vx -= Math.sign(body.vx) * drop;
    }

    // 垂直：按住跳且在上升时用更小的重力（可变跳跃高度）
    const gravityScale =
        input.jumpHeld && body.vy < 0 ? cfg.jumpHoldGravityScale : 1;
    body.vy += cfg.gravity * gravityScale * dt;
    if (body.vy > cfg.maxFallSpeed) body.vy = cfg.maxFallSpeed;

    // 起跳：地面或土狼时间内，且缓冲里还有请求
    if (body.jumpBufferMs > 0 && (body.onGround || body.coyoteMs > 0)) {
        body.vy = -cfg.jumpSpeed;
        body.onGround = false;
        body.standingOn = null;
        body.coyoteMs = 0;
        body.jumpBufferMs = 0;
        events.jumped = true;
    }

    // 地面探测：站在地上时 vy 被清零，只有 1px 探测能知道脚下还有没有东西
    if (body.vy >= 0) {
        const probe = findBlocking(
            terrain,
            body.x,
            body.y + 1,
            body.w,
            body.h,
            true,
            body.y + body.h,
        );
        if (probe) {
            body.onGround = true;
            body.standingOn = probe;
        }
        else {
            body.onGround = false;
            body.standingOn = null;
        }
    }

    // 水平移动
    let remaining = body.vx * dt;
    while (Math.abs(remaining) > 1e-6) {
        const step = Math.sign(remaining) * Math.min(Math.abs(remaining), cfg.maxSubStep);
        const nx = body.x + step;
        const hit = findBlocking(terrain, nx, body.y, body.w, body.h, false, body.y + body.h);
        if (hit) {
            body.x = step > 0 ? hit.x - body.w : hit.x + hit.w;
            body.vx = 0;
            events.hitWall = true;
            break;
        }
        body.x = nx;
        remaining -= step;
    }

    // 垂直移动
    let fall = body.vy * dt;
    const startBottom = body.y + body.h;
    while (Math.abs(fall) > 1e-6) {
        const step = Math.sign(fall) * Math.min(Math.abs(fall), cfg.maxSubStep);
        const ny = body.y + step;
        const hit = findBlocking(
            terrain,
            body.x,
            ny,
            body.w,
            body.h,
            step > 0,
            startBottom,
        );

        if (hit) {
            if (step > 0) {
                body.y = hit.y - body.h;
                body.vy = 0;
                body.onGround = true;
                body.standingOn = hit;
                if (!wasOnGround) events.landed = true;
            }
            else {
                // 顶角修正：头顶擦到砖角时，左右各挪几像素再试，能过去就继续上升
                let shifted = false;
                for (let k = 1; k <= cfg.cornerCorrection && !shifted; k += 1) {
                    for (const dir of [1, -1]) {
                        const tx = body.x + dir * k;
                        if (!findBlocking(terrain, tx, ny, body.w, body.h, false, startBottom)) {
                            body.x = tx;
                            body.y = ny;
                            shifted = true;
                            break;
                        }
                    }
                }
                if (shifted) {
                    fall -= step;
                    continue;
                }
                body.y = hit.y + hit.h;
                body.vy = 0;
                events.hitCeiling = true;
            }
            break;
        }

        body.y = ny;
        fall -= step;
    }

    // 离地后把土狼时间重新充满，等它自然衰减
    if (!body.onGround && wasOnGround) events.leftGround = true;
    if (body.onGround) body.coyoteMs = cfg.coyoteMs;

    return events;
}
