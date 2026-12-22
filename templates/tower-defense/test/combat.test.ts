import { describe, expect, it, vi } from 'vitest';
import { Enemy, EnemyManager, type EnemyStat } from '../src';
import { Battle } from '../src/systems/battle';
import { Tower, inRangeEllipse } from '../src/systems/towers';
import { parseBalance } from '../src/balance';
import { parseLevel } from '../src/level';

const goblin: EnemyStat = {
    id: 'EnemyGoblin',
    health: 20,
    armor: 50,
    magicArmor: 0,
    dodge: 0,
    speed: 36,
    gold: 3,
    cost: 1,
    isFlying: false,
    minDamage: 1,
    maxDamage: 4,
    attackReloadTimeMs: 1000,
};

/** 一条 12 点、笔直向右的路径：index 0..11，每点 20px，activeFrom=2、leakAtRemain=2 */
const path = {
    points: Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 20, y: 200 })),
    activeFrom: 2,
    hideAtRemain: 3,
    leakAtRemain: 2,
};

const slot = { id: 's0', x: 200, y: 200, rally: { x: 230, y: 200 } };

const archer = { cost: 70, range: 220, minDamage: 4, maxDamage: 6, reloadMs: 800 };

/** 造一只指定位置的敌人（绕过行走，直接摆好索引与坐标） */
function enemyAt(index: number, x: number, y: number, stat: EnemyStat = goblin): Enemy {
    const enemy = new Enemy({ stat, path, pathIndex: 0 });
    enemy.walker.index = index;
    enemy.walker.x = x;
    enemy.walker.y = y;
    return enemy;
}

describe('射程与选敌', () => {
    it('射程是椭圆：竖向覆盖比横向窄，圆心在塔位上方 10px', () => {
        expect(inRangeEllipse(100, 160, 220, 0.7, 100 + 100, 160)).toBe(true);
        expect(inRangeEllipse(100, 160, 220, 0.7, 100, 160 - 10 - 100)).toBe(false);
        expect(inRangeEllipse(100, 160, 220, 0.7, 100, 160 - 10 - 70)).toBe(true);
        expect(inRangeEllipse(100, 160, 220, 0.7, 0, 160)).toBe(true);
        expect(inRangeEllipse(100, 160, 220, 0.7, -20, 160)).toBe(false);
    });

    it('选最靠近终点的敌人，跳过入口缓冲段与飞行单位（当不许打飞行时）', () => {
        const tower = new Tower({
            family: 'archers',
            level: 1,
            slot,
            stage: archer,
            rangeRatio: 0.7,
            maxLevel: 1,
            canTargetFlying: false,
        });
        const behind = enemyAt(3, 160, 200);
        const ahead = enemyAt(7, 240, 200);
        const flying = enemyAt(8, 260, 200, { ...goblin, isFlying: true });
        const entering = enemyAt(1, 120, 200); // 入口缓冲段，不可被选中

        expect(tower.pickTarget([behind, ahead, flying, entering])).toBe(ahead);
    });

    it('冷却按 reloadMs 走，冷却中只转向不开火', () => {
        const tower = new Tower({ family: 'archers', level: 1, slot, stage: archer, rangeRatio: 0.7, maxLevel: 1 });
        const enemy = enemyAt(5, 200, 200, { ...goblin, armor: 0 });

        expect(tower.update(16, [enemy])).not.toBeNull();
        expect(tower.update(16, [enemy])).toBeNull();
        expect(tower.update(790, [enemy])).not.toBeNull();
    });
});

describe('伤害结算', () => {
    // 血量 1000：这里只验护甲减免，不能被「超杀截断」影响
    const tank = { ...goblin, health: 1000 };

    it('物理伤害按护甲百分比减免，魔法看 magicArmor，真伤不减免', () => {
        expect(enemyAt(3, 160, 200, tank).takeDamage(100, 'physical').applied).toBe(50); // armor 50 → 减半
        expect(enemyAt(3, 160, 200, tank).takeDamage(100, 'magic').applied).toBe(100);
        expect(enemyAt(3, 160, 200, tank).takeDamage(100, 'true').applied).toBe(100);
    });

    it('实际扣血不超过剩余血量（飘字不能出现 -500 打 20 血）', () => {
        const enemy = enemyAt(3, 160, 200);
        expect(enemy.takeDamage(500, 'true').applied).toBe(enemy.maxHp);
        expect(enemy.hp).toBe(0);
    });

    it('闪避 100% 时免疫，且血量不变', () => {
        const enemy = new Enemy({ stat: { ...goblin, dodge: 100 }, path, pathIndex: 0 });
        const result = enemy.takeDamage(10);
        expect(result.dodged).toBe(true);
        expect(enemy.hp).toBe(enemy.maxHp);
    });

    it('血量归零进入死亡态，赏金只发一次，死亡动画播完才移除', () => {
        const onKill = vi.fn();
        const manager = new EnemyManager({ onKill });
        const enemy = manager.spawn({ ...goblin, armor: 0, health: 5 }, path, 0);
        enemy.takeDamage(99);

        manager.update(16);
        expect(onKill).toHaveBeenCalledTimes(1);
        manager.update(16);
        expect(onKill).toHaveBeenCalledTimes(1); // 不重复发钱
        manager.update(1000);
        expect(manager.count).toBe(0);
    });
});

describe('一局战斗', () => {
    const balance = parseBalance({
        globals: { rangeRatio: 0.7, sellPercent: 0.6 },
        towers: { archers: { levels: [archer] }, mages: { levels: [{ ...archer, cost: 100 }] } },
        enemies: { EnemyGoblin: goblin },
    });

    const makeLevel = (count: number, everyMs = 0) =>
        parseLevel({
            id: 1,
            slots: [slot],
            paths: [path],
            modes: {
                campaign: {
                    lives: 2,
                    cash: 100,
                    maxTowerLevel: 1,
                    unlocks: { archers: 1, mages: 0, engineers: 0, soldiers: 0 },
                    waves: [{ delayMs: 0, spawns: [{ type: 'EnemyGoblin', count, everyMs }] }],
                },
            },
        });

    it('建塔扣钱，金币不够/未解锁/占用都给理由', () => {
        const battle = new Battle({ level: makeLevel(1), mode: 'campaign', balance });
        expect(battle.build(slot, 'archers').ok).toBe(true);
        expect(battle.cash).toBe(30);
        expect(battle.build(slot, 'archers')).toEqual({ ok: false, reason: '这个塔位已经有塔了' });

        const other = { ...slot, id: 's1' };
        expect(battle.build(other, 'mages').reason).toContain('不能建');
    });

    it('漏怪扣命，命到 0 判负', () => {
        const battle = new Battle({ level: makeLevel(2, 600), mode: 'campaign', balance });
        battle.startWave();
        for (let i = 0; i < 90; i += 1) battle.update(100);
        expect(battle.lives).toBe(0);
        expect(battle.status).toBe('lost');
    });

    it('塔能打死小怪、拿赏金，清场后判胜', () => {
        const strong = parseBalance({
            globals: {},
            towers: { archers: { levels: [{ ...archer, minDamage: 500, maxDamage: 500 }] } },
            enemies: { EnemyGoblin: goblin },
        });
        const battle = new Battle({ level: makeLevel(1), mode: 'campaign', balance: strong });
        expect(battle.build(slot, 'archers').ok).toBe(true);
        battle.startWave();
        for (let i = 0; i < 60; i += 1) battle.update(50);
        expect(battle.enemies.count).toBe(0);
        expect(battle.status).toBe('won');
        expect(battle.cash).toBeGreaterThan(30);
    });
});
