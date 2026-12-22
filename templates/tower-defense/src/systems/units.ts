import type { DisplayFactoryApi, DisplayNode } from '@loongbones-engine/contracts';

/**
 * 单位序列帧（原作是逐帧矢量动画，导出后是 `0001.png…0131.png` + 帧标签）。
 *
 * 帧标签来自 `public/art/labels.json`（`extract-labels.mjs` 从 SWF XML 抽的），
 * 它把「idle / walking / fighting / dead」映射成帧区间——没有标签就只能整段循环，
 * 走起来会播到死亡帧，所以标签是必需的，不是锦上添花。
 */

export interface UnitArtLabel {
    name: string;
    from: number;
    to: number;
}

export interface UnitArt {
    /** 序列帧目录名（`public/art/units/<dir>/0001.png…`） */
    dir: string;
    sprite: string;
    frames: number;
    labels: UnitArtLabel[];
    /**
     * 帧的像素尺寸（宽 × 高）。装饰物要靠它算鼠标命中盒——
     * 小羊只有 12×11，按包围盒点不到，必须知道真实尺寸才能外扩。
     * 单位不需要（命中靠玩法判定），所以是可选的。
     */
    w?: number;
    h?: number;
}

export type ArtManifest = Record<string, UnitArt>;

/** `EnemyFatOrc` → `enemy-fat-orc`（导出脚本用的就是 kebab-case） */
export function enemyArtKey(className: string): string {
    return className
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
        .toLowerCase();
}

/** 塔的美术按「系 + 等级」命名：塔防模板自己的约定，导出脚本与这里必须一致 */
export function towerArtKey(family: string, level: number): string {
    const singular = family.endsWith('s') ? family.slice(0, -1) : family;
    return `tower-${singular}${level}`;
}

/** 兵营士兵的美术：`soldier-1/2/3`（和 `tower-soldierN` 是两套东西：后者是塔本体） */
export function soldierArtKey(level: number): string {
    return `soldier-${level}`;
}

/**
 * 召唤援军的美术：原作三个农民兵随机出场（John / Paul / Ringo），
 * 这里按第几个援军轮着用，两次召唤看起来不会一模一样。
 */
export const FARMER_ART_KEYS = ['farmer-john', 'farmer-paul', 'farmer-ringo'] as const;

export function farmerArtKey(index: number): string {
    return FARMER_ART_KEYS[Math.abs(index) % FARMER_ART_KEYS.length]!;
}

const pad4 = (n: number): string => String(n).padStart(4, '0');

export interface UnitSpriteOptions {
    factory: DisplayFactoryApi;
    /** 序列帧根目录，末尾带斜杠 */
    baseUrl: string;
    art: UnitArt | undefined;
    /** 美术缺帧时的退化配色（矩形），保证玩法不被美术卡住 */
    fallbackColor?: number;
    /** 播放帧率，默认 30（原作帧率） */
    fps?: number;
    /** 锚点：默认脚底中心（0.5, 1），单位站位更自然 */
    anchor?: { x: number; y: number };
}

/**
 * 一只单位的显示对象：按标签播帧、可切换标签、可水平翻转（走左/走右）。
 * 只依赖 `DisplayFactoryApi`，不 import pixi。
 */
export class UnitSprite {
    readonly view: DisplayNode & { scale?: { x: number; y: number } };
    private readonly factory: DisplayFactoryApi;
    private readonly baseUrl: string;
    private readonly art: UnitArt | undefined;
    private readonly fps: number;
    private readonly cache = new Map<number, unknown>();
    private frames: number[] = [];
    private frame = 0;
    private elapsed = 0;
    private loop = true;
    private currentLabel = '';
    private loading = false;
    private reloadAfterLoad = false;
    private pendingLabel: string | null = null;
    /** 受击闪色的剩余时间（毫秒）；> 0 时每帧检查是否该恢复 */
    private flashMs = 0;

    constructor(options: UnitSpriteOptions) {
        this.factory = options.factory;
        this.baseUrl = options.baseUrl;
        this.art = options.art;
        this.fps = options.fps ?? 30;

        const sprite = this.factory.sprite() as unknown as DisplayNode & { anchor?: { set(x: number, y: number): void } };
        const anchor = options.anchor ?? { x: 0.5, y: 1 };
        sprite.anchor?.set(anchor.x, anchor.y);
        if (!this.art) {
            // 没美术：画个方块，至少能看见路径与命中
            const g = this.factory.graphics() as unknown as DisplayNode & {
                clear(): void;
                rect(x: number, y: number, w: number, h: number): unknown;
                fill(color: number): unknown;
            };
            g.clear?.();
            g.rect?.(-8, -16, 16, 16);
            g.fill?.(options.fallbackColor ?? 0xff5c5c);
            sprite.addChild(g);
        }
        this.view = sprite;
    }

    get label(): string {
        return this.currentLabel;
    }

    /** 非循环动画是否播到了最后一帧（塔的开火动作据此回 idle） */
    get finished(): boolean {
        return !this.loop && this.frames.length > 0 && this.frame === this.frames.length - 1;
    }

    /**
     * 切换标签。找不到标签就退回「第一帧循环」并在控制台留一次警告——
     * 美术和动画名对不上时，这是唯一能快速定位现场的线索。
     */
    play(label: string, options: { loop?: boolean; restart?: boolean } = {}): void {
        if (this.currentLabel === label && !options.restart) {
            this.loop = options.loop ?? this.loop;
            return;
        }
        this.currentLabel = label;
        this.loop = options.loop ?? true;
        this.frame = 0;
        this.elapsed = 0;

        const range = this.art?.labels.find((l) => l.name === label);
        if (!range) {
            const all = this.art ? Array.from({ length: this.art.frames }, (_, i) => i + 1) : [];
            this.frames = all;
            if (label !== 'all' && this.art) {
                console.warn(`[tower-defense] ${this.art.sprite} 没有帧标签 "${label}"，退回整段循环`);
            }
            if (this.loading) this.reloadAfterLoad = true;
            void this.ensureLoaded();
            return;
        }
        this.frames = [];
        for (let n = range.from; n <= range.to; n += 1) this.frames.push(n);
        if (this.loading) this.reloadAfterLoad = true;
        void this.ensureLoaded();
    }

    update(dtMs: number): void {
        // 受击闪色用真实时间倒数（和 dt 缩放无关：2× 时闪一下也是 90ms 的观感）
        if (this.flashMs > 0) {
            this.flashMs -= dtMs;
            if (this.flashMs <= 0) this.setTint(null);
        }
        if (this.frames.length === 0 || dtMs <= 0) return;
        this.elapsed += dtMs;
        const step = 1000 / this.fps;
        while (this.elapsed >= step) {
            this.elapsed -= step;
            if (this.frame + 1 < this.frames.length) {
                this.frame += 1;
            } else if (this.loop) {
                this.frame = 0;
            }
        }
        this.applyTexture();
    }

    setPosition(x: number, y: number): void {
        this.view.x = x;
        this.view.y = y;
    }

    setFlip(flip: boolean): void {
        if (this.view.scale) this.view.scale.x = flip ? -1 : 1;
    }

    setAlpha(alpha: number): void {
        this.view.alpha = alpha;
    }

    setVisible(visible: boolean): void {
        this.view.visible = visible;
    }

    /**
     * 受击闪色：把整张精灵染成 `color`（默认白），`ms` 后自动恢复。
     *
     * 为什么用 tint 而不是换一套受击帧：原作有受击帧，但那是逐帧矢量导出的额外 4~6 张图 / 单位；
     * tint 在所有渲染后端都是零成本的一行（pixi 的 `sprite.tint`），而且换后端时不用重做美术。
     */
    flash(color = 0xffffff, ms = 90): void {
        this.flashMs = ms;
        this.setTint(color);
    }

    private setTint(color: number | null): void {
        const sprite = this.view as unknown as { tint?: number | null };
        try {
            sprite.tint = color ?? 0xffffff;
        } catch {
            // 后端不支持 tint 就算了，闪白只是表现，不该影响玩法
        }
    }

    destroy(): void {
        this.view.visible = false;
    }

    private async ensureLoaded(): Promise<void> {
        if (!this.art || this.loading || !this.factory.loadTexture) return;
        this.loading = true;
        const wanted = [...this.frames];
        const missing = wanted.filter((n) => !this.cache.has(n));
        // 分批加载：一次打 100+ 个请求会把浏览器连接池和 PIXI 的加载队列压满
        const batchSize = 6;
        try {
            for (let i = 0; i < missing.length; i += batchSize) {
                const batch = missing.slice(i, i + batchSize);
                const results = await Promise.allSettled(
                    batch.map(async (n) => {
                        const texture = await this.factory.loadTexture!(
                            `${this.baseUrl}${this.art!.dir}/${pad4(n)}.png`,
                        );
                        this.cache.set(n, texture);
                    }),
                );
            }
        } finally {
            this.loading = false;
            this.applyTexture();
            // 加载期间切了标签（idle → walking）时，新标签的帧还没人加载，得补一次
            if (this.reloadAfterLoad) {
                this.reloadAfterLoad = false;
                void this.ensureLoaded();
            }
        }
    }

    private applyTexture(): void {
        const n = this.frames[this.frame];
        if (n === undefined) return;
        const texture = this.cache.get(n);
        if (!texture) return;
        const sprite = this.view as unknown as { texture?: unknown; width?: number; height?: number };
        sprite.texture = texture;
    }

}



