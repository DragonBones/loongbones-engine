import type { EntityId } from '@loongbones-engine/contracts';

/**
 * 均匀网格 broadphase：插入时按包围盒覆盖的格子散开，查询时只扫覆盖到的格子。
 *
 * 没有窄相位，也没有求解器——它就是"给定圆/盒，快速缩小候选集"。
 * 真正的圆-圆、盒-盒判定由调用方做（或者用 circleHit 这个现成函数），
 * 因为不同品类需要不同的穿透/触发语义。
 */
export class SpatialHash {
    private readonly cells = new Map<number, EntityId[]>();
    private readonly cellSize: number;

    constructor(cellSize = 64) {
        this.cellSize = Math.max(8, Math.floor(cellSize));
    }

    clear(): void {
        this.cells.clear();
    }

    insert(id: EntityId, x: number, y: number, radius: number): void {
        const cs = this.cellSize;
        const cx0 = Math.floor((x - radius) / cs);
        const cx1 = Math.floor((x + radius) / cs);
        const cy0 = Math.floor((y - radius) / cs);
        const cy1 = Math.floor((y + radius) / cs);

        for (let cx = cx0; cx <= cx1; cx += 1) {
            for (let cy = cy0; cy <= cy1; cy += 1) {
                const key = cellKey(cx, cy);
                let list = this.cells.get(key);
                if (!list) {
                    list = [];
                    this.cells.set(key, list);
                }
                list.push(id);
            }
        }
    }

    /** 候选集，去重但不保证顺序；调用方仍需做精确判定 */
    queryCircle(x: number, y: number, radius: number): EntityId[] {
        return this.collect(x - radius, y - radius, x + radius, y + radius);
    }

    queryBox(x: number, y: number, w: number, h: number): EntityId[] {
        return this.collect(x, y, x + w, y + h);
    }

    /** 已占用的格子数，用于单测与诊断 */
    get cellCount(): number {
        return this.cells.size;
    }

    private collect(minX: number, minY: number, maxX: number, maxY: number): EntityId[] {
        const cs = this.cellSize;
        const cx0 = Math.floor(minX / cs);
        const cx1 = Math.floor(maxX / cs);
        const cy0 = Math.floor(minY / cs);
        const cy1 = Math.floor(maxY / cs);

        const seen = new Set<EntityId>();
        for (let cx = cx0; cx <= cx1; cx += 1) {
            for (let cy = cy0; cy <= cy1; cy += 1) {
                const list = this.cells.get(cellKey(cx, cy));
                if (!list) continue;
                for (const id of list) seen.add(id);
            }
        }
        return [...seen];
    }
}

/** 有符号格坐标压成一个 32 位整数 key：避免每帧生成字符串 */
function cellKey(cx: number, cy: number): number {
    return ((cx & 0xffff) << 16) | (cy & 0xffff);
}

/** 圆-圆精确判定 */
export function circleHit(
    ax: number,
    ay: number,
    ar: number,
    bx: number,
    by: number,
    br: number,
): boolean {
    const dx = ax - bx;
    const dy = ay - by;
    const rr = ar + br;
    return dx * dx + dy * dy <= rr * rr;
}
