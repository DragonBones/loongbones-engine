import { Container, Sprite, Texture } from 'pixi.js';

/**
 * 像素级命中（`DisplayFactoryApi.hitTestAlpha` 的 pixi 实现）。
 *
 * 原作里这套东西叫 `InteractivePNG`：把位图的 alpha 读出来，只有 alpha > threshold 的像素
 * 才算点到。好处是「羊只有 12×11、风车是个带洞的房子」时手感对——点空白透明区不该命中。
 *
 * 做法：
 * 1. 每张贴图**只读一次**像素，缓存成 alpha 通道的一张表（`WeakMap<Texture, AlphaMap>`，
 *    贴图被回收就跟着回收）；
 * 2. 命中时把设计坐标换算到精灵的**局部坐标**（`toLocal` 已经吃掉锚点/缩放/翻转），
 *    取整到像素，查表。
 *
 * 为什么不每个后端各写一份：读像素这件事只有渲染后端能做（贴图的资源对象在它手里）。
 */

interface AlphaMap {
    width: number;
    height: number;
    /** 逐像素 alpha（0~255），行优先 */
    data: Uint8ClampedArray;
}

export interface AlphaHitApi {
    /**
     * @param target 显示节点（一般是 Sprite）
     * @param x 设计坐标
     * @param y 设计坐标
     * @param threshold alpha 阈值，默认 24（原作是 128，但我们的美术有大量半透明描边，太严会点不到）
     */
    test(target: unknown, x: number, y: number, threshold?: number): boolean | null;
    dispose(): void;
}

/** 读不出像素时（跨域污染 / 资源类型不认识）记成 null，之后不再重试 */
const MISS = Symbol('miss');

export function createAlphaHitApi(): AlphaHitApi {
    /** 按**贴图源**缓存（同一张图集上的多个 frame 共用一张 alpha 表） */
    const cache = new WeakMap<object, AlphaMap | typeof MISS>();

    /** 把贴图资源画到离屏 canvas 上取 alpha；失败返回 MISS */
    const readAlpha = (texture: Texture): AlphaMap | typeof MISS => {
        const source = texture.source as unknown as { resource?: unknown; width?: number; height?: number };
        const key = source as unknown as object;
        const known = cache.get(key);
        if (known) return known;
        const result = ((): AlphaMap | typeof MISS => {
            const resource = source?.resource;
            const width = Math.round(source?.width ?? 0);
            const height = Math.round(source?.height ?? 0);
            if (!resource || width <= 0 || height <= 0) return MISS;
            const drawable = resource as CanvasImageSource;
            try {
                const canvas = createCanvas(width, height);
                if (!canvas) return MISS;
                const context = canvas.getContext('2d', { willReadFrequently: true });
                if (!context) return MISS;
                context.clearRect(0, 0, width, height);
                context.drawImage(drawable, 0, 0, width, height);
                const pixels = context.getImageData(0, 0, width, height).data;
                const alpha = new Uint8ClampedArray(width * height);
                for (let i = 0; i < alpha.length; i += 1) alpha[i] = pixels[i * 4 + 3]!;
                return { width, height, data: alpha };
            } catch {
                // 跨域图片会污染 canvas，getImageData 直接抛
                return MISS;
            }
        })();
        cache.set(key, result);
        return result;
    };

    return {
        test(target, x, y, threshold = 24) {
            const sprite = target as Partial<Sprite> | null;
            if (!sprite || typeof sprite !== 'object') return null;
            const texture = sprite.texture as Texture | undefined;
            if (!texture) return null;
            const map = readAlpha(texture);
            if (map === MISS) return null;
            const local = toLocal(sprite as Sprite, x, y);
            if (!local) return null;
            // 精灵的局部原点在**锚点**上，贴图四边形从 `-anchor * frame` 画起；
            // 图集里的 frame 还要再加上它自己的偏移。两笔都要算，少一笔就整体错位。
            const frame = texture.frame;
            const anchor = (sprite as unknown as { anchor?: { x: number; y: number } }).anchor;
            const ax = anchor?.x ?? 0;
            const ay = anchor?.y ?? 0;
            const px = Math.floor(local.x + ax * frame.width + frame.x);
            const py = Math.floor(local.y + ay * frame.height + frame.y);
            if (px < 0 || py < 0 || px >= map.width || py >= map.height) return false;
            return map.data[py * map.width + px]! >= threshold;
        },
        dispose() {
            // WeakMap 自己会跟着贴图源回收，这里没有额外资源要放
        },
    };
}

/** 设计坐标 → 精灵局部坐标（单位 = 贴图像素） */
function toLocal(sprite: Sprite, x: number, y: number): { x: number; y: number } | null {
    const root = findDesignRoot(sprite);
    const point = { x, y };
    try {
        // `from` 传设计根：设计坐标就是设计根的局部坐标
        const local = root ? sprite.toLocal(point, root) : sprite.toLocal(point);
        if (!local || !Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;
        return { x: local.x, y: local.y };
    } catch {
        return null;
    }
}

/** 沿父链往上找 `design-root`（渲染器的设计根容器） */
function findDesignRoot(node: Container): Container | null {
    let current: Container | null = node as Container;
    let guard = 0;
    while (current && guard < 64) {
        if (current.label === 'design-root') return current;
        current = (current.parent ?? null) as Container | null;
        guard += 1;
    }
    return null;
}

/** 离屏 canvas：优先 OffscreenCanvas，退回 document.createElement */
function createCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas | null {
    const g = globalThis as unknown as {
        OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas;
        document?: Document;
    };
    if (typeof g.OffscreenCanvas === 'function') return new g.OffscreenCanvas(width, height);
    if (g.document) {
        const canvas = g.document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
    }
    return null;
}
