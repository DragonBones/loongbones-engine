import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { buildVectorGraphic, collectSlots, VectorView } from '../src/vector.js';
import type { VectorSpriteSpec } from '@loongbones-engine/contracts';

/** 一个正方形 + 一个带洞的环 + 一条描边，槽各不同 */
const spec: VectorSpriteSpec = {
    anchor: [50, 40],
    shapes: [
        { fill: '#111111', slot: 'body', outer: [0, 0, 100, 0, 100, 100, 0, 100] },
        {
            fill: '#222222',
            slot: 'ear',
            alpha: 0.5,
            outer: [0, 0, 40, 0, 40, 40, 0, 40],
            holes: [[10, 10, 30, 10, 30, 30, 10, 30]],
        },
        { fill: '#333333', slot: 'outline', width: 3, pts: [0, 0, 100, 100] },
        { fill: '#444444', outer: [0, 0, 10, 0, 10, 10, 0, 10] },
    ],
};

interface FillInstruction {
    action: string;
    data: { style: { color: number; alpha: number }; hole?: unknown };
}

/** 把 Graphics 的指令摊平，只留 fill，便于断言"画了什么颜色、有没有挖洞" */
function fills(g: Graphics): FillInstruction[] {
    const instructions = (g.context as unknown as { instructions: FillInstruction[] }).instructions;
    return instructions.filter((ins) => ins.action === 'fill');
}

function colors(g: Graphics): number[] {
    const out: number[] = [];
    const instructions = (g.context as unknown as { instructions: FillInstruction[] }).instructions;
    for (const ins of instructions) {
        if (ins.action === 'fill') out.push(ins.data.style.color);
    }
    return out;
}

describe('render.vector 色槽', () => {
    it('收集出不重复的槽，按出现顺序', () => {
        expect(collectSlots(spec)).toEqual(['body', 'ear', 'outline']);
    });

    it('不给 paints 时画烘焙色', () => {
        const g = buildVectorGraphic(spec);
        expect(colors(g)).toEqual([0x111111, 0x222222, 0x444444]);
        // pixi v8 的 cut() 不另起指令，而是把洞挂在上一笔 fill 的 hole 上
        expect(fills(g).length).toBe(3);
        expect(fills(g)[1]!.data.hole).toBeTruthy();
        expect(fills(g)[0]!.data.hole).toBeFalsy();
    });

    it('setPaints 之后只有带槽的填充换色，无槽与 alpha 保留', () => {
        const view = new VectorView(spec);
        view.setPaints({ body: '#ff0000', ear: '#00ff00', outline: '#0000ff' });
        const g = view.object.children[0] as Graphics;
        expect(colors(g)).toEqual([0xff0000, 0x00ff00, 0x444444]);

        const alpha = ((g.context as unknown as { instructions: FillInstruction[] }).instructions)
            .filter((ins) => ins.action === 'fill')
            .map((ins) => ins.data.style.alpha);
        expect(alpha[1]).toBe(0.5);
    });

    it('setPaints 不清几何：填充条数不变', () => {
        const view = new VectorView(spec);
        const g = view.object.children[0] as Graphics;
        const before = fills(g).length;
        view.setPaints({ body: '#123456' });
        expect(fills(g).length).toBe(before);
    });

    it('空表回到烘焙色，paints 快照与传入一致', () => {
        const view = new VectorView(spec);
        view.setPaints({ body: '#ff0000' });
        expect(view.paints).toEqual({ body: '#ff0000' });
        view.setPaints({});
        expect(colors(view.object.children[0] as Graphics)[0]).toBe(0x111111);
    });

    it('setTransform 的 rotation 是角度，渲染端自己换算成弧度', () => {
        const view = new VectorView(spec);
        view.setTransform?.({ rotation: 90 });
        expect((view.object as { rotation: number }).rotation).toBeCloseTo(Math.PI / 2);
    });

    it('anchor 把枢轴挪到容器原点', () => {
        const view = new VectorView(spec);
        const g = view.object.children[0] as Graphics;
        expect(g.position.x).toBe(-50);
        expect(g.position.y).toBe(-40);
    });
});
