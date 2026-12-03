import { describe, expect, it } from 'vitest';
import type { ModuleHost, StorageApi } from '@loongbones-engine/contracts';
import { MemoryStorageBackend, createStorageModule } from '../src/module.js';

function install(
    options: { namespace?: string; backend?: MemoryStorageBackend } = {},
): StorageApi {
    const caps: Record<string, unknown> = {};
    const host = {
        caps,
        clock: {},
        events: {},
        world: {},
        log: {},
        rng: {},
        onStep: () => () => undefined,
        provide: (key: string, impl: unknown) => {
            caps[key] = impl;
        },
        get: () => undefined,
    } as unknown as ModuleHost;
    createStorageModule(options).setup(host);
    return caps.storage as StorageApi;
}

describe('storage 模块', () => {
    it('set/get 往返并能读回对象', () => {
        const backend = new MemoryStorageBackend();
        const api = install({ backend });
        api.set('save', { level: 3, coins: 120, meta: { fresh: true } });
        expect(api.get<{ level: number; coins: number }>('save')).toEqual({
            level: 3,
            coins: 120,
            meta: { fresh: true },
        });
        expect(backend.getItem('loongbones:save')).toContain('"level":3');
    });

    it('不同命名空间互不影响，clear 只清自己的', () => {
        const backend = new MemoryStorageBackend();
        const a = install({ backend, namespace: 'game-a' });
        const b = install({ backend, namespace: 'game-b' });
        a.set('save', 1);
        b.set('save', 2);
        a.clear();
        expect(a.get('save')).toBeUndefined();
        expect(b.get('save')).toBe(2);
    });

    it('remove 与脏数据', () => {
        const backend = new MemoryStorageBackend();
        const api = install({ backend });
        api.set('hp', 3);
        api.remove('hp');
        expect(api.get('hp')).toBeUndefined();

        backend.setItem('loongbones:broken', '{not json');
        expect(api.get('broken')).toBeUndefined();
    });

    it('后端写入抛异常时静默失败', () => {
        const backend = new MemoryStorageBackend();
        const api = install({ backend });
        const original = backend.setItem.bind(backend);
        backend.setItem = (): void => {
            throw new Error('QuotaExceeded');
        };
        expect(() => api.set('x', 1)).not.toThrow();
        backend.setItem = original;
        expect(api.get('x')).toBeUndefined();
    });
});
