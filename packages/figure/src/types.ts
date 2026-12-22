import type { VectorSpriteSpec } from '@loongbones-engine/contracts';

/**
 * 部件化角色（`@loongbones-engine/figure`）的规格。
 *
 * 一个角色 = 若干「槽」（身体/头/耳朵/眼睛…），每个槽里放一组「部件」（矢量几何），
 * 每个槽有 z 序、若干「变体」（换耳朵/换眼），部件可以用自身色槽映射到调色板键。
 *
 * 规格是纯 JSON：XFL 解析器可以直接产出它，捏脸界面也可以直接改它。
 */

/** 调色板：键（body/ear/primary…）→ `#rrggbb` */
export type Palette = Readonly<Record<string, string>>;

export interface FigurePartSpec {
    /** 槽内唯一 id（同一变体里不能重名） */
    id: string;
    /** 内联几何（矢量）。位图部件留到 figure 的 bitmap 后端 */
    asset: VectorSpriteSpec;
    /** 相对槽原点的位移，设计像素 */
    x?: number;
    y?: number;
    /** 角度（度） */
    rotation?: number;
    /** 各向同缩放 */
    scale?: number;
    /**
     * 部件内部色槽 → 调色板键。缺省时部件内部槽名直接当调色板键用。
     * 例：`{ primary: 'body', secondary: 'earInner' }`
     */
    colors?: Readonly<Record<string, string>>;
}

export interface FigureSlotSpec {
    /** 'body' | 'head' | 'ears' | 'eyes' | ... 调用方定义 */
    id: string;
    /** 绘制层序，小的在后 */
    z: number;
    /** 变体 id → 部件表 */
    variants: Readonly<Record<string, readonly FigurePartSpec[]>>;
    /** 初始变体，必须是 variants 的键 */
    initial: string;
}

export interface FigureSpec {
    slots: readonly FigureSlotSpec[];
    /** 初始调色板 */
    palette?: Palette;
}

/** 槽姿态：在当前基准上叠加的位移/缩放/旋转 */
export interface FigurePose {
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
}

/** 装配出来的角色。槽/变体/配色都可以运行时改，几何不重建。 */
export interface FigureHandle {
    /** 装配根（DisplayNode），调用方自己挂到舞台/场景里 */
    readonly root: unknown;
    /** 当前调色板（快照） */
    readonly palette: Palette;
    readonly slots: readonly string[];
    /** 当前槽正在用的变体 id */
    variantOf(slot: string): string | undefined;
    /** 换部件（换耳朵/换眼）：重建该槽的部件，其它槽不受影响 */
    setPart(slot: string, variant: string): void;
    /** 换配色：merge 只覆盖给出的键，replace 整表替换 */
    setPalette(palette: Palette, mode?: 'merge' | 'replace'): void;
    /** 设姿态目标；`update` 会把当前姿态缓动过去 */
    setPose(slot: string, pose: FigurePose): void;
    /** 缓动姿态。dtMs = 0 时立即到达目标 */
    update(dtMs: number): void;
    /** 摘掉所有槽（根对象留给调用方处理） */
    dispose(): void;
}

/** 校验问题，`path: message` 风格，与 fsm / ui 一致 */
export interface FigureIssue {
    path: string;
    code: string;
    message: string;
}
