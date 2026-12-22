/**
 * 声明式 UI（`ui.json`）的规格类型。
 *
 * 不是 FairyGUI 官方格式（官方是二进制 `.fui` / 旧版 XML），而是引擎的 JSON 前端：
 * 用同一套 GObject 体系构造界面，因此与编辑器导出的包共存。
 *
 * v1 只覆盖"不需要切图就能画出来"的那一档：容器 / 图形 / 文本 / 图片 / 按钮。
 * 流式列表（list）是捏脸界面倒逼出来的第一个 v1.1 节点；进度条、滑块、控制器与过渡仍在后面。
 */

export type UiColor = string;

export interface UiLayout {
    /** 位置，设计像素 */
    pos?: readonly [number, number];
    /** 尺寸，设计像素 */
    size?: readonly [number, number];
    scale?: readonly [number, number];
    /** 角度（度） */
    rotation?: number;
    /** 0~1 */
    alpha?: number;
    visible?: boolean;
    touchable?: boolean;
    /** 组件内的唯一名字（同层不可重复），用于 getChild(name) 取用 */
    name?: string;
}

export interface UiContainerSpec extends UiLayout {
    type: 'component' | 'group';
    children?: readonly UiNodeSpec[];
}

export interface UiButtonSpec extends UiLayout {
    type: 'button';
    /** 按钮文字；省略则为纯色块 */
    title?: string;
    /** 底色，缺省 #2f6f4f */
    fill?: UiColor;
    /**
     * 底色不透明度，缺省 1。
     *
     * 做「图片按钮」时必须设 0：按钮的背景 GGraph 永远存在，不透明就会在图标四周
     * 露出一个色块。透明底不影响命中，命中区由 `opaque` 决定。
     */
    fillAlpha?: number;
    corner?: number;
    fontSize?: number;
    textColor?: UiColor;
    /** 字体族；缺省继承包级 font，再缺省用 UIConfig.defaultFont */
    font?: string;
    /**
     * 整块矩形是否参与命中，缺省 true。
     *
     * 按钮的背景是 GGraph、文字是 GTextField，这两类显示对象都不接收指针事件；
     * 只有 opaque 才会把「整块尺寸」变成命中区。做纯装饰、要求点击穿透的色块时设 false。
     */
    opaque?: boolean;
    children?: readonly UiNodeSpec[];
}

export interface UiGraphSpec extends UiLayout {
    type: 'graph';
    shape: 'rect' | 'ellipse' | 'polygon' | 'regular' | 'empty';
    fill?: UiColor;
    fillAlpha?: number;
    /** 描边宽度，0 = 不描边 */
    line?: number;
    lineColor?: UiColor;
    lineAlpha?: number;
    /** 仅矩形：圆角半径 */
    corner?: number;
    /** 仅正多边形：边数 */
    sides?: number;
    /** 仅正多边形：起始角（弧度） */
    startAngle?: number;
    /** 仅多边形：扁平点串 [x0,y0,x1,y1,…] */
    points?: readonly number[];
}

export interface UiTextSpec extends UiLayout {
    type: 'text';
    text: string;
    fontSize?: number;
    color?: UiColor;
    bold?: boolean;
    italic?: boolean;
    /** 字体族；缺省继承包级 font，再缺省用 UIConfig.defaultFont */
    font?: string;
    align?: 'left' | 'center' | 'right';
    /** 竖直方向：'top' 单行贴顶，'middle' 在 size 高度内居中（多行文本忽略） */
    valign?: 'top' | 'middle';
}

export interface UiImageSpec extends UiLayout {
    type: 'image';
    /** 图片地址（png/jpg），异步加载；布局按 size 预留 */
    url: string;
    /**
     * 按 size 缩放的方式，缺省不缩放（按原图像素画）。
     *
     * `fit` = 等比缩到完全装进框并居中（图标通用）；`cover` = 等比放大到盖满框（背景通用）。
     * 两者都不改宽高比，所以图标不会被压扁。
     */
    fill?: 'fit' | 'cover';
    /**
     * 染色（乘法）。只在「同一张图要表达不同状态」时用：压暗的不可用态、同形不同色的图标。
     *
     * 乘法只能压暗不能提亮，想变亮请换图；和 `alpha` 叠加时先乘色再乘透明度。
     */
    color?: UiColor;
}

/** 间距 / 内边距：单值或分轴写法。 */
export type UiSpacing = number | readonly number[];

/**
 * 流式列表：按行、按列或按网格排布子项；位置由布局算，子项的 `pos` 会被忽略。
 *
 * 这是"衣柜 / 背包 / 商店货架"这类界面最常缺的一块，所以放进 JSON 前端而不是留给各游戏自己写。
 */
export interface UiListSpec extends UiLayout {
    type: 'list';
    /** 缺省 row */
    layout?: 'row' | 'column' | 'grid';
    /** 子项间距；数组 = [水平, 垂直]，单值 = 两向相同 */
    gap?: UiSpacing;
    /** grid 每行列数；省略则按容器宽度自动换行 */
    columns?: number;
    /** 内边距；1 值 = 四周，2 值 = [上下, 左右]，4 值 = [上, 右, 下, 左] */
    padding?: UiSpacing;
    /** 统一子项尺寸；省略则用每个子项自己的 size */
    itemSize?: readonly [number, number];
    children?: readonly UiNodeSpec[];
}

export type UiNodeSpec =
    | UiContainerSpec
    | UiButtonSpec
    | UiGraphSpec
    | UiTextSpec
    | UiImageSpec
    | UiListSpec;

/** 顶级组件：等同 component，但不要求写 type。 */
export interface UiComponentSpec extends UiLayout {
    type?: 'component';
    children?: readonly UiNodeSpec[];
}

export interface UiPackageSpec {
    /** 规范标识，仅作说明用 */
    $schema?: string;
    /** 包名，便于 ui:// 引用与调试 */
    package?: string;
    /**
     * 包级默认字体族。原版 FairyGUI 的 UIConfig.defaultFont 是 SimSun，
     * 在 Linux/CI 上常常没有这个字，整页会退化成衬线体；JSON 前端因此把字体
     * 提到包级，一处写 `"Segoe UI", "Microsoft YaHei", system-ui, sans-serif` 全局生效。
     */
    font?: string;
    components: Record<string, UiComponentSpec>;
}

/** 校验问题，`path: message` 风格，和 fsm/config 保持一致。 */
export interface UiIssue {
    path: string;
    code: string;
    message: string;
}
