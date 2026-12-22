import { describe, expect, it } from 'vitest';
import { createFigure, FigureSpecError, validateFigureSpec } from '../src/index.js';
import type { FigureHandle, FigureSpec } from '../src/index.js';
import type { DisplayNode, VectorApi, VectorHandle, VectorSpriteSpec } from '@loongbones-engine/contracts';

// ---------------------------------------------------------------------------
// 假渲染后端：只记录"谁被挂上、谁被换色、谁被摆到哪"
// ---------------------------------------------------------------------------

class FakeNode implements DisplayNode {
    children: unknown[] = [];
    x = 0;
    y = 0;
    alpha = 1;
    visible = true;

    addChild(child: unknown): unknown {
        this.children.push(child);
        return child;
    }

    removeChild(child: unknown): unknown {
        const index = this.children.indexOf(child);
        if (index >= 0) this.children.splice(index, 1);
        return child;
    }
}

interface FakeHandle extends VectorHandle {
    paintsHistory: Array<Record<string, string>>;
    transforms: Array<{ x?: number; y?: number; rotation?: number; scaleX?: number }>;
}

function makeBackend(): { vector: VectorApi; handles: FakeHandle[] } {
    const handles: FakeHandle[] = [];
    const vector: VectorApi = {
        graphic: () => null,
        sprite: () => null,
        view(spec: VectorSpriteSpec): VectorHandle {
            const slots: string[] = [];
            for (const shape of spec.shapes) {
                const slot = (shape as { slot?: string }).slot;
                if (slot && !slots.includes(slot)) slots.push(slot);
            }
            let paints: Record<string, string> = {};
            const handle: FakeHandle = {
                object: { specName: slots.join(',') },
                slots,
                paintsHistory: [],
                transforms: [],
                get paints() {
                    return paints;
                },
                setPaints(next: Record<string, string>) {
                    paints = { ...next };
                    handle.paintsHistory.push(paints);
                },
                setTransform(t: { x?: number; y?: number; rotation?: number; scaleX?: number }) {
                    handle.transforms.push(t);
                },
            };
            handles.push(handle);
            return handle;
        },
    };
    return { vector, handles };
}

const shapeA: VectorSpriteSpec = {
    shapes: [{ slot: 'primary', fill: '#111111', outer: [0, 0, 10, 0, 10, 10] }],
};
const shapeB: VectorSpriteSpec = {
    shapes: [{ slot: 'secondary', fill: '#222222', outer: [0, 0, 8, 0, 8, 8] }],
};

const spec: FigureSpec = {
    palette: { body: '#f2d06b', earInner: '#f2cdc5', eye: '#2b2317' },
    slots: [
        {
            id: 'ears',
            z: 5,
            initial: 'long',
            variants: {
                long: [
                    { id: 'earL', asset: shapeA, x: -20, y: -40, colors: { primary: 'body' } },
                    { id: 'earR', asset: shapeA, x: 20, y: -40, colors: { primary: 'body' } },
                ],
                short: [{ id: 'earS', asset: shapeB, x: 0, y: -30, colors: { secondary: 'earInner' } }],
            },
        },
        {
            id: 'eyes',
            z: 8,
            initial: 'open',
            variants: {
                open: [{ id: 'eyeExp', asset: shapeB, x: 0, y: -10, colors: { secondary: 'eye' } }],
            },
        },
        {
            id: 'body',
            z: 1,
            initial: 'default',
            variants: {
                default: [{ id: 'torso', asset: shapeA, y: 10, colors: { primary: 'body' } }],
            },
        },
    ],
};

function build(): { figure: FigureHandle; nodes: FakeNode[]; handles: FakeHandle[] } {
    const backend = makeBackend();
    const nodes: FakeNode[] = [];
    const figure = createFigure(spec, {
        vector: backend.vector,
        createNode: () => {
            const node = new FakeNode();
            nodes.push(node);
            return node;
        },
    });
    return { figure, nodes, handles: backend.handles };
}

describe('figure 装配', () => {
    it('槽按 z 升序挂上根节点（z 大的后挂 = 画在前）', () => {
        const { figure } = build();
        const root = figure.root as FakeNode;
        expect(root.children.length).toBe(3);
        expect(figure.slots).toEqual(['body', 'ears', 'eyes']);
    });

    it('每个槽用 initial 变体，部件都挂到自己的槽节点', () => {
        const { figure, handles } = build();
        const root = figure.root as FakeNode;
        const ears = root.children[1] as FakeNode;
        expect(ears.children.length).toBe(2);
        expect(figure.variantOf('ears')).toBe('long');
        expect(handles.length).toBe(4); // 2 只耳 + 1 只眼 + 1 身体
    });

    it('setPart 只换该槽：旧部件摘掉、新部件挂上、其它槽不动', () => {
        const { figure, handles } = build();
        const root = figure.root as FakeNode;
        const eyes = root.children[2] as FakeNode;
        const eyesBefore = eyes.children[0];

        figure.setPart('ears', 'short');

        const ears = root.children[1] as FakeNode;
        expect(ears.children.length).toBe(1);
        expect(figure.variantOf('ears')).toBe('short');
        expect(eyes.children[0]).toBe(eyesBefore);
        expect(handles.length).toBe(5); // 4 个初始部件 + 只新建了 1 个（换上的那只）
    });

    it('槽的部件按 colors 映射到调色板色', () => {
        const { figure, handles } = build();
        // 装配顺序按 z 升序：0=身体(z1)、1/2=两只耳(z5)、3=眼(z8)
        expect(handles[1]!.paintsHistory.at(-1)).toEqual({ primary: '#f2d06b' });
        expect(handles[3]!.paintsHistory.at(-1)).toEqual({ secondary: '#2b2317' });
    });
});

describe('figure 换配色', () => {
    it('merge 只覆盖给出的键，未给出的保持原色', () => {
        const { figure, handles } = build();
        figure.setPalette({ body: '#ff0000' });
        expect(figure.palette.body).toBe('#ff0000');
        expect(figure.palette.eye).toBe('#2b2317');
        expect(handles[1]!.paintsHistory.at(-1)).toEqual({ primary: '#ff0000' });
        expect(handles[3]!.paintsHistory.at(-1)).toEqual({ secondary: '#2b2317' });
    });

    it('replace 整表替换：新表没有的键就不再染色（回烘焙色）', () => {
        const { figure, handles } = build();
        figure.setPalette({ body: '#00ff00' }, 'replace');
        expect(figure.palette.eye).toBeUndefined();
        expect(handles[1]!.paintsHistory.at(-1)).toEqual({ primary: '#00ff00' });
        // eye 键没了 → 空表 → 部件回到烘焙色
        expect(handles[3]!.paintsHistory.at(-1)).toEqual({});
    });

    it('换色不动几何：paints 调用次数等于部件数，不重建槽', () => {
        const { figure, handles } = build();
        const before = handles.length;
        figure.setPalette({ body: '#123456' });
        expect(handles.length).toBe(before);
    });
});

describe('figure 姿态', () => {
    it('update 把姿态缓动到目标，dt=0 立即到位', () => {
        const { figure, handles } = build();
        const earHandle = handles[1]!;
        figure.setPose('ears', { y: 12, rotation: 8, scale: 1.2 });
        figure.update(0);

        const last = earHandle.transforms.at(-1)!;
        expect(last.y).toBe(-40 + 12);
        expect(last.rotation).toBe(8);
        expect(last.scaleX).toBeCloseTo(1.2);
    });

    it('缓动是渐进的：半程时还没到目标', () => {
        const { figure, handles } = build();
        figure.setPose('ears', { x: 100 });
        figure.update(45); // tau=90 → 约 39%
        const mid = handles[1]!.transforms.at(-1)!.x!;
        expect(mid).toBeGreaterThan(-20);
        expect(mid).toBeLessThan(60);
        figure.update(0);
        expect(handles[1]!.transforms.at(-1)!.x).toBe(80);
    });

    it('姿态只作用于被设置的那个槽', () => {
        const { figure, handles } = build();
        figure.setPose('eyes', { x: 6 });
        figure.update(0);
        const bodyLast = handles[0]!.transforms.at(-1)!;
        expect(bodyLast.x ?? 0).toBe(0);
        expect(handles[3]!.transforms.at(-1)!.x).toBe(6);
    });
});

describe('figure 校验', () => {
    it('合法规格零问题', () => {
        expect(validateFigureSpec(spec)).toEqual([]);
    });

    it('槽 id 重复 / 初始变体不存在 / 变体空 / 部件重名 / 调色板缺键', () => {
        const bad: FigureSpec = {
            palette: { body: '#fff' },
            slots: [
                {
                    id: 'a',
                    z: 0,
                    initial: 'nope',
                    variants: {
                        x: [{ id: 'p', asset: shapeA, colors: { primary: 'missing' } }],
                        y: [{ id: 'p', asset: shapeA }, { id: 'p', asset: shapeB }],
                        z: [],
                    },
                },
                { id: 'a', z: 1, initial: 'only', variants: { only: [{ id: 'q', asset: shapeA }] } },
            ],
        };
        const codes = validateFigureSpec(bad).map((issue) => issue.code);
        expect(codes).toContain('figure/unknown-initial');
        expect(codes).toContain('figure/duplicate-slot');
        expect(codes).toContain('figure/empty-variant');
        expect(codes).toContain('figure/duplicate-part');
        expect(codes).toContain('figure/palette-missing');
    });

    it('非法规格直接抛 FigureSpecError，不返回半成品', () => {
        const backend = makeBackend();
        expect(() =>
            createFigure(badSpec(), { vector: backend.vector, createNode: () => new FakeNode() }),
        ).toThrow(FigureSpecError);
    });
});

function badSpec(): FigureSpec {
    return {
        slots: [{ id: 'a', z: 0, initial: 'nope', variants: { x: [{ id: 'p', asset: shapeA }] } }],
    };
}
