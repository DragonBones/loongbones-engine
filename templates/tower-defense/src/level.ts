import { z } from '@loongbones-engine/config';

/**
 * 关卡文档（`public/level.json`）。
 *
 * 全部坐标都是设计分辨率像素、y 向下，与地形底图 1:1（原版就是 700×600 单屏）。
 * 时间一律毫秒：原作是 30fps 的帧数，抽取脚本在生成 JSON 时已经 `× 1000/30` 换算完，
 * 模板里不允许再出现「帧」这个概念。
 */

export const pointSchema = z.object({
    x: z.number(),
    y: z.number(),
});

/** 路径分段：隧道里隐藏并加速，出口恢复（原作 Level.tunnels 的四个索引） */
export const pathSegmentSchema = z.object({
    kind: z.enum(['tunnel', 'hidden', 'speed']),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    speedScale: z.number().positive().optional(),
});

export const pathSchema = z.object({
    /** 烘焙点列，原版每条约 200 点 */
    points: z.array(pointSchema).min(2),
    /** 走到这个节点才可被塔选中（原作 Enemy.§_-6t§，默认 10：入口缓冲段不可打） */
    activeFrom: z.number().int().nonnegative().default(10),
    /** 剩余点数等于它时不再可被选中（原作 `currentNode + 11 == road.length`） */
    hideAtRemain: z.number().int().positive().default(11),
    /** 剩余点数 ≤ 它时算漏怪：扣命并移除（原作 `currentNode + 7 < road.length` 才继续走） */
    leakAtRemain: z.number().int().positive().default(7),
    /** 出怪旗位置（原作 Level.§_-00§，每个路径一个） */
    flag: pointSchema.optional(),
    segments: z.array(pathSegmentSchema).optional(),
});

export const slotSchema = z.object({
    id: z.string().min(1),
    x: z.number(),
    y: z.number(),
    /** 集结点（兵营用；塔用不到时也保留，方便以后拖动） */
    rally: pointSchema,
});

/**
 * 装饰物：原作 `addBackground()` 摆的那批可点小东西（风车、羊……）。
 *
 * 它们不是玩法实体（不挡路、不打人），所以单独一层：只吃鼠标点击，
 * 靠 `art.manifest.json` 的 `decor` 段拿序列帧。种类型的行为在模板里登记（见 `systems/decor.ts`），
 * 关卡数据只负责「摆在哪」。
 */
export const decorSchema = z.object({
    /** 美术名，对应 manifest.decor 的键（`mill-big` / `mill-small` / `sheep-a` / `sheep-b`） */
    kind: z.string().min(1),
    x: z.number(),
    y: z.number(),
    /** 水平翻转（原作羊出场时随机 scaleX = -1） */
    flip: z.boolean().optional(),
});

export const spawnSchema = z.object({    /** 敌人 id，对应 balance.enemies 的键 */
    type: z.string().min(1),
    count: z.number().int().positive(),
    /** 组内每只之间的间隔 */
    everyMs: z.number().nonnegative(),
    /** 本组打完后等多久开下一组（原作 intervalNextSpawn） */
    gapAfterMs: z.number().nonnegative().default(0),
    /** 与 auxType 交替的每批只数（原作 maxSameCreep；0 表示不交替） */
    groupSize: z.number().int().nonnegative().default(0),
    auxType: z.string().optional(),
    /** 走哪条路径 */
    path: z.number().int().nonnegative().default(0),
});

export const waveSchema = z.object({
    /**
     * 与上一波**刷完之后**的间隔（原作 `Wave.interval`）。
     * 0 表示与上一波同时开（原作把连续的 0 视为同一波次并行）。
     */
    delayMs: z.number().nonnegative().default(0),
    spawns: z.array(spawnSchema).min(1),
    /** 播报 key（原作 notification / notificationSecondLevel） */
    notify: z.string().optional(),
});

export const modeSchema = z.object({
    lives: z.number().int().positive(),
    cash: z.number().nonnegative(),
    /** 本关允许升到几级（原作 unlockMax*；第 1 关是 1，即只能基础塔） */
    maxTowerLevel: z.number().int().positive(),
    unlocks: z.object({
        archers: z.number().int().nonnegative(),
        mages: z.number().int().nonnegative(),
        engineers: z.number().int().nonnegative(),
        soldiers: z.number().int().nonnegative(),
    }),
    /** 本关可用的技能 id（第 1 关没有技能） */
    skills: z.array(z.string()).default([]),
    waves: z.array(waveSchema).min(1),
});

export const levelSchema = z.object({
    id: z.number().int().positive(),
    slots: z.array(slotSchema),
    paths: z.array(pathSchema).min(1),
    /** 可点的装饰物（风车/羊…）。不填就是纯地形，不影响玩法 */
    decor: z.array(decorSchema).default([]),
    modes: z.object({
        campaign: modeSchema,
        heroic: modeSchema.optional(),
        iron: modeSchema.optional(),
    }),
});

/** 一份文档可以有多关；第 1 关版本只有一条记录，扩关时直接加键 */
export const levelDocumentSchema = z.object({
    levels: z.record(z.string().min(1), levelSchema),
});

export type Point = z.infer<typeof pointSchema>;
export type PathData = z.infer<typeof pathSchema>;
export type PathSegmentData = z.infer<typeof pathSegmentSchema>;
export type SlotData = z.infer<typeof slotSchema>;
export type DecorData = z.infer<typeof decorSchema>;
export type SpawnData = z.infer<typeof spawnSchema>;
export type WaveData = z.infer<typeof waveSchema>;
export type ModeData = z.infer<typeof modeSchema>;
export type LevelData = z.infer<typeof levelSchema>;
export type LevelDocument = z.infer<typeof levelDocumentSchema>;
export type ModeName = keyof LevelData['modes'];

function formatIssues(error: z.ZodError): string {
    return error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
}

export function parseLevelDocument(source: unknown): LevelDocument {
    const result = levelDocumentSchema.safeParse(source);
    if (!result.success) throw new Error(`关卡文档不合法：${formatIssues(result.error)}`);
    return result.data;
}

export function parseLevel(source: unknown): LevelData {
    const result = levelSchema.safeParse(source);
    if (!result.success) throw new Error(`关卡不合法：${formatIssues(result.error)}`);
    return result.data;
}

/** 取第 n 关；文档里没有就报清楚缺哪个键，而不是回退到第 1 关 */
export function pickLevel(doc: LevelDocument, id: number): LevelData {
    const level = doc.levels[String(id)];
    if (!level) {
        const known = Object.keys(doc.levels).join(', ');
        throw new Error(`关卡文档里没有第 ${id} 关（现有：${known || '空'}）`);
    }
    return level;
}

export function pickMode(level: LevelData, mode: ModeName): ModeData {
    const data = level.modes[mode];
    if (!data) throw new Error(`第 ${level.id} 关没有 ${mode} 模式`);
    return data;
}

/** 折线总长（px），PathWalker 与进度显示共用 */
export function pathLength(path: PathData): number {
    let total = 0;
    for (let i = 1; i < path.points.length; i += 1) {
        total += Math.hypot(
            path.points[i]!.x - path.points[i - 1]!.x,
            path.points[i]!.y - path.points[i - 1]!.y,
        );
    }
    return total;
}
