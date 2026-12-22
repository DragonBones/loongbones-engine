import type { Enemy } from './enemies.js';

/**
 * 全局技能「落石」（原作 `PowerFireball` + `FireballControler` + `Fireball`）。
 *
 * 原作的行为读出来是这样：
 * - 点一下地图 → 一个 31 帧的「雨控制器」，**每 10 帧放一颗火球**（30fps 下 = 3 颗，间隔 333ms）；
 * - 每颗火球从画面顶端 `y = 0`、水平方向 ±15px 随机偏一点落下，落点也各有 ±15px 散布；
 * - 落到地面炸一个 `range = 100`（直径）× `rangeRatio` 的椭圆，30~60 物理伤害；
 * - 冷却 **80 秒**（原作 `powers.fireball.coolDown = 80 * framesRate`）——所以一关最多用一两次。
 *
 * 这里只做「点一下、下三颗、炸三下」这条主链，原作的进阶（余火 ScorchedEarth、
 * 天崩 Cataclysm 的落点改到路径上）属于关卡外的技能升级，数值先留在 `balance.json` 里不读。
 */

export interface FireballStat {
    coolDownMs: number;
    minDamage: number;
    maxDamage: number;
    /** 爆炸椭圆**直径**（和塔/士兵同一套语义） */
    range: number;
    rangeRatio: number;
    /** 一次几颗 */
    meteors: number;
    /** 每颗之间的间隔 */
    intervalMs: number;
    /** 落点散布（±px） */
    scatter: number;
    /** 从天上落到地面要多久 */
    fallMs: number;
    /** 爆炸帧留多久（纯表现，视图层用） */
    boomMs: number;
}

export interface Meteor {
    id: number;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    /** 0..1 下落进度（平方缓入，看起来是加速砸下来的） */
    progress: number;
}

export interface FireballHarm {
    enemy: Enemy;
    applied: number;
    died: boolean;
    dodged: boolean;
}

export interface FireballHooks {
    /** 一颗火球开始下落（视图层建精灵、播 `travel`） */
    onMeteor?(meteor: Meteor): void;
    /** 一颗火球落地（视图层把精灵切到 `hit`、画坑、飘字） */
    onImpact?(meteor: Meteor, harmed: readonly FireballHarm[]): void;
}

export class FireballRain {
    ready = true;
    coolDownLeftMs = 0;
    /** 正在下落的火球；落地那帧就摘掉，爆炸交给视图层播完 */
    readonly meteors: Meteor[] = [];

    private readonly queue: { delayMs: number; toX: number; toY: number }[] = [];
    private nextId = 1;

    constructor(
        private readonly stat: FireballStat,
        private readonly hooks: FireballHooks = {},
        private readonly random: () => number = Math.random,
    ) {}

    /**
     * 在某点召唤一场落石。成功返回 true（此时已经进冷却）。
     *
     * 和召唤援军不同，落石**没有落点限制**：草地里也能砸（原作 `PowerPointerFireball`
     * 只重写了 `createPower`，没有 `canFirePower` 的路径判定），所以这里不做任何位置校验。
     */
    cast(point: { x: number; y: number }): boolean {
        if (!this.ready) return false;
        this.ready = false;
        this.coolDownLeftMs = this.stat.coolDownMs;
        const count = Math.max(1, this.stat.meteors);
        for (let i = 0; i < count; i += 1) {
            this.queue.push({
                delayMs: i * this.stat.intervalMs,
                toX: point.x + (this.random() - 0.5) * 2 * this.stat.scatter,
                toY: point.y + (this.random() - 0.5) * 2 * this.stat.scatter,
            });
        }
        return true;
    }

    update(dtMs: number, enemies: readonly Enemy[]): void {
        if (!this.ready) {
            this.coolDownLeftMs = Math.max(0, this.coolDownLeftMs - dtMs);
            if (this.coolDownLeftMs <= 0) this.ready = true;
        }

        // 排队的火球按间隔一颗颗放出来
        for (const pending of this.queue) pending.delayMs -= dtMs;
        while (this.queue.length > 0 && this.queue[0]!.delayMs <= 0) {
            const next = this.queue.shift()!;
            this.spawn(next.toX, next.toY);
        }

        // 下落 → 落地
        for (let i = this.meteors.length - 1; i >= 0; i -= 1) {
            const meteor = this.meteors[i]!;
            meteor.progress = Math.min(1, meteor.progress + dtMs / Math.max(1, this.stat.fallMs));
            if (meteor.progress < 1) continue;
            this.meteors.splice(i, 1);
            // 伤害必须先算出来再交给回调：写成 `hooks.onImpact?.(meteor, this.damageAt(...))` 的话，
            // 没人订阅时可选调用会**连参数一起短路**，伤害直接不发（单测就是这么抓到的）
            const harmed = this.damageAt(meteor, enemies);
            this.hooks.onImpact?.(meteor, harmed);
        }
    }

    /** 把库存里正在飞的火球清掉（重开一局/切关） */
    dispose(): void {
        this.meteors.length = 0;
        this.queue.length = 0;
        this.ready = true;
        this.coolDownLeftMs = 0;
    }

    private spawn(toX: number, toY: number): void {
        const meteor: Meteor = {
            id: this.nextId++,
            // 电影里火球是从画面顶端斜着砸下来的：横向再偏一点，纵向从设计坐标 0 以上起步
            fromX: toX + (this.random() - 0.5) * 2 * this.stat.scatter * 2,
            fromY: -60,
            toX,
            toY,
            progress: 0,
        };
        this.meteors.push(meteor);
        this.hooks.onMeteor?.(meteor);
    }

    /** 落点椭圆内所有敌人各吃一次独立随机的伤害（原作每只敌人各 roll 一次） */
    private damageAt(meteor: Meteor, enemies: readonly Enemy[]): FireballHarm[] {
        const rx = Math.max(1, this.stat.range / 2);
        const ry = Math.max(1, (this.stat.range * this.stat.rangeRatio) / 2);
        const harmed: FireballHarm[] = [];
        for (const enemy of enemies) {
            if (!enemy.alive) continue;
            const dx = (enemy.x - meteor.toX) / rx;
            const dy = (enemy.y - meteor.toY) / ry;
            if (dx * dx + dy * dy > 1) continue;
            const amount = this.stat.minDamage + this.random() * (this.stat.maxDamage - this.stat.minDamage);
            const result = enemy.takeDamage(amount, 'physical');
            harmed.push({ enemy, applied: result.applied, died: result.died, dodged: result.dodged });
        }
        return harmed;
    }
}



