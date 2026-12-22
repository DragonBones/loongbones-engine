import { describe, expect, it } from 'vitest';
import { Enemy } from '../src/systems/enemies';
import { Barracks } from '../src/systems/barracks';
import { SOLDIER_COUNT, Soldier, rallySlot, type SoldierStat } from '../src/systems/soldiers';
import { Battle } from '../src/systems/battle';
import { parseBalance } from '../src/balance';
import { parseLevel } from '../src/level';

const goblin = {
    id: 'EnemyGoblin',
    health: 40,
    armor: 0,
    magicArmor: 0,
    dodge: 0,
    speed: 30,
    gold: 3,
    cost: 1,
    isFlying: false,
    minDamage: 1,
    maxDamage: 2,
    attackReloadTimeMs: 1000,
};

/** 一条 12 点、笔直向右的路径，每点 20px */
const path = {
    points: Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 20, y: 200 })),
    activeFrom: 2,
    hideAtRemain: 3,
    leakAtRemain: 2,
};

/** 兵营一级：血 50 / 攻 1-3 / 1 秒一刀 / 10 秒复活 / 索敌椭圆 100×70（range 是直径） */
const soldierStat: SoldierStat = {
    health: 50,
    armor: 0,
    minDamage: 1,
    maxDamage: 3,
    reloadMs: 1000,
    respawnMs: 10000,
    regen: 5,
    regenReloadMs: 1000,
    range: 100,
};

const step = 1000 / 60;

/** 敌人摆在路径上（x = 250 + index*10, y = 200）：都在讨敌椭圆（100×70）里，index 同时决定"走了多远" */
function enemyAt(index: number): Enemy {
    const enemy = new Enemy({ stat: goblin, path, pathIndex: 0 });
    enemy.walker.index = index;
    enemy.walker.x = 250 + index * 10;
    enemy.walker.y = 200;
    return enemy;
}

/** 兵营建在路径旁边（士兵从集结点跑出去拦路） */
const rally = { x: 300, y: 200 };

describe('士兵站位', () => {
    it('三个士兵在集结点周围摆成三角，互不重叠', () => {
        const spots = [0, 1, 2].map((i) => rallySlot(rally, i));
        expect(new Set(spots.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size).toBe(3);
        // 都在集结点附近（椭圆半轴 20×14，圆心下移 10）
        for (const spot of spots) {
            expect(Math.abs(spot.x - rally.x)).toBeLessThanOrEqual(21);
            expect(Math.abs(spot.y - (rally.y + 10))).toBeLessThanOrEqual(15);
        }
    });

    it('一个兵营就是 3 个满血士兵', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        expect(barracks.soldiers).toHaveLength(SOLDIER_COUNT);
        expect(barracks.soldiers.every((s) => s.hp === 50 && s.state === 'idle')).toBe(true);
        expect(barracks.aliveCount).toBe(3);
    });
});

describe('缠斗', () => {
    it('敌人在索敌半径内会被缠住：当帧不再前进', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const enemy = enemyAt(6);
        // 先让士兵跑过去贴上
        for (let i = 0; i < 120; i += 1) {
            barracks.update(step, [enemy]);
            enemy.update(step);
        }
        expect(enemy.blockedBy).not.toBeNull();
        const before = enemy.walker.x;
        enemy.update(step);
        expect(enemy.walker.x).toBe(before);
    });

    it('三个士兵各缠一只，不会扑同一只', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const enemies = [enemyAt(6), enemyAt(7), enemyAt(8)];
        for (let i = 0; i < 120; i += 1) {
            // 敌人被缠住后不再前进，这里手动清标记模拟「每帧重算」
            for (const enemy of enemies) enemy.blockedBy = null;
            barracks.update(step, enemies);
        }
        const blocked = new Set(enemies.map((e) => e.blockedBy).filter((id) => id !== null));
        expect(blocked.size).toBe(3);
    });

    it('士兵会掉血，敌人会被打到，双方都按各自冷却', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const enemy = enemyAt(6);
        const hurt: number[] = [];
        const hits: number[] = [];
        for (let i = 0; i < 180; i += 1) {
            barracks.update(step, [enemy], {
                onHit: (_s, _e, applied) => hits.push(applied),
                onHurt: (_s, _e, applied) => hurt.push(applied),
            });
        }
        expect(hits.length).toBeGreaterThan(0);
        expect(hurt.length).toBeGreaterThan(0);
        expect(enemy.hp).toBeLessThan(enemy.maxHp);
        expect(barracks.soldiers.some((s) => s.hp < s.maxHp)).toBe(true);
    });

    it('飞行单位挡不住（士兵扑空，敌人照走）', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const flyer = new Enemy({ stat: { ...goblin, id: 'Fly', isFlying: true }, path, pathIndex: 0 });
        flyer.walker.index = 6;
        flyer.walker.x = 300;
        flyer.walker.y = 200;
        for (let i = 0; i < 60; i += 1) {
            barracks.update(step, [flyer]);
            flyer.update(step);
        }
        expect(flyer.blockedBy).toBeNull();
        expect(flyer.walker.x).toBeGreaterThan(220);
    });
});

describe('死亡与复活', () => {
    it('士兵被打死后 10 秒在集结点满血复活', () => {
        const weak: SoldierStat = { ...soldierStat, health: 3, armor: 0 };
        const barracks = new Barracks('s0', rally, weak);
        const enemy = new Enemy({
            stat: { ...goblin, minDamage: 10, maxDamage: 10 },
            path,
            pathIndex: 0,
        });
        enemy.walker.index = 6;
        enemy.walker.x = 300;
        enemy.walker.y = 200;

        const deaths: Soldier[] = [];
        for (let i = 0; i < 120 && deaths.length === 0; i += 1) {
            barracks.update(step, [enemy], { onDeath: (soldier) => deaths.push(soldier) });
        }
        expect(deaths.length).toBe(1);
        const dead = deaths[0]!;
        expect(dead.state).toBe('dead');
        expect(dead.hp).toBe(0);

        // 9 秒还没活
        for (let t = 0; t < 9000; t += step) barracks.update(step, []);
        expect(dead.state).toBe('dead');
        // 再 1.2 秒就该满血站在家里了
        for (let t = 0; t < 1200; t += step) barracks.update(step, []);
        expect(dead.state).not.toBe('dead');
        expect(dead.hp).toBe(dead.maxHp);
        expect(Math.round(dead.x)).toBe(Math.round(dead.home.x));
    });

    it('空闲时会回血，回血不越过上限', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const soldier = barracks.soldiers[0]!;
        soldier.hp = 20;
        for (let t = 0; t < 2200; t += step) barracks.update(step, []);
        expect(soldier.hp).toBe(30);
    });
});

describe('索敌椭圆与松绑（照原作 onRange）', () => {
    /** 敌人临时摆到任意点（只用于索敌判定，不推进 walker） */
    function enemyAtPoint(x: number, y: number, index = 6): Enemy {
        const enemy = new Enemy({ stat: goblin, path, pathIndex: 0 });
        enemy.walker.index = index;
        enemy.walker.x = x;
        enemy.walker.y = y;
        return enemy;
    }

    it('索敌范围是以集结点为中心的椭圆 100×70，不是以自己为圆心的圆', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        // 圆心 = 集结点下移 10：横向半轴 50、纵向半轴 35
        const side = enemyAtPoint(rally.x - 45, rally.y + 10); // 横向 45 < 50 → 索得到
        barracks.update(step, [side]);
        expect(barracks.soldiers.some((s) => s.target === side)).toBe(true);

        const barracks2 = new Barracks('s0', rally, soldierStat);
        const below = enemyAtPoint(rally.x, rally.y + 10 + 40); // 纵向 40 > 35 → 索不到
        barracks2.update(step, [below]);
        expect(barracks2.soldiers.every((s) => s.target === null)).toBe(true);
    });

    it('目标跑出椭圆就松开、回集结点（不会一路追出去）', () => {
        const barracks = new Barracks('s0', rally, soldierStat);
        const enemy = enemyAtPoint(rally.x, rally.y + 10);
        for (let i = 0; i < 60 && enemy.blockedBy === null; i += 1) barracks.update(step, [enemy]);
        expect(enemy.blockedBy).not.toBeNull();

        // 把目标挪到椭圆外（模拟漏怪跑掉 / 集结点被搬走）
        enemy.walker.x = rally.x + 400;
        barracks.update(step, [enemy]);
        expect(enemy.blockedBy).toBeNull();
        expect(barracks.soldiers.every((s) => s.target === null)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// 与 Battle 的接线
// ---------------------------------------------------------------------------

const level = parseLevel({
    id: 1,
    slots: [{ id: 's0', x: 200, y: 200, rally }],
    paths: [path],
    modes: {
        campaign: {
            lives: 20,
            cash: 500,
            maxTowerLevel: 3,
            unlocks: { archers: 1, mages: 1, engineers: 1, soldiers: 1 },
            skills: [],
            waves: [{ delayMs: 0, spawns: [{ type: 'EnemyGoblin', count: 1, everyMs: 0, path: 0 }] }],
        },
    },
});

const balance = parseBalance({
    globals: { sellPercent: 0.6, rangeRatio: 0.7 },
    towers: {
        soldiers: {
            levels: [
                { ...soldierStat, cost: 70, range: 100 },
                { ...soldierStat, cost: 110, range: 110, health: 100 },
            ],
        },
    },
    enemies: { EnemyGoblin: goblin },
});

describe('Battle 里的兵营', () => {
    it('建兵营就有 3 个士兵；升级后血上限变高', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        const slot = level.slots[0]!;
        expect(battle.build(slot, 'soldiers').ok).toBe(true);
        const barracks = battle.barracksAt('s0');
        expect(barracks?.soldiers).toHaveLength(3);
        expect(battle.snapshot().soldiers).toBe(3);

        expect(battle.upgrade('s0').ok).toBe(true);
        expect(barracks?.level).toBe(2);
        expect(barracks?.soldiers[0]?.maxHp).toBe(100);
    });

    it('卖兵营会松开被缠住的敌人', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        const slot = level.slots[0]!;
        battle.build(slot, 'soldiers');
        battle.startWave();
        // 第一波在第一次 update 里才真正出怪
        battle.update(step);
        const enemy = battle.enemies.active[0]!;
        expect(enemy).toBeDefined();
        // 不手动挪敌人：walker.x 是跟随节点推进算出来的，硬改会被拉回上一个节点
        let blocked = false;
        for (let i = 0; i < 600 && !blocked; i += 1) {
            battle.update(step);
            blocked = enemy.blockedBy !== null;
        }
        expect(blocked).toBe(true);

        battle.sell('s0');
        expect(enemy.blockedBy).toBeNull();
        // 松绑后必须继续沿路径推进（不再被钉在原地）
        const nodeBefore = enemy.walker.index;
        for (let i = 0; i < 90; i += 1) battle.update(step);
        expect(enemy.walker.index).toBeGreaterThan(nodeBefore);
    });

    it('集结点能拖，但会被夹在 rangeRally 椭圆里', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.build(level.slots[0]!, 'soldiers');
        // 竖向：圆心在塔位上方 10px，纵向半轴 230×0.7/2 = 80.5 → 最多到 y=270.5
        // （只看「夹哪儿」用 rallyTarget；夹完之后还要过「靠路」这一关，见下一条测试）
        expect(Math.round(battle.rallyTarget('s0', { x: 200, y: 9999 }).y)).toBe(271);
        // 横向：半轴 230/2 = 115 → 最多到 x=315
        expect(Math.round(battle.rallyTarget('s0', { x: 9999, y: 190 }).x)).toBe(315);
    });

    it('集结点必须靠近道路（原作 canPlace：到路 < 30px 才能放）', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.build(level.slots[0]!, 'soldiers');
        const barracks = battle.barracksAt('s0')!;
        const original = { ...barracks.rally };

        // 拖到离路很远的地方：拒绝，杆子留在原处
        const far = battle.rallyTarget('s0', { x: 200, y: 9999 });
        expect(far.ok).toBe(false);
        expect(far.reason).toContain('道路');
        expect(battle.setRally('s0', { x: 200, y: 9999 })).toBe(false);
        expect(barracks.rally).toEqual(original);

        // 拖到路边（塔位 s0 的默认集结点就在路边）：允许
        expect(battle.setRally('s0', { x: original.x + 4, y: original.y - 4 })).toBe(true);
        expect(barracks.rally.x).toBeCloseTo(original.x + 4, 5);
    });
});
