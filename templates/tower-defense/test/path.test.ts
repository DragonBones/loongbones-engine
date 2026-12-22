import { describe, expect, it } from 'vitest';
import type { PathData } from '../src/level.js';
import { PathWalker, samplePath } from '../src/systems/path.js';

function makePath(pointCount: number, step = 10): PathData {
    const points = Array.from({ length: pointCount }, (_, i) => ({ x: i * step, y: 0 }));
    return {
        points,
        activeFrom: 10,
        hideAtRemain: 11,
        leakAtRemain: 7,
    };
}

describe('PathWalker', () => {
    it('到点容差按「每帧位移 + 0.1」推导（原作 nodeMarginError）', () => {
        const w = new PathWalker({ path: makePath(20), speed: 36 });
        expect(w.tolerance).toBeCloseTo(1.3, 5);
    });

    it('单帧位移跨过多个节点时循环推进', () => {
        const path: PathData = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
                { x: 2, y: 0 },
                { x: 3, y: 0 },
            ],
            activeFrom: 0,
            hideAtRemain: 0,
            leakAtRemain: 0,
        };
        const w = new PathWalker({ path, speed: 300, tolerance: 0.01 });
        // 100ms、300px/s = 30px，远大于 3px 的总长
        const { advanced } = w.update(100);
        expect(advanced).toBe(true);
        expect(w.index).toBe(3);
        expect(w.x).toBeCloseTo(3, 5);
    });

    it('入口缓冲段不可被选中，过了 activeFrom 才激活', () => {
        const path = makePath(30);
        const w = new PathWalker({ path, speed: 300, tolerance: 0.01 });
        expect(w.active).toBe(false);
        // 走到第 10 个节点之后
        for (let i = 0; i < 20 && w.index < 12; i += 1) w.update(100);
        expect(w.index).toBeGreaterThanOrEqual(12);
        expect(w.active).toBe(true);
    });

    it('剩余点数进入 hideAtRemain 后不再可被选中', () => {
        const path = makePath(30);
        const w = new PathWalker({ path, speed: 300, tolerance: 0.01, startIndex: 20 });
        expect(w.active).toBe(false); // remain = 10 ≤ 11
    });

    it('剩到 leakAtRemain 就判定漏怪', () => {
        const path = makePath(30);
        const w = new PathWalker({ path, speed: 300, tolerance: 0.01, startIndex: 22 });
        expect(w.remain).toBe(8);
        expect(w.done).toBe(false);
        w.update(200);
        expect(w.remain).toBeLessThanOrEqual(7);
        expect(w.done).toBe(true);
    });

    it('隧道段隐藏并按 speedScale 加速，出隧道恢复', () => {
        const path: PathData = {
            ...makePath(20),
            segments: [{ kind: 'tunnel', from: 5, to: 9, speedScale: 2 }],
        };
        const w = new PathWalker({ path, speed: 30, startIndex: 5 });
        expect(w.hidden).toBe(true);
        expect(w.speedScale).toBe(2);
        // 加速时容差也跟着放大：30px/s = 1px/帧，隧道 2× → 2px/帧 + 0.1
        expect(w.tolerance).toBeCloseTo(2.1, 5);
        w.index = 10;
        expect(w.hidden).toBe(false);
        expect(w.speedScale).toBe(1);
    });

    it('progress 单调不减，到终点为 1', () => {
        const w = new PathWalker({ path: makePath(20), speed: 200, tolerance: 0.01 });
        let last = -1;
        for (let i = 0; i < 40; i += 1) {
            w.update(100);
            expect(w.progress).toBeGreaterThanOrEqual(last);
            last = w.progress;
        }
        expect(w.index).toBe(19);
        expect(w.progress).toBeCloseTo(1, 5);
    });

    it('snapToTrack 把偏轨的位置吸回折线', () => {
        const w = new PathWalker({ path: makePath(20), speed: 30, startIndex: 4 });
        w.x = 45;
        w.y = 7;
        w.snapToTrack();
        expect(w.y).toBeCloseTo(0, 5);
        expect(w.x).toBeCloseTo(45, 5);
        expect(w.index).toBe(4);
    });
});

describe('samplePath', () => {
    it('按长度比例取点', () => {
        const path = makePath(11, 10); // 0..100
        expect(samplePath(path, 0)).toEqual({ x: 0, y: 0 });
        expect(samplePath(path, 0.5).x).toBeCloseTo(50, 5);
        expect(samplePath(path, 1).x).toBeCloseTo(100, 5);
    });
});
