import { describe, expect, it } from 'vitest';
import {
    bounceBody,
    landingX,
    launchVelocity,
    speedOf,
    stepBallistic,
    velocityToReach,
    type BallisticState,
} from '../src/index.js';

const body = (x: number, y: number, vx = 0, vy = 0): BallisticState => ({ x, y, vx, vy });

/** 按 16ms 一帧推进，最后一帧走剩余时间（别让累积误差把断言带偏） */
const advance = (b: BallisticState, ms: number): void => {
    let left = ms;
    while (left > 1e-9) {
        const step = Math.min(16, left);
        stepBallistic(b, step);
        left -= step;
    }
};

describe('launchVelocity', () => {
    it('30° 抛出：水平分量由余弦给出，竖直分量为负（屏幕 y 向下）', () => {
        const v = launchVelocity(100, 30);
        expect(v.x).toBeCloseTo(86.6, 1);
        expect(v.y).toBeCloseTo(-50, 1);
    });

    it('facing=-1 只翻转水平方向', () => {
        const right = launchVelocity(200, 45, 1);
        const left = launchVelocity(200, 45, -1);
        expect(left.x).toBeCloseTo(-right.x, 5);
        expect(left.y).toBeCloseTo(right.y, 5);
    });

    it('0° 是纯水平，90° 是纯竖直向上', () => {
        expect(launchVelocity(120, 0)).toEqual({ x: 120, y: -0 });
        const up = launchVelocity(120, 90);
        expect(up.x).toBeCloseTo(0, 5);
        expect(up.y).toBeCloseTo(-120, 5);
    });
});

describe('velocityToReach', () => {
    it('积分到指定时间后正好落在目标点上', () => {
        const from = { x: 100, y: 400 };
        const to = { x: 620, y: 460 };
        const v = velocityToReach(from, to, 1000);
        const b = body(from.x, from.y, v.x, v.y);
        advance(b, 1000);
        expect(b.x).toBeCloseTo(to.x, 1);
        expect(b.y).toBeCloseTo(to.y, 1);
    });

    it('16ms 帧步进与解析解差在一像素内', () => {
        const from = { x: 0, y: 300 };
        const to = { x: 400, y: 300 };
        const v = velocityToReach(from, to, 1000);
        const b = body(from.x, from.y, v.x, v.y);
        advance(b, 1000);
        expect(Math.abs(b.x - to.x)).toBeLessThan(1);
        expect(Math.abs(b.y - to.y)).toBeLessThan(1);
    });

    it('timeMs 非正数直接报错（免得算出 Infinity 速度）', () => {
        expect(() => velocityToReach({ x: 0, y: 0 }, { x: 1, y: 1 }, 0)).toThrow(RangeError);
        expect(() => velocityToReach({ x: 0, y: 0 }, { x: 1, y: 1 }, -100)).toThrow(RangeError);
    });
});

describe('stepBallistic', () => {
    it('自由落体：1 秒落 h = ½gt²', () => {
        const b = body(0, 0);
        advance(b, 1000);
        expect(b.y).toBeCloseTo(500, 1);
        expect(b.vy).toBeCloseTo(1000, 1);
    });

    it('大 dt 也只按恒定重力累加，得到解析解', () => {
        const b = body(0, 0, 0, 800);
        stepBallistic(b, 200, 1000); // 一步 200ms：800×0.2 + ½×1000×0.2² = 180
        expect(b.y).toBeCloseTo(180, 5);
        expect(b.vy).toBeCloseTo(1000, 5);
    });

    it('零/负 dt 不动', () => {
        const b = body(10, 20, 30, -40);
        stepBallistic(b, 0);
        stepBallistic(b, -16);
        expect(b).toMatchObject({ x: 10, y: 20, vx: 30, vy: -40 });
    });
});

describe('bounceBody', () => {
    it('落地反弹：vy 反向并按恢复系数衰减，vx 按摩擦衰减', () => {
        const b = body(0, 0, 200, 500);
        bounceBody(b, 'y', 0.5, 0.8);
        expect(b.vy).toBeCloseTo(-250, 5);
        expect(b.vx).toBeCloseTo(160, 5);
    });

    it('撞墙反弹只翻转水平', () => {
        const b = body(0, 0, -300, 120);
        bounceBody(b, 'x', 0.7, 0.95);
        expect(b.vx).toBeCloseTo(210, 5);
        expect(b.vy).toBeCloseTo(114, 5);
    });
});

describe('landingX / speedOf', () => {
    it('水平抛出：落在 floorY 的 x 与解析解一致', () => {
        const b = body(0, 0, 300, 0);
        const x = landingX(b, 500, 1000); // t = 1s
        expect(x).toBeCloseTo(300, 0);
    });

    it('已经在地面以下时返回当前 x（不炸）', () => {
        expect(landingX(body(50, 900, 10, 0), 500, 1000)).toBe(50);
    });

    it('speedOf 是速度标量', () => {
        expect(speedOf(body(0, 0, 30, 40))).toBeCloseTo(50, 5);
    });
});
