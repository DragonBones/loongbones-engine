import type { Balance } from '../balance.js';
import type { LevelData, ModeName, SlotData } from '../level.js';
import { pickMode } from '../level.js';
import { EnemyManager, type Enemy } from './enemies.js';
import { Barracks, Powers, type PowerResult } from './barracks.js';
import { distanceToAnyPath } from './path.js';
import { FireballRain, type FireballHarm, type FireballStat, type Meteor } from './fireball.js';
import { ReinforcementSquad, type ReinforcementStat } from './reinforcements.js';
import { Soldier, type SoldierHooks, type SoldierStat } from './soldiers.js';
import { Tower, type Shot } from './towers.js';
import { WaveDirector } from './waves.js';

/**
 * 一局塔防的规则层：钱、命、塔位、波次、胜负。
 *
 * 刻意不碰渲染：插件拿 `update()` 的返回值和回调去画东西，规则层可以脱离浏览器跑单测。
 * 原作的判定顺序也照抄：漏怪先扣命，命到 0 立刻判负；波次刷完且场上无敌人且没输，才算赢。
 */

export type BattleStatus = 'waiting' | 'running' | 'won' | 'lost';

/** 命中反馈：伤害数字/闪避文字用，规则层只报事实，不关心怎么画 */
export interface DamageEvent {
    enemy: Enemy;
    /** 实际扣掉的血量（闪避为 0） */
    applied: number;
    kind: 'physical' | 'magic';
    dodged: boolean;
    died: boolean;
    /** 命中时的位置（敌人可能同一帧继续移动，先记下来） */
    x: number;
    y: number;
}

export interface BattleOptions {
    level: LevelData;
    mode: ModeName;
    balance: Balance;
    /** 每帧最多回调一次（由 update 汇总，插件据此画飘字/音效） */
    onShot?(shot: Shot): void;
    /** 每次结算伤害都回调一次（含闪避），给飘字/受击特效 */
    onDamage?(event: DamageEvent): void;
    onEnemySpawn?(enemy: Enemy): void;
    onEnemyKilled?(enemy: Enemy, gold: number): void;
    onLeak?(enemy: Enemy, livesLeft: number): void;
    onStatus?(status: BattleStatus): void;
    /** 提前叫波的奖励金币（塔防的通用激励，原作也是提前叫波给钱） */
    earlyWaveBonus?: number;
    onEarlyBonus?(gold: number): void;
    /** 士兵打中敌人（飘字 / 命中音效） */
    onSoldierHit?: SoldierHooks['onHit'];
    /** 士兵挨打（受击闪色） */
    onSoldierHurt?: SoldierHooks['onHurt'];
    onSoldierDeath?: SoldierHooks['onDeath'];
    onSoldierRespawn?: SoldierHooks['onRespawn'];
    /** 召唤援军落地（插件建视图/播音效） */
    onReinforcementCast?: (soldiers: readonly Soldier[]) => void;
    /** 援军离场（到时间或被砍死；插件销毁视图） */
    onReinforcementRemoved?: (soldier: Soldier) => void;
    /** 落石：一颗火球开始下落（插件建精灵） */
    onMeteorSpawn?: (meteor: Meteor) => void;
    /** 落石：一颗火球落地（插件切爆炸帧、画坑、飘字） */
    onMeteorImpact?: (meteor: Meteor, harmed: readonly FireballHarm[]) => void;
}

export interface BuildResult {
    ok: boolean;
    reason?: string;
}

/** 升级/出售的返回：ok=false 时 reason 直接可以展示给玩家 */
export interface TowerActionResult {
    ok: boolean;
    reason?: string;
    cost?: number;
    refund?: number;
    level?: number;
}

/**
 * 点「开波」按钮的结果。
 *
 * `mode` 决定 UI / 音效怎么反馈：
 * - `start`：第一波（之前还没打过）
 * - `early`：上一波还在出兵，并行叫下一波，拿奖励金
 * - `next`：波间读秒中，玩家不等倒计时了，直接开下一波（没有奖励）
 */
export interface WaveCallResult {
    ok: boolean;
    mode: 'start' | 'early' | 'next' | 'idle';
    bonus?: number;
}

export interface BattleSnapshot {
    status: BattleStatus;
    levelId: number;
    mode: ModeName;
    lives: number;
    /** 本关初始生命（三星评价的分母） */
    maxLives: number;
    cash: number;
    wave: number;
    waves: number;
    /** 还没出生的敌人数 */
    pending: number;
    /** 场上敌人数（含死亡动画） */
    alive: number;
    towers: number;
    waitingForStart: boolean;
    /** 距离下一波自动开战还剩多少毫秒；不在读秒就 null（UI 倒计时用） */
    countdownMs: number | null;
    /** 这次读秒的总时长（画进度用） */
    countdownTotalMs: number | null;
    /** 还有几波没开（含正在出的波） */
    wavesLeft: number;
    /** 场上活着的士兵数（兵营建的兵） */
    soldiers: number;
    /** 场上活着的援军数（召唤出来的） */
    reinforcements: number;
    /** 召唤援军冷却还剩多少毫秒（0 = 可用） */
    reinforceReadyMs: number;
    /** 落石冷却还剩多少毫秒（0 = 可用；本关没有这个技能也是 0） */
    fireballReadyMs: number;
}

export class Battle {
    readonly level: LevelData;
    readonly mode: ModeName;
    readonly balance: Balance;
    readonly enemies: EnemyManager;
    readonly waves: WaveDirector;
    /** 兵营的运行时 */
    readonly barracks = new Map<string, Barracks>();
    /** 技能入口（落石等后续技能还留在这里） */
    readonly powers: Powers;
    /** 召唤援军（本关数值表里有 `powers.reinforcements` 才存在） */
    readonly reinforcements: ReinforcementSquad | null;
    /** 落石（本关数值表里有 `powers.fireball` 才存在） */
    readonly fireball: FireballRain | null;

    lives: number;
    readonly maxLives: number;
    cash: number;
    status: BattleStatus = 'waiting';

    private readonly options: BattleOptions;
    private readonly towerMap = new Map<string, Tower>();
    private readonly sellPercent: number;
    private readonly rangeRatio: number;
    private readonly maxTowerLevel: number;
    private readonly unlocks: Record<string, number>;
    private readonly earlyBonus: number;

    constructor(options: BattleOptions) {
        this.options = options;
        this.level = options.level;
        this.mode = options.mode;
        this.balance = options.balance;

        const mode = pickMode(options.level, options.mode);
        this.lives = mode.lives;
        this.maxLives = mode.lives;
        this.cash = mode.cash;
        this.maxTowerLevel = mode.maxTowerLevel;
        this.unlocks = mode.unlocks;
        this.sellPercent = options.balance.globals.sellPercent;
        this.rangeRatio = options.balance.globals.rangeRatio;
        this.earlyBonus = Math.max(0, options.earlyWaveBonus ?? 0);
        this.powers = new Powers([]);
        this.reinforcements = this.buildReinforcements(options.balance);
        this.fireball = this.buildFireball(options.balance);

        this.enemies = new EnemyManager({
            onLeak: (enemy) => {
                this.lives = Math.max(0, this.lives - 1);
                this.options.onLeak?.(enemy, this.lives);
                if (this.lives <= 0) this.setStatus('lost');
            },
            onKill: (enemy) => {
                const gold = enemy.stat.gold;
                this.cash += gold;
                this.options.onEnemyKilled?.(enemy, gold);
            },
        });

        this.waves = new WaveDirector({
            waves: mode.waves,
            onSpawn: (event) => {
                const stat = this.balance.enemies[event.type];
                const path = this.level.paths[event.path];
                if (!stat || !path) {
                    console.warn(`[tower-defense] 波次里引用了不存在的敌人/路径：${event.type}@${event.path}`);
                    return;
                }
                const enemy = this.enemies.spawn(stat, path, event.path);
                this.options.onEnemySpawn?.(enemy);
            },
        });
    }

    get towers(): readonly Tower[] {
        return [...this.towerMap.values()];
    }

    /** 数值表 → 援军运行时。没有 `powers.reinforcements` 的关卡就是没这个技能 */
    private buildReinforcements(balance: Balance): ReinforcementSquad | null {
        const spec = balance.powers.reinforcements;
        if (!spec) return null;
        const stat: ReinforcementStat = {
            health: spec.health,
            armor: spec.armor,
            minDamage: spec.minDamage,
            maxDamage: spec.maxDamage,
            reloadMs: spec.reloadMs,
            // 援军不复活：死亡分支一旦被走到就会「原地满血复活」，所以给个永远走不到的时长
            respawnMs: Number.POSITIVE_INFINITY,
            regen: spec.regen,
            regenReloadMs: spec.regenReloadMs,
            range: spec.range,
            rangeRatio: this.rangeRatio,
            coolDownMs: spec.coolDownMs,
            lifeTimeMs: spec.lifeTimeMs,
            count: spec.count,
            spread: spec.spread,
        };
        return new ReinforcementSquad(stat, { castRange: spec.castRange });
    }

    /** 数值表 → 落石运行时。没有 `powers.fireball` 的关卡就是没这个技能 */
    private buildFireball(balance: Balance): FireballRain | null {
        const spec = balance.powers.fireball;
        if (!spec) return null;
        const stat: FireballStat = {
            coolDownMs: spec.coolDownMs,
            minDamage: spec.minDamage,
            maxDamage: spec.maxDamage,
            range: spec.range,
            rangeRatio: this.rangeRatio,
            meteors: spec.meteors,
            intervalMs: spec.intervalMs,
            scatter: spec.scatter,
            fallMs: spec.fallMs,
            boomMs: spec.boomMs,
        };
        return new FireballRain(stat, {
            onMeteor: (meteor) => this.options.onMeteorSpawn?.(meteor),
            onImpact: (meteor, harmed) => this.options.onMeteorImpact?.(meteor, harmed),
        });
    }

    towerAt(slotId: string): Tower | null {
        return this.towerMap.get(slotId) ?? null;
    }

    /** 第一波要玩家点（原作 `startWaveOnClick`）；点了之后状态才变 running */
    startWave(): void {
        if (this.status !== 'waiting') return;
        this.setStatus('running');
        this.waves.start();
    }

    /**
     * 统一的开波入口：按钮、空格键、AI 都走这里。
     *
     * 三种局面一个函数搞定，免得 UI 自己判状态判错：
     * 还没开打 → 开第一波；有活跃波 → 提前叫（给奖励）；波间读秒 → 立刻开下一波（不给奖励）。
     */
    callWave(): WaveCallResult {
        if (this.status === 'lost' || this.status === 'won') return { ok: false, mode: 'idle' };
        if (!this.waves.isStarted) {
            this.startWave();
            return { ok: true, mode: 'start' };
        }
        const early = this.waves.hasActiveWave;
        if (!this.waves.callEarly()) return { ok: false, mode: 'idle' };
        if (!early) return { ok: true, mode: 'next' };
        const bonus = this.earlyBonus;
        if (bonus > 0) {
            this.cash += bonus;
            this.options.onEarlyBonus?.(bonus);
            return { ok: true, mode: 'early', bonus };
        }
        return { ok: true, mode: 'early' };
    }

    /** 提前叫下一波：有活跃波时并行开下一波并给奖励金；没活跃波就正常推进 */
    callNextWave(): boolean {
        return this.callWave().ok;
    }

    /** 升级塔：钱不够/到顶/没有下一级都会给出可展示的原因 */
    upgrade(slotId: string): TowerActionResult {
        const tower = this.towerMap.get(slotId);
        if (!tower) return { ok: false, reason: '这里没有塔' };
        if (this.status === 'lost' || this.status === 'won') return { ok: false, reason: '本局已结束' };
        if (tower.level >= this.maxTowerLevel) return { ok: false, reason: '已到本关最高等级' };
        const next = this.balance.towers[tower.family]?.levels[tower.level];
        if (!next) return { ok: false, reason: '数值表里没有下一级' };
        if (this.cash < next.cost) return { ok: false, reason: `金币不够（需要 ${next.cost}）` };
        this.cash -= next.cost;
        tower.applyUpgrade(next);
        // 兵营升级：三个士兵换装并回满血
        if (tower.family === 'soldiers') {
            const barracks = this.barracks.get(slotId);
            const stat = this.soldierStat(tower.level);
            if (barracks && stat) barracks.setLevel(tower.level, stat);
        }
        return { ok: true, cost: next.cost, level: tower.level };
    }

    canBuild(slot: SlotData, family: string): BuildResult {
        if (this.status === 'lost' || this.status === 'won') return { ok: false, reason: '本局已结束' };
        if (this.towerMap.has(slot.id)) return { ok: false, reason: '这个塔位已经有塔了' };
        const unlock = this.unlocks[family] ?? 0;
        if (unlock < 1) return { ok: false, reason: `本关不能建 ${family}` };
        const spec = this.balance.towers[family]?.levels[0];
        if (!spec) return { ok: false, reason: `数值表里没有 ${family} 一级塔` };
        if (this.cash < spec.cost) return { ok: false, reason: `金币不够（需要 ${spec.cost}）` };
        return { ok: true };
    }

    build(slot: SlotData, family: string): BuildResult {
        const check = this.canBuild(slot, family);
        if (!check.ok) return check;
        const spec = this.balance.towers[family]!.levels[0]!;
        this.cash -= spec.cost;
        const tower = new Tower({
            family,
            level: 1,
            slot,
            stage: spec,
            rangeRatio: this.rangeRatio,
            maxLevel: this.maxTowerLevel,
            // 原作：弓箭手/工程师不打飞行，法师打；首关没有飞行单位，先按这个表定死
            canTargetFlying: family === 'mages',
        });
        this.towerMap.set(slot.id, tower);
        // 兵营：塔本体照样建（有伤害/射程，当静态塔用），再挂 3 个会动会打的士兵
        if (family === 'soldiers') {
            const stat = this.soldierStat(1);
            if (stat) this.barracks.set(slot.id, new Barracks(slot.id, slot.rally, stat));
        }
        return { ok: true };
    }

    /**
     * 兵营等级 → 士兵数值。取不到（数值表没写 health）就返回 null，
     * 调用方只建静态塔，不会因为缺字段崩掉。
     */
    private soldierStat(level: number): SoldierStat | null {
        const spec = this.balance.towers.soldiers?.levels[level - 1];
        if (!spec || spec.health === undefined) return null;
        return {
            health: spec.health,
            armor: spec.armor ?? 0,
            minDamage: spec.minDamage,
            maxDamage: spec.maxDamage,
            reloadMs: spec.reloadMs,
            respawnMs: spec.respawnMs ?? 10000,
            regen: spec.regen,
            regenReloadMs: spec.regenReloadMs,
            range: spec.range,
            rangeRatio: this.rangeRatio,
        };
    }

    /**
     * 拖集结点：先夹进 `rangeRally` 的**椭圆**（原作 `TowerRallyPoint.onRange`：
     * 圆心在塔位上方 10px，横向直径 rangeRally、纵向 rangeRally × rangeRatio），
     * 再判「必须靠近道路」（原作 `canPlace`：到路径 < 30px）。
     *
     * 之前按正圆夹，垂直方向比原作多出去 30%，士兵会被拖到离路很远的地方站岗；
     * 只夹不判距离，士兵会被拖到草地深处，挂机不参战——玩家看着像「兵营没用」。
     *
     * 返回值里带夹紧后的落点，UI 可以直接拿去画旗子。
     */
    rallyTarget(slotId: string, point: { x: number; y: number }): { ok: boolean; x: number; y: number; reason?: string } {
        const barracks = this.barracks.get(slotId);
        const tower = this.towerMap.get(slotId);
        if (!barracks || !tower) return { ok: false, x: point.x, y: point.y, reason: '这里没有兵营' };
        const maxRange = this.balance.towers.soldiers?.levels[barracks.level - 1]?.rangeRally ?? 230;
        const rx = Math.max(1, maxRange / 2);
        const ry = Math.max(1, (maxRange * this.rangeRatio) / 2);
        const cx = tower.slot.x;
        const cy = tower.slot.y - 10;
        const dx = (point.x - cx) / rx;
        const dy = (point.y - cy) / ry;
        const dist = Math.hypot(dx, dy);
        const scale = dist > 1 ? 1 / dist : 1;
        const x = cx + (point.x - cx) * scale;
        const y = cy + (point.y - cy) * scale;
        const limit = this.balance.globals.rallyToPathRange;
        if (distanceToAnyPath(this.level.paths, { x, y }) > limit) {
            return { ok: false, x, y, reason: '集结点要靠近道路' };
        }
        return { ok: true, x, y };
    }

    setRally(slotId: string, point: { x: number; y: number }): boolean {
        const target = this.rallyTarget(slotId, point);
        if (!target.ok) return false;
        this.barracks.get(slotId)?.setRally({ x: target.x, y: target.y });
        return true;
    }

    barracksAt(slotId: string): Barracks | null {
        return this.barracks.get(slotId) ?? null;
    }

    /**
     * 这个点能不能落石（给瞄准圈染色用）。
     * 原作落石没有路径限制，所以只要「在战斗中 + 冷却好了」就到处都能砸。
     */
    canCastFireballAt(): boolean {
        const rain = this.fireball;
        return this.status === 'running' && rain !== null && rain.ready;
    }

    /**
     * 这个点能不能放援军（给瞄准圈染绿/染红用，不做实际召唤）。
     * 和 `castPower` 用同一条规则，避免「圈是绿的但点了没反应」。
     */
    canCastReinforcementAt(x: number, y: number): boolean {
        const squad = this.reinforcements;
        if (!squad || !squad.ready) return false;
        const castRange = this.balance.powers.reinforcements?.castRange ?? 30;
        return distanceToAnyPath(this.level.paths, { x, y }) <= castRange;
    }

    /**
     * 技能入口（召唤援军已实现；落石/治疗等后续技能也走这里）。
     *
     * 召唤援军照原作三条：必须在战斗中、必须冷却好了、**落点必须离路 < 30px**。
     * 失败时返回可直接展示的原因，UI 原样飘给玩家。
     */
    castPower(id: string, x: number, y: number): PowerResult & { spawned?: readonly Soldier[] } {
        if (this.status !== 'running') return { ok: false, reason: '本局不在战斗中' };
        // 落石：原作没有落点限制（草地也能砸），只要冷却好了就放
        if (id === 'fireball') {
            const rain = this.fireball;
            if (!rain) return { ok: false, reason: '本关没有落石' };
            if (!rain.ready) return { ok: false, reason: `落石冷却 ${Math.ceil(rain.coolDownLeftMs / 1000)}s` };
            if (!rain.cast({ x, y })) return { ok: false, reason: '落石还没准备好' };
            return { ok: true };
        }
        // 其余技能（治疗等）仍然走 `Powers` 的占位实现，返回「尚未实现」
        if (id !== 'reinforcements') return this.powers.cast(id, x, y);
        const squad = this.reinforcements;
        if (!squad) return { ok: false, reason: '本关没有召唤援军' };
        const check = squad.canCastAt(distanceToAnyPath(this.level.paths, { x, y }));
        if (!check.ok) return { ok: false, reason: check.reason };
        const spawned = squad.cast({ x, y });
        this.options.onReinforcementCast?.(spawned);
        return { ok: true, spawned };
    }

    sell(slotId: string): { ok: boolean; refund: number; reason?: string } {
        const tower = this.towerMap.get(slotId);
        if (!tower) return { ok: false, refund: 0, reason: '这里没有塔' };
        const refund = tower.sellValue(this.sellPercent);
        this.cash += refund;
        this.towerMap.delete(slotId);
        // 卖兵营必须松开被缠住的敌人，否则它们会停在原地不走（看着像卡死）
        this.barracks.get(slotId)?.dispose();
        this.barracks.delete(slotId);
        return { ok: true, refund };
    }

    update(dtMs: number): void {
        if (this.status === 'lost' || this.status === 'won') return;
        if (this.status === 'running') this.waves.update(dtMs);

        // 先让士兵占住敌人（blockedBy），再推进敌人——这样被缠住的那一帧就不动
        this.enemies.clearBlocks();
        if (this.status === 'running') this.updateSoldiers(dtMs);
        this.enemies.update(dtMs);
        // 落石的火球落地后要打人：放在敌人走完之后，飘字位置才对得上
        this.fireball?.update(dtMs, this.enemies.active);

        for (const tower of this.towerMap.values()) {
            const shot = tower.update(dtMs, this.enemies.active);
            if (!shot) continue;
            const result = shot.target.takeDamage(shot.damage, shot.kind);
            if (result.died) tower.kills += 1;
            this.options.onDamage?.({
                enemy: shot.target,
                applied: result.applied,
                kind: shot.kind,
                dodged: result.dodged,
                died: result.died,
                x: shot.target.x,
                y: shot.target.y,
            });
            this.options.onShot?.(shot);
        }

        // 波次刷完、场上清空 → 赢（漏光则早已判负）
        if (this.status === 'running' && this.waves.done && this.enemies.count === 0) {
            this.setStatus('won');
        }
    }

    /** 士兵编队推进：所有兵营共用一套回调（飘字/音效只关心"谁的兵打了谁"） */
    private updateSoldiers(dtMs: number): void {
        const hooks: SoldierHooks = {
            onHit: (soldier, enemy, applied, died) => this.options.onSoldierHit?.(soldier, enemy, applied, died),
            onHurt: (soldier, enemy, applied) => this.options.onSoldierHurt?.(soldier, enemy, applied),
            onDeath: (soldier) => this.options.onSoldierDeath?.(soldier),
            onRespawn: (soldier) => this.options.onSoldierRespawn?.(soldier),
        };
        for (const barracks of this.barracks.values()) barracks.update(dtMs, this.enemies.active, hooks);
        // 援军和兵营士兵共用同一套回调：飘字、闪色、击杀音效都不该分两套
        this.reinforcements?.update(dtMs, this.enemies.active, {
            ...hooks,
            onRemove: (soldier) => this.options.onReinforcementRemoved?.(soldier),
        });
    }

    snapshot(): BattleSnapshot {
        return {
            status: this.status,
            levelId: this.level.id,
            mode: this.mode,
            lives: this.lives,
            maxLives: this.maxLives,
            cash: this.cash,
            wave: this.waves.wave,
            waves: this.level.modes[this.mode]?.waves.length ?? 0,
            pending: this.waves.isStarted ? this.waves.pending : this.pendingTotal(),
            alive: this.enemies.count,
            towers: this.towerMap.size,
            waitingForStart: this.waves.waitingForStart,
            countdownMs: this.waves.nextWaveInMs,
            countdownTotalMs: this.waves.nextWaveDelayMs,
            wavesLeft: this.waves.wavesLeft,
            soldiers: [...this.barracks.values()].reduce((n, b) => n + b.aliveCount, 0),
            reinforcements: this.reinforcements?.aliveCount ?? 0,
            reinforceReadyMs: this.reinforcements?.coolDownLeftMs ?? 0,
            fireballReadyMs: this.fireball?.coolDownLeftMs ?? 0,
        };
    }

    private pendingTotal(): number {
        const mode = pickMode(this.level, this.mode);
        return mode.waves.reduce((n, wave) => n + wave.spawns.reduce((m, spawn) => m + spawn.count, 0), 0);
    }

    private setStatus(status: BattleStatus): void {
        if (this.status === status) return;
        this.status = status;
        this.options.onStatus?.(status);
    }
}
