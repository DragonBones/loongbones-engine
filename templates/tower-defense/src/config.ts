import { defineConfig, z, type Config } from '@loongbones-engine/config';

/**
 * 塔防模板的工程级配置（`game.config.json`）。
 *
 * 这里只放「一关也不改」的东西：设计分辨率、数据文件地址、规则常量、调试开关。
 * 关卡本体（塔位/路径/波次）在 `level.json`，数值表（塔/敌/技能）在 `balance.json`，
 * 两者都由 `scripts/extract-levels.mjs` 从原作数据生成，不要手写。
 */
export const towerDefenseSchema = z.object({
    design: z.object({
        width: z.number().positive(),
        height: z.number().positive(),
    }),
    level: z.object({
        /** 关卡文档地址，相对页面根目录 */
        url: z.string().min(1),
    }),
    balance: z
        .object({
            /** 塔/敌/技能数值表地址 */
            url: z.string().min(1),
        })
        .optional(),
    art: z
        .object({
            /** 地形底图；带 `{level}` 占位符时按当前关卡号替换（原作一关一张位图） */
            background: z.string().min(1).optional(),
            /** 单位序列帧目录，末尾带斜杠 */
            units: z.string().min(1).optional(),
            /** 界面美术目录（原作 HUD / 底栏 / 技能图标 / 建造轮盘），末尾带斜杠 */
            ui: z.string().min(1).optional(),
            /** 可点装饰物（风车/羊）序列帧目录，末尾带斜杠；默认 `art/deco/` */
            decor: z.string().min(1).optional(),
        })
        .optional(),
    audio: z
        .object({
            /** 音效目录，末尾带斜杠（文件名见 README：shoot-arrow / kill / leak / win ...） */
            sfxBase: z.string().min(1),
            /** 音效总音量 0~1 */
            volume: z.number().min(0).max(1).optional(),
        })
        .optional(),
    rules: z.object({
        /** 出售返还比例（原作 0.6，按累计投入算） */
        sellPercent: z.number().min(0).max(1),
        /** 建造耗时（毫秒，原作 30 帧） */
        buildMs: z.number().positive(),
        /** 射程椭圆的短轴系数（原作 0.7：w = range，h = range × 0.7） */
        rangeRatio: z.number().positive(),
        /** 第一波是否等玩家点「下一波」 */
        startWaveOnClick: z.boolean(),
        /** 上一波还没出完就提前叫下一波，给多少金币奖励（0 = 不给） */
        earlyWaveBonus: z.number().min(0),
    }),
    debug: z.object({
        /** 画路径折线与出怪旗 */
        paths: z.boolean(),
        /** 画塔位与集结点 */
        slots: z.boolean(),
        /** 沿路径跑调试小球，用来肉眼验证 PathWalker */
        walkers: z.boolean(),
        /** 画装饰物（风车/羊）的命中盒，用来核对美术位置 */
        decor: z.boolean(),
    }),
});

export type TowerDefenseConfig = z.infer<typeof towerDefenseSchema>;

export const towerDefenseDefaults: Partial<TowerDefenseConfig> = {
    design: { width: 700, height: 600 },
    level: { url: 'level.json' },
    balance: { url: 'balance.json' },
    art: { background: 'art/level{level}/bg.png', units: 'art/units/', ui: 'art/ui/' },
    audio: { sfxBase: 'audio/', volume: 0.6 },
    rules: {
        sellPercent: 0.6,
        buildMs: 1000,
        rangeRatio: 0.7,
        startWaveOnClick: true,
        earlyWaveBonus: 5,
    },
    debug: { paths: true, slots: true, walkers: true, decor: false },
};

export function createTowerDefenseConfig(source: unknown = {}): Config<TowerDefenseConfig> {
    return defineConfig<TowerDefenseConfig>(source, {
        schema: towerDefenseSchema,
        defaults: towerDefenseDefaults,
    });
}

