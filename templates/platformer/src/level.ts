import { z } from '@loongbones-engine/config';

export const solidSchema = z.object({
    x: z.number(),
    y: z.number(),
    w: z.number().positive(),
    h: z.number().positive(),
    /** 半固体平台：只在下落时从上方接住，上升可以穿过 */
    oneWay: z.boolean().optional(),
});

export const movingSolidSchema = solidSchema.extend({
    /** 往返位移（相对初始位置），一个周期走一个来回 */
    dx: z.number(),
    dy: z.number(),
    periodMs: z.number().positive(),
    /** 0–1 的相位偏移，让多个平台错开 */
    phase: z.number().min(0).max(1).optional(),
});

const rectSchema = z.object({
    x: z.number(),
    y: z.number(),
    w: z.number().positive(),
    h: z.number().positive(),
});

export const levelSchema = z.object({
    spawn: z.object({ x: z.number(), y: z.number() }),
    goal: rectSchema,
    solids: z.array(solidSchema),
    moving: z.array(movingSolidSchema).optional(),
    hazards: z.array(rectSchema).optional(),
    /** 金币（收集物），坐标是中心点 */
    coins: z.array(z.object({ x: z.number(), y: z.number() })).optional(),
    /** 关卡边界，用于相机 clamp；不给就按 solids 的包围盒算 */
    bounds: rectSchema.optional(),
    /** 掉到这个 y 以下算摔死 */
    killY: z.number().optional(),
});

export type LevelData = z.infer<typeof levelSchema>;
export type Solid = z.infer<typeof solidSchema> & { id?: string };
export type MovingSolid = z.infer<typeof movingSolidSchema> & { id?: string };

export function parseLevel(source: unknown): LevelData {
    const result = levelSchema.safeParse(source);
    if (!result.success) {
        const issues = result.error.issues
            .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
            .join('; ');
        throw new Error(`关卡数据不合法：${issues}`);
    }
    return result.data;
}

/** 关卡矩形的包围盒，相机 clamp 与 killY 默认值用 */
export function levelBounds(level: LevelData): { x: number; y: number; w: number; h: number } {
    if (level.bounds) return level.bounds;
    const rects: { x: number; y: number; w: number; h: number }[] = [...level.solids];
    if (level.moving) {
        for (const m of level.moving) {
            rects.push({ x: m.x, y: m.y, w: m.w, h: m.h });
            rects.push({ x: m.x + m.dx, y: m.y + m.dy, w: m.w, h: m.h });
        }
    }
    if (rects.length === 0) return { x: 0, y: 0, w: 1, h: 1 };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rects) {
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.w);
        maxY = Math.max(maxY, r.y + r.h);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const cellKey = (cx: number, cy: number): number => ((cx & 0xffff) << 16) | (cy & 0xffff);

/**
 * 关卡矩形索引：格子哈希 + 线性过滤。
 *
 * 平台跳跃的地形是静态的，建一次索引、每帧只查附近几格，
 * 比把地形塞进物理世界再回查要简单得多，也不会跟物理实现绑定。
 */
export class SolidGrid {
    private readonly cells = new Map<number, Solid[]>();
    private readonly solids: Solid[];
    private readonly cellSize: number;

    constructor(solids: readonly Solid[], cellSize = 160) {
        this.solids = [...solids];
        this.cellSize = Math.max(16, Math.floor(cellSize));
        this.rebuild();
    }

    /** 换关卡或移动平台改尺寸后重建 */
    rebuild(): void {
        this.cells.clear();
        const cs = this.cellSize;
        for (const solid of this.solids) {
            const cx0 = Math.floor(solid.x / cs);
            const cx1 = Math.floor((solid.x + solid.w) / cs);
            const cy0 = Math.floor(solid.y / cs);
            const cy1 = Math.floor((solid.y + solid.h) / cs);
            for (let cx = cx0; cx <= cx1; cx += 1) {
                for (let cy = cy0; cy <= cy1; cy += 1) {
                    const key = cellKey(cx, cy);
                    const list = this.cells.get(key);
                    if (list) list.push(solid);
                    else this.cells.set(key, [solid]);
                }
            }
        }
    }

    queryBox(minX: number, minY: number, maxX: number, maxY: number): Solid[] {
        const cs = this.cellSize;
        const cx0 = Math.floor(minX / cs);
        const cx1 = Math.floor(maxX / cs);
        const cy0 = Math.floor(minY / cs);
        const cy1 = Math.floor(maxY / cs);
        const seen = new Set<Solid>();
        for (let cx = cx0; cx <= cx1; cx += 1) {
            for (let cy = cy0; cy <= cy1; cy += 1) {
                const list = this.cells.get(cellKey(cx, cy));
                if (!list) continue;
                for (const solid of list) seen.add(solid);
            }
        }
        return [...seen];
    }

    get count(): number {
        return this.solids.length;
    }
}
