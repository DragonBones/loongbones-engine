import type { DisplayFactoryApi } from '@loongbones-engine/contracts';
import { UnitSprite, type UnitArt } from './units.js';

/**
 * 地图上的可点装饰物（原作 `addBackground()` 那批：风车、羊）。
 *
 * 原作里它们是 `InteractivePNG` 子对象——不参与玩法、只吃鼠标：
 *   - `BackgroundElementMillBig/Small`：16 帧扇叶在转，点一下**停**，再点一下继续转；
 *   - `BackgroundElementSheep`：平时随机吃草，点一下咩一声；原作连点 8 次会把羊炸掉并给成就。
 *
 * 这里把它们收成一个「装饰层」，和塔/敌人完全解耦：不挡路、不进 `Battle`、不打人。
 */

export interface DecorData {
    kind: string;
    x: number;
    y: number;
    flip?: boolean;
}

/** 每类装饰物怎么摆、怎么点 */
interface DecorKind {
    /** 锚点（美术原点在帧里的位置） */
    anchor: { x: number; y: number };
    /** 命中盒在美术包围盒外的外扩（像素）：小羊只有 12px，不外扩根本点不到 */
    pad: number;
    /** 命中盒最小边长，保证手指也点得到 */
    minHit: number;
    click: 'mill' | 'sheep';
}

/** 键是美术名前缀：`mill-big` / `mill-small` 都是风车，`sheep-a` / `sheep-b` 都是羊 */
function kindOf(kind: string): DecorKind {
    if (kind.startsWith('mill')) {
        // 风车原点在底座中心：导出帧是「房子 + 扇叶」，底座就在帧底边
        return { anchor: { x: 0.5, y: 1 }, pad: 4, minHit: 0, click: 'mill' };
    }
    if (kind.startsWith('sheep')) {
        // 羊原点在脚底中心（原作 SVG 的 y 偏移是 9.05/12.65，脚在原点附近）
        return { anchor: { x: 0.5, y: 0.92 }, pad: 5, minHit: 22, click: 'sheep' };
    }
    return { anchor: { x: 0.5, y: 1 }, pad: 4, minHit: 0, click: 'mill' };
}

/** 羊连点几次会炸（原作 `BackgroundElementSheep.§_-1u§ == 8`） */
export const SHEEP_CLICKS_TO_EXPLODE = 8;
/** 羊吃草的间隔（原作 `§_-IW§ = 130` 帧 @30fps ≈ 4.3s，起点随机） */
const SHEEP_EAT_EVERY_MS = (130 / 30) * 1000;
/** 羊吃草持续（原作 `§_-CP§ = 26` 帧 @30fps ≈ 0.87s） */
const SHEEP_EAT_MS = (26 / 30) * 1000;

export interface DecorView {    data: DecorData;
    kind: DecorKind;
    sprite: UnitSprite;
    art: UnitArt;
    /** 命中盒（设计坐标）：锚点 + 美术尺寸算出来的 */
    box: { x: number; y: number; w: number; h: number };
    /** 风车：扇叶停了吗 */
    paused: boolean;
    /** 羊的状态机 */
    eating: boolean;
    eatLeftMs: number;
    eatWaitMs: number;
    clicks: number;
    dead: boolean;
}

export interface DecorLayerOptions {
    factory: DisplayFactoryApi;
    /** 序列帧根目录，末尾带斜杠 */
    baseUrl: string;
    art: Record<string, UnitArt>;
    items: readonly DecorData[];
    /** 播声音（由宿主注入，装饰层不认识音频能力） */
    onSound?: (name: string) => void;
    /**
     * 像素级命中（由宿主注入 `render.factory.hitTestAlpha`）：返回 `false` = 这一像素是透明的，
     * `true` / `null` 都算命中（null = 判不了，退回包围盒）。
     */
    alphaHit?: (view: DecorView, x: number, y: number) => boolean | null;
}

export class DecorLayer {
    readonly views: DecorView[] = [];
    private readonly options: DecorLayerOptions;

    constructor(options: DecorLayerOptions) {
        this.options = options;
    }

    /** 建视图：一只装饰物一个 UnitSprite，挂到调用方给的容器上 */
    create(addChild: (node: unknown) => void): void {
        for (const data of this.options.items) {
            const art = this.options.art[data.kind];
            const kind = kindOf(data.kind);
            const sprite = new UnitSprite({
                factory: this.options.factory,
                baseUrl: this.options.baseUrl,
                art,
                anchor: kind.anchor,
                // 羊的帧是 12×11，原始尺寸贴着地面刚好；风车按原尺寸
                fallbackColor: 0xd8d8c0,
            });
            sprite.setPosition(data.x, data.y);
            if (data.flip) sprite.setFlip(true);
            if (kind.click === 'mill') {
                sprite.play('all');
            } else {
                sprite.play('idle');
            }
            addChild(sprite.view);
            const w = art?.w ?? 16;
            const h = art?.h ?? 14;
            const pad = kind.pad;
            const bw = Math.max(w + pad * 2, kind.minHit);
            const bh = Math.max(h + pad * 2, kind.minHit);
            this.views.push({
                data,
                kind,
                sprite,
                art: art ?? { dir: data.kind, sprite: data.kind, frames: 1, labels: [] },
                box: {
                    x: data.x - bw * kind.anchor.x,
                    y: data.y - bh * kind.anchor.y,
                    w: bw,
                    h: bh,
                },
                paused: false,
                eating: false,
                eatLeftMs: 0,
                eatWaitMs: Math.random() * SHEEP_EAT_EVERY_MS,
                clicks: 0,
                dead: false,
            });
        }
    }

    update(dtMs: number): void {
        for (const view of this.views) {
            if (view.dead) continue;
            if (view.kind.click === 'mill') {
                // 停下来的风车只是不推进帧，不是隐藏
                if (!view.paused) view.sprite.update(dtMs);
                continue;
            }
            view.sprite.update(dtMs);
            if (view.eating) {
                view.eatLeftMs -= dtMs;
                if (view.eatLeftMs <= 0) {
                    view.eating = false;
                    view.eatWaitMs = SHEEP_EAT_EVERY_MS * (0.5 + Math.random());
                    view.sprite.play('idle');
                }
            } else {
                view.eatWaitMs -= dtMs;
                if (view.eatWaitMs <= 0) {
                    view.eating = true;
                    view.eatLeftMs = SHEEP_EAT_MS;
                    view.sprite.play('eating', { loop: false });
                }
            }
        }
    }

    /**
     * 命中盒 = **精灵当前的可见包围盒**（锚点 + 实测宽高），不是美术帧的标称尺寸。
     *
     * 为什么不信 `art.w/h`：导出帧可能有透明留白、有的美术还带缩放，
     * 标称尺寸算出来的盒子和画面对不上（大风机就偏上了一大截）。精灵的宽高是渲染后端算好的，
     * 换帧/换分辨率都跟着走，和「点哪儿算点中」天然一致。
     */
    boxOf(view: DecorView): { x: number; y: number; w: number; h: number } {
        const node = view.sprite.view as unknown as { width?: number; height?: number };
        const w = node.width && node.width > 4 ? node.width : view.box.w;
        const h = node.height && node.height > 4 ? node.height : view.box.h;
        return {
            x: view.data.x - w * view.kind.anchor.x,
            y: view.data.y - h * view.kind.anchor.y,
            w,
            h,
        };
    }

    /**
     * 指针命中：多个盒子重叠时取「中心离指针最近」的那只。
     *
     * 不能只按绘制顺序取最后一只：大风机和小风机的盒子天生重叠（小风机就站在大风机右下角），
     * 按顺序取会把点大风机的操作全判给小风机。羊和风车混在一起时同理。
     */
    hitTest(x: number, y: number, padding = 0): DecorView | null {
        // 先按包围盒 + 中心距排好候选，再做像素级细筛（风车是十字形、羊是一小团，
        // 包围盒四角其实是空的；不筛会把点空地判成点羊，尤其小风机叠在大风机上时）
        const candidates: { view: DecorView; dist: number }[] = [];
        for (const view of this.views) {
            if (view.dead) continue;
            const b = this.boxOf(view);
            if (
                x >= b.x - padding &&
                x <= b.x + b.w + padding &&
                y >= b.y - padding &&
                y <= b.y + b.h + padding
            ) {
                const cx = b.x + b.w / 2;
                const cy = b.y + b.h / 2;
                candidates.push({ view, dist: (x - cx) * (x - cx) + (y - cy) * (y - cy) });
            }
        }
        candidates.sort((a, b) => a.dist - b.dist);
        const alphaHit = this.options.alphaHit;
        if (alphaHit) {
            for (const { view } of candidates) {
                // null = 判不了（没贴图/没加载），当命中；只有明确的 false 才排除
                if (alphaHit(view, x, y) !== false) return view;
            }
            // 全都否掉了就是点在装饰物旁边的空地上
            return null;
        }
        return candidates[0]?.view ?? null;
    }

    /**
     * 点击某只装饰物。返回值：`true` = 这一下被装饰物吃掉了（上层别再当成「点塔位/点地图」）。
     */
    click(view: DecorView): boolean {
        if (view.dead) return false;
        if (view.kind.click === 'mill') {
            view.paused = !view.paused;
            this.options.onSound?.(view.paused ? 'click' : 'hover');
            return true;
        }
        view.clicks += 1;
        this.options.onSound?.('sheep');
        if (view.clicks >= SHEEP_CLICKS_TO_EXPLODE) {
            view.dead = true;
            view.sprite.setVisible(false);
        }
        return true;
    }
}

/** 帧尺寸只在第一次用：`UnitArt` 里没有像素尺寸，命中盒按「差不多」估 */
