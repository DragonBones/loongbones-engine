import { Container, Graphics, Text, type Application } from 'pixi.js';
import type { RenderApi } from '@loongbones-engine/contracts';
import { dashSegments } from './debug-geometry.js';

/**
 * 调试绘制层。
 *
 * 做地形碰撞、单向平台、子步扫掠这类东西时，靠截图猜"到底卡在哪一格"效率极低。
 * 这里给一个最小的通用件：一个 Graphics 挂在指定容器上（放世界层就跟随相机），
 * 每帧 clear + 重画碰撞盒/矢量，再配一块文字面板显示数值。
 *
 * 刻意不做成"自动扫描世界里的实体"：画什么由玩法插件决定，
 * 引擎只负责把线和字落下去，免得 core 被迫认识游戏语义。
 */

const DEFAULT_COLOR = 0x6ee7a0;
const DASH = 7;
const GAP = 5;
/** 数值面板宽度（设计像素），按 13px 等宽字 30 字符留的余量 */
const PANEL_W = 250;
const HUD_LINE_HEIGHT = 18;

export interface DebugShapeStyle {
    color?: number;
    alpha?: number;
    width?: number;
    /** 填充色；不填就只描边 */
    fill?: number;
    fillAlpha?: number;
}

export interface DebugDrawOptions {
    /** 画在哪一层：传世界层就跟随相机；默认 design-root（屏幕坐标） */
    parent?: unknown;
    visible?: boolean;
    /** 右上角数值面板，默认开 */
    hud?: boolean;
    /** 面板里的业务行，每 500ms 取一次 */
    hudLines?: () => readonly string[];
}

export interface DebugDraw {
    readonly graphics: Graphics;
    readonly visible: boolean;
    /** 面板上追加的业务行（与 hudLines 二选一） */
    setLines(lines: readonly string[]): void;
    toggle(visible?: boolean): boolean;
    clear(): void;
    rect(x: number, y: number, w: number, h: number, style?: DebugShapeStyle): void;
    /** 单向平台这类"只在一个方向挡"的矩形，用虚线区分 */
    dashedRect(x: number, y: number, w: number, h: number, style?: DebugShapeStyle): void;
    line(x1: number, y1: number, x2: number, y2: number, style?: DebugShapeStyle): void;
    circle(x: number, y: number, radius: number, style?: DebugShapeStyle): void;
    cross(x: number, y: number, size?: number, style?: DebugShapeStyle): void;
    /** 矢量箭头：从 (x, y) 指向 (x + dx, y + dy)，长度按像素给 */
    arrow(x: number, y: number, dx: number, dy: number, style?: DebugShapeStyle): void;
    destroy(): void;
}

function stroke(style?: DebugShapeStyle): { color: number; alpha: number; width: number } {
    return {
        color: style?.color ?? DEFAULT_COLOR,
        alpha: style?.alpha ?? 0.9,
        width: style?.width ?? 1,
    };
}

export function createDebugDraw(render: RenderApi, options: DebugDrawOptions = {}): DebugDraw {
    const g = new Graphics();
    g.label = 'debug-draw';
    g.zIndex = 10_000;
    const owner = (options.parent as Container | undefined) ?? (render.stage as Container);
    owner.addChild(g);

    const app = render.native as Application;
    // 面板挂 design-root：和设计分辨率同坐标系，缩放交给 root 统一处理
    const root = render.stage as Container;

    let visible = options.visible ?? true;
    let destroyed = false;
    let extraLines: readonly string[] = [];
    let hudLines = options.hudLines;

    let frames = 0;
    let fps = 0;
    let last = typeof performance === 'undefined' ? Date.now() : performance.now();

    const hudText = options.hud === false
        ? null
        : new Text({
            text: '',
            style: {
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                fontSize: 13,
                lineHeight: 18,
                fill: 0xdcfce7,
                stroke: { color: 0x04140b, width: 3 },
            },
        });
    if (hudText) {
        hudText.label = 'debug-hud';
        hudText.resolution = 2;
        hudText.zIndex = 10_001;
        root.addChild(hudText);
        hudText.visible = visible;
    }

    const hudBg = hudText ? new Graphics() : null;
    if (hudBg) {
        hudBg.label = 'debug-hud-bg';
        hudBg.zIndex = 10_000;
        root.addChild(hudBg);
        hudBg.visible = visible;
    }

    const paintHud = (): void => {
        if (!hudText) return;
        const lines = [`fps ${fps}`, ...(hudLines ? hudLines() : extraLines)];
        hudText.text = lines.join('\n');
        // 尺寸按行数算，不读 hudText.width/height：pixi 的文本尺寸是上一次布局的结果，
        // 行数一变就会漏画一截面板
        const designW = app.screen.width / Math.max(1e-6, render.scale);
        const x = Math.round(designW - 12 - PANEL_W);
        const y = 10;
        hudText.position.set(x, y);
        if (hudBg) {
            hudBg.clear()
                .roundRect(x - 8, y - 6, PANEL_W + 16, lines.length * HUD_LINE_HEIGHT + 16, 4)
                .fill({ color: 0x04140b, alpha: 0.72 })
                .stroke({ color: DEFAULT_COLOR, alpha: 0.2, width: 1 });
        }
    };
    paintHud();

    const tick = (): void => {
        frames += 1;
        const now = typeof performance === 'undefined' ? Date.now() : performance.now();
        if (now - last >= 500) {
            fps = Math.round((frames * 1000) / (now - last));
            frames = 0;
            last = now;
            paintHud();
        }
    };
    app.ticker.add(tick);

    const applyVisible = (): void => {
        g.visible = visible;
        if (hudText) hudText.visible = visible;
        if (hudBg) hudBg.visible = visible;
    };
    applyVisible();

    const lineOf = (x1: number, y1: number, x2: number, y2: number, style?: DebugShapeStyle): void => {
        g.moveTo(x1, y1).lineTo(x2, y2).stroke(stroke(style));
    };

    const dashedEdge = (
        x1: number, y1: number, x2: number, y2: number, style?: DebugShapeStyle,
    ): void => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len <= 0) return;
        const ux = dx / len;
        const uy = dy / len;
        for (const seg of dashSegments(len, DASH, GAP)) {
            g.moveTo(x1 + ux * seg.start, y1 + uy * seg.start)
                .lineTo(x1 + ux * (seg.start + seg.length), y1 + uy * (seg.start + seg.length));
        }
        g.stroke(stroke(style));
    };

    return {
        graphics: g,
        get visible() {
            return visible;
        },
        setLines(lines) {
            extraLines = lines;
            paintHud();
        },
        toggle(next) {
            visible = next ?? !visible;
            applyVisible();
            return visible;
        },
        clear() {
            g.clear();
        },
        rect(x, y, w, h, style) {
            if (style?.fill !== undefined) {
                g.rect(x, y, w, h).fill({ color: style.fill, alpha: style.fillAlpha ?? 0.25 });
            }
            g.rect(x, y, w, h).stroke(stroke(style));
        },
        dashedRect(x, y, w, h, style) {
            if (style?.fill !== undefined) {
                g.rect(x, y, w, h).fill({ color: style.fill, alpha: style.fillAlpha ?? 0.16 });
            }
            dashedEdge(x, y, x + w, y, style);
            dashedEdge(x + w, y, x + w, y + h, style);
            dashedEdge(x + w, y + h, x, y + h, style);
            dashedEdge(x, y + h, x, y, style);
        },
        line(x1, y1, x2, y2, style) {
            lineOf(x1, y1, x2, y2, style);
        },
        circle(x, y, radius, style) {
            if (style?.fill !== undefined) {
                g.circle(x, y, radius).fill({ color: style.fill, alpha: style.fillAlpha ?? 0.25 });
            }
            g.circle(x, y, radius).stroke(stroke(style));
        },
        cross(x, y, size = 6, style) {
            lineOf(x - size, y, x + size, y, style);
            lineOf(x, y - size, x, y + size, style);
        },
        arrow(x, y, dx, dy, style) {
            const len = Math.hypot(dx, dy);
            if (len < 0.5) return;
            lineOf(x, y, x + dx, y + dy, style);
            const ux = dx / len;
            const uy = dy / len;
            const head = Math.min(9, len * 0.45);
            const angle = 0.42;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            lineOf(x + dx, y + dy, x + dx - head * (ux * cos - uy * sin), y + dy - head * (uy * cos + ux * sin), style);
            lineOf(x + dx, y + dy, x + dx - head * (ux * cos + uy * sin), y + dy - head * (uy * cos - ux * sin), style);
        },
        destroy() {
            if (destroyed) return;
            destroyed = true;
            app.ticker.remove(tick);
            g.removeFromParent();
            g.destroy();
            if (hudText) {
                hudText.removeFromParent();
                hudText.destroy();
            }
            if (hudBg) {
                hudBg.removeFromParent();
                hudBg.destroy();
            }
        },
    };
}
