import { describe, expect, it } from 'vitest';
import { dashSegments } from '../src/debug-geometry.js';

describe('dashSegments', () => {
    it('长度为 0 或负数时不出段', () => {
        expect(dashSegments(0)).toEqual([]);
        expect(dashSegments(-10)).toEqual([]);
    });

    it('恰好整除一个 dash+gap 周期时，不留尾巴', () => {
        expect(dashSegments(12, 7, 5)).toEqual([{ start: 0, length: 7 }]);
        expect(dashSegments(24, 7, 5)).toEqual([
            { start: 0, length: 7 },
            { start: 12, length: 7 },
        ]);
    });

    it('最后一段被长度截断，不会画到线段外', () => {
        expect(dashSegments(13, 7, 5)).toEqual([
            { start: 0, length: 7 },
            { start: 12, length: 1 },
        ]);
        expect(dashSegments(30, 7, 5)).toEqual([
            { start: 0, length: 7 },
            { start: 12, length: 7 },
            { start: 24, length: 6 },
        ]);
    });

    it('段长永不超出剩余长度，起点单调递增', () => {
        const segments = dashSegments(101, 7, 5);
        let prev = -1;
        for (const seg of segments) {
            expect(seg.start).toBeGreaterThan(prev);
            expect(seg.length).toBeGreaterThan(0);
            expect(seg.start + seg.length).toBeLessThanOrEqual(101);
            prev = seg.start;
        }
    });

    it('gap 为 0 时连成实线（段首尾相接）', () => {
        const segments = dashSegments(15, 5, 0);
        expect(segments).toEqual([
            { start: 0, length: 5 },
            { start: 5, length: 5 },
            { start: 10, length: 5 },
        ]);
    });

    it('dash 或 gap 非法时返回空数组', () => {
        expect(dashSegments(20, 0, 5)).toEqual([]);
        expect(dashSegments(20, 7, -1)).toEqual([]);
    });
});
