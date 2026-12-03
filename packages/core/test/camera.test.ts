import { describe, expect, it } from 'vitest';
import { createCamera2D } from '../src/camera.js';

const bounds = { x: 0, y: 0, w: 1800, h: 720 };

function cam() {
    return createCamera2D({
        viewW: 640,
        viewH: 360,
        bounds,
        lerp: 0.2,
        deadzoneX: 40,
        deadzoneY: 24,
        random: () => 0.5,
    });
}

describe('createCamera2D', () => {
    it('目标在死区内移动时相机不动', () => {
        const camera = cam();
        camera.snapTo(320, 180);
        expect(camera.x).toBe(0);
        expect(camera.y).toBe(0);

        // 中心 320，目标移到 340：仍在 ±40 死区内
        camera.follow(340, 180);
        expect(camera.x).toBe(0);
        expect(camera.y).toBe(0);
    });

    it('目标出死区后按 lerp 逼近，最终贴到死区边缘', () => {
        const camera = cam();
        camera.snapTo(320, 180);

        camera.follow(380, 180);
        // 目标 380，中心 320，超出 60 → 希望中心到 340，即 x=20，再按 0.2 插值
        expect(camera.x).toBeCloseTo(4, 5);

        for (let i = 0; i < 200; i += 1) camera.follow(380, 180);
        expect(camera.x).toBeCloseTo(20, 3);
    });

    it('相机不会移出关卡边界', () => {
        const camera = cam();
        camera.snapTo(320, 180);

        for (let i = 0; i < 200; i += 1) camera.follow(-500, -500);
        expect(camera.x).toBe(0);
        expect(camera.y).toBe(0);

        for (let i = 0; i < 200; i += 1) camera.follow(5000, 5000);
        expect(camera.x).toBeCloseTo(bounds.w - 640, 3);
        expect(camera.y).toBeCloseTo(bounds.h - 360, 3);
    });

    it('snapTo 直接定位，不经过插值', () => {
        const camera = cam();
        camera.snapTo(1000, 400);
        expect(camera.x).toBe(680);
        expect(camera.y).toBe(220);
        // 越界会被钳制
        camera.snapTo(0, 0);
        expect(camera.x).toBe(0);
        expect(camera.y).toBe(0);
    });

    it('震屏叠加有上限，随时间衰减到 0', () => {
        const camera = cam();
        camera.kick(1);
        expect(camera.shakeAmount).toBeCloseTo(1, 5);
        camera.kick(1);
        expect(camera.shakeAmount).toBeCloseTo(1.5, 5);

        camera.update(100);
        expect(camera.shakeAmount).toBeCloseTo(1.5 * (1 - 0.9), 5);
        camera.update(1000);
        expect(camera.shakeAmount).toBe(0);
    });

    it('offset 在无震屏时等于取整后的相机坐标', () => {
        const camera = cam();
        camera.snapTo(1000, 400);
        expect(camera.offset()).toEqual({ x: 680, y: 220 });
    });

    it('deadzone 返回当前相机中心附近的矩形', () => {
        const camera = cam();
        camera.snapTo(1000, 400);
        expect(camera.deadzone()).toEqual({ x: 1000 - 40, y: 400 - 24, w: 80, h: 48 });
    });

    it('换边界或视口后把相机钳回合法范围', () => {
        const camera = cam();
        camera.snapTo(1500, 500);
        expect(camera.x).toBe(1160);

        camera.setViewport(1000, 500);
        expect(camera.x).toBe(800);
        expect(camera.y).toBe(220);

        camera.setBounds({ x: 0, y: 0, w: 800, h: 400 });
        expect(camera.x).toBe(0);
        expect(camera.y).toBe(0);
    });
});
