import type { EnemyStat } from '../balance.js';
import type { PathData } from '../level.js';
import { PathWalker } from './path.js';

/**
 * 敌人逻辑（原作 `Enemy.as` 的等价物）。
 *
 * 只做逻辑：位置、血量、护甲、死亡与漏怪。显示由插件画，避免这个文件碰渲染器。
 * 三条语义照原作：
 * 1. 移动交给 `PathWalker`（容差、隧道加速、入口不可选中都在那儿）。
 * 2. 伤害先算闪避，再按护甲类型减免：物理 `damage - armor*damage/100`，
 *    魔法用 `magicArmor`，真伤不减免（`Enemy.getArmorDamage`）。
 * 3. 死亡给钱、漏怪扣命，两者由 `EnemyManager` 的回调抛给战斗层。
 */

export type DamageType = 'physical' | 'magic' | 'true';

export type EnemyState = 'walking' | 'dying';

export interface EnemyOptions {
    /** 数值表里的一条（已含 px/s 速度与血量） */
    stat: EnemyStat;
    path: PathData;
    /** 走的是第几条路径（给塔/特效定位用） */
    pathIndex: number;
    /** 生命倍率（难度系数） */
    healthScale?: number;
    /** 速度倍率（原作没有，给调试用） */
    speedScale?: number;
}

export interface DamageResult {
    /** 实际扣掉的血量（闪避成功是 0） */
    applied: number;
    dodged: boolean;
    died: boolean;
}

let nextId = 1;

export class Enemy {
    readonly id: number;
    readonly stat: EnemyStat;
    readonly pathIndex: number;
    readonly walker: PathWalker;

    hp: number;
    readonly maxHp: number;
    state: EnemyState = 'walking';
    /** 死亡动画还要播多久（毫秒），播完由管理器移除 */
    dyingMs = 0;
    /** 累计受到的伤害，HUD/调试用 */
    damageTaken = 0;
    /** 赏金是否已经结算（死亡动画期间只给一次） */
    rewardGiven = false;
    /**
     * 被哪个士兵缠住（`Soldier.id`）。非 null 时**当帧不前进**——
     * 每帧由 `EnemyManager.clearBlocks()` 清零、再由士兵系统重新占位，所以士兵死了不会永久卡住敌人。
     */
    blockedBy: number | null = null;

    constructor(options: EnemyOptions) {
        this.id = nextId;
        nextId += 1;
        this.stat = options.stat;
        this.pathIndex = options.pathIndex;
        const healthScale = options.healthScale ?? 1;
        this.maxHp = Math.max(1, Math.round(options.stat.health * healthScale));
        this.hp = this.maxHp;
        this.walker = new PathWalker({
            path: options.path,
            speed: options.stat.speed * (options.speedScale ?? 1),
        });
    }

    get x(): number {
        return this.walker.x;
    }

    get y(): number {
        return this.walker.y;
    }

    get alive(): boolean {
        return this.state === 'walking' && this.hp > 0;
    }

    /** 可被塔选中：走过了入口缓冲、还没进入终点隐藏区 */
    get selectable(): boolean {
        return this.alive && this.walker.active && !this.walker.hidden;
    }

    /**
     * 一帧推进。返回 `leaked` 表示这只走到终点（调用方扣命并移除）。
     * 死亡动画期间不移动，也不重复触发漏怪。
     */
    update(dtMs: number): { leaked: boolean } {
        if (this.state === 'dying') {
            this.dyingMs -= dtMs;
            return { leaked: false };
        }
        if (!this.alive) return { leaked: false };

        // 被士兵缠住就原地打，不前进（缠斗由士兵系统用 blockedBy 标记）
        if (this.blockedBy === null) this.walker.update(dtMs);
        if (this.walker.done) {
            this.state = 'dying';
            this.dyingMs = 0;
            return { leaked: true };
        }
        return { leaked: false };
    }

    takeDamage(amount: number, type: DamageType = 'physical'): DamageResult {
        if (!this.alive) return { applied: 0, dodged: false, died: false };

        // 闪避是百分比（原作 dodge），先判
        if (this.stat.dodge > 0 && Math.random() * 100 < this.stat.dodge) {
            return { applied: 0, dodged: true, died: false };
        }

        let armor = 0;
        if (type === 'physical') armor = this.stat.armor;
        else if (type === 'magic') armor = this.stat.magicArmor;
        const raw = Math.max(0, amount - (armor * amount) / 100);
        // 实际扣血不超过剩余血量：飘字要显示 -20 而不是 -500（超杀不该出现在反馈里）
        const applied = Math.min(raw, this.hp);

        this.hp = Math.max(0, this.hp - applied);
        this.damageTaken += applied;
        if (this.hp <= 0) {
            this.state = 'dying';
            this.dyingMs = 900;
            return { applied, dodged: false, died: true };
        }
        return { applied, dodged: false, died: false };
    }
}

export interface EnemyManagerOptions {
    healthScale?: number;
    speedScale?: number;
    /** 漏怪：调用方扣命 */
    onLeak?(enemy: Enemy): void;
    /** 死亡：调用方发赏金 */
    onKill?(enemy: Enemy): void;
}

/** 敌人集合：负责生成、逐帧推进、移除（含死亡动画的延迟移除） */
export class EnemyManager {
    private readonly options: EnemyManagerOptions;
    private readonly list: Enemy[] = [];

    constructor(options: EnemyManagerOptions = {}) {
        this.options = options;
    }

    spawn(stat: EnemyStat, path: PathData, pathIndex: number): Enemy {
        const enemy = new Enemy({
            stat,
            path,
            pathIndex,
            healthScale: this.options.healthScale,
            speedScale: this.options.speedScale,
        });
        this.list.push(enemy);
        return enemy;
    }

    /** 每帧开头清一次缠斗标记：不这么做，士兵卖掉/死掉后敌人会永久停在原地 */
    clearBlocks(): void {
        for (const enemy of this.list) {
            if (enemy.blockedBy !== null) enemy.blockedBy = null;
        }
    }

    update(dtMs: number): void {
        for (let i = this.list.length - 1; i >= 0; i -= 1) {
            const enemy = this.list[i]!;
            const { leaked } = enemy.update(dtMs);
            if (leaked) {
                this.options.onLeak?.(enemy);
                this.list.splice(i, 1);
                continue;
            }
            // 被打死的才发赏金；漏怪只扣命，不给钱
            if (enemy.state === 'dying' && enemy.dyingMs > 0 && !enemy.rewardGiven) {
                enemy.rewardGiven = true;
                this.options.onKill?.(enemy);
            }
            if (enemy.state === 'dying' && enemy.dyingMs <= 0) {
                this.list.splice(i, 1);
            }
        }
    }

    /** 供选敌遍历（活的） */
    get active(): readonly Enemy[] {
        return this.list;
    }

    /** 含正在播死亡动画的（画图用） */
    get all(): readonly Enemy[] {
        return this.list;
    }

    get count(): number {
        return this.list.length;
    }

    clear(): void {
        this.list.length = 0;
    }
}
