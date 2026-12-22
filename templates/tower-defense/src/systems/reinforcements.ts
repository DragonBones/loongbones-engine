import type { Point } from '../level.js';
import type { Enemy } from './enemies.js';
import { Soldier, type SoldierHooks, type SoldierStat } from './soldiers.js';

/**
 * 召唤援军（原作 `PowerReinforcement` + `PowerPointerFarmer`）。
 *
 * 原作是**全局技能**（不是兵营的技能）：底部技能图标点一下 → 再点地图 → 在落点附近
 * 冒出 2 个农民兵，他们会自己挡路、自己和哥布林互砍，20 秒后消失，技能冷却 10 秒。
 *
 * 三条照原作：
 * 1. **落点必须在路边**（`canFirePower`：到任一路径节点 < 30px）；落在草地上不给放。
 * 2. **两个兵左右分开**（`createPower`：`(x+7,y+7)` 与 `(x-7,y-7)`）。原作还有第三只
 *    （付费加成 `pcExtraReinforcement`），首版不做。
 * 3. **到时间就消失**（`lifeTime = 20s`），不是被打死——所以数值里 `respawnMs = ∞`，
 *    死了也不复活，直接从名单里摘掉。
 *
 * 和 `barracks.ts` 一样只做规则：谁来画、怎么画是插件的事。
 */

export interface ReinforcementStat extends SoldierStat {
    /** 冷却（原作 `powers.farmers.coolDown = 10s`） */
    coolDownMs: number;
    /** 存活时长（原作 `lifeTime = 20s`） */
    lifeTimeMs: number;
    /** 一次召唤几个（原作固定 2） */
    count: number;
    /** 两个兵的落点偏移（原作 ±7） */
    spread: number;
}

export interface ReinforcementOptions {
    /** 距离路径多远内可以放（原作 30px） */
    castRange?: number;
}

/** 召唤一次的结果：UI 只关心能不能放、为什么不能 */
export interface CastResult {
    ok: boolean;
    reason?: string;
    /** 这次真的召唤出来的兵 */
    spawned?: Soldier[];
}

export class ReinforcementSquad {
    readonly stat: ReinforcementStat;
    /** 场上活着的援军（含正在打架的） */
    private readonly members: Soldier[] = [];
    /** 死了之后还要留多久让死亡帧播完（援军不复活，播完就摘） */
    private readonly dyingMs = new Map<number, number>();
    /** 死亡帧停留时长（30fps × 8 帧 ≈ 270ms，够看清倒地） */
    private readonly deathLingerMs = 320;
    /** 冷却还剩多少毫秒 */
    coolDownLeftMs = 0;
    private readonly castRange: number;
    private seq = 0;

    constructor(stat: ReinforcementStat, options: ReinforcementOptions = {}) {
        this.stat = stat;
        this.castRange = options.castRange ?? 30;
    }

    get soldiers(): readonly Soldier[] {
        return this.members;
    }

    get ready(): boolean {
        return this.coolDownLeftMs <= 0;
    }

    /** 活着的数量（HUD 用） */
    get aliveCount(): number {
        return this.members.filter((soldier) => !soldier.expired && soldier.state !== 'dead').length;
    }

    /**
     * 落点校验：离路太远就不给放。
     * `distance` 由调用方算（路径数据在 Level 里，这个类不碰关卡）。
     */
    canCastAt(distanceToPath: number): CastResult {
        if (!this.ready) return { ok: false, reason: `援军冷却中（${Math.ceil(this.coolDownLeftMs / 1000)}s）` };
        if (distanceToPath > this.castRange) return { ok: false, reason: '援军只能放在路边' };
        return { ok: true };
    }

    /** 真正落地：按 ±spread 摆两个兵，冷却从这一帧开始算 */
    cast(point: Point): Soldier[] {
        const { count, spread, lifeTimeMs } = this.stat;
        const spawned: Soldier[] = [];
        for (let i = 0; i < Math.max(1, count); i += 1) {
            // 原作两点：(+7,+7) 与 (-7,-7)。3 只以上沿同一条对角线继续排开，别叠成一坨
            const k = Math.floor(i / 2) + 1;
            const sign = i % 2 === 0 ? 1 : -1;
            const at = { x: point.x + sign * spread * k, y: point.y + sign * spread * k };
            const soldier = new Soldier(this.seq, at, at, this.stat, { lifeMs: lifeTimeMs });
            this.seq += 1;
            // 落地就朝右，等索敌再翻面
            soldier.facing = 1;
            this.members.push(soldier);
            spawned.push(soldier);
        }
        this.coolDownLeftMs = Math.max(0, this.stat.coolDownMs);
        return spawned;
    }

    /**
     * 推进：冷却倒数 + 每个援军自己的行为。
     * 到时间/被打死的从名单里摘掉并回调 `onRemove`（插件据此销毁视图）。
     */
    update(
        dtMs: number,
        enemies: readonly Enemy[],
        hooks: SoldierHooks & { onRemove?(soldier: Soldier): void } = {},
    ): void {
        if (this.coolDownLeftMs > 0) this.coolDownLeftMs = Math.max(0, this.coolDownLeftMs - dtMs);
        if (this.members.length === 0) return;
        for (let i = this.members.length - 1; i >= 0; i -= 1) {
            const soldier = this.members[i]!;
            // 已经死了的：只倒计时「尸体留多久」，不再跑行为（兵营的兵会复活，援军不会）
            const dying = this.dyingMs.get(soldier.id);
            if (dying !== undefined) {
                const left = dying - dtMs;
                if (left <= 0) {
                    this.dyingMs.delete(soldier.id);
                    this.members.splice(i, 1);
                    hooks.onRemove?.(soldier);
                } else {
                    this.dyingMs.set(soldier.id, left);
                }
                continue;
            }

            soldier.update(dtMs, enemies, this.stat, hooks);
            if (soldier.expired) {
                // 到时间消失：没有死亡帧，直接摘
                this.members.splice(i, 1);
                hooks.onRemove?.(soldier);
            } else if (soldier.state === 'dead') {
                this.dyingMs.set(soldier.id, this.deathLingerMs);
            }
        }
    }

    /** 清场（重开/退出关卡）：松绑所有被缠住的敌人再丢名单 */
    dispose(): void {
        for (const soldier of this.members) soldier.release();
        this.members.length = 0;
        this.coolDownLeftMs = 0;
    }
}
