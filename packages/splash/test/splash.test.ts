import { describe, expect, it } from 'vitest';
import { SplashTimeline } from '../src/index.js';

function makeClock(start = 0): { now: () => number; advance: (ms: number) => void } {
    let t = start;
    return {
        now: () => t,
        advance: (ms: number) => {
            t += ms;
        },
    };
}

describe('SplashTimeline', () => {
    it('只前进不回退', () => {
        const timeline = new SplashTimeline();
        expect(timeline.setProgress(0.3)).toBe(0.3);
        expect(timeline.setProgress(0.1)).toBe(0.3);
        expect(timeline.setProgress(0.8)).toBe(0.8);
    });

    it('把越界值钳制到 0..1，非法值按 0 处理', () => {
        const timeline = new SplashTimeline();
        expect(timeline.setProgress(2)).toBe(1);
        expect(timeline.setProgress(-1)).toBe(1);
        expect(timeline.setProgress(Number.NaN)).toBe(1);
    });

    it('最短展示时长未到时要继续等', () => {
        const clock = makeClock();
        const timeline = new SplashTimeline(clock.now, 900);
        clock.advance(200);
        expect(timeline.requestFinish()).toBe(700);
        expect(timeline.finishing).toBe(true);
    });

    it('已经超过最短时长则立即放行', () => {
        const clock = makeClock();
        const timeline = new SplashTimeline(clock.now, 900);
        clock.advance(1200);
        expect(timeline.requestFinish()).toBe(0);
    });

    it('重复请求结束不会重置计时', () => {
        const clock = makeClock();
        const timeline = new SplashTimeline(clock.now, 900);
        clock.advance(100);
        expect(timeline.requestFinish()).toBe(800);
        clock.advance(400);
        // 等待量以"首次请求结束"的时刻为准，重复调用不会把倒计时往后推
        expect(timeline.requestFinish()).toBe(800);
    });

    it('默认读 performance.now，不传也能量出耗时', () => {
        const timeline = new SplashTimeline();
        expect(timeline.progress).toBe(0);
        expect(timeline.requestFinish()).toBeGreaterThanOrEqual(0);
        expect(timeline.requestFinish()).toBeLessThanOrEqual(900);
    });
});
