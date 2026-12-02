import type { Logger, PoolApi, Rng, StorageApi } from '@loongbones-engine/contracts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_ORDER: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 99,
};

export class ConsoleLogger implements Logger {
    constructor(
        private readonly prefix = '[loongbones]',
        public level: LogLevel = 'info',
    ) {}

    private allowed(level: LogLevel): boolean {
        return LEVEL_ORDER[level] >= LEVEL_ORDER[this.level];
    }

    debug(...args: unknown[]): void {
        if (this.allowed('debug')) console.debug(this.prefix, ...args);
    }

    info(...args: unknown[]): void {
        if (this.allowed('info')) console.info(this.prefix, ...args);
    }

    warn(...args: unknown[]): void {
        if (this.allowed('warn')) console.warn(this.prefix, ...args);
    }

    error(...args: unknown[]): void {
        if (this.allowed('error')) console.error(this.prefix, ...args);
    }
}

/**
 * xorshift32。足够快，且同一 seed 完全可复现（回放、录像、单测都靠这个）。
 * 明确不追求密码学强度。
 */
export class SeededRng implements Rng {
    private state: number;

    constructor(seed: number = 0x9e3779b9) {
        this.state = seed === 0 ? 0x1a2b3c4d : seed >>> 0;
    }

    next(): number {
        let x = this.state;
        x ^= x << 13;
        x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5;
        x >>>= 0;
        this.state = x;
        return x / 0x1_0000_0000;
    }

    /** [min, max) 区间整数 */
    int(min: number, max: number): number {
        if (max <= min) return min;
        return min + Math.floor(this.next() * (max - min));
    }

    pick<T>(items: readonly T[]): T {
        if (items.length === 0) throw new Error('Rng.pick: empty array');
        return items[this.int(0, items.length)]!;
    }
}

/**
 * 按 key 分桶的对象池。
 *
 * 两条约定保证"归位数能对上"：
 * 1. 归还同一个对象两次会被拦下并告警（池里不会再出现两份引用）；
 * 2. liveCount 只统计"acquire 了还没 release"的数量，池内常驻的不算。
 */
export class ObjectPool implements PoolApi {
    private readonly free = new Map<string, unknown[]>();
    private readonly parked = new WeakSet<object>();
    private live = 0;

    acquire<T>(key: string, factory: () => T, reset?: (item: T) => void): T {
        const bucket = this.free.get(key);
        const recycled = bucket?.pop();
        if (recycled !== undefined) {
            if (typeof recycled === 'object' && recycled !== null) this.parked.delete(recycled);
            this.live += 1;
            reset?.(recycled as T);
            return recycled as T;
        }
        this.live += 1;
        return factory();
    }

    release<T>(key: string, item: T): void {
        if (typeof item === 'object' && item !== null) {
            if (this.parked.has(item)) {
                console.warn(`[loongbones] Pool.release: 重复归还 key="${key}"，已忽略`);
                return;
            }
            this.parked.add(item);
        }
        let bucket = this.free.get(key);
        if (!bucket) {
            bucket = [];
            this.free.set(key, bucket);
        }
        bucket.push(item);
        this.live -= 1;
    }

    get liveCount(): number {
        return this.live;
    }

    get freeCount(): number {
        let total = 0;
        for (const bucket of this.free.values()) total += bucket.length;
        return total;
    }

    clear(): void {
        this.free.clear();
    }
}

function hasLocalStorage(): boolean {
    try {
        return typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null;
    } catch {
        return false;
    }
}

/** 一个内存兜底实现：单测、SSR、隐私模式（localStorage 抛异常）都能用 */
class MemoryStorage {
    private readonly map = new Map<string, string>();

    getItem(key: string): string | null {
        return this.map.get(key) ?? null;
    }

    setItem(key: string, value: string): void {
        this.map.set(key, value);
    }

    removeItem(key: string): void {
        this.map.delete(key);
    }
}

/**
 * 带命名空间的 JSON 存档。
 * 读失败（脏数据、旧格式）一律返回 undefined，不让存档把游戏卡死。
 */
export class LocalStorage implements StorageApi {
    private readonly fallback = new MemoryStorage();
    private readonly backend: Storage;

    constructor(private readonly namespace = 'loongbones') {
        this.backend = hasLocalStorage() ? globalThis.localStorage : (this.fallback as unknown as Storage);
    }

    private fullKey(key: string): string {
        return `${this.namespace}:${key}`;
    }

    get<T = unknown>(key: string): T | undefined {
        try {
            const raw = this.backend.getItem(this.fullKey(key));
            if (raw === null) return undefined;
            return JSON.parse(raw) as T;
        } catch {
            return undefined;
        }
    }

    set(key: string, value: unknown): void {
        try {
            this.backend.setItem(this.fullKey(key), JSON.stringify(value));
        } catch {
            // 配额满、隐私模式：静默失败，调用方按"写不进去"处理即可
        }
    }

    remove(key: string): void {
        try {
            this.backend.removeItem(this.fullKey(key));
        } catch {
            /* ignore */
        }
    }

    clear(): void {
        try {
            this.backend.removeItem(this.fullKey(''));
        } catch {
            /* ignore */
        }
    }
}
