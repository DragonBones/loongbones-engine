import { describe, expect, it } from 'vitest';
import {
    buildUi,
    GComponent,
    GGraph,
    parseUiColor,
    UiSpecError,
    validateUiSpec,
} from '../src/index';
import type { UiPackageSpec } from '../src/index';

const hud: UiPackageSpec = {
    package: 'pet',
    components: {
        HUD: {
            size: [1200, 620],
            children: [
                {
                    type: 'graph',
                    name: 'coinBg',
                    shape: 'rect',
                    pos: [16, 16],
                    size: [220, 44],
                    fill: '#1b1b1f',
                    fillAlpha: 0.85,
                    corner: 10,
                },
                {
                    type: 'component',
                    name: 'row',
                    pos: [0, 80],
                    size: [400, 60],
                    children: [
                        { type: 'graph', name: 'bar', shape: 'ellipse', pos: [0, 0], size: [40, 40], fill: '#ffd166' },
                    ],
                },
                {
                    type: 'graph',
                    name: 'star',
                    shape: 'regular',
                    pos: [300, 100],
                    size: [40, 40],
                    sides: 5,
                    fill: '#7ec8a2',
                },
            ],
        },
    },
};

describe('buildUi', () => {
    it('按规格建出组件树，名字、尺寸、位置都对得上', () => {
        const built = buildUi(hud);
        const root = built.get('HUD')!;

        expect(root).toBeInstanceOf(GComponent);
        expect(root.name).toBe('HUD');
        expect(root.width).toBe(1200);
        expect(root.height).toBe(620);
        expect(root.numChildren).toBe(3);

        const coinBg = root.getChild('coinBg');
        expect(coinBg).toBeInstanceOf(GGraph);
        expect(coinBg!.x).toBe(16);
        expect(coinBg!.y).toBe(16);
        expect(coinBg!.width).toBe(220);
        expect(coinBg!.height).toBe(44);

        const row = root.getChild('row') as GComponent;
        expect(row.numChildren).toBe(1);
        expect(row.getChild('bar')).toBeInstanceOf(GGraph);

        const star = root.getChild('star') as GGraph;
        expect(star.width).toBe(40);
    });

    it('同一份规格可以建两次，互不共享节点', () => {
        const first = buildUi(hud).get('HUD')!;
        const second = buildUi(hud).get('HUD')!;
        expect(first).not.toBe(second);
        expect(first.numChildren).toBe(3);
        expect(second.numChildren).toBe(3);
    });

    it('group 默认不可点，component 默认可点', () => {
        const spec: UiPackageSpec = {
            components: {
                A: {
                    children: [
                        { type: 'group', name: 'g', size: [100, 100] },
                        { type: 'component', name: 'c', size: [100, 100] },
                    ],
                },
            },
        };
        const built = buildUi(spec);
        const root = built.get('A')!;
        expect(root.getChild('g')!.touchable).toBe(false);
        expect(root.getChild('c')!.touchable).toBe(true);
    });

    it('规格非法时抛 UiSpecError，不返回半成品', () => {
        expect(() => buildUi({ components: { A: { children: [{ type: 'graph', shape: 'polygon' } as never] } } } as never))
            .toThrow(UiSpecError);
    });
});

describe('validateUiSpec', () => {
    it('同层名字重复会被点名', () => {
        const spec = {
            components: {
                A: {
                    children: [
                        { type: 'graph', name: 'x', shape: 'rect', size: [10, 10] },
                        { type: 'graph', name: 'x', shape: 'rect', size: [10, 10] },
                    ],
                },
            },
        };
        const issues = validateUiSpec(spec);
        expect(issues.map((issue) => issue.code)).toContain('ui/duplicate-name');
    });

    it('多边形缺 points', () => {
        const issues = validateUiSpec({
            components: { A: { children: [{ type: 'graph', shape: 'polygon', size: [10, 10] }] } },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/missing-points');
    });

    it('正多边形缺 sides', () => {
        const issues = validateUiSpec({
            components: { A: { children: [{ type: 'graph', shape: 'regular', size: [10, 10] }] } },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/missing-sides');
    });

    it('圆角只能用在矩形上', () => {
        const issues = validateUiSpec({
            components: { A: { children: [{ type: 'graph', shape: 'ellipse', corner: 4, size: [10, 10] }] } },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/corner-only-rect');
    });

    it('未知类型与未知字段都被 schema 拦下', () => {
        const issues = validateUiSpec({
            components: { A: { children: [{ type: 'progress', size: [10, 10] }] } },
        });
        expect(issues).toHaveLength(1);

        const typo = validateUiSpec({
            components: { A: { children: [{ type: 'text', text: 'hi', fontsize: 20 }] } },
        });
        expect(typo[0]!.path).toContain('components.A.children.0');
    });

    it('颜色格式不对', () => {
        const issues = validateUiSpec({
            components: { A: { children: [{ type: 'graph', shape: 'rect', fill: 'red', size: [10, 10] }] } },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/invalid_string');
    });
});

describe('parseUiColor', () => {
    it('支持 #rgb 与 #rrggbb', () => {
        expect(parseUiColor('#fff')).toBe(0xffffff);
        expect(parseUiColor('#2f6f4f')).toBe(0x2f6f4f);
    });
});

describe('list 流式布局', () => {
    const buttons = (count: number) =>
        Array.from({ length: count }, () => ({ type: 'graph' as const, shape: 'rect' as const, size: [40, 20] as const }));

    it('row：横排 + 间距 + 内边距，子项自带 pos 被忽略', () => {
        const built = buildUi({
            components: {
                A: {
                    children: [
                        {
                            type: 'list',
                            name: 'row',
                            layout: 'row',
                            gap: 10,
                            padding: [5, 8],
                            itemSize: [40, 20],
                            children: [{ ...buttons(1)[0]!, pos: [999, 999] }, buttons(1)[0]!, buttons(1)[0]!],
                        },
                    ],
                },
            },
        });
        const list = built.get('A')!.getChild('row') as GComponent;
        expect(list.numChildren).toBe(3);
        expect(list.getChildAt(0)!.x).toBe(8);
        expect(list.getChildAt(0)!.y).toBe(5);
        expect(list.getChildAt(1)!.x).toBe(58);
        expect(list.getChildAt(2)!.x).toBe(108);
        // 未给 size → 按内容自适应：8+40+10+40+10+40+8
        expect(list.width).toBe(156);
        expect(list.height).toBe(30);
    });

    it('grid + columns：固定列数换行', () => {
        const built = buildUi({
            components: {
                A: {
                    children: [
                        {
                            type: 'list',
                            name: 'grid',
                            layout: 'grid',
                            columns: 3,
                            gap: [4, 6],
                            padding: 2,
                            itemSize: [30, 30],
                            children: buttons(7),
                        },
                    ],
                },
            },
        });
        const list = built.get('A')!.getChild('grid') as GComponent;
        const at = (i: number) => [list.getChildAt(i)!.x, list.getChildAt(i)!.y];
        expect(at(0)).toEqual([2, 2]);
        expect(at(1)).toEqual([36, 2]);
        expect(at(2)).toEqual([70, 2]);
        expect(at(3)).toEqual([2, 38]);
        expect(at(6)).toEqual([2, 74]);
        expect(list.height).toBe(106);
    });

    it('grid 无 columns：按容器宽度自动换行', () => {
        const built = buildUi({
            components: {
                A: {
                    children: [
                        {
                            type: 'list',
                            layout: 'grid',
                            size: [100, 0],
                            gap: 10,
                            itemSize: [40, 20],
                            children: buttons(3),
                        },
                    ],
                },
            },
        });
        const list = built.get('A')!.getChildAt(0) as GComponent;
        // 100 宽能放 2 个（40+10+40），第 3 个换到第二行
        expect([list.getChildAt(2)!.x, list.getChildAt(2)!.y]).toEqual([0, 30]);
    });

    it('column：竖排', () => {
        const built = buildUi({
            components: {
                A: {
                    children: [
                        { type: 'list', layout: 'column', gap: 5, itemSize: [20, 10], children: buttons(3) },
                    ],
                },
            },
        });
        const list = built.get('A')!.getChildAt(0) as GComponent;
        expect(list.getChildAt(2)!.y).toBe(30);
        expect(list.width).toBe(20);
    });

    it('grid 既无 columns 又无 size 会被校验拦下', () => {
        const issues = validateUiSpec({
            components: {
                A: {
                    children: [{ type: 'list', layout: 'grid', children: buttons(2) }],
                },
            },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/grid-needs-width');
    });

    it('list 里的子节点名字仍然查重', () => {
        const issues = validateUiSpec({
            components: {
                A: {
                    children: [
                        {
                            type: 'list',
                            layout: 'row',
                            children: [
                                { type: 'graph', name: 'x', shape: 'rect', size: [10, 10] },
                                { type: 'graph', name: 'x', shape: 'rect', size: [10, 10] },
                            ],
                        },
                    ],
                },
            },
        });
        expect(issues.map((issue) => issue.code)).toContain('ui/duplicate-name');
    });
});
