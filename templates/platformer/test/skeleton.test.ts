import { describe, expect, it } from 'vitest';
import { computeFit } from '../src/skeleton.js';

/** 真实 Dragon 骨架的 aabb，骨骼单位 */
const bounds = { x: -234.4, y: -431.8, width: 693.3, height: 769.6 };

describe('computeFit', () => {
    it('缩放按目标高度算，XY 同比', () => {
        const fit = computeFit(bounds, 20, 36)!;
        expect(fit.scaleY).toBeCloseTo(36 / bounds.height);
        expect(fit.scaleX).toBeCloseTo(fit.scaleY);
    });

    it('脚底对齐：包围盒底边落在角色框底部', () => {
        const fit = computeFit(bounds, 20, 36)!;
        expect(fit.y + (bounds.y + bounds.height) * fit.scaleY).toBeCloseTo(36);
    });

    it('水平居中：包围盒中心落在角色框中心', () => {
        const fit = computeFit(bounds, 20, 36)!;
        const centerX = bounds.x + bounds.width / 2;
        expect(fit.x + centerX * fit.scaleX).toBeCloseTo(10);
    });

    it('flipX 只镜像 X，中心仍然在角色框中心', () => {
        const fit = computeFit(bounds, 20, 36, { flipX: true })!;
        expect(fit.scaleX).toBeLessThan(0);
        expect(fit.scaleY).toBeGreaterThan(0);
        expect(fit.x + (bounds.x + bounds.width / 2) * fit.scaleX).toBeCloseTo(10);
        expect(fit.y + (bounds.y + bounds.height) * fit.scaleY).toBeCloseTo(36);
    });

    it('heightRatio 同比放大', () => {
        const normal = computeFit(bounds, 20, 36)!;
        const taller = computeFit(bounds, 20, 36, { heightRatio: 1.5 })!;
        expect(taller.scaleY).toBeCloseTo(normal.scaleY * 1.5);
    });

    it('offset 直接叠加在结果上', () => {
        const normal = computeFit(bounds, 20, 36)!;
        const shifted = computeFit(bounds, 20, 36, { offsetX: 3, offsetY: -2 })!;
        expect(shifted.x).toBeCloseTo(normal.x + 3);
        expect(shifted.y).toBeCloseTo(normal.y - 2);
    });

    it('包围盒无效（还没布局）时返回 null，调用方保留估算值', () => {
        expect(computeFit({ x: 0, y: 0, width: 0, height: 0 }, 20, 36)).toBeNull();
    });
});
