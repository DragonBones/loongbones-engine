import { describe, expect, it } from 'vitest';
import { Enemy } from '../src/systems/enemies';
import { Battle } from '../src/systems/battle';
import { ReinforcementSquad, type ReinforcementStat } from '../src/systems/reinforcements';
import { distanceToAnyPath, distanceToPath } from '../src/systems/path';
import { parseBalance } from '../src/balance';
import { parseLevel } from '../src/level';

/**
 * 召唤援军（原作 `PowerReinforcement`）的规则层测试。
 *
 * 要守住的三件事：
 * 1. 一次 2 个、落在 (±7, ±7)（`createPower`）；
 * 2. 20 秒后消失、10 秒冷却（`lifeTime` / `coolDown`），到点必须松绑敌人；
 * 3. 只能放在路边 30px 以内（`canFirePower`）。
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

/** 一条笔直向右的路径：y=200，x 从 100 到 320，每点 20px */
const path = {
    points: Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 20, y: 200 })),
    activeFrom: 2,
    hideAtRemain: 3,
    leakAtRemain: 2,
};

/** 原作 0 级（农民兵）：血 30 / 攻 1-2 / 1 秒一刀 / 冷却 10s / 存活 20s / 2 个 / ±7 */
const stat: ReinforcementStat = {
    health: 30,
    armor: 0,
    minDamage: 1,
    maxDamage: 2,
    reloadMs: 1000,
    respawnMs: Number.POSITIVE_INFINITY,
    regen: 3,
    regenReloadMs: 1000,
    range: 100,
    rangeRatio: 0.7,
    coolDownMs: 10000,
    lifeTimeMs: 20000,
    count: 2,
    spread: 7,
};

const step = 1000 / 60;
const castPoint = { x: 220, y: 200 };

function makeSquad(): ReinforcementSquad {
    return new ReinforcementSquad(stat, { castRange: 30 });
}

describe('落点校验（路边 30px）', () => {
    it('点到路径的最近距离按线段算，不是按节点', () => {
        // x=210 正好在两个节点（200 / 220）中间，到线段距离 10
        expect(Math.round(distanceToPath(path, { x: 210, y: 200 }))).toBe(0);
        expect(Math.round(distanceToPath(path, { x: 210, y: 210 }))).toBe(10);
        // 多路径取最近的一条
        expect(Math.round(distanceToAnyPath([path], { x: 210, y: 210 }))).toBe(10);
    });

    it('离路太远不给放，并给出能直接展示的原因', () => {
        const squad = makeSquad();
        expect(squad.canCastAt(60).ok).toBe(false);
        expect(squad.canCastAt(60).reason).toBe('援军只能放在路边');
        expect(squad.canCastAt(20).ok).toBe(true);
    });
});

describe('召唤', () => {
    it('一次 2 个兵，落在 (±7, ±7)，立刻进入冷却', () => {
        const squad = makeSquad();
        const spawned = squad.cast(castPoint);
        expect(spawned).toHaveLength(2);
        expect(spawned[0]!.x).toBe(castPoint.x + 7);
        expect(spawned[0]!.y).toBe(castPoint.y + 7);
        expect(spawned[1]!.x).toBe(castPoint.x - 7);
        expect(spawned[1]!.y).toBe(castPoint.y - 7);
        expect(squad.ready).toBe(false);
        expect(squad.coolDownLeftMs).toBe(10000);
        expect(squad.aliveCount).toBe(2);
    });

    it('冷却中不给放（10 秒后恢复）', () => {
        const squad = makeSquad();
        squad.cast(castPoint);
        expect(squad.canCastAt(0).reason).toContain('冷却');
        for (let t = 0; t < 9000; t += step) squad.update(step, []);
        expect(squad.ready).toBe(false);
        for (let t = 0; t < 1200; t += step) squad.update(step, []);
        expect(squad.ready).toBe(true);
    });
});

describe('援军的命运', () => {
    it('会挡住敌人并输出伤害', () => {
        const squad = makeSquad();
        squad.cast(castPoint);
        const enemy = new Enemy({ stat: goblin, path, pathIndex: 0 });
        enemy.walker.index = 8;
        enemy.walker.x = castPoint.x;
        enemy.walker.y = castPoint.y;

        let blocked = false;
        for (let i = 0; i < 120 && !blocked; i += 1) {
            squad.update(step, [enemy]);
            blocked = enemy.blockedBy !== null;
        }
        expect(blocked).toBe(true);
        // 砍两秒：1 秒一刀、1-2 伤 → 至少掉 2 点血
        const before = enemy.hp;
        for (let t = 0; t < 2000; t += step) squad.update(step, [enemy]);
        expect(enemy.hp).toBeLessThan(before);
    });

    it('20 秒到点消失：先松绑敌人，再回调移除', () => {
        const squad = makeSquad();
        squad.cast(castPoint);
        const enemy = new Enemy({ stat: goblin, path, pathIndex: 0 });
        enemy.walker.index = 8;
        enemy.walker.x = castPoint.x;
        enemy.walker.y = castPoint.y;
        for (let i = 0; i < 120 && enemy.blockedBy === null; i += 1) squad.update(step, [enemy]);
        expect(enemy.blockedBy).not.toBeNull();

        const removed: number[] = [];
        // 敌人血量拉满，避免被砍死影响判定
        enemy.hp = 99999;
        for (let t = 0; t < 21000; t += step) {
            squad.update(step, [enemy], { onRemove: (soldier) => removed.push(soldier.id) });
        }
        expect(squad.soldiers).toHaveLength(0);
        expect(removed).toHaveLength(2);
        // 到时间必须是「松绑走人」，不能把敌人钉在原地
        expect(enemy.blockedBy).toBeNull();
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
    powers: {
        reinforcements: {
            coolDownMs: 10000,
            lifeTimeMs: 20000,
            health: 30,
            minDamage: 1,
            maxDamage: 2,
            reloadMs: 1000,
            range: 100,
            regen: 3,
            regenReloadMs: 1000,
        },
    },
});

describe('Battle.castPower(reinforcements)', () => {
    it('没开波不给放', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        expect(battle.castPower('reinforcements', 220, 200).reason).toBe('本局不在战斗中');
    });

    it('路边能放、草地不给放，冷却期间不给放', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.startWave();
        battle.update(step);

        // y=200 是路，y=260 是草地（离路 60px）
        const off = battle.castPower('reinforcements', 220, 260);
        expect(off.ok).toBe(false);
        expect(off.reason).toBe('援军只能放在路边');

        const ok = battle.castPower('reinforcements', 220, 210);
        expect(ok.ok).toBe(true);
        expect(ok.spawned).toHaveLength(2);
        expect(battle.snapshot().reinforcements).toBe(2);

        const again = battle.castPower('reinforcements', 220, 210);
        expect(again.ok).toBe(false);
        expect(again.reason).toContain('冷却');
    });

    it('没配 powers.reinforcements 的关卡就是没这个技能', () => {
        const bare = parseBalance({ towers: {}, enemies: { EnemyGoblin: goblin } });
        const battle = new Battle({ level, mode: 'campaign', balance: bare });
        battle.startWave();
        expect(battle.castPower('reinforcements', 220, 200).reason).toBe('本关没有召唤援军');
        expect(battle.snapshot().reinforcements).toBe(0);
    });

    it('瞄准圈与真正落地用同一条规则', () => {
        const battle = new Battle({ level, mode: 'campaign', balance });
        battle.startWave();
        expect(battle.canCastReinforcementAt(220, 205)).toBe(true);
        expect(battle.canCastReinforcementAt(220, 260)).toBe(false);
        battle.castPower('reinforcements', 220, 205);
        // 冷却中：圈也不该再显示成「能放」
        expect(battle.canCastReinforcementAt(220, 205)).toBe(false);
    });
});
