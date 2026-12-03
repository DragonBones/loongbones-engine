import { defineConfig, z, type Config } from '@loongbones-engine/config';

const waveSchema = z.object({
    count: z.number().int().positive(),
    /** 同波次内两架敌机的间隔 */
    spawnEveryMs: z.number().positive(),
    speed: z.number().positive(),
    hp: z.number().int().positive(),
});

export const shooterSchema = z.object({
    player: z.object({
        speed: z.number().positive(),
        radius: z.number().positive(),
        lives: z.number().int().positive(),
        fireIntervalMs: z.number().positive(),
        bulletSpeed: z.number().positive(),
        bulletRadius: z.number().positive(),
    }),
    enemy: z.object({
        radius: z.number().positive(),
        /** 波次没写速度时的兜底 */
        baseSpeed: z.number().positive(),
        /** 击毁得分 */
        score: z.number().int().nonnegative(),
        /** 击毁时迸出的碎屑数量（0 = 关闭） */
        sparks: z.number().int().nonnegative(),
        /** 碎屑存活时长（毫秒） */
        sparkLifeMs: z.number().positive(),
    }),
    waves: z.array(waveSchema).min(1),
    /** 压力模式：维持固定数量的子弹/敌机，用来验收帧率 */
    stress: z.object({
        enabled: z.boolean(),
        bullets: z.number().int().nonnegative(),
        enemies: z.number().int().nonnegative(),
        /** 压力模式下压低弹速，避免还没堆满就飞出屏幕 */
        bulletSpeed: z.number().positive(),
    }),
    /**
     * 贴图（换皮入口）。填了就加载贴图，没填退回程序化几何图形。
     * 换皮 = 改这里指向的文件 + 替换图片，不动引擎与模板代码。
     */
    sprites: z
        .object({
            player: z.string().min(1).optional(),
            enemy: z.string().min(1).optional(),
            bullet: z.string().min(1).optional(),
            background: z
                .object({
                    src: z.string().min(1),
                    /** 背景每秒滚动多少像素（0 = 静止） */
                    speed: z.number().nonnegative(),
                })
                .optional(),
        })
        .optional(),
    /**
     * 音效（可选）：配了 URL 且宿主装了 audio 模块才会响，否则静音。
     * 换音效同样是改这里指向的文件。
     */
    audio: z
        .object({
            shoot: z.string().min(1).optional(),
            hit: z.string().min(1).optional(),
            boom: z.string().min(1).optional(),
            volume: z.number().min(0).max(1),
        })
        .optional(),
    /**
     * 存档（可选）：只存最高分。宿主装了 storage 模块才会落盘，
     * 没装就是内存里的一个数（会话结束即失）。
     * bestKey 只写键名，命名空间前缀由 storage 模块拼，
     * 写 'shooter:best' 会变成 'shooter:shooter:best'。
     */
    storage: z
        .object({
            bestKey: z.string().min(1),
        })
        .optional(),
});

export type ShooterConfig = z.infer<typeof shooterSchema>;

export const shooterDefaults: Partial<ShooterConfig> = {
    player: {
        speed: 340,
        radius: 13,
        lives: 3,
        fireIntervalMs: 130,
        bulletSpeed: 900,
        bulletRadius: 4,
    },
    enemy: {
        radius: 15,
        baseSpeed: 150,
        score: 10,
        sparks: 8,
        sparkLifeMs: 420,
    },
    waves: [
        { count: 5, spawnEveryMs: 700, speed: 130, hp: 2 },
        { count: 7, spawnEveryMs: 520, speed: 160, hp: 3 },
        { count: 9, spawnEveryMs: 380, speed: 190, hp: 4 },
    ],
    stress: { enabled: false, bullets: 300, enemies: 40, bulletSpeed: 300 },
    audio: { volume: 0.6 },
    storage: { bestKey: 'best' },
};

export function createShooterConfig(source: unknown = {}): Config<ShooterConfig> {
    return defineConfig<ShooterConfig>(source, {
        schema: shooterSchema,
        defaults: shooterDefaults,
        version: 1,
    });
}
