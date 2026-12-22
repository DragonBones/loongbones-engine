import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { createCamera } from '../src/camera.js';

const W = 640;
const H = 360;

function cam() {
    return createCamera(new Container(), { designWidth: W, designHeight: H });
}

describe('render.camera', () => {
    it('默认与"没有相机"等价：中心正是设计视口中心', () => {
        const camera = cam();
        expect(camera.x).toBe(W / 2);
        expect(camera.y).toBe(H / 2);
        expect(camera.zoom).toBe(1);
        expect(camera.rotation).toBe(0);
    });

    it('set 立即到位，缓动目标被清掉', () => {
        const camera = cam();
        camera.moveTo(500, 200, { ease: 0.1 });
        camera.update(16);
        camera.set(300, 300);
        camera.update(16);
        expect(camera.x).toBe(300);
        expect(camera.y).toBe(300);
    });

    it('目标在死区内时相机不动', () => {
        const camera = cam();
        camera.set(500, 200);
        camera.follow({ x: 500 + 30, y: 200 + 10 }, { ease: 0.2, deadzone: { x: 40, y: 24 } });
        for (let i = 0; i < 30; i += 1) camera.update(16);
        expect(camera.x).toBeCloseTo(500, 5);
        expect(camera.y).toBeCloseTo(200, 5);
    });

    it('目标出死区后按 ease 逼近，最终停在死区边缘', () => {
        const camera = cam();
        camera.set(500, 200);
        // 目标 580，死区 40 → 相机应停在 540
        for (let i = 0; i < 400; i += 1) {
            camera.follow({ x: 580, y: 200 }, { ease: 0.2, deadzone: { x: 40, y: 0 } });
            camera.update(16);
        }
        expect(camera.x).toBeCloseTo(540, 3);
    });

    it('前瞻被钳在 lookAhead 内，跑多快都不会把角色甩出画', () => {
        const camera = cam();
        camera.set(500, 200);
        let x = 500;
        for (let i = 0; i < 120; i += 1) {
            x += 25; // 1500px/s
            camera.follow({ x, y: 200 }, { ease: 0.5, lookAhead: 60 });
            camera.update(16);
            expect(Math.abs(camera.x - x)).toBeLessThan(120);
        }
    });

    it('kick 叠加有上限，按秒衰减到 0，并可 reset', () => {
        const camera = cam();
        camera.kick(1);
        camera.update(0);
        camera.kick(1);
        camera.update(0);
        // 两次各 +1，封顶 1.5
        expect(Math.abs(camera.container.position.x - W / 2)).toBeLessThanOrEqual(1.5 * 8 + 1e-6);

        camera.update(2000);
        expect(camera.container.position.x).toBeCloseTo(W / 2, 5);
        expect(camera.container.position.y).toBeCloseTo(H / 2, 5);

        camera.kick(1);
        camera.reset();
        camera.update(0);
        expect(camera.container.position.x).toBeCloseTo(W / 2, 5);
    });

    it('setPixelStep 把世界位移量化到物理像素，不再停在亚像素上', () => {
        const camera = cam();
        camera.setPixelStep(0.5);
        camera.set(500.33, 200.27);
        expect(camera.container.position.x % 0.5).toBeCloseTo(0, 6);
        expect(camera.container.position.y % 0.5).toBeCloseTo(0, 6);
        // 量化只作用于显示位移：镜头对准的世界点（pivot）保持精确值
        expect(camera.container.pivot.x).toBeCloseTo(500.33, 6);
        expect(camera.container.pivot.y).toBeCloseTo(200.27, 6);

        camera.setPixelStep(0);
        camera.set(500.33, 200.27);
        expect(camera.container.position.x).toBeCloseTo(W / 2, 6);
        expect(camera.container.pivot.x).toBeCloseTo(500.33, 6);
    });

    it('toWorld 与 applyTransform 互为逆运算', () => {
        const camera = cam();
        camera.set(800, 500, 2, 0.3);
        const world = camera.toWorld(100, 80);
        // 世界点 → 屏幕点：先把 pivot 平移掉，再缩放旋转
        const dx = (world.x - 800) * 2;
        const dy = (world.y - 500) * 2;
        const c = Math.cos(0.3);
        const s = Math.sin(0.3);
        expect(W / 2 + dx * c - dy * s).toBeCloseTo(100, 5);
        expect(H / 2 + dx * s + dy * c).toBeCloseTo(80, 5);
    });
});
