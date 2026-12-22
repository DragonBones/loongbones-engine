import type { BalanceTowerLevel } from '../balance.js';
import type { SlotData } from '../level.js';
import type { Enemy } from './enemies.js';

/**
 * 塔的瞄准与开火（原作 `Tower.as` 的等价物）。
 *
 * 两个容易做错的地方：
 * 1. 射程是**椭圆**：`w = range`、`h = range × rangeRatio`，圆心在塔位上方 10px
 *    （原作 `new Ellipse(x - w/2, y - 10 - h/2, w, h)`）。写成圆会让上下方向的覆盖失真。
 * 2. 选敌不是「最近的」，而是**最靠近终点的**（原作比较 `road.length - currentNode` 取最大）。
 *    否则一群怪挤在一起时塔会一直打最后面的那只。
 */

export interface TowerOptions {
    family: string;
    level: number;
    slot: SlotData;
    stage: BalanceTowerLevel;
    /** 射程椭圆短轴系数（配置 `rules.rangeRatio`，原作 0.7） */
    rangeRatio: number;
    /** 本关允许的最高等级（超过就不许升，M2 用） */
    maxLevel: number;
    /** 能否打飞行单位（原作 archers/engineers 不能，mages 能） */
    canTargetFlying?: boolean;
}

export interface Shot {
    tower: Tower;
    target: Enemy;
    damage: number;
    kind: 'physical' | 'magic';
}

/** 点是否落在射程椭圆里（圆心上移 10px，与绘制的高亮圈同一个函数） */
export function inRangeEllipse(
    towerX: number,
    towerY: number,
    range: number,
    rangeRatio: number,
    x: number,
    y: number,
): boolean {
    const rx = range / 2;
    const ry = (range * rangeRatio) / 2;
    if (rx <= 0 || ry <= 0) return false;
    const dx = (x - towerX) / rx;
    const dy = (y - (towerY - 10)) / ry;
    return dx * dx + dy * dy <= 1;
}

export class Tower {
    readonly family: string;
    readonly slot: SlotData;
    level: number;
    private stage: BalanceTowerLevel;
    private readonly rangeRatio: number;
    /** 本关允许升到的级数（原作 `mode.maxTowerLevel`）：UI 靠它判断「本关未解锁」 */
    readonly maxLevel: number;
    private readonly canTargetFlying: boolean;

    /** 距下次开火还要等多久（毫秒） */
    cooldownMs = 0;
    /** 累计投入，用于出售返还（原作按累计投入 × 0.6） */
    invested: number;
    /** 朝向（弧度，给炮口/箭矢用） */
    aim = 0;
    kills = 0;

    constructor(options: TowerOptions) {
        this.family = options.family;
        this.slot = options.slot;
        this.level = options.level;
        this.stage = options.stage;
        this.rangeRatio = options.rangeRatio;
        this.maxLevel = options.maxLevel;
        this.canTargetFlying = options.canTargetFlying ?? true;
        this.invested = options.stage.cost;
    }

    get x(): number {
        return this.slot.x;
    }

    get y(): number {
        return this.slot.y;
    }

    get range(): number {
        return this.stage.range;
    }

    /** 当前等级数值（面板展示伤害/射速用） */
    get spec(): BalanceTowerLevel {
        return this.stage;
    }

    get canUpgrade(): boolean {
        return this.level < this.maxLevel;
    }

    /** 打得到的敌人才参与选敌 */
    canHit(enemy: Enemy): boolean {
        if (!enemy.selectable) return false;
        if (enemy.stat.isFlying && !this.canTargetFlying) return false;
        return inRangeEllipse(this.x, this.y, this.range, this.rangeRatio, enemy.x, enemy.y);
    }

    /** 射程内最靠近终点的敌人（同进度按 id 稳定，避免同帧抖动） */
    pickTarget(enemies: readonly Enemy[]): Enemy | null {
        let best: Enemy | null = null;
        let bestProgress = -1;
        for (const enemy of enemies) {
            if (!this.canHit(enemy)) continue;
            const progress = enemy.walker.progress;
            if (progress > bestProgress || (progress === bestProgress && best !== null && enemy.id < best.id)) {
                best = enemy;
                bestProgress = progress;
            }
        }
        return best;
    }

    update(dtMs: number, enemies: readonly Enemy[]): Shot | null {
        if (this.cooldownMs > 0) this.cooldownMs -= dtMs;
        const target = this.pickTarget(enemies);
        if (!target) return null;
        this.aim = Math.atan2(target.y - this.y, target.x - this.x);
        if (this.cooldownMs > 0) return null;

        this.cooldownMs += this.stage.reloadMs;
        const damage =
            this.stage.minDamage + Math.random() * Math.max(0, this.stage.maxDamage - this.stage.minDamage);
        return {
            tower: this,
            target,
            damage,
            kind: this.family === 'mages' ? 'magic' : 'physical',
        };
    }

    /** 升级沿用 M2；这里先把数值切换收在一处，插件只管调用 */
    applyUpgrade(next: BalanceTowerLevel): void {
        this.level += 1;
        this.stage = next;
        this.invested += next.cost;
        this.cooldownMs = 0;
    }

    /** 出售返还（原作 0.6 × 累计投入，向整取整） */
    sellValue(sellPercent: number): number {
        return Math.floor(this.invested * sellPercent);
    }

    /** 升级还要几级（HUD/面板用） */
    get levelsLeft(): number {
        return Math.max(0, this.maxLevel - this.level);
    }
}
