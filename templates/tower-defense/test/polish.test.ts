import { describe, expect, it } from 'vitest';
import type { DisplayFactoryApi } from '@loongbones-engine/contracts';
import { UnitSprite } from '../src/systems/units';
import { Powers, Barracks } from '../src/systems/barracks';
import { evaluateStars, isBetter, readRecord, saveRecord, storageKey } from '../src/systems/progress';
import { buildResultPanelSpec, RESULT_WIDTH } from '../src/ui/result-panel';

// ---------------------------------------------------------------------------
// 假后端：只记录 tint，够验证「闪一下又恢复」
// ---------------------------------------------------------------------------

function fakeFactory(): DisplayFactoryApi {
    const node = () => ({
        x: 0,
        y: 0,
        alpha: 1,
        visible: true,
        tint: 0xffffff as number | null,
        scale: { x: 1, y: 1 },
        addChild() {},
        removeChild() {},
        destroy() {},
    });
    return {
        container: node,
        sprite: node,
        graphics: node,
        text: node,
        tilingSprite: node,
        texture: () => null,
        loadTexture: async () => null,
    } as unknown as DisplayFactoryApi;
}

const art = {
    dir: 'enemy-goblin',
    sprite: '0001.png',
    frames: 2,
    labels: [{ name: 'walking', from: 0, to: 1 }],
};

function makeSprite(): { sprite: UnitSprite; view: { tint: number | null } } {
    const sprite = new UnitSprite({ factory: fakeFactory(), baseUrl: '/art/units/', art });
    return { sprite, view: sprite.view as unknown as { tint: number | null } };
}

describe('受击闪色', () => {
    it('flash 立即染色，时间到了自动恢复成白色', () => {
        const { sprite, view } = makeSprite();
        sprite.flash(0xbfe9ff, 90);
        expect(view.tint).toBe(0xbfe9ff);
        sprite.update(50);
        expect(view.tint).toBe(0xbfe9ff);
        sprite.update(50);
        expect(view.tint).toBe(0xffffff);
    });

    it('默认白色 + 90ms', () => {
        const { sprite, view } = makeSprite();
        sprite.flash();
        expect(view.tint).toBe(0xffffff);
        sprite.update(91);
        expect(view.tint).toBe(0xffffff);
    });

    it('连击时重新计时，不会半路恢复', () => {
        const { sprite, view } = makeSprite();
        sprite.flash(0xffffff, 90);
        sprite.update(80);
        sprite.flash(0xffffff, 90);
        sprite.update(80);
        expect(view.tint).toBe(0xffffff);
        // 第二次 flash 之后又过了 80ms，还没到 90ms —— 这里只能靠后续 tick 归位
        sprite.update(20);
        expect(view.tint).toBe(0xffffff);
    });

    it('没有美术（退化矩形）也不抛', () => {
        const sprite = new UnitSprite({ factory: fakeFactory(), baseUrl: '/art/units/', art: undefined });
        expect(() => sprite.flash(0xff0000, 10)).not.toThrow();
    });
});

// ---------------------------------------------------------------------------
// 三星
// ---------------------------------------------------------------------------

describe('三星评价', () => {
    it('满血 3 星、60% 以上 2 星、其余 1 星', () => {
        expect(evaluateStars(20, 20)).toBe(3);
        expect(evaluateStars(12, 20)).toBe(2);
        expect(evaluateStars(11, 20)).toBe(1);
        expect(evaluateStars(1, 20)).toBe(1);
    });

    it('maxLives 非法时不崩，给 1 星', () => {
        expect(evaluateStars(0, 0)).toBe(1);
    });
});

describe('存档比较与写入', () => {
    const memory = () => {
        const data = new Map<string, unknown>();
        return {
            data,
            storage: {
                get: <T>(key: string) => (data.get(key) as T) ?? null,
                set: <T>(key: string, value: T) => void data.set(key, value),
                remove: (key: string) => void data.delete(key),
                clear: () => data.clear(),
            },
        };
    };

    it('星多的赢；星一样比剩余生命', () => {
        expect(isBetter({ stars: 3, lives: 20 }, null)).toBe(true);
        expect(isBetter({ stars: 2, lives: 20 }, { stars: 3, lives: 1 })).toBe(false);
        expect(isBetter({ stars: 2, lives: 19 }, { stars: 2, lives: 18 })).toBe(true);
        expect(isBetter({ stars: 2, lives: 18 }, { stars: 2, lives: 18 })).toBe(false);
    });

    it('首次通关写盘并返回 true，重复/更差成绩不覆盖', () => {
        const { data, storage } = memory();
        expect(saveRecord(storage, 1, { stars: 2, lives: 12, maxLives: 20 })).toBe(true);
        expect(data.has(storageKey(1))).toBe(true);
        expect(readRecord(storage, 1)?.stars).toBe(2);
        // 更差：不覆盖
        expect(saveRecord(storage, 1, { stars: 1, lives: 3, maxLives: 20 })).toBe(false);
        expect(readRecord(storage, 1)?.lives).toBe(12);
        // 更好：覆盖
        expect(saveRecord(storage, 1, { stars: 3, lives: 20, maxLives: 20 })).toBe(true);
        expect(readRecord(storage, 1)?.stars).toBe(3);
    });

    it('没有 storage 能力时静默降级', () => {
        expect(readRecord(undefined, 1)).toBeNull();
        expect(saveRecord(undefined, 1, { stars: 3, lives: 20 })).toBe(false);
    });

    it('脏数据当作没有记录', () => {
        const { data, storage } = memory();
        data.set(storageKey(1), { stars: 'x' });
        expect(readRecord(storage, 1)).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// 兵营 / 技能占位
// ---------------------------------------------------------------------------

describe('兵营与技能', () => {
    it('兵营建起来就有 3 个士兵（M4 已实现），没有敌人时原地待机', () => {
        const barracks = new Barracks('s0', { x: 10, y: 20 }, {
            health: 50,
            armor: 0,
            minDamage: 1,
            maxDamage: 3,
            reloadMs: 1000,
            respawnMs: 10000,
            range: 100,
        });
        expect(barracks.soldiers).toHaveLength(3);
        expect(() => barracks.update(16, [])).not.toThrow();
    });

    it('技能 lookup 正常，cast 明确返回未实现（不扣钱、不假装成功）', () => {
        const powers = new Powers([{ id: 'meteor', name: '陨石', cost: 250 }]);
        expect(powers.has('meteor')).toBe(true);
        expect(powers.has('heal')).toBe(false);
        expect(powers.cast('meteor', 100, 100)).toEqual({ ok: false, reason: '技能尚未实现（M4）' });
        expect(powers.cast('heal', 0, 0)).toEqual({ ok: false, reason: '没有这个技能：heal' });
    });
});

// ---------------------------------------------------------------------------
// 结算面板规格
// ---------------------------------------------------------------------------

describe('结算面板规格', () => {
    const names = (spec: Record<string, unknown>): string[] => {
        const components = spec.components as Record<string, { children: { name?: string }[] }>;
        return components.Result.children.map((child) => child.name ?? '');
    };

    it('通关：三颗星 + 重玩 + 下一关 + 留在关卡', () => {
        const spec = buildResultPanelSpec({
            won: true,
            levelId: 1,
            stars: 3,
            bestStars: null,
            lives: 20,
            maxLives: 20,
            hasNext: true,
            newRecord: true,
        });
        const all = names(spec);
        expect(all).toEqual(
            expect.arrayContaining(['bg', 'title', 'star1', 'star2', 'star3', 'replay', 'next', 'close', 'record']),
        );
        expect(JSON.stringify(spec)).toContain('通关');
        expect(JSON.stringify(spec)).toContain('★');
    });

    it('失败：0 星全空、不显示下一关、不显示新纪录', () => {
        const spec = buildResultPanelSpec({
            won: false,
            levelId: 1,
            stars: 0,
            bestStars: 2,
            lives: 0,
            maxLives: 20,
            hasNext: false,
        });
        const all = names(spec);
        expect(all).toContain('replay');
        expect(all).not.toContain('next');
        expect(all).not.toContain('record');
        // 三颗都是空星
        expect(JSON.stringify(spec).includes('★')).toBe(false);
    });

    it('面板宽度是常量，宿主要用它居中', () => {
        const spec = buildResultPanelSpec({
            won: true,
            levelId: 1,
            stars: 1,
            bestStars: 1,
            lives: 4,
            maxLives: 20,
            hasNext: true,
        });
        const components = spec.components as Record<string, { size: [number, number] }>;
        expect(components.Result.size[0]).toBe(RESULT_WIDTH);
    });
});
