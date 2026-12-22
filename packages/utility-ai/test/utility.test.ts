import { describe, expect, it } from 'vitest';
import { createUtility } from '../src/utility.js';

const proximity = { distance: 600, deadzone: 40, weight: 12 };
const near = () => 0;
const far = () => 2000;

describe('createUtility', () => {
    it('分数 = 兴趣 + 距离加成，分数按阈值卡', () => {
        const u = createUtility({ proximity });
        u.add('sofa', {}, 60);
        expect(u.score('sofa', 300)?.proximityBonus).toBeCloseTo((600 - 40 - 300) / 12);
        expect(u.best(near)?.id).toBe('sofa'); // 60 + 46.67 > 100
        const cold = createUtility({ proximity });
        cold.add('sofa', {}, 10);
        expect(cold.best(near)).toBeNull(); // 10 + 46.67 < 100
        expect(cold.rank(near)[0]?.id).toBe('sofa'); // 但排名里还在
    });

    it('超过距离就没有加成，死区内加成封顶', () => {
        const u = createUtility({ proximity });
        u.add('a', {}, 5);
        expect(u.score('a', 900)?.proximityBonus).toBe(0);
        expect(u.score('a', 10)?.proximityBonus).toBeCloseTo((600 - 40 - 10) / 12);
        expect(u.score('a', 0)?.proximityBonus).toBeGreaterThan(u.score('a', 10)!.proximityBonus);
        expect(createUtility({ proximity }).score('nope', 2000)).toBeNull();
    });

    it('没有 proximity 规则时只剩兴趣分', () => {
        const u = createUtility();
        u.add('a', {}, 99);
        expect(u.score('a', 0)?.score).toBe(99);
        expect(u.best(near)).toBeNull();
        u.use('a');
        expect(u.get('a')!.interest).toBeCloseTo(9);
    });

    it('tick 按需求等级涨兴趣并封顶', () => {
        const u = createUtility({ proximity: undefined });
        u.add('a', { level: 'critical' }, 0);
        u.add('b', { level: 'good' }, 0);
        const levelOf = (c: { data: unknown }) => (c.data as { level: 'critical' | 'good' }).level;
        u.tick(1, levelOf);
        expect(u.get('a')!.interest).toBeCloseTo(0.2);
        expect(u.get('b')!.interest).toBeCloseTo(0.04);
        u.tick(1000, levelOf);
        expect(u.get('a')!.interest).toBe(100);
    });

    it('use 扣兴趣并进入冷却', () => {
        const u = createUtility({ proximity, cooldownMs: 1000, now: () => 0 });
        u.add('a', {}, 100);
        expect(u.best(near)?.id).toBe('a');
        expect(u.use('a', 0)).toBeCloseTo(10);
        expect(u.best(near, 0)).toBeNull(); // 冷却中
        expect(u.best(near, 1001)).toBeNull(); // 冷却过了，但 10 + 46.67 < 100
        u.tick(1, () => 'critical'); // 兴趣涨到 10.2，还是不够
        expect(u.best(near, 1001)).toBeNull();
    });

    it('rank 取最高分，冷却中的排序剔除', () => {
        const u = createUtility({ proximity, cooldownMs: 500, now: () => 0 });
        u.add('a', {}, 50);
        u.add('b', {}, 40);
        expect(u.rank(near, 0).map((r) => r.id)).toEqual(['a', 'b']);
        u.use('a', 0);
        expect(u.rank(near, 0).map((r) => r.id)).toEqual(['b']);
        expect(u.rank(near, 600).length).toBe(2);
    });

    it('remove / has / candidates / clear', () => {
        const u = createUtility();
        u.add('a', {});
        u.add('b', {});
        expect(u.has('a')).toBe(true);
        expect(u.candidates.length).toBe(2);
        expect(u.remove('a')).toBe(true);
        expect(u.remove('a')).toBe(false);
        expect(u.candidates.map((c) => c.id)).toEqual(['b']);
        u.clear();
        expect(u.candidates.length).toBe(0);
    });

    it('snapshot / restore 只动兴趣，不增减候选', () => {
        const u = createUtility();
        u.add('a', {}, 10);
        u.add('b', {}, 20);
        const snap = u.snapshot();
        expect(snap).toEqual({ a: 10, b: 20 });

        const next = createUtility();
        next.add('a', {}, 0);
        next.add('c', {}, 0);
        next.restore({ a: 55, c: 999, ghost: 1 });
        expect(next.get('a')!.interest).toBe(55);
        expect(next.get('c')!.interest).toBe(100);
        expect(next.has('ghost')).toBe(false);
        next.restore(undefined);
        expect(next.get('a')!.interest).toBe(55);
    });

    it('未知 id 的 use 抛错，score 给 null', () => {
        const u = createUtility();
        expect(u.score('nope')).toBeNull();
        expect(() => u.use('nope')).toThrow(/未知候选/);
    });
});
