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
    /**
     * 当前存档版本。不传就按裸 JSON 存（与早期版本完全一致，不做迁移）；
     * 传了之后每条记录写成 `{ v, d }`，读取时按版本升级。
     */
    version?: number;
    /**
     * 迁移函数表：键是「从这个版本升到下一个」，例如 `{ 0: (d) => ..., 1: (d) => ... }`。
     * 读取时从记录自己的版本一路升到 `version`，升级成功会写回。
     */
    migrations?: Record<number, (data: unknown) => unknown>;
}

interface Envelope {
    version: number;
    value: unknown;
}

/** 识别 `{ v, d }` 包裹；老存档是裸 JSON，识别失败就当作版本 0 */
function asEnvelope(value: unknown): Envelope | null {
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.v !== 'number' || !('d' in record)) return null;
    return { version: record.v, value: record.d };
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
 *
 * 传了 `version` 就启用版本迁移：老数据（或没有包裹的裸数据）会被逐级升级后写回。
 */
export function createStorageModule(options: StorageModuleOptions = {}): Module<'storage'> {
    const namespace = options.namespace ?? 'loongbones';
    const backend = options.backend ?? defaultBackend();
    const version = options.version;
    const migrations = options.migrations ?? {};
    const enveloped = version !== undefined;
    const fullKey = (key: string): string => `${namespace}:${key}`;

    const api: StorageApi = {
        get<T = unknown>(key: string): T | undefined {
            let parsed: unknown;
            try {
                const raw = backend.getItem(fullKey(key));
                if (raw === null) return undefined;
                parsed = JSON.parse(raw);
            }
            catch {
                return undefined;
            }
            if (!enveloped) return parsed as T;

            const target = version as number;
            const stored = asEnvelope(parsed);
            let current = stored ? stored.value : parsed;
            let from = stored ? stored.version : 0;
            // 记录比当前版本新（玩家换回了旧版本）：原样给，不动它
            if (from >= target) return current as T;

            let upgraded = false;
            while (from < target) {
                const migrate = migrations[from];
                if (!migrate) break;
                try {
                    current = migrate(current);
                }
                catch {
                    return undefined;
                }
                from += 1;
                upgraded = true;
            }
            if (upgraded && from === target) {
                try {
                    backend.setItem(fullKey(key), JSON.stringify({ v: target, d: current }));
                }
                catch {
                    /* 写回失败不影响本次读取 */
                }
            }
            return current as T;
        },
        set(key: string, value: unknown): void {
            try {
                const payload = enveloped ? { v: version as number, d: value } : value;
                backend.setItem(fullKey(key), JSON.stringify(payload));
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
