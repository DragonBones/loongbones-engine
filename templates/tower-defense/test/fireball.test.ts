import { describe, expect, it } from 'vitest';
import { Enemy } from '../src/systems/enemies';
import { Battle } from '../src/systems/battle';
import { FireballRain, type FireballStat } from '../src/systems/fireball';
import { parseBalance } from '../src/balance';
import { parseLevel } from '../src/level';

/**
 * 落石（原作 `PowerFireball` + `FireballControler` + `Fireball`）的规则层测试。
 *
 * 要守住的三件事：
 * 1. 一次 3 颗、间隔 333ms（31 帧控制器每 10 帧一颗），落点有散布；
 * 2. 落地炸直径 100 的椭圆（纵向 ×0.7），圈内每只敌人各吃一次随机伤害；
 * 3. 冷却 80 秒；落点不限路边（原作没有 `canFirePower` 的路径判定）。
 */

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

/** 一条笔直向右的路径：y=200 */
const path = {
    points: Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 20, y: 200 })),
    activeFrom: 2,
    hideAtRemain: 3,
    leakAtRemain: 2,
};

const stat: FireballStat = {
    coolDownMs: 80000,
    minDamage: 30,
    maxDamage: 60,
    range: 100,
    rangeRatio: 0.7,
    meteors: 3,
    intervalMs: 333,
    scatter: 0,
    fallMs: 700,
    boomMs: 420,
};

const step = 1000 / 60;

/** 随机数固定成 0.5：散布为 0，伤害固定取中值 45，结果可断言 */
const fixed = (): number => 0.5;

function makeRain(hooks: ConstructorParameters<typeof FireballRain>[1] = {}): FireballRain {
    return new FireballRain(stat, hooks, fixed);
}

function makeEnemy(x: number, y: number): Enemy {
    const enemy = new Enemy({ stat: goblin, path, pathIndex: 0 });
    enemy.walker.index = 8;
    enemy.walker.x = x;
    enemy.walker.y = y;
    return enemy;
}

describe('落石：三颗火球', () => {
    it('一次 3 颗，每 333ms 一颗，落点是同一个点（散布 0）', () => {
        const spawned: number[] = [];
        const impacts: number[] = [];
        const rain = makeRain({
            onMeteor: (meteor) => spawned.push(Math.round(meteor.toX)),
            onImpact: (meteor) => impacts.push(Math.round(meteor.toX)),
        });
        expect(rain.cast({ x: 220, y: 200 })).toBe(true);
        // 排队里的火球在第一次 update 才真正生成（和 cooldown 同一条时间轴）
        expect(rain.meteors).toHaveLength(0);
        rain.update(step, []);
        expect(rain.meteors).toHaveLength(1);
        for (let t = step; t < 1400; t += step) rain.update(step, []);
        expect(spawned).toHaveLength(3);
        expect(impacts).toHaveLength(3);
        for (const x of spawned) expect(x).toBe(220);
    });

    it('火球从画面上方砸下来，progress 到 1 就算落地', () => {
        const rain = makeRain();
        rain.cast({ x: 220, y: 200 });
        rain.update(step, []);
        const meteor = rain.meteors[0]!;
        expect(meteor.fromY).toBeLessThan(0);
        rain.update(stat.fallMs / 2, []);
        expect(rain.meteors[0]!.progress).toBeCloseTo(0.53, 1);
        rain.update(stat.fallMs / 2 + step, []);
        // 这一颗落地了（后面两颗还在排队/下落，所以数组不一定为空）
        expect(rain.meteors.some((m) => m.id === meteor.id)).toBe(false);
    });
});

describe('落石：爆炸范围', () => {
    it('椭圆内打到、椭圆外不打到（纵向只有 ×0.7）', () => {
        const rain = makeRain();
        const inside = makeEnemy(220, 200);
        // 横向半轴 50：x=265 还在圈内（dx=0.9）
        const edgeX = makeEnemy(265, 200);
        // 纵向半轴 35：y=240 已经出去了（dy=1.14）
        const outY = makeEnemy(220, 240);
        rain.cast({ x: 220, y: 200 });
        for (let t = 0; t < 750; t += step) rain.update(step, [inside, edgeX, outY]);
        expect(inside.hp).toBeLessThan(40);
        expect(edgeX.hp).toBeLessThan(40);
        expect(outY.hp).toBe(40);
    });

    it('每只敌人各 roll 一次伤害（min==max 时正好是这个数）', () => {
        const flat: FireballStat = { ...stat, minDamage: 12, maxDamage: 12 };
        const rain = new FireballRain(flat, {}, fixed);
        const a = makeEnemy(220, 200);
        const b = makeEnemy(230, 195);
        rain.cast({ x: 220, y: 200 });
        for (let t = 0; t < 750; t += step) rain.update(step, [a, b]);
        expect(a.hp).toBe(40 - 12);
        expect(b.hp).toBe(40 - 12);
    });

    it('被打死的敌人在 impacted 回调里报 died', () => {
        const hit: string[] = [];
        const rain = makeRain({ onImpact: (_m, harmed) => harmed.forEach((h) => hit.push(`${h.enemy.id}:${h.died}`)) });
        const enemy = makeEnemy(220, 200);
        enemy.hp = 40;
        rain.cast({ x: 220, y: 200 });
        // 三颗都砸下来：45 × 3 > 40，第一颗就该打死
        for (let t = 0; t < 1600; t += step) rain.update(step, [enemy]);
        expect(hit[0]).toBe(`${enemy.id}:true`);
        expect(enemy.hp).toBe(0);
    });
});

describe('落石：80 秒冷却', () => {
    it('冷却没走完不给放，走完才能再放', () => {
        const rain = makeRain();
        expect(rain.cast({ x: 220, y: 200 })).toBe(true);
        expect(rain.ready).toBe(false);
        expect(rain.cast({ x: 300, y: 300 })).toBe(false);
        rain.update(79000, []);
        expect(rain.ready).toBe(false);
        rain.update(1000, []);
        expect(rain.ready).toBe(true);
        expect(rain.cast({ x: 300, y: 300 })).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// 与 Battle 的接线
// ---------------------------------------------------------------------------

const level = parseLevel({
    id: 1,
    slots: [{ id: 's0', x: 200, y: 260, rally: { x: 240, y: 220 } }],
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
    towers: {},
    enemies: { EnemyGoblin: goblin },
    powers: { fireball: { minDamage: 30, maxDamage: 60, range: 100 } },
});

describe('Battle.castPower(fireball)', () => {
    it('没开波不给放', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        expect(battle.castPower('fireball', 220, 200).reason).toBe('本局不在战斗中');
    });

    it('草地也能砸（原作落石没有路径限制），放完进冷却', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.startWave();
        battle.update(step);
        // y=260 离路 60px，援军拒绝的位置，落石照砸
        expect(battle.castPower('fireball', 220, 260).ok).toBe(true);
        const again = battle.castPower('fireball', 220, 260);
        expect(again.ok).toBe(false);
        expect(again.reason).toContain('冷却');
        expect(battle.snapshot().fireballReadyMs).toBeGreaterThan(0);
    });

    it('没配 powers.fireball 的关卡就是没这个技能', () => {
        const bare = parseBalance({ towers: {}, enemies: { EnemyGoblin: goblin } });
        const battle = new Battle({ level, mode: 'campaign', balance: bare });
        battle.startWave();
        expect(battle.castPower('fireball', 220, 200).reason).toBe('本关没有落石');
        expect(battle.canCastFireballAt()).toBe(false);
    });

    it('瞄准圈：战斗中且冷却好了才允许落石', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        expect(battle.canCastFireballAt()).toBe(false);
        battle.startWave();
        expect(battle.canCastFireballAt()).toBe(true);
        battle.castPower('fireball', 220, 200);
        expect(battle.canCastFireballAt()).toBe(false);
    });

    it('火球落地真的打到路上的敌人（Battle 主循环接线）', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.startWave();
        battle.update(step);
        const enemy = battle.enemies.active[0]!;
        let hp = enemy.hp;
        // 落到敌人当前所在的位置上
        battle.castPower('fireball', enemy.x, enemy.y);
        for (let i = 0; i < 90; i += 1) {
            battle.update(step);
            if (enemy.hp < hp) break;
        }
        expect(enemy.hp).toBeLessThan(hp);
    });
});


