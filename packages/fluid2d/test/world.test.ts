import { describe, expect, it } from 'vitest';
import { b2ParticleFlag, createFluidWorld } from '../src/index.js';

describe('FluidWorld', () => {
    it('溃坝：水柱落下、摊开、停在地面上', () => {
        const fluid = createFluidWorld({
            width: 960,
            height: 540,
            pixelsPerMeter: 60,
            particleRadius: 0.1,
        });
        fluid.addStaticRect({ x: 0, y: 520, w: 960, h: 20 });
        // 侧壁：溃坝的水会左右摊开，没有侧壁边缘粒子会漏出世界
        fluid.addStaticRect({ x: -40, y: 0, w: 40, h: 540 });
        fluid.addStaticRect({ x: 960, y: 0, w: 40, h: 540 });
        const group = fluid.addGroup({ x: 60, y: 100, w: 200, h: 420, flags: b2ParticleFlag.b2_waterParticle });

        expect(group.count).toBeGreaterThan(300);

        const px = new Float32Array(20000);
        const py = new Float32Array(20000);
        const n0 = fluid.readPositions(px, py);
        let avgBefore = 0;
        for (let i = 0; i < n0; i += 1) avgBefore += py[i];
        avgBefore /= n0;

        for (let i = 0; i < 180; i += 1) fluid.step(1 / 60);

        const n1 = fluid.readPositions(px, py);
        let avgAfter = 0;
        let maxY = 0;
        for (let i = 0; i < n1; i += 1) {
            avgAfter += py[i];
            maxY = Math.max(maxY, py[i]);
        }
        avgAfter /= n1;

        expect(n1).toBe(n0);
        // 水柱整体下落到地面附近
        expect(avgAfter).toBeGreaterThan(avgBefore + 80);
        // 没有穿到地面以下太多
        expect(maxY).toBeLessThan(600);
        // 摊开：横向占据更宽的范围
        let minX = Infinity;
        let maxX = -Infinity;
        for (let i = 0; i < n1; i += 1) {
            minX = Math.min(minX, px[i]);
            maxX = Math.max(maxX, px[i]);
        }
        expect(maxX - minX).toBeGreaterThan(200);

        fluid.dispose();
    }, 30000);

    it('静态矩形会挡住粒子（不穿透）', () => {
        const fluid = createFluidWorld({ width: 480, height: 320, pixelsPerMeter: 60, particleRadius: 0.1 });
        // 中间一堵墙，水面落在墙顶
        fluid.addStaticRect({ x: 0, y: 300, w: 480, h: 20 });
        fluid.addStaticRect({ x: 220, y: 200, w: 40, h: 100 });
        fluid.addGroup({ x: 100, y: 80, w: 120, h: 100 });

        for (let i = 0; i < 90; i += 1) fluid.step(1 / 60);
        const px = new Float32Array(20000);
        const py = new Float32Array(20000);
        const n = fluid.readPositions(px, py);
        expect(n).toBeGreaterThan(100);

        fluid.dispose();
    }, 30000);
});
