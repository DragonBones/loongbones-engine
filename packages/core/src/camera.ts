/**
 * 2D 跟随相机：死区 + 插值 + 边界钳制 + 震屏。
 *
 * 纯数算，不依赖渲染器：需要的是「相机在世界里的左上角坐标」和「这一帧给
 * 世界层用的偏移」。渲染器负责把 offset 应用上去，模板负责每步 follow。
 *
 * 为什么放 `core` 而不是各模板：平台跳跃、俯视角、推箱子这类玩法都要同一套
 * 手感，散在模板里改三遍就会漂。
 */

export interface CameraBounds {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface CameraOptions {
    /** 视口宽（设计分辨率下的像素） */
    viewW: number;
    /** 视口高 */
    viewH: number;
    /** 世界可活动范围，相机不会移出这个矩形 */
    bounds: CameraBounds;
    /** 跟随插值系数，0..1，按固定逻辑步归一；1 为立即贴上 */
    lerp?: number;
    /** 水平死区半径：目标在中线左右这个距离内移动，相机不动 */
    deadzoneX?: number;
    /** 垂直死区半径 */
    deadzoneY?: number;
    /** 震屏最大水平位移（像素） */
    shakeAmpX?: number;
    /** 震屏最大垂直位移 */
    shakeAmpY?: number;
    /** 震屏每秒衰减比例 */
    shakeDecayPerSec?: number;
    /** 震屏强度上限 */
    maxShake?: number;
    /** 震屏随机源，测试可注入（-0.5..0.5 之外的值会被照用） */
    random?: () => number;
}

export interface Camera2D {
    /** 相机左上角 x（世界坐标，不含震屏） */
    readonly x: number;
    /** 相机左上角 y（世界坐标，不含震屏） */
    readonly y: number;
    /** 当前震屏强度，0 表示静止 */
    readonly shakeAmount: number;
    /** 跟随一个世界坐标目标（一般是玩家中心） */
    follow(targetX: number, targetY: number): void;
    /** 直接定位到目标，不插值；用于出生、重开、切场景 */
    snapTo(targetX: number, targetY: number): void;
    /** 叠加震屏强度，超过 maxShake 会被截断 */
    kick(amount: number): void;
    /** 每逻辑步调用，衰减震屏 */
    update(dtMs: number): void;
    /** 给世界层用的偏移（已含震屏并取整，避免子像素抖动） */
    offset(): { x: number; y: number };
    /** 当前死区在世界坐标下的矩形，调试绘制用 */
    deadzone(): { x: number; y: number; w: number; h: number };
    /** 换关卡或窗口尺寸变化时更新 */
    setBounds(bounds: CameraBounds): void;
    setViewport(viewW: number, viewH: number): void;
    /** 清掉震屏状态（重开时用） */
    reset(): void;
}

function clampAxis(value: number, min: number, max: number): number {
    if (max < min) return min;
    if (value < min) return min;
    if (value > max) return max;
    return value;
}

export function createCamera2D(options: CameraOptions): Camera2D {
    let viewW = options.viewW;
    let viewH = options.viewH;
    let bounds: CameraBounds = { ...options.bounds };
    const lerp = options.lerp ?? 0.1;
    const deadzoneX = options.deadzoneX ?? 0;
    const deadzoneY = options.deadzoneY ?? 0;
    const shakeAmpX = options.shakeAmpX ?? 8;
    const shakeAmpY = options.shakeAmpY ?? 6;
    const shakeDecayPerSec = options.shakeDecayPerSec ?? 9;
    const maxShake = options.maxShake ?? 1.5;
    const random = options.random ?? Math.random;

    let x = 0;
    let y = 0;
    let shake = 0;

    const maxX = (): number => Math.max(bounds.x, bounds.x + bounds.w - viewW);
    const maxY = (): number => Math.max(bounds.y, bounds.y + bounds.h - viewH);

    /** 单轴跟随：目标偏离超过死区时，把相机中心拉到死区边缘 */
    const followAxis = (
        current: number, view: number, target: number, deadzone: number, min: number, max: number,
    ): number => {
        const center = current + view / 2;
        const delta = target - center;
        let wanted = center;
        if (Math.abs(delta) > deadzone) wanted = target - Math.sign(delta) * deadzone;
        const goal = clampAxis(wanted - view / 2, min, max);
        return current + (goal - current) * lerp;
    };

    return {
        get x() {
            return x;
        },
        get y() {
            return y;
        },
        get shakeAmount() {
            return shake;
        },
        follow(targetX, targetY) {
            x = followAxis(x, viewW, targetX, deadzoneX, bounds.x, maxX());
            y = followAxis(y, viewH, targetY, deadzoneY, bounds.y, maxY());
        },
        snapTo(targetX, targetY) {
            x = clampAxis(targetX - viewW / 2, bounds.x, maxX());
            y = clampAxis(targetY - viewH / 2, bounds.y, maxY());
        },
        kick(amount) {
            if (!(amount > 0)) return;
            shake = Math.min(maxShake, shake + amount);
        },
        update(dtMs) {
            if (shake <= 0) return;
            shake *= 1 - Math.min(1, (dtMs / 1000) * shakeDecayPerSec);
            if (shake < 0.02) shake = 0;
        },
        offset() {
            const jitterX = shake > 0 ? (random() - 0.5) * shakeAmpX * shake : 0;
            const jitterY = shake > 0 ? (random() - 0.5) * shakeAmpY * shake : 0;
            return { x: Math.round(x + jitterX), y: Math.round(y + jitterY) };
        },
        deadzone() {
            return {
                x: x + viewW / 2 - deadzoneX,
                y: y + viewH / 2 - deadzoneY,
                w: deadzoneX * 2,
                h: deadzoneY * 2,
            };
        },
        setBounds(next) {
            bounds = { ...next };
            x = clampAxis(x, bounds.x, maxX());
            y = clampAxis(y, bounds.y, maxY());
        },
        setViewport(nextW, nextH) {
            viewW = nextW;
            viewH = nextH;
            x = clampAxis(x, bounds.x, maxX());
            y = clampAxis(y, bounds.y, maxY());
        },
        reset() {
            shake = 0;
        },
    };
}
