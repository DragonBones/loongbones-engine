import { Container } from 'pixi.js';
import type {
    CameraApi,
    CameraBounds,
    CameraEaseOptions,
    CameraFollowOptions,
    CameraTarget,
} from '@loongbones-engine/contracts';

export interface CameraOptions {
    designWidth: number;
    designHeight: number;
}

export interface CameraHandle extends CameraApi {
    /** 每渲染帧推进缓动；渲染器内部已接 ticker，插件不用管 */
    update(dtMs: number): void;
    /**
     * 世界位移的量化步长（设计像素），= 一个物理像素折算回设计空间的距离。
     * 渲染器在 layout 后按 `1 / (rootScale × resolution)` 设置；0 = 不量化。
     * 相机跟随让整块世界平移时，亚像素位移会让每一帧落在不同的采样相位上，
     * 60fps 下看起来就是「边缘发虚 / 双重轮廓」。量化到物理像素后相位恒定，边缘就稳了。
     */
    setPixelStep(step: number): void;
    readonly container: Container;
}

/**
 * 相机：以「视口中心对应的世界点」表示位置。
 *
 * 变换落在 pivot/position/scale/rotation 上：pivot = (x, y)，position = 视口中心，
 * 于是默认 x=设计宽/2、y=设计高/2、zoom=1 时与"没有相机"完全等价——老的游戏一行都不用改。
 */
export function createCamera(container: Container, options: CameraOptions): CameraHandle {
    const W = options.designWidth;
    const H = options.designHeight;

    let x = W / 2;
    let y = H / 2;
    let zoom = 1;
    let rotation = 0;

    // 缓动目标（null = 无目标，立即值即真实值）
    let targetX: number | null = null;
    let targetY: number | null = null;
    let targetZoom: number | null = null;
    let targetRotation: number | null = null;
    let ease = 0.1;

    let followTarget: CameraTarget | null = null;
    let followLookAhead = 0;
    let followDeadzoneX = 0;
    let followDeadzoneY = 0;
    let followPrev: { x: number; y: number } | null = null;

    let bounds: CameraBounds | null = null;

    let shakeAmp = 0;
    let shakeLeft = 0;
    let shakeDur = 1;
    let shakeX = 0;
    let shakeY = 0;
    /** 叠加式震屏强度（0..maxShake），按秒衰减；kick 走这一路 */
    let shakePower = 0;
    let shakeDecayPerSec = 9;
    const MAX_SHAKE = 1.5;
    /** 世界位移的量化步长（设计像素）；0 = 不量化 */
    let pixelStep = 0;
    /** kick 的抖动幅度（设计像素） */
    let kickAmpX = 8;
    let kickAmpY = 6;

    const applyTransform = (): void => {
        container.pivot.set(x, y);
        // 位移量化到物理像素（pixelStep>0 时）：相位恒定 → 跟随过程中边缘不再抖/发虚。
        // 只量化 position，不动 pivot：pivot 是「镜头对准的世界点」，量化它等于把内容挪动。
        const px = pixelStep > 0 ? Math.round((W / 2 + shakeX) / pixelStep) * pixelStep : W / 2 + shakeX;
        const py = pixelStep > 0 ? Math.round((H / 2 + shakeY) / pixelStep) * pixelStep : H / 2 + shakeY;
        container.position.set(px, py);
        container.scale.set(zoom);
        container.rotation = rotation;
    };

    const clampToBounds = (): void => {
        if (!bounds) return;
        // 旋转后的可见半宽/半高（保守取旋转矩形的外接盒）
        const cos = Math.abs(Math.cos(rotation));
        const sin = Math.abs(Math.sin(rotation));
        const halfW = (W / 2 * cos + H / 2 * sin) / zoom;
        const halfH = (W / 2 * sin + H / 2 * cos) / zoom;

        if (bounds.w <= halfW * 2) x = bounds.x + bounds.w / 2;
        else x = Math.min(bounds.x + bounds.w - halfW, Math.max(bounds.x + halfW, x));

        if (bounds.h <= halfH * 2) y = bounds.y + bounds.h / 2;
        else y = Math.min(bounds.y + bounds.h - halfH, Math.max(bounds.y + halfH, y));
    };

    const stepEase = (dtMs: number): void => {
        const k = ease >= 1 ? 1 : 1 - Math.pow(1 - ease, Math.max(1e-3, dtMs) / (1000 / 60));
        if (followTarget) {
            let tx = followTarget.x;
            let ty = followTarget.y;
            if (followLookAhead > 0 && followPrev) {
                // 前瞻必须有上限：按每帧位移×8 估算速度方向，但结果钳在 ±lookAhead 内。
                // 早先直接写成 delta × lookAhead × 6，角色一跑快（1500px/s）目标就跑到几千像素外，
                // 相机被甩开、角色出画——前瞻本该是"提前一点看向前方"，不是"追着速度放大"。
                const leadX = (tx - followPrev.x) * 8;
                const leadY = (ty - followPrev.y) * 8;
                tx += Math.max(-followLookAhead, Math.min(followLookAhead, leadX));
                ty += Math.max(-followLookAhead, Math.min(followLookAhead, leadY));
            }
            followPrev = { x: followTarget.x, y: followTarget.y };
            // 死区：目标离中心不到 deadzone 就让目标贴在当前中心上，相机完全不动。
            // 平台跳跃靠这个避免"走一步镜头抖一下"，同时保留边缘跟随的手感。
            if (followDeadzoneX > 0) {
                const dx = tx - x;
                tx = Math.abs(dx) <= followDeadzoneX ? x : tx - Math.sign(dx) * followDeadzoneX;
            }
            if (followDeadzoneY > 0) {
                const dy = ty - y;
                ty = Math.abs(dy) <= followDeadzoneY ? y : ty - Math.sign(dy) * followDeadzoneY;
            }
            targetX = tx;
            targetY = ty;
        }
        if (targetX !== null) x += (targetX - x) * k;
        if (targetY !== null) y += (targetY - y) * k;
        if (targetZoom !== null) zoom += (targetZoom - zoom) * k;
        if (targetRotation !== null) rotation += (targetRotation - rotation) * k;
    };

    const advanceShake = (dtMs: number): void => {
        if (shakePower > 0) {
            shakePower = Math.max(0, shakePower - (dtMs / 1000) * shakeDecayPerSec);
            if (shakePower < 0.01) shakePower = 0;
        }
        if (shakeLeft > 0) shakeLeft = Math.max(0, shakeLeft - dtMs);
        if (shakePower <= 0 && shakeLeft <= 0) {
            shakeX = 0;
            shakeY = 0;
            return;
        }
        // 两路叠在一起：`shake()` 是定时一次（平方衰减），`kick()` 是可叠加强度。
        // 都用确定性正弦噪声而不是 Math.random：回放要能逐帧对齐。
        const phase = (shakeDur - shakeLeft) / 60;
        const timed = shakeDur > 0 ? shakeAmp * (shakeLeft / shakeDur) ** 2 : 0;
        shakeX = Math.sin(phase * 37.7) * timed + Math.sin(phase * 41.3) * shakePower * kickAmpX;
        shakeY = Math.cos(phase * 53.3) * timed + Math.cos(phase * 47.9) * shakePower * kickAmpY;
    };

    const camera: CameraHandle = {
        get x() {
            return x;
        },
        get y() {
            return y;
        },
        get zoom() {
            return zoom;
        },
        get rotation() {
            return rotation;
        },
        container,

        set(nx: number, ny: number, nzoom?: number, nrot?: number): void {
            x = nx;
            y = ny;
            if (nzoom !== undefined) zoom = nzoom;
            if (nrot !== undefined) rotation = nrot;
            targetX = null;
            targetY = null;
            targetZoom = null;
            targetRotation = null;
            clampToBounds();
            applyTransform();
        },

        moveTo(nx: number, ny: number, opts?: CameraEaseOptions): void {
            targetX = nx;
            targetY = ny;
            ease = opts?.ease ?? ease;
            if (ease >= 1) {
                x = nx;
                y = ny;
                targetX = null;
                targetY = null;
                clampToBounds();
                applyTransform();
            }
        },

        zoomTo(nzoom: number, opts?: CameraEaseOptions): void {
            targetZoom = nzoom;
            ease = opts?.ease ?? ease;
            if (ease >= 1) {
                zoom = nzoom;
                targetZoom = null;
                clampToBounds();
                applyTransform();
            }
        },

        rotateTo(radians: number, opts?: CameraEaseOptions): void {
            targetRotation = radians;
            ease = opts?.ease ?? ease;
            if (ease >= 1) {
                rotation = radians;
                targetRotation = null;
                clampToBounds();
                applyTransform();
            }
        },

        follow(target: CameraTarget | null, opts?: CameraFollowOptions): void {
            followTarget = target;
            followPrev = target ? { x: target.x, y: target.y } : null;
            followLookAhead = opts?.lookAhead ?? 0;
            followDeadzoneX = opts?.deadzone?.x ?? 0;
            followDeadzoneY = opts?.deadzone?.y ?? 0;
            ease = opts?.ease ?? ease;
            if (!target) {
                targetX = null;
                targetY = null;
            }
        },

        bounds(rect: CameraBounds | null): void {
            bounds = rect;
            clampToBounds();
            applyTransform();
        },

        shake(intensity: number, durationMs: number): void {
            shakeAmp = intensity;
            shakeDur = Math.max(1, durationMs);
            shakeLeft = shakeDur;
        },

        kick(strength: number): void {
            shakePower = Math.min(MAX_SHAKE, shakePower + Math.max(0, strength));
        },

        reset(): void {
            shakePower = 0;
            shakeLeft = 0;
            shakeX = 0;
            shakeY = 0;
        },

        toWorld(px: number, py: number): { x: number; y: number } {
            const dx = (px - (W / 2 + shakeX)) / zoom;
            const dy = (py - (H / 2 + shakeY)) / zoom;
            const c = Math.cos(-rotation);
            const s = Math.sin(-rotation);
            return { x: x + dx * c - dy * s, y: y + dx * s + dy * c };
        },

        setPixelStep(step: number): void {
            pixelStep = step > 0 && Number.isFinite(step) ? step : 0;
            applyTransform();
        },

        update(dtMs: number): void {
            stepEase(dtMs);
            clampToBounds();
            advanceShake(dtMs);
            applyTransform();
        },
    };

    applyTransform();
    return camera;
}
