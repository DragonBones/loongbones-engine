import type { Enemy } from './enemies.js';

/**
 * 兵营士兵（原作 `SoldierStandar` / `§士兵§` 的等价物）。
 *
 * 三条行为照原作：
 * 1. **索敌**：只找 `range`（100px）内、能被挡住的（非飞行）、还没被别的士兵缠住的敌人，
 *    挑走得最远的那只（塔也是这个规则，别让三只士兵扑同一只最前面的）。
 * 2. **缠斗**：贴到 `ENGAGE_GAP` 就把敌人的 `blockedBy` 占住——敌人当帧不再前进，
 *    然后双方各按自己的冷却互砍（士兵 `reloadMs`，敌人 `attackReloadTimeMs`）。
 * 3. **复活**：士兵死亡后原地消失，`respawnMs`（10 秒）后在集结点复活、满血。
 *
 * 逻辑层不碰渲染：位置与状态给插件画，这个文件能脱离浏览器跑单测。
 */

export interface SoldierStat {
    health: number;
    armor: number;
    minDamage: number;
    maxDamage: number;
    reloadMs: number;
    respawnMs: number;
    /** 每秒回血（原作 regen / regenReloadTime） */
    regen?: number;
    regenReloadMs?: number;
    /** 索敌半径（原作 soldiers.levelN.range）。**直径**：横向总宽 range，纵向 range × rangeRatio */
    range: number;
    /** 射程椭圆短轴系数（配置 `rules.rangeRatio`，原作 0.7） */
    rangeRatio?: number;
}

export type SoldierState = 'idle' | 'moving' | 'fighting' | 'dead';

export interface SoldierHooks {
    /** 士兵打中敌人（飘字/音效） */
    onHit?(soldier: Soldier, enemy: Enemy, applied: number, died: boolean): void;
    /** 士兵挨打（受击闪色） */
    onHurt?(soldier: Soldier, enemy: Enemy, applied: number): void;
    onDeath?(soldier: Soldier): void;
    onRespawn?(soldier: Soldier): void;
    /** 临时单位到期消失（召唤的援军 20 秒后到时间，不是被打死） */
    onExpire?(soldier: Soldier): void;
}

let nextId = 1;

/** 兵营永远 3 个士兵（原作 `TowerSoldier.§_-Hk§ = 3`） */
export const SOLDIER_COUNT = 3;
/** 60 px/s：原作 `speed = 2` px/帧 @30fps */
export const SOLDIER_SPEED = 60;
/** 贴上去的距离：再近就重叠成一坨，看不出是三个士兵 */
const ENGAGE_GAP = 12;
/** 集结点周围站位的椭圆（原作 40×28，圆心在集结点下方 10px） */
const RALLY_RX = 20;
const RALLY_RY = 14;

export interface Point {
    x: number;
    y: number;
}

/** 第 index 个士兵在集结点周围站位（原作角度 180 / 300 / 60） */
export function rallySlot(rally: Point, index: number): Point {
    const angle = ((180 + index * 120) * Math.PI) / 180;
    return {
        x: rally.x + Math.cos(angle) * RALLY_RX,
        y: rally.y + 10 + Math.sin(angle) * RALLY_RY,
    };
}

export interface SoldierOptions {
    /**
     * 存活时长（毫秒）。只有**召唤出来的援军**有：原作 `powers.farmers.lifeTime = 20s`，
     * 到点直接消失（不是被打死，也不复活）。兵营的常驻士兵不填，等于永生。
     */
    lifeMs?: number;
}

export class Soldier {
    readonly id: number;
    /** 0..2：决定站位与复活顺序 */
    readonly index: number;

    x: number;
    y: number;
    /** 自己的站位点（集结点周围的小椭圆上） */
    home: Point;
    /** 兵营的集结点：索敌椭圆、回位都以它为中心 */
    rally: Point;
    hp: number;
    maxHp: number;
    state: SoldierState = 'idle';
    target: Enemy | null = null;
    /** 朝向：1 右、-1 左（插件用它翻转精灵） */
    facing = 1;
    /** 复活还剩多少毫秒（state === 'dead' 时有意义） */
    respawnLeftMs = 0;
    /** 临时单位的剩余存活时间；Infinity = 常驻 */
    lifeLeftMs = Number.POSITIVE_INFINITY;
    /** 到时间消失了（调用方把视图摘掉并从名单里删） */
    expired = false;

    private attackCdMs = 0;
    private counterCdMs = 0;
    private regenCdMs = 0;

    constructor(index: number, home: Point, rally: Point, stat: SoldierStat, options: SoldierOptions = {}) {
        this.id = nextId;
        nextId += 1;
        this.index = index;
        this.home = { ...home };
        this.rally = { ...rally };
        this.x = home.x;
        this.y = home.y;
        this.maxHp = Math.max(1, Math.round(stat.health));
        this.hp = this.maxHp;
        const life = options.lifeMs;
        if (life !== undefined && Number.isFinite(life)) this.lifeLeftMs = Math.max(0, life);
    }

    /** 升级/换装：血量上限跟着变，升级回满（原作 upgradeSoldiers 会换新单位） */
    applyStat(stat: SoldierStat): void {
        this.maxHp = Math.max(1, Math.round(stat.health));
        this.hp = this.maxHp;
        this.regenCdMs = 0;
    }

    /** 集结点变了：新站位、立刻往那儿走 */
    moveHome(home: Point, rally: Point = this.rally): void {
        this.home = { ...home };
        this.rally = { ...rally };
        if (this.state === 'idle') {
            this.x = home.x;
            this.y = home.y;
        }
    }

    /** 松开当前目标（卖塔/拆除时用） */
    release(): void {
        if (this.target && this.target.blockedBy === this.id) this.target.blockedBy = null;
        this.target = null;
    }

    update(dtMs: number, enemies: readonly Enemy[], stat: SoldierStat, hooks: SoldierHooks = {}): void {
        if (dtMs <= 0) return;

        // 临时单位（召唤援军）：到时间就退场，哪怕还有血。必须先 release，
        // 否则被它缠住的敌人会永远停在原地（原作 lifeTime 到点也是直接摘掉单位）。
        if (Number.isFinite(this.lifeLeftMs)) {
            this.lifeLeftMs -= dtMs;
            if (this.lifeLeftMs <= 0) {
                this.lifeLeftMs = 0;
                this.release();
                this.expired = true;
                this.state = 'dead';
                hooks.onExpire?.(this);
                return;
            }
        }

        if (this.state === 'dead') {
            this.respawnLeftMs -= dtMs;
            if (this.respawnLeftMs <= 0) {
                this.respawnLeftMs = 0;
                this.hp = this.maxHp;
                this.x = this.home.x;
                this.y = this.home.y;
                this.state = 'idle';
                this.attackCdMs = 0;
                this.counterCdMs = 0;
                hooks.onRespawn?.(this);
            }
            return;
        }

        // 目标失效（被打死/走掉了/被别的士兵抢走）就重新找
        if (this.target && (!this.target.alive || (this.target.blockedBy !== null && this.target.blockedBy !== this.id))) {
            this.target = null;
        }
        // 目标跑出索敌椭圆就放弃、回集结点（原作 `findEnemy` 只认椭圆内的敌人）
        if (this.target && !this.onRange(this.target, stat)) {
            this.release();
            this.target = null;
        }
        if (!this.target) this.target = this.findTarget(enemies, stat);

        if (!this.target) {
            this.walkHome(dtMs);
            this.regen(dtMs, stat);
            return;
        }

        const target = this.target;
        const dx = target.x - this.x;
        const dy = target.y - this.y;
        const dist = Math.hypot(dx, dy);
        if (dx !== 0) this.facing = dx > 0 ? 1 : -1;

        // 距离贴着阈值时必须有迟滞，否则会停在 12.0001px 上永远「在跑」却不交手
        if (dist > ENGAGE_GAP + 0.5) {
            // 三个士兵围着同一只敌人从三个方向贴上去，不然三张立绘叠成一坨
            const angle = ((90 + this.index * 120) * Math.PI) / 180;
            const aimX = target.x + Math.cos(angle) * ENGAGE_GAP;
            const aimY = target.y + Math.sin(angle) * ENGAGE_GAP;
            const adx = aimX - this.x;
            const ady = aimY - this.y;
            const adist = Math.hypot(adx, ady);
            // 走过去：速度恒定，不越过站位点
            const travel = Math.min(SOLDIER_SPEED * (dtMs / 1000), Math.max(0, adist - 0.5));
            if (adist > 0.001) {
                this.x += (adx / adist) * travel;
                this.y += (ady / adist) * travel;
            }
            this.state = 'moving';
            return;
        }

        // 贴上了：占住这只敌人，双方按各自冷却互砍
        this.state = 'fighting';
        target.blockedBy = this.id;

        const attackStep = 1000 / 60;
        this.attackCdMs -= dtMs;
        while (this.attackCdMs <= 0) {
            this.attackCdMs += Math.max(attackStep, stat.reloadMs);
            const damage = this.roll(stat.minDamage, stat.maxDamage);
            const result = target.takeDamage(damage, 'physical');
            hooks.onHit?.(this, target, result.applied, result.died);
            if (result.died) {
                this.target = null;
                this.attackCdMs = 0;
                return;
            }
        }

        // 敌人的反击：用敌人自己的 min/maxDamage 与 attackReloadTimeMs，按士兵护甲减免
        this.counterCdMs -= dtMs;
        while (this.counterCdMs <= 0) {
            this.counterCdMs += Math.max(attackStep, target.stat.attackReloadTimeMs);
            const raw = this.roll(target.stat.minDamage, target.stat.maxDamage);
            const applied = Math.max(0, raw - (stat.armor * raw) / 100);
            if (applied > 0) {
                this.hp = Math.max(0, this.hp - applied);
                hooks.onHurt?.(this, target, applied);
            }
            if (this.hp <= 0) {
                this.die(stat, hooks);
                return;
            }
        }
    }

    /**
     * 索敌椭圆（照原作 `onRange`）：圆心是**集结点**、下移 10px，
     * 横向直径 `range`、纵向 `range × rangeRatio`——不是以士兵自己为中心的正圆。
     */
    private onRange(enemy: Enemy, stat: SoldierStat): boolean {
        const rx = Math.max(1, stat.range / 2);
        const ry = Math.max(1, (stat.range * (stat.rangeRatio ?? 0.7)) / 2);
        const dx = (enemy.x - this.rally.x) / rx;
        const dy = (enemy.y - (this.rally.y + 10)) / ry;
        return dx * dx + dy * dy <= 1;
    }

    private findTarget(enemies: readonly Enemy[], stat: SoldierStat): Enemy | null {
        let best: Enemy | null = null;
        for (const enemy of enemies) {
            if (!enemy.alive || !enemy.selectable) continue;
            if (enemy.stat.isFlying) continue;
            if (enemy.blockedBy !== null) continue;
            if (!this.onRange(enemy, stat)) continue;
            if (!best || enemy.walker.index > best.walker.index) best = enemy;
        }
        return best;
    }

    private walkHome(dtMs: number): void {
        const dx = this.home.x - this.x;
        const dy = this.home.y - this.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.5) {
            this.x = this.home.x;
            this.y = this.home.y;
            this.state = 'idle';
            return;
        }
        const travel = Math.min(SOLDIER_SPEED * (dtMs / 1000), dist);
        this.x += (dx / dist) * travel;
        this.y += (dy / dist) * travel;
        this.state = 'moving';
    }

    private regen(dtMs: number, stat: SoldierStat): void {
        const per = stat.regen ?? 0;
        if (per <= 0 || this.hp >= this.maxHp) return;
        this.regenCdMs += dtMs;
        const every = Math.max(1, stat.regenReloadMs ?? 1000);
        while (this.regenCdMs >= every) {
            this.regenCdMs -= every;
            this.hp = Math.min(this.maxHp, this.hp + per);
        }
    }

    private die(stat: SoldierStat, hooks: SoldierHooks): void {
        this.release();
        this.state = 'dead';
        this.hp = 0;
        this.respawnLeftMs = Math.max(0, stat.respawnMs);
        this.attackCdMs = 0;
        this.counterCdMs = 0;
        hooks.onDeath?.(this);
    }

    private roll(min: number, max: number): number {
        if (max <= min) return min;
        return min + Math.round(Math.random() * (max - min));
    }
}
