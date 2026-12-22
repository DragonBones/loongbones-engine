import { describe, expect, it, vi } from 'vitest';
import { createMeters } from '../src/meters.js';

const specs = [
    { id: 'hunger', decayPerHour: 100 },
    { id: 'clean', decayPerHour: 100 },
    { id: 'fun', decayPerHour: 120 },
];

describe('createMeters', () => {
    it('初始值默认等于上限，夹紧越界写入', () => {
        const meters = createMeters(specs);
        expect(meters.get('hunger')).toBe(100);
        expect(meters.set('fun', 140)).toBe(100);
        expect(meters.set('fun', -5)).toBe(0);
    });

    it('按各自速率衰减并停在地板 0', () => {
        const meters = createMeters(specs);
        meters.tick(0.5);
        expect(meters.get('hunger')).toBe(50);
        expect(meters.get('fun')).toBe(40);
        meters.tick(2);
        expect(meters.get('hunger')).toBe(0);
        expect(meters.get('fun')).toBe(0);
    });

    it('衰减为 0 的表不动', () => {
        const meters = createMeters([{ id: 'coins', decayPerHour: 0, initial: 20 }]);
        meters.tick(10);
        expect(meters.get('coins')).toBe(20);
    });

    it('可用临时速率覆盖（离线补算按另一套规矩掉）', () => {
        const meters = createMeters(specs);
        meters.tick(2, { hunger: 4, clean: 0 });
        expect(meters.get('hunger')).toBe(92);
        expect(meters.get('clean')).toBe(100);
        expect(meters.get('fun')).toBe(0); // clean 没给覆盖：0/h 不动；fun 用自己的 rate（120/h * 2）
        const again = createMeters(specs);
        again.tick(0.01, { fun: 0 });
        expect(again.get('fun')).toBe(100);
    });

    it('三档等级按 criticalAt / lowAt 切分', () => {
        const meters = createMeters([{ id: 'hunger', lowAt: 50, criticalAt: 40 }]);
        meters.set('hunger', 70);
        expect(meters.level('hunger')).toBe('good');
        meters.set('hunger', 45);
        expect(meters.level('hunger')).toBe('low');
        meters.set('hunger', 39);
        expect(meters.level('hunger')).toBe('critical');
    });

    it('onChange 只在值真的变了才触发', () => {
        const onChange = vi.fn();
        const meters = createMeters([{ id: 'hunger' }], { onChange });
        meters.set('hunger', 100);
        expect(onChange).not.toHaveBeenCalled();
        meters.add('hunger', -10);
        expect(onChange).toHaveBeenCalledTimes(1);
        meters.tick(0.01);
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('snapshot / restore 往返，脏值被忽略', () => {
        const meters = createMeters(specs);
        meters.set('hunger', 12.34);
        const snap = meters.snapshot();
        expect(snap.hunger).toBeCloseTo(12.34, 2);

        const next = createMeters(specs);
        next.restore({ hunger: 80, fun: 999, clean: 'oops' as never });
        expect(next.get('hunger')).toBe(80);
        expect(next.get('fun')).toBe(100);
        expect(next.get('clean')).toBe(100);
        next.restore(null);
        expect(next.get('hunger')).toBe(80);
    });

    it('未知 id 读取给 0，写入抛错，重复 spec 抛错', () => {
        const meters = createMeters(specs);
        expect(meters.get('nope')).toBe(0);
        expect(() => meters.set('nope', 1)).toThrow(/未知 meter/);
        expect(() => createMeters([{ id: 'a' }, { id: 'a' }])).toThrow(/重复/);
    });
});
