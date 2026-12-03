import { Assets, type AssetInitOptions } from 'pixi.js';
import type { AssetApi } from '@loongbones-engine/contracts';
import { withRetry, type RetryOptions } from './retry.js';

export { withRetry, type RetryOptions } from './retry.js';

export interface AssetEntry {
    alias: string;
    src: string;
    /** 交给装载器的附加参数（例如纹理的 scaleMode） */
    data?: Record<string, unknown>;
}

export interface AssetBundle {
    name: string;
    assets: AssetEntry[];
}

export interface AssetManifest {
    bundles: AssetBundle[];
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 校验并规范化 manifest。
 *
 * 刻意不用 zod：这条路只跑一次，且要报出"第几个 bundle 的第几个资源"这种位置信息，
 * 手写比套 schema 更短也更准。
 */
export function defineManifest(raw: unknown): AssetManifest {
    if (!isObject(raw)) throw new Error('manifest: 顶层必须是对象');
    const bundles = raw.bundles;
    if (!Array.isArray(bundles)) throw new Error('manifest.bundles: 必须是数组');

    const names = new Set<string>();
    return {
        bundles: bundles.map((bundle, bundleIndex) => {
            if (!isObject(bundle)) throw new Error(`manifest.bundles[${bundleIndex}]: 必须是对象`);
            const name = bundle.name;
            if (typeof name !== 'string' || name === '') {
                throw new Error(`manifest.bundles[${bundleIndex}].name: 必须是非空字符串`);
            }
            if (names.has(name)) throw new Error(`manifest.bundles[${bundleIndex}].name: 重复的 bundle "${name}"`);
            names.add(name);

            const assets = bundle.assets;
            if (!Array.isArray(assets)) {
                throw new Error(`manifest.bundles[${bundleIndex}].assets: 必须是数组`);
            }

            return {
                name,
                assets: assets.map((entry, entryIndex) => {
                    const where = `manifest.bundles[${bundleIndex}].assets[${entryIndex}]`;
                    if (!isObject(entry)) throw new Error(`${where}: 必须是对象`);
                    if (typeof entry.alias !== 'string' || entry.alias === '') {
                        throw new Error(`${where}.alias: 必须是非空字符串`);
                    }
                    if (typeof entry.src !== 'string' || entry.src === '') {
                        throw new Error(`${where}.src: 必须是非空字符串`);
                    }
                    return {
                        alias: entry.alias,
                        src: entry.src,
                        data: isObject(entry.data) ? entry.data : undefined,
                    } as AssetEntry;
                }),
            };
        }),
    };
}

/** 转成 @pixi/assets 认识的 manifest 结构 */
export function toPixiManifest(manifest: AssetManifest): unknown {
    return {
        bundles: manifest.bundles.map((bundle) => ({
            name: bundle.name,
            assets: bundle.assets.map((entry) => ({
                alias: entry.alias,
                src: entry.src,
                ...(entry.data ?? {}),
            })),
        })),
    };
}

export interface BundleLoadResult {
    ok: boolean;
    error?: unknown;
}

/**
 * 基于 @pixi/assets 的资源服务。
 *
 * 引用计数解决一个常见坑：两个场景同时依赖 "game" bundle，先退出的那个卸载后，
 * 另一个还在用却拿到空的纹理。这里只有计数归零才真正 unload。
 *
 * 加载默认带重试（3 次，指数退避），可以通过构造参数覆盖；重试期间
 * `onProgress` 会按当前这一轮上报，进度可能回退，调用方自行决定是否钳制。
 */
export class PixiAssets implements AssetApi {
    private readonly refs = new Map<string, number>();

    constructor(private readonly retry: RetryOptions = {}) {}

    async init(manifest: AssetManifest): Promise<void> {
        const options: AssetInitOptions = {
            manifest: toPixiManifest(manifest) as AssetInitOptions['manifest'],
        };
        await Assets.init(options);
    }

    async loadBundle(name: string, onProgress?: (ratio: number) => void): Promise<void> {
        const active = this.refs.get(name) ?? 0;
        if (active > 0) {
            this.refs.set(name, active + 1);
            onProgress?.(1);
            return;
        }

        await withRetry(
            () => Assets.loadBundle(name, (progress: number) => onProgress?.(progress)),
            this.retry,
        );
        this.refs.set(name, 1);
    }

    /** 加载失败不抛：把错误包成结果，调用方决定是否降级（避免一个资源炸掉整局） */
    async tryLoadBundle(name: string, onProgress?: (ratio: number) => void): Promise<BundleLoadResult> {
        try {
            await this.loadBundle(name, onProgress);
            return { ok: true };
        } catch (error) {
            return { ok: false, error };
        }
    }

    get<T = unknown>(key: string): T | undefined {
        return Assets.get<T>(key);
    }

    release(name: string): void {
        const active = this.refs.get(name) ?? 0;
        if (active > 1) {
            this.refs.set(name, active - 1);
            return;
        }
        this.refs.delete(name);
        void Assets.unloadBundle(name);
    }

    get refCount(): number {
        let total = 0;
        for (const value of this.refs.values()) total += value;
        return total;
    }
}
