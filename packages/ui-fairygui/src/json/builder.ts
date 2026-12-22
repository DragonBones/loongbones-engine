import { AlignType, AutoSizeType, LoaderFillType, VertAlignType } from '../FieldTypes.js';
import { GComponent } from '../GComponent.js';
import { GGraph } from '../GGraph.js';
import { GLoader } from '../GLoader.js';
import { GTextField } from '../GTextField.js';
import type { GObject } from '../GObject.js';
import type {
    UiButtonSpec,
    UiComponentSpec,
    UiGraphSpec,
    UiIssue,
    UiListSpec,
    UiNodeSpec,
    UiPackageSpec,
    UiTextSpec,
} from './types.js';
import { validateUiSpec } from './validate.js';

/** 规格问题导致的构建失败。带 issues，打印出来就能定位到节点。 */
export class UiSpecError extends Error {
    readonly issues: UiIssue[];

    constructor(issues: UiIssue[]) {
        const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
        super(`UI 规格校验失败（${issues.length} 处）\n${lines.join('\n')}`);
        this.name = 'UiSpecError';
        this.issues = issues;
    }
}

/** `#rgb` / `#rrggbb` → 0xRRGGBB */
export function parseUiColor(value: string): number {
    const hex = value.slice(1);
    const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    return Number.parseInt(full, 16);
}

function applyLayout(object: GObject, spec: { name?: string; pos?: readonly [number, number]; size?: readonly [number, number]; scale?: readonly [number, number]; rotation?: number; alpha?: number; visible?: boolean; touchable?: boolean }, skipSize = false): void {
    if (spec.name) object.name = spec.name;
    if (!skipSize && spec.size) object.setSize(spec.size[0], spec.size[1]);
    if (spec.pos) object.setXY(spec.pos[0], spec.pos[1]);
    if (spec.scale) object.setScale(spec.scale[0], spec.scale[1]);
    if (spec.rotation !== undefined) object.rotation = spec.rotation;
    if (spec.alpha !== undefined) object.alpha = spec.alpha;
    if (spec.visible !== undefined) object.visible = spec.visible;
    if (spec.touchable !== undefined) object.touchable = spec.touchable;
}

function buildGraph(spec: UiGraphSpec): GGraph {
    const graph = new GGraph();
    const width = spec.size?.[0] ?? 0;
    const height = spec.size?.[1] ?? 0;
    graph.setSize(width, height);

    const line = spec.line ?? 0;
    const lineColor = parseUiColor(spec.lineColor ?? '#000000');
    const lineAlpha = spec.lineAlpha ?? 1;
    const fillColor = parseUiColor(spec.fill ?? '#ffffff');
    const fillAlpha = spec.fillAlpha ?? 1;
    const corner = spec.corner;

    switch (spec.shape) {
        case 'rect':
            graph.drawRect(line, lineColor, lineAlpha, fillColor, fillAlpha,
                corner !== undefined ? [corner, corner, corner, corner] : undefined);
            break;
        case 'ellipse':
            graph.drawEllipse(line, lineColor, lineAlpha, fillColor, fillAlpha);
            break;
        case 'polygon':
            graph.drawPolygon(line, lineColor, lineAlpha, fillColor, fillAlpha, [...(spec.points ?? [])]);
            break;
        case 'regular':
            graph.drawRegularPolygon(line, lineColor, lineAlpha, fillColor, fillAlpha,
                spec.sides ?? 3, spec.startAngle ?? 0);
            break;
        case 'empty':
            graph.clearGraphics();
            break;
    }

    applyLayout(graph, spec, true);
    return graph;
}

/** 构建时的默认值上下文：包级 font 往下传，子节点可各自覆盖。 */
interface BuildContext {
    font?: string;
}

function resolveFont(spec: { font?: string }, ctx: BuildContext): string | undefined {
    return spec.font ?? ctx.font;
}

function buildText(spec: UiTextSpec, ctx: BuildContext): GTextField {
    const text = new GTextField();
    const fontSize = spec.fontSize ?? 16;
    text.fontSize = fontSize;
    const font = resolveFont(spec, ctx);
    if (font) text.font = font;
    text.text = spec.text;
    if (spec.color) text.color = parseUiColor(spec.color);
    if (spec.bold) text.bold = true;
    if (spec.italic) text.italic = true;
    text.align = spec.align === 'center' ? AlignType.Center : spec.align === 'right' ? AlignType.Right : AlignType.Left;

    const width = spec.size?.[0] ?? 0;
    const lineHeight = Math.ceil(fontSize * 1.4);
    const height = spec.size?.[1] ?? lineHeight;
    // 给了 size 就是「固定框」：不关自动宽，align 会被文本自身宽度吃掉（居中变左对齐）
    if (spec.size) text.autoSize = AutoSizeType.None;
    text.setSize(width, height);
    applyLayout(text, spec, true);

    // 单行文本在 size 高度内竖直居中：文本框按行高收缩，再用 y 偏移补足，
    // 这样"给 60 高的按钮写标题"不用猜基线。
    if (spec.valign === 'middle' && height > lineHeight) {
        text.setSize(width, lineHeight);
        text.y += Math.round((height - lineHeight) / 2);
    }
    return text;
}

function buildButton(spec: UiButtonSpec, ctx: BuildContext): GComponent {
    const width = spec.size?.[0] ?? 120;
    const height = spec.size?.[1] ?? 44;

    const button = new GComponent();
    button.setSize(width, height);
    button.touchable = true;
    // 按钮是实心矩形：整块都要能点。不设 opaque 时，背景 GGraph 与文字都不参与命中，
    // pixi 的命中链会整块跳过它（实测 HUD 按钮全点不动）。
    button.opaque = spec.opaque ?? true;

    const background = new GGraph();
    background.setSize(width, height);
    const corner = spec.corner;
    background.drawRect(0, 0, 1, parseUiColor(spec.fill ?? '#2f6f4f'), spec.fillAlpha ?? 1,
        corner !== undefined ? [corner, corner, corner, corner] : undefined);
    button.addChild(background);

    if (spec.title) {
        const fontSize = spec.fontSize ?? 16;
        const lineHeight = Math.ceil(fontSize * 1.4);
        const label = new GTextField();
        label.fontSize = fontSize;
        const font = resolveFont(spec, ctx);
        if (font) label.font = font;
        label.text = spec.title;
        label.color = parseUiColor(spec.textColor ?? '#ffffff');
        label.align = AlignType.Center;
        label.setSize(width, lineHeight);
        label.setXY(0, Math.round((height - lineHeight) / 2));
        button.addChild(label);
    }

    if (spec.children) addChildren(button, spec.children, ctx);
    applyLayout(button, spec, true);
    return button;
}

function buildContainer(spec: { type: 'component' | 'group'; children?: readonly UiNodeSpec[] }, ctx: BuildContext): GComponent {
    const component = new GComponent();
    if (spec.type === 'group') component.touchable = false;
    if (spec.children) addChildren(component, spec.children, ctx);
    return component;
}

/** 单值 / 两值 / 四值间距 → [水平, 垂直] */
function gapOf(value: number | readonly number[] | undefined): [number, number] {
    if (value === undefined) return [0, 0];
    if (typeof value === 'number') return [value, value];
    if (value.length === 1) return [value[0]!, value[0]!];
    return [value[0]!, value[1] ?? value[0]!];
}

/** 1 值 = 四周；2 值 = [上下, 左右]；4 值 = [上, 右, 下, 左] */
function paddingOf(value: number | readonly number[] | undefined): { top: number; right: number; bottom: number; left: number } {
    if (value === undefined) return { top: 0, right: 0, bottom: 0, left: 0 };
    if (typeof value === 'number') return { top: value, right: value, bottom: value, left: value };
    if (value.length === 1) return { top: value[0]!, right: value[0]!, bottom: value[0]!, left: value[0]! };
    if (value.length >= 4) return { top: value[0]!, right: value[1]!, bottom: value[2]!, left: value[3]! };
    const vertical = value[0]!, horizontal = value[1] ?? value[0]!;
    return { top: vertical, right: horizontal, bottom: vertical, left: horizontal };
}

/**
 * 流式列表布局。子项位置由这里算，所以子项自带 `pos` 会被覆盖（要绝对定位就用 component）。
 *
 * 三种 layout：
 * - `row` 单行横排，超出容器宽度不换行（需要换行用 grid）
 * - `column` 单列竖排
 * - `grid` 换行排列：给了 `columns` 就固定列数，否则按容器宽度自动换行
 */
function buildList(spec: UiListSpec, ctx: BuildContext): GComponent {
    const list = new GComponent();
    list.touchable = true;
    const children: GObject[] = [];
    if (spec.children) {
        for (const child of spec.children) {
            const node = buildNode(child, ctx);
            list.addChild(node);
            children.push(node);
        }
    }

    const layout = spec.layout ?? 'row';
    const [gapX, gapY] = gapOf(spec.gap);
    const pad = paddingOf(spec.padding);
    const forced = spec.itemSize;
    if (forced) for (const child of children) child.setSize(forced[0], forced[1]);

    // 未给 size 时按内容自适应
    const declaredW = spec.size?.[0];
    const declaredH = spec.size?.[1];
    let x = pad.left;
    let y = pad.top;
    let rowHeight = 0;
    let col = 0;
    let maxX = 0;
    let maxY = 0;

    children.forEach((child) => {
        const w = child.width;
        const h = child.height;
        if (layout === 'column') {
            child.setXY(x, y);
            y += h + gapY;
            maxY = y - gapY + pad.bottom;
            maxX = Math.max(maxX, x + w + pad.right);
            return;
        }
        if (layout === 'grid') {
            const usable = declaredW !== undefined ? declaredW - pad.left - pad.right : Number.POSITIVE_INFINITY;
            const wrap = col > 0 && (spec.columns !== undefined ? col >= spec.columns : x - pad.left + w > usable);
            if (wrap) {
                col = 0;
                x = pad.left;
                y += rowHeight + gapY;
                rowHeight = 0;
            }
        }
        child.setXY(x, y);
        x += w + gapX;
        col += 1;
        rowHeight = Math.max(rowHeight, h);
        maxX = Math.max(maxX, x - gapX + pad.right);
        maxY = Math.max(maxY, y + h + pad.bottom);
    });

    const width = declaredW ?? maxX;
    const height = declaredH ?? maxY;
    list.setSize(width, height);
    applyLayout(list, spec, true);
    return list;
}

function addChildren(parent: GComponent, children: readonly UiNodeSpec[], ctx: BuildContext): void {
    for (const child of children) parent.addChild(buildNode(child, ctx));
}

function buildNode(spec: UiNodeSpec, ctx: BuildContext): GObject {
    switch (spec.type) {
        case 'component':
        case 'group': {
            const component = buildContainer(spec, ctx);
            applyLayout(component, spec);
            return component;
        }
        case 'graph':
            return buildGraph(spec);
        case 'text':
            return buildText(spec, ctx);
        case 'image': {
            const loader = new GLoader();
            loader.url = spec.url;
            // 染色只做「同一张图的不同状态」（压暗的不可用态等）：乘法压暗，提亮得换图
            if (spec.color) loader.color = parseUiColor(spec.color);
            // 给了 fill 就是「按框缩放」：等比装进框（fit）或盖满框（cover），并居中。
            // 不设 fill 时保持原图尺寸——UI 里的美术多数是 1:1 贴图，不该被拉伸。
            if (spec.fill) {
                loader.fill = spec.fill === 'cover' ? LoaderFillType.ScaleNoBorder : LoaderFillType.Scale;
                loader.align = AlignType.Center;
                loader.verticalAlign = VertAlignType.Middle;
            }
            applyLayout(loader, spec);
            return loader;
        }
        case 'button':
            return buildButton(spec, ctx);
        case 'list':
            return buildList(spec, ctx);
    }
}

export interface BuiltUi {
    readonly components: Record<string, GComponent>;
    get(name: string): GComponent | null;
}

/**
 * 构建整个 UI 包。规格非法时抛 `UiSpecError`（不返回半成品）。
 *
 * 返回值是「组件名 → GComponent」，调用方自己挂到 `ui.layer('hud')` 或 `ui.root`。
 */
export function buildUi(spec: UiPackageSpec): BuiltUi {
    const issues = validateUiSpec(spec);
    if (issues.length > 0) throw new UiSpecError(issues);

    const ctx: BuildContext = { font: spec.font };
    const components: Record<string, GComponent> = {};
    for (const [name, componentSpec] of Object.entries(spec.components)) {
        components[name] = buildComponent(componentSpec, name, ctx.font);
    }

    return {
        components,
        get: (name: string) => components[name] ?? null,
    };
}

/** 从规格构建单个组件（顶级）。 */
export function buildComponent(spec: UiComponentSpec, name?: string, defaultFont?: string): GComponent {
    const ctx: BuildContext = { font: defaultFont };
    const component = new GComponent();
    if (spec.children) addChildren(component, spec.children, ctx);
    const width = spec.size?.[0] ?? 0;
    const height = spec.size?.[1] ?? 0;
    component.setSize(width, height);
    if (name) component.name = name;
    else if (spec.name) component.name = spec.name;
    applyLayout(component, spec, true);
    return component;
}


