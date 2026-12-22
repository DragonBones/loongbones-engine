import type { Point } from '../level.js';
import type { Enemy } from './enemies.js';
import { SOLDIER_COUNT, Soldier, rallySlot, type SoldierHooks, type SoldierStat } from './soldiers.js';

/**
 * 兵营运行时：一个兵营 = 3 个士兵 + 一个集结点。
 *
 * 分成两个文件是因为它们解决不同问题：
 * - `soldiers.ts`：单个士兵的行为（索敌/缠斗/复活），可以单独测；
 * - 这里：兵营这一级的账——士兵编队、升级换装、集结点搬移、卖塔时松开目标。
 *
 * 技能（陨石/召唤/治疗）仍在 `Powers` 里留空，等 M4 的技能阶段再补。
 */

export class Barracks {
    readonly slotId: string;
    level = 1;
    /** 集结点（可拖；不拖就是关卡数据里给的默认值） */
    rally: Point;
    readonly soldiers: Soldier[] = [];

    private stat: SoldierStat;

    constructor(slotId: string, rally: Point, stat: SoldierStat) {
        this.slotId = slotId;
        this.rally = { ...rally };
        this.stat = stat;
        for (let i = 0; i < SOLDIER_COUNT; i += 1) {
            this.soldiers.push(new Soldier(i, rallySlot(this.rally, i), this.rally, stat));
        }
    }

    get soldierStat(): SoldierStat {
        return this.stat;
    }

    /** 升级：换装 + 回满血（原作 `upgradeSoldiers` 直接换新单位） */
    setLevel(level: number, stat: SoldierStat): void {
        this.level = level;
        this.stat = stat;
        for (const soldier of this.soldiers) soldier.applyStat(stat);
    }

    /** 拖集结点：三个士兵重新站位（正在缠斗的也先站住，下帧再回） */
    setRally(point: Point): void {
        this.rally = { ...point };
        this.soldiers.forEach((soldier, index) => soldier.moveHome(rallySlot(this.rally, index), this.rally));
    }

    update(dtMs: number, enemies: readonly Enemy[], hooks: SoldierHooks = {}): void {
        for (const soldier of this.soldiers) soldier.update(dtMs, enemies, this.stat, hooks);
    }

    /** 卖塔/拆除：松开所有被缠住的敌人，否则它们会停着不走 */
    dispose(): void {
        for (const soldier of this.soldiers) soldier.release();
    }

    /** 活着的士兵数（HUD / 面板显示用） */
    get aliveCount(): number {
        return this.soldiers.filter((soldier) => soldier.state !== 'dead').length;
    }
}

export interface PowerResult {
    ok: boolean;
    reason?: string;
}

export interface PowerSpec {
    id: string;
    name: string;
    cost?: number;
}

/**
 * 技能系统占位。
 *
 * `cast()` 永远返回 `ok: false` + 原因，这样：
 * - UI 不会因为点了技能就扣钱（还没扣钱的地方）；
 * - 测试能断言"留空实现是可预期的，不是崩了"。
 */
export class Powers {
    readonly specs: readonly PowerSpec[];

    constructor(specs: readonly PowerSpec[] = []) {
        this.specs = specs;
    }

    has(id: string): boolean {
        return this.specs.some((spec) => spec.id === id);
    }

    /**
     * TODO(M4-技能)：落石/召唤/强化三类技能共用这个入口。
     * 需要先定：作用半径、伤害、冷却、金币价格、飞行单位是否受影响。
     */
    cast(id: string, _x: number, _y: number): PowerResult {
        if (!this.has(id)) return { ok: false, reason: `没有这个技能：${id}` };
        return { ok: false, reason: '技能尚未实现（M4）' };
    }
}
