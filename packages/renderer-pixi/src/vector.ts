import { Container, Graphics } from 'pixi.js';
import type { VectorApi, VectorGraphicSpec, VectorHandle, VectorItem, VectorShape, VectorSpriteSpec } from '@loongbones-engine/contracts';

/**
 * 矢量几何层（`render.vector`）。
 *
 * 输入是离线烘焙好的几何 JSON，坐标已经是世界单位（1 设计像素 = 1 世界单位），
 * 这里**不做任何坐标换算**，只负责画。
 *
 * 画法要点：Pixi v8 的 Graphics 不会把内圈自动当洞，必须
 * `poly(外轮廓) → fill → poly(洞) → cut`，一次 cut 挖一个洞。
 * 这套约定是 holetest.html 实测出来的（普通 poly 内圈会画成实心）。
 */

type Paints = Readonly<Record<string, string>>;

const isStroke = (item: VectorItem): item is Extract<VectorItem, { width: number }> =>
    (item as { outer?: readonly number[] }).outer === undefined;

/** 带槽的填充用 paints 覆盖，没有槽（或没给色）保留烘焙色 */
function resolveFill(item: VectorShape, paints: Paints): string {
    return (item.slot ? paints[item.slot] : undefined) ?? item.fill;
}

/** 一块填充 + 它的洞画进同一个 Graphics（保持「fill 之上压 stroke」的顺序，由调用方排序） */
function drawShape(g: Graphics, item: VectorShape, paints: Paints): void {
    if (!item.outer || item.outer.length < 6) return;
    g.poly(item.outer as number[]);
    g.fill({ color: resolveFill(item, paints), alpha: item.alpha ?? 1 });
    for (const hole of item.holes ?? []) {
        if (hole.length < 6) continue;
        g.poly(hole as number[]);
        g.cut();
    }
}

function drawStroke(
    g: Graphics,
    item: { fill: string; alpha?: number; width: number; pts: readonly number[] },
): void {
    const pts = item.pts;
    if (pts.length < 4) return;
    g.moveTo(pts[0]!, pts[1]!);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
    g.stroke({ color: item.fill, width: item.width, alpha: item.alpha ?? 1 });
}

/** 收集几何里出现过的槽 id（去重，保持出现顺序） */
export function collectSlots(spec: VectorGraphicSpec): string[] {
    const seen = new Set<string>();
    for (const item of spec.shapes) {
        const slot = (item as VectorShape).slot;
        if (slot) seen.add(slot);
    }
    return [...seen];
}

/** 几何 → 一张 Graphics（paints 可空，空表即烘焙色） */
export function buildVectorGraphic(spec: VectorGraphicSpec, paints: Paints = {}): Graphics {
    const g = new Graphics();
    for (const item of spec.shapes) {
        if (isStroke(item)) drawStroke(g, item);
        else drawShape(g, item as VectorShape, paints);
    }
    return g;
}

/** 几何 + 锚点/缩放/角度 → 可整体摆位的容器 */
export function buildVectorSprite(spec: VectorSpriteSpec): Container {
    const root = new Container();
    const graphic = buildVectorGraphic(spec, spec.paints ?? {});
    root.addChild(graphic);
    // 锚点：把 anchor 点挪到容器原点（原版导出的 Matrix 是「件原点」，
    // 部件拼接时以它为枢轴，不挪的话整体会偏 anchor 那么多）
    if (spec.anchor) graphic.position.set(-spec.anchor[0], -spec.anchor[1]);
    const scale = spec.scale ?? [1, 1];
    root.scale.set(scale[0], scale[1]);
    root.rotation = spec.angle ?? 0;
    return root;
}

/**
 * 可换色的矢量 sprite。
 *
 * `setPaints` 只换填充色，几何（路径）不动；换色时整张 Graphics 重画一次。
 * 玩家的宠物部件就是这样的对象：同一份头/身/手/脚几何 + 31 组配色表，
 * 不需要为每种颜色烘焙一份美术。
 */
export class VectorView implements VectorHandle {
    readonly object: Container;
    readonly slots: readonly string[];

    private readonly spec: VectorSpriteSpec;
    private readonly graphic: Graphics;
    private _paints: Paints;

    constructor(spec: VectorSpriteSpec) {
        this.spec = spec;
        this.slots = collectSlots(spec);
        this._paints = spec.paints ?? {};

        const root = new Container();
        this.graphic = new Graphics();
        root.addChild(this.graphic);
        if (spec.anchor) this.graphic.position.set(-spec.anchor[0], -spec.anchor[1]);
        const scale = spec.scale ?? [1, 1];
        root.scale.set(scale[0], scale[1]);
        root.rotation = spec.angle ?? 0;
        this.object = root;

        this.redraw();
    }

    get paints(): Paints {
        return this._paints;
    }

    setPaints(paints: Paints): void {
        this._paints = { ...paints };
        this.redraw();
    }

    setTransform(transform: { x?: number; y?: number; scaleX?: number; scaleY?: number; rotation?: number }): void {
        const root = this.object;
        if (transform.x !== undefined || transform.y !== undefined) {
            root.position.set(transform.x ?? root.position.x, transform.y ?? root.position.y);
        }
        if (transform.scaleX !== undefined || transform.scaleY !== undefined) {
            root.scale.set(transform.scaleX ?? root.scale.x, transform.scaleY ?? root.scale.y);
        }
        // 契约里的 rotation 是角度；pixi 的 Container.rotation 是弧度，必须在这里换算，
        // 否则 40° 会被当成 40 rad（≈2292°）甩到屏幕外
        if (transform.rotation !== undefined) root.rotation = (transform.rotation * Math.PI) / 180;
    }

    private redraw(): void {
        this.graphic.clear();
        for (const item of this.spec.shapes) {
            if (isStroke(item)) drawStroke(this.graphic, item);
            else drawShape(this.graphic, item as VectorShape, this._paints);
        }
    }
}

/** `render.vector` 的实现 */
export function createVectorApi(): VectorApi {
    return {
        graphic: (spec) => buildVectorGraphic(spec),
        sprite: (spec) => buildVectorSprite(spec),
        view: (spec) => new VectorView(spec),
        loadSprite: async (url) => {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
            return buildVectorSprite((await res.json()) as VectorSpriteSpec);
        },
    };
}
