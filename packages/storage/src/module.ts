import type { Module, StorageApi } from '@loongbones-engine/contracts';

export interface StorageBackend {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    key(index: number): string | null;
    readonly length: number;
}

export interface StorageModuleOptions {
    /** 键前缀，默认 loongbones。同一个浏览器里多个游戏互不串档 */
    namespace?: string;
    /** 覆盖后端；默认用 localStorage，宿主没有就退回内存 */
    backend?: StorageBackend;
}

/** 内存后端：单测、SSR、隐私模式（localStorage 抛异常）都能跑 */
export class MemoryStorageBackend implements StorageBackend {
    private readonly map = new Map<string, string>();

    get length(): number {
        return this.map.size;
    }

    getItem(key: string): string | null {
        return this.map.get(key) ?? null;
    }

    setItem(key: string, value: string): void {
        this.map.set(key, value);
    }

    removeItem(key: string): void {
        this.map.delete(key);
    }

    key(index: number): string | null {
        const keys = [...this.map.keys()];
        return keys[index] ?? null;
    }
}

function defaultBackend(): StorageBackend {
    try {
        if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null)
            return globalThis.localStorage as unknown as StorageBackend;
    }
    catch {
        // 隐私模式下访问 localStorage 会抛异常
    }
    return new MemoryStorageBackend();
}

/**
 * 存档模块：带命名空间的 JSON 存储。
 *
 * 读失败（脏数据、旧格式）一律返回 undefined，不让存档把游戏卡死；
 * 写失败（配额满、隐私模式）静默吞掉，调用方按"没存进去"处理。
 */
export function createStorageModule(options: StorageModuleOptions = {}): Module<'storage'> {
    const namespace = options.namespace ?? 'loongbones';
    const backend = options.backend ?? defaultBackend();
    const fullKey = (key: string): string => `${namespace}:${key}`;

    const api: StorageApi = {
        get<T = unknown>(key: string): T | undefined {
            try {
                const raw = backend.getItem(fullKey(key));
                if (raw === null) return undefined;
                return JSON.parse(raw) as T;
            }
            catch {
                return undefined;
            }
        },
        set(key: string, value: unknown): void {
            try {
                backend.setItem(fullKey(key), JSON.stringify(value));
            }
            catch {
                /* 配额满或隐私模式：静默失败 */
            }
        },
        remove(key: string): void {
            try {
                backend.removeItem(fullKey(key));
            }
            catch {
                /* 同上 */
            }
        },
        clear(): void {
            const prefix = `${namespace}:`;
            const doomed: string[] = [];
            try {
                for (let i = 0; i < backend.length; i += 1) {
                    const key = backend.key(i);
                    if (key && key.startsWith(prefix)) doomed.push(key);
                }
                for (const key of doomed) backend.removeItem(key);
            }
            catch {
                /* 同上 */
            }
        },
    };

    return {
        id: 'storage',
        provides: ['storage'],
        setup(host) {
            host.provide('storage', api);
        },
    };
}
