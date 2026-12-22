import type { PathData, PathSegmentData, Point } from '../level.js';

/**
 * 折线行走（原作 `Enemy.§_-0M§` / `§_-L-§` 的等价物）。
 *
 * 三条必须照做的语义：
 * 1. 到点容错 = 每帧位移 + 0.1px（原作 `nodeMarginError = speed + 0.1`）。
 *    不是「精确走到点」，所以速度变了容差也要跟着变；隧道里速度 ×2 时容差同样 ×2。
 * 2. 单帧位移可能跨过多个节点，必须循环推进，不能只 `index++` 一次。
 * 3. 入口缓冲段不可被选中（`activeFrom`）、终点前若干点算漏怪（`leakAtRemain`），
 *    这两个都是**点索引**语义，路径抽稀时必须重算。
 */
export interface PathWalkerOptions {
    path: PathData;
    /** px/s */
    speed: number;
    /** 覆盖到点容差（px）；省略按 `speed/30 + 0.1` 推 */
    tolerance?: number;
    startIndex?: number;
}

export interface WalkerSnapshot {
    x: number;
    y: number;
    index: number;
    remain: number;
    progress: number;
    active: boolean;
    hidden: boolean;
    speedScale: number;
    done: boolean;
}

function segmentAt(segments: readonly PathSegmentData[] | undefined, index: number): PathSegmentData[] {
    if (!segments || segments.length === 0) return [];
    const hit: PathSegmentData[] = [];
    for (const s of segments) {
        if (index >= s.from && index <= s.to) hit.push(s);
    }
    return hit;
}

export class PathWalker {
    readonly path: PathData;
    /** px/s，外部加速/减速直接改它 */
    speed: number;

    x: number;
    y: number;
    /** 当前所在节点序号（朝 `points[index + 1]` 前进） */
    index: number;

    private readonly toleranceOverride: number | undefined;
    private readonly cum: number[];
    private readonly total: number;

    constructor(options: PathWalkerOptions) {
        if (options.speed <= 0) throw new Error('PathWalker 的 speed 必须为正（px/s）');
        this.path = options.path;
        this.speed = options.speed;
        this.toleranceOverride = options.tolerance;
        this.index = Math.max(0, Math.min(options.startIndex ?? 0, options.path.points.length - 1));
        const start = this.path.points[this.index]!;
        this.x = start.x;
        this.y = start.y;

        this.cum = new Array(this.path.points.length).fill(0);
        let total = 0;
        for (let i = 1; i < this.path.points.length; i += 1) {
            const a = this.path.points[i - 1]!;
            const b = this.path.points[i]!;
            total += Math.hypot(b.x - a.x, b.y - a.y);
            this.cum[i] = total;
        }
        this.total = total;
    }

    /** 到点容差（px）：原作 `speed + 0.1`，speed 是「px/帧」，所以这里换回帧速度再乘分段倍率 */
    get tolerance(): number {
        return this.toleranceOverride ?? (this.speed / 30) * this.speedScale + 0.1;
    }

    get remain(): number {
        return this.path.points.length - this.index;
    }

    /** 是否可被塔选中：过了入口缓冲、且还没进入「终点前隐藏」区 */
    get active(): boolean {
        return this.index >= this.path.activeFrom && this.remain > this.path.hideAtRemain;
    }

    get hidden(): boolean {
        return segmentAt(this.path.segments, this.index).some(
            (s) => s.kind === 'tunnel' || s.kind === 'hidden',
        );
    }

    /** 分段速度倍率（隧道 2×，合并同类段时相乘） */
    get speedScale(): number {
        let scale = 1;
        for (const s of segmentAt(this.path.segments, this.index)) {
            if (s.speedScale !== undefined) scale *= s.speedScale;
        }
        return scale;
    }

    /** 已经走到漏怪判定，调用方负责扣命与移除 */
    get done(): boolean {
        return this.remain <= this.path.leakAtRemain;
    }

    /** 走过的路径长度占比 0..1（HUD 与选敌兜底排序用） */
    get progress(): number {
        if (this.total <= 0) return 1;
        const travelled = this.cum[this.index] ?? 0;
        return Math.min(1, travelled / this.total);
    }

    /** 推进一帧；返回本帧是否推进了节点（调用方可以据此做「到点」事件） */
    update(dtMs: number): { advanced: boolean } {
        if (dtMs <= 0) return { advanced: false };
        const points = this.path.points;
        let budget = (this.speed * this.speedScale * dtMs) / 1000;
        if (budget <= 0) return { advanced: false };
        let advanced = false;

        while (budget > 0 && this.index < points.length - 1) {
            const next = points[this.index + 1]!;
            const dx = next.x - this.x;
            const dy = next.y - this.y;
            const dist = Math.hypot(dx, dy);
            if (dist <= budget) {
                this.x = next.x;
                this.y = next.y;
                budget -= dist;
                this.index += 1;
                advanced = true;
            } else {
                this.x += (dx / dist) * budget;
                this.y += (dy / dist) * budget;
                budget = 0;
            }

            // 到点容错：剩余距离小于容差就当到达，索引前进（原作就是这么判的）
            while (this.index < points.length - 1) {
                const n = points[this.index + 1]!;
                if (Math.hypot(n.x - this.x, n.y - this.y) >= this.tolerance) break;
                this.x = n.x;
                this.y = n.y;
                this.index += 1;
                advanced = true;
            }
        }

        return { advanced };
    }

    /** 被击退/瞬移后吸附回轨道：找最近线段投影，并把索引推到该段起点 */
    snapToTrack(): void {
        const points = this.path.points;
        let best = { d: Infinity, x: points[0]!.x, y: points[0]!.y, index: 0 };
        for (let i = 0; i < points.length - 1; i += 1) {
            const a = points[i]!;
            const b = points[i + 1]!;
            const vx = b.x - a.x;
            const vy = b.y - a.y;
            const len2 = vx * vx + vy * vy;
            if (len2 === 0) continue;
            const t = Math.max(0, Math.min(1, ((this.x - a.x) * vx + (this.y - a.y) * vy) / len2));
            const px = a.x + vx * t;
            const py = a.y + vy * t;
            const d = Math.hypot(this.x - px, this.y - py);
            if (d < best.d) best = { d, x: px, y: py, index: i };
        }
        this.x = best.x;
        this.y = best.y;
        this.index = best.index;
    }

    snapshot(): WalkerSnapshot {
        return {
            x: this.x,
            y: this.y,
            index: this.index,
            remain: this.remain,
            progress: this.progress,
            active: this.active,
            hidden: this.hidden,
            speedScale: this.speedScale,
            done: this.done,
        };
    }
}

/** 0..1 取路径上一点（放出怪旗、画方向箭头用） */
export function samplePath(path: PathData, t: number): Point {
    const clamped = Math.max(0, Math.min(1, t));
    const points = path.points;
    if (points.length === 0) return { x: 0, y: 0 };
    if (points.length === 1) return { ...points[0]! };

    let total = 0;
    const lens: number[] = [0];
    for (let i = 1; i < points.length; i += 1) {
        total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
        lens.push(total);
    }
    const target = total * clamped;
    for (let i = 1; i < lens.length; i += 1) {
        if (lens[i]! >= target) {
            const segLen = lens[i]! - lens[i - 1]!;
            const k = segLen > 0 ? (target - lens[i - 1]!) / segLen : 0;
            const a = points[i - 1]!;
            const b = points[i]!;
            return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
        }
    }
    return { ...points[points.length - 1]! };
}

/**
 * 点到折线的最短距离（px）。
 *
 * 原作「召唤援军」的落点校验是 `到任一路径节点的距离 < 30`（`PowerPointerFarmer.canFirePower`），
 * 这里做成到**线段**的距离：节点之间可能隔 40px，按节点算会出现「两节点中间的空隙放不下」
 * 的怪现象，按线段算才符合玩家「点到路边就能放」的预期。
 */
export function distanceToPath(path: PathData, point: Point): number {
    const points = path.points;
    if (points.length === 0) return Number.POSITIVE_INFINITY;
    if (points.length === 1) return Math.hypot(point.x - points[0]!.x, point.y - points[0]!.y);
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i]!;
        const b = points[i + 1]!;
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const len2 = vx * vx + vy * vy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / len2));
        const d = Math.hypot(point.x - (a.x + vx * t), point.y - (a.y + vy * t));
        if (d < best) best = d;
    }
    return best;
}

/** 点到「任意一条路径」的最短距离（多路径关卡用这个） */
export function distanceToAnyPath(paths: readonly PathData[], point: Point): number {
    let best = Number.POSITIVE_INFINITY;
    for (const path of paths) {
        const d = distanceToPath(path, point);
        if (d < best) best = d;
    }
    return best;
}
