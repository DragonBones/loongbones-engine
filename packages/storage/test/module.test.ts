import { describe, expect, it } from 'vitest';
import type { ModuleHost, StorageApi } from '@loongbones-engine/contracts';
import {
    MemoryStorageBackend,
    createStorageModule,
    type StorageModuleOptions,
} from '../src/module.js';

function install(options: StorageModuleOptions = {}): StorageApi {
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

describe('存档版本迁移', () => {
    it('给出 version 后写入带包裹，读回解包', () => {
        const backend = new MemoryStorageBackend();
        const api = install({ backend, version: 2 });

        api.set('save', { coins: 3 });
        expect(backend.getItem('loongbones:save')).toContain('"v":2');
        expect(api.get('save')).toEqual({ coins: 3 });
    });

    it('老裸数据从版本 0 逐级升级并写回', () => {
        const backend = new MemoryStorageBackend();
        backend.setItem('loongbones:save', JSON.stringify({ coins: 1 }));

        const api = install({
            backend,
            version: 2,
            migrations: {
                0: (data) => ({ ...(data as Record<string, unknown>), speed: 1 }),
                1: (data) => ({ ...(data as Record<string, unknown>), speed: 2 }),
            },
        });

        expect(api.get('save')).toEqual({ coins: 1, speed: 2 });
        expect(backend.getItem('loongbones:save')).toBe('{"v":2,"d":{"coins":1,"speed":2}}');
        expect(api.get('save')).toEqual({ coins: 1, speed: 2 });
    });

    it('迁移函数抛错时返回 undefined，且不删旧数据', () => {
        const backend = new MemoryStorageBackend();
        backend.setItem('loongbones:save', JSON.stringify({ coins: 1 }));

        const api = install({
            backend,
            version: 1,
            migrations: {
                0: () => {
                    throw new Error('bad data');
                },
            },
        });

        expect(api.get('save')).toBeUndefined();
        expect(backend.getItem('loongbones:save')).toContain('coins');
    });

    it('缺少某一级迁移函数时停在当前版本，不写回', () => {
        const backend = new MemoryStorageBackend();
        backend.setItem('loongbones:save', JSON.stringify({ coins: 1 }));

        const api = install({ backend, version: 3, migrations: { 0: () => ({ step: 1 }) } });

        expect(api.get('save')).toEqual({ step: 1 });
        expect(backend.getItem('loongbones:save')).toContain('"coins"');
    });

    it('记录版本高于当前版本时原样返回', () => {
        const backend = new MemoryStorageBackend();
        backend.setItem('loongbones:save', JSON.stringify({ v: 5, d: { future: true } }));

        const api = install({ backend, version: 2 });
        expect(api.get('save')).toEqual({ future: true });
    });
});
