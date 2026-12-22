import { z } from '@loongbones-engine/config';

/**
 * 数值表（`public/balance.json`）。
 *
 * 字段由 `game/kingdom/scripts/extract-balance.mjs` 从原作 `game_settings.json` 归一而来：
 * 时间全是 `*Ms`、速度是 px/s、兵营血量已抽成数字 + 难度系数。
 * 这里只声明首版（第 1 关）真正会读的字段，其余用 `passthrough` 留着，
 * 免得下次要用进阶塔的字段时又得改 schema。
 */

export const towerLevelSchema = z
    .object({
        cost: z.number().nonnegative(),
        range: z.number().positive(),
        minDamage: z.number(),
        maxDamage: z.number(),
        reloadMs: z.number().positive(),
        // ---- 兵营专用（其它系的等级里没有这些字段）----
        /** 士兵血量（已乘过难度系数） */
        health: z.number().positive().optional(),
        /** 士兵护甲：百分比减伤，和敌人 `armor` 同一套算法 */
        armor: z.number().nonnegative().optional(),
        /** 士兵死亡后多久复活 */
        respawnMs: z.number().nonnegative().optional(),
        /** 每秒回血 / 回血间隔 */
        regen: z.number().nonnegative().optional(),
        regenReloadMs: z.number().positive().optional(),
        /** 集结点能拖多远（原作 `rangeRally`，M4 先只读） */
        rangeRally: z.number().positive().optional(),
    })
    .passthrough();

export const towerFamilySchema = z
    .object({
        // 原作里有的系 building 是空对象（成本直接写在 level1.cost 上），所以字段全部可选
        building: z
            .object({
                cost: z.number().nonnegative().optional(),
                buildMs: z.number().positive().optional(),
            })
            .passthrough()
            .optional(),
        levels: z.array(towerLevelSchema).min(1),
        advanced: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export const enemyStatSchema = z
    .object({
        id: z.string().min(1),
        health: z.number().positive(),
        armor: z.number().nonnegative().default(0),
        magicArmor: z.number().nonnegative().default(0),
        dodge: z.number().nonnegative().default(0),
        /** px/s */
        speed: z.number().positive(),
        gold: z.number().nonnegative().default(0),
        cost: z.number().nonnegative().default(1),
        isFlying: z.boolean().default(false),
        minDamage: z.number().nonnegative().default(0),
        maxDamage: z.number().nonnegative().default(0),
        attackReloadTimeMs: z.number().positive().default(1000),
    })
    .passthrough();

/**
 * 全局技能「召唤援军」（原作 `powers.farmers` + `PowerReinforcement`）。
 *
 * 字段全是原作的语义：`coolDown 10s` / `lifeTime 20s` / 一次 2 个 / 落点距路 < 30px。
 * 首版只做 0 级（农民兵），进阶的 L2/L3/L4 民兵在 `balance.json` 里另有键，暂不读。
 */
export const reinforcementPowerSchema = z
    .object({
        /** 冷却（原作 `coolDown = 10 * framesRate`） */
        coolDownMs: z.number().nonnegative().default(10000),
        /** 存活时长，到点消失（原作 `lifeTime = 20 * framesRate`） */
        lifeTimeMs: z.number().positive().default(20000),
        health: z.number().positive().default(30),
        armor: z.number().nonnegative().default(0),
        minDamage: z.number().nonnegative().default(1),
        maxDamage: z.number().nonnegative().default(2),
        reloadMs: z.number().positive().default(1000),
        /** 索敌椭圆直径（`range × rangeRatio`，和士兵同一套） */
        range: z.number().positive().default(100),
        regen: z.number().nonnegative().default(0),
        regenReloadMs: z.number().positive().default(1000),
        /** 一次召唤几个（原作固定 2） */
        count: z.number().int().positive().default(2),
        /** 两个兵的落点偏移（原作 ±7px） */
        spread: z.number().nonnegative().default(7),
        /** 落点到路径的最大距离（原作 30px） */
        castRange: z.number().positive().default(30),
    })
    .passthrough();

/**
 * 全局技能「落石」（原作 `powers.fireball`）。
 *
 * 原作一串：冷却 80s、一次 3 颗（每 10 帧一颗）、每颗 ±15px 散布、
 * 落点炸直径 100 的椭圆（纵向 ×rangeRatio）、30~60 物理伤害。
 */
export const fireballPowerSchema = z
    .object({
        /** 冷却（原作 `coolDown = 80 * framesRate`） */
        coolDownMs: z.number().nonnegative().default(80000),
        minDamage: z.number().nonnegative().default(30),
        maxDamage: z.number().nonnegative().default(60),
        /** 爆炸椭圆直径 */
        range: z.number().positive().default(100),
        /** 一次几颗（原作 31 帧控制器里每 10 帧一颗） */
        meteors: z.number().int().positive().default(3),
        intervalMs: z.number().nonnegative().default(333),
        /** 落点/起点散布（±px，原作 `minDesviation 0 / maxDesviation 15`） */
        scatter: z.number().nonnegative().default(15),
        /** 从天上落到地面要多久（原作靠逐帧加速度，约 40 帧 ≈ 1333ms，这里收短到 700ms） */
        fallMs: z.number().positive().default(700),
        /** 爆炸帧留多久（纯表现） */
        boomMs: z.number().positive().default(400),
    })
    .passthrough();

export const powersSchema = z
    .object({
        reinforcements: reinforcementPowerSchema.optional(),
        fireball: fireballPowerSchema.optional(),
    })
    .passthrough()
    .default({});

export const balanceSchema = z
    .object({
        globals: z
            .object({
                framesRate: z.number().positive().default(30),
                rangeRatio: z.number().positive().default(0.7),
                sellPercent: z.number().min(0).max(1).default(0.6),
                buildingTimeMs: z.number().positive().default(1000),
                minSpeed: z.number().positive().default(2),
                /** 集结点离道路的最大距离（原作 `TowerRallyPoint.canPlace` 里的 30） */
                rallyToPathRange: z.number().positive().default(30),
                difficulty: z.record(z.string(), z.unknown()).optional(),
            })
            .passthrough()
            .default({}),
        towers: z.record(z.string(), towerFamilySchema),
        enemies: z.record(z.string(), enemyStatSchema),
        powers: powersSchema,
    })
    .passthrough();

export type Balance = z.infer<typeof balanceSchema>;
export type BalanceTowerFamily = z.infer<typeof towerFamilySchema>;
export type BalanceTowerLevel = z.infer<typeof towerLevelSchema>;
export type EnemyStat = z.infer<typeof enemyStatSchema>;
export type ReinforcementPower = z.infer<typeof reinforcementPowerSchema>;
export type FireballPower = z.infer<typeof fireballPowerSchema>;

export function parseBalance(source: unknown): Balance {
    const result = balanceSchema.safeParse(source);
    if (!result.success) {
        const issues = result.error.issues
            .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
            .join('; ');
        throw new Error(`数值表不合法：${issues}`);
    }
    return result.data;
}
