import { BlurFilter, ColorMatrixFilter, Container, Sprite, type Texture } from 'pixi.js';
import type { GlowSpec } from '@loongbones-engine/contracts';

/**
 * 外发光（hover / 选中高亮）——pixi 版的 `GlowFilter` 替身。
 *
 * pixi v8 的核心包没有 `GlowFilter`（只在 pixi-filters 里），但它的效果可以拆成两步，
 * 核心包刚好都够用：
 * 1. `ColorMatrixFilter` 把副本的 RGB 全压成一个常数色（只保留 alpha）→ 得到「纯色剪影」；
 *    注意不能只靠 `tint`：tint 是乘法，贴图上的暗线、杂色会原样透出来，光晕会变成一层乳白糊影。
 * 2. `BlurFilter` 把这个剪影糊开，叠在对象下面 → 轮廓外就是一圈柔光。
 *
 * 层级上不能是 target 的子节点（子节点会被 target 的 alpha / tint 一起影响，也画在它上面），
 * 所以插成 target 在父容器里的**前几个兄弟**。
 */

interface GlowLayer {
    sprite: Sprite;
    cfg: LayerCfg;
}

interface Entry {
    node: Container;
    layers: GlowLayer[];
    spec: Required<GlowSpec>;
}

const DEFAULTS: Required<GlowSpec> = {
    color: 0xfff9c4,
    alpha: 0.8,
    blur: 4,
    strength: 8,
};

interface LayerCfg {
    spread: number;
    alpha: number;
    blend: 'normal' | 'screen';
    blur: number;
    repeat: number;
}

/**
 * 光晕由「同一轮廓的染色副本」叠成，而不是滤镜：
 * - `spread` 是相对图标尺寸的外扩比例，`blur` 是羽化；
 * - `repeat` 是同一层重复几张——半透明图标（比如建造预览的幽灵塔）单张根本压不出亮度，
 *   叠 n 张后的有效不透明度是 `1-(1-a)^n`，所以轮廓边能实打实亮起来；
 * - 内层用普通混合保证「一定看得见一圈」，外层用 `screen` 做柔光溢出，不糊成一块脏块。
 */
const LAYERS: LayerCfg[] = [
    { spread: 0.09, alpha: 0.55, blend: 'normal', blur: 3, repeat: 3 },
    { spread: 0.2, alpha: 0.4, blend: 'screen', blur: 7, repeat: 2 },
    { spread: 0.32, alpha: 0.26, blend: 'screen', blur: 11, repeat: 1 },
];

export interface GlowApi {
    apply(target: unknown, spec?: GlowSpec | null): void;
    /** 每帧同步（贴图/位置/缩放跟随被高亮的对象） */
    update(): void;
    dispose(): void;
}

/** 把像素的 RGB 压成常数色、alpha 原样保留：得到纯色剪影 */
function flatColor(color: number): ColorMatrixFilter {
    const r = ((color >> 16) & 0xff) / 255;
    const g = ((color >> 8) & 0xff) / 255;
    const b = (color & 0xff) / 255;
    const filter = new ColorMatrixFilter();
    filter.matrix = [
        0, 0, 0, 0, r,
        0, 0, 0, 0, g,
        0, 0, 0, 0, b,
        0, 0, 0, 1, 0,
    ];
    return filter;
}

export function createGlowApi(): GlowApi {
    const entries = new Map<Container, Entry>();

    const build = (node: Container, spec: Required<GlowSpec>): Entry => {
        const layers: GlowLayer[] = [];
        for (const cfg of LAYERS) {
            for (let i = 0; i < cfg.repeat; i += 1) {
                const sprite = new Sprite();
                sprite.eventMode = 'none';
                sprite.blendMode = cfg.blend;
                sprite.filters = [flatColor(spec.color), new BlurFilter({ strength: cfg.blur, quality: 2 })];
                layers.push({ sprite, cfg });
            }
        }
        return { node, layers, spec };
    };

    const remove = (entry: Entry): void => {
        for (const { sprite } of entry.layers) {
            sprite.filters = [];
            sprite.removeFromParent();
            sprite.destroy();
        }
        entries.delete(entry.node);
    };

    const alphaOf = (entry: Entry, cfg: LayerCfg): number =>
        Math.max(0, Math.min(1, entry.spec.alpha * cfg.alpha));

    const sync = (entry: Entry): void => {
        const node = entry.node;
        const parent = (node as unknown as { parent?: Container | null }).parent;
        if (!parent || (node as unknown as { destroyed?: boolean }).destroyed) {
            remove(entry);
            return;
        }
        const view = node as unknown as Partial<Sprite>;
        const texture = view.texture as Texture | undefined;
        if (!texture) {
            // 贴图还没加载出来：先藏着，等下一帧
            for (const layer of entry.layers) layer.sprite.visible = false;
            return;
        }
        const anchor = view.anchor ?? { x: 0.5, y: 0.5 };
        const width = (view.width as number | undefined) ?? texture.width;
        const height = (view.height as number | undefined) ?? texture.height;
        const scaleX = view.scale?.x ?? 1;
        const scaleY = view.scale?.y ?? 1;
        const angle = view.angle ?? 0;
        const index = parent.getChildIndex(node);
        const strength = Math.max(1, Math.min(10, entry.spec.strength));
        for (let i = 0; i < entry.layers.length; i += 1) {
            const { sprite, cfg } = entry.layers[i]!;
            // 每次同步都校正顺序：中间有人插了别的子节点也不会跑到对象上面去
            const at = Math.max(0, index - entry.layers.length + i);
            if (sprite.parent !== parent || parent.getChildIndex(sprite) !== at) {
                parent.addChildAt(sprite, at);
            }
            const spread = cfg.spread * (0.5 + strength / 16);
            const factor = 1 + spread;
            sprite.texture = texture;
            sprite.anchor.set(anchor.x, anchor.y);
            sprite.scale.set(scaleX * factor, scaleY * factor);
            sprite.angle = angle;
            // 以对象「可见矩形」的中心为基准放大，锚点不在中心时（塔是 0.5/0.85）也不会偏
            sprite.position.set(
                node.x + width * (0.5 - anchor.x) * (1 - factor),
                node.y + height * (0.5 - anchor.y) * (1 - factor),
            );
            // 颜色由 ColorMatrixFilter 负责，这里保持原色，否则会被 tint 再乘一次
            sprite.tint = 0xffffff;
            sprite.alpha = alphaOf(entry, cfg);
            sprite.visible = true;
        }
    };

    return {
        apply(target, spec) {
            const node = target as Container | null;
            if (!node) return;
            const existing = entries.get(node);
            if (!spec) {
                if (existing) remove(existing);
                return;
            }
            const merged: Required<GlowSpec> = {
                color: spec.color ?? DEFAULTS.color,
                alpha: spec.alpha ?? DEFAULTS.alpha,
                blur: spec.blur ?? DEFAULTS.blur,
                strength: spec.strength ?? DEFAULTS.strength,
            };
            if (existing) {
                if (
                    existing.spec.color !== merged.color ||
                    existing.spec.blur !== merged.blur
                ) {
                    // 颜色/模糊都烤进了滤镜，改了只能重建
                    remove(existing);
                    const next = build(node, merged);
                    entries.set(node, next);
                    sync(next);
                    return;
                }
                existing.spec = merged;
                sync(existing);
                return;
            }
            const entry = build(node, merged);
            entries.set(node, entry);
            sync(entry);
        },
        update() {
            for (const entry of [...entries.values()]) sync(entry);
        },
        dispose() {
            for (const entry of [...entries.values()]) remove(entry);
        },
    };
}
