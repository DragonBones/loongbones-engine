import type { DisplayNode, VectorApi, VectorHandle } from '@loongbones-engine/contracts';
import type {
    FigureHandle,
    FigureIssue,
    FigurePartSpec,
    FigurePose,
    FigureSlotSpec,
    FigureSpec,
    Palette,
} from './types.js';
import { validateFigureSpec } from './validate.js';

/** 规格不合法时抛出，带 issues；打印出来就能定位到槽/变体/部件 */
export class FigureSpecError extends Error {
    readonly issues: FigureIssue[];

    constructor(issues: FigureIssue[]) {
        const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
        super(`角色规格校验失败（${issues.length} 处）\n${lines.join('\n')}`);
        this.name = 'FigureSpecError';
        this.issues = issues;
    }
}

export interface FigureOptions {
    /** 造部件：`view()` 是必须的（部件要能换色） */
    vector: VectorApi;
    /** 造显示节点：一般直接传 `render.factory.node` */
    createNode: () => DisplayNode;
    /** 姿态缓动的时间常数（ms），越小越快。缺省 90 */
    poseTauMs?: number;
}

interface PartEntry {
    handle: VectorHandle;
    part: FigurePartSpec;
}

interface SlotState {
    node: DisplayNode;
    spec: FigureSlotSpec;
    variant: string;
    parts: PartEntry[];
    pose: FigurePose;
    target: FigurePose;
}

const clone = (pose: FigurePose): FigurePose => ({ ...pose });

/** 部件内部槽 → 调色板色：给了映射就按映射，否则按内部槽名直接取 */
function partPaints(part: FigurePartSpec, handle: VectorHandle, palette: Palette): Record<string, string> {
    const mapping = part.colors;
    const out: Record<string, string> = {};
    if (mapping) {
        for (const [innerSlot, key] of Object.entries(mapping)) {
            const color = palette[key];
            if (color) out[innerSlot] = color;
        }
        return out;
    }
    for (const slot of handle.slots) {
        const color = palette[slot];
        if (color) out[slot] = color;
    }
    return out;
}

/**
 * 从规格装配一个角色。
 *
 * 渲染器只通过两个接口接触：`vector.view()` 造带色槽的部件，`DisplayNode` 拼层级。
 * 所以这个包不 import pixi，换后端（位图图集）只换 options。
 */
export function createFigure(spec: FigureSpec, options: FigureOptions): FigureHandle {
    const issues = validateFigureSpec(spec);
    if (issues.length > 0) throw new FigureSpecError(issues);

    const vector = options.vector;
    if (!vector.view) throw new Error('figure 需要 render.vector.view()：部件换色靠色槽，不能退回 sprite()');

    const tau = options.poseTauMs ?? 90;
    const root = options.createNode();
    let palette: Palette = { ...(spec.palette ?? {}) };

    const ordered = [...spec.slots].sort((a, b) => a.z - b.z);
    const states = new Map<string, SlotState>();
    const slotNodes: DisplayNode[] = [];

    const applyTransform = (state: SlotState, entry: PartEntry): void => {
        const part = entry.part;
        const pose = state.pose;
        entry.handle.setTransform?.({
            x: (part.x ?? 0) + (pose.x ?? 0),
            y: (part.y ?? 0) + (pose.y ?? 0),
            rotation: (part.rotation ?? 0) + (pose.rotation ?? 0),
            scaleX: (part.scale ?? 1) * (pose.scale ?? 1),
            scaleY: (part.scale ?? 1) * (pose.scale ?? 1),
        });
    };

    const buildVariant = (state: SlotState, variant: string): void => {
        for (const entry of state.parts) state.node.removeChild(entry.handle.object);
        state.parts = [];

        const parts = state.spec.variants[variant];
        if (!parts) {
            throw new Error(`figure: 槽 ${state.spec.id} 没有变体 ${variant}（有 ${Object.keys(state.spec.variants).join('/')}）`);
        }
        for (const part of parts) {
            const handle = vector.view!({ ...part.asset, paints: {} });
            handle.setPaints(partPaints(part, handle, palette));
            state.parts.push({ handle, part });
            state.node.addChild(handle.object);
            applyTransform(state, state.parts[state.parts.length - 1]!);
        }
        state.variant = variant;
    };

    for (const slotSpec of ordered) {
        const node = options.createNode();
        const state: SlotState = {
            node,
            spec: slotSpec,
            variant: slotSpec.initial,
            parts: [],
            pose: {},
            target: {},
        };
        states.set(slotSpec.id, state);
        slotNodes.push(node);
        // 槽节点按 z 升序挂：后挂的在上面，正好对应 z 大的画在前
        root.addChild(node);
        buildVariant(state, slotSpec.initial);
    }

    const handle: FigureHandle = {
        root,
        get palette() {
            return { ...palette };
        },
        get slots() {
            return [...states.keys()];
        },
        variantOf(slot: string) {
            return states.get(slot)?.variant;
        },
        setPart(slot: string, variant: string) {
            const state = states.get(slot);
            if (!state) throw new Error(`figure: 没有槽 ${slot}（有 ${[...states.keys()].join('/')}）`);
            buildVariant(state, variant);
        },
        setPalette(next: Palette, mode: 'merge' | 'replace' = 'merge') {
            palette = mode === 'replace' ? { ...next } : { ...palette, ...next };
            for (const state of states.values()) {
                for (const entry of state.parts) {
                    entry.handle.setPaints(partPaints(entry.part, entry.handle, palette));
                }
            }
        },
        setPose(slot: string, pose: FigurePose) {
            const state = states.get(slot);
            if (!state) throw new Error(`figure: 没有槽 ${slot}`);
            state.target = clone(pose);
        },
        update(dtMs: number) {
            const k = dtMs <= 0 ? 1 : 1 - Math.exp(-dtMs / tau);
            for (const state of states.values()) {
                let changed = false;
                for (const key of ['x', 'y', 'scale', 'rotation'] as const) {
                    // scale 的"没有"是 1，位移/旋转的"没有"是 0：拿 0 当默认会让角色从 0 倍长出来
                    const fallback = key === 'scale' ? 1 : 0;
                    const from = state.pose[key] ?? fallback;
                    const to = state.target[key] ?? fallback;
                    const delta = to - from;
                    if (Math.abs(delta) < 1e-4) {
                        if (state.pose[key] !== undefined) {
                            state.pose[key] = to;
                        }
                        continue;
                    }
                    state.pose[key] = from + delta * k;
                    changed = true;
                }
                if (changed) for (const entry of state.parts) applyTransform(state, entry);
            }
        },
        dispose() {
            for (const node of slotNodes) root.removeChild(node);
            states.clear();
        },
    };

    return handle;
}
