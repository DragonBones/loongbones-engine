import { describe, expect, it, vi } from 'vitest';
import { createSkeletonRegistry } from '../src/registry.js';

function res(dataName: string, armatureName = 'Armature') {
    return { dataName, armatureName };
}

describe('createSkeletonRegistry', () => {
    it('同一个 key 只加载一次，两张票指向同一份数据', async () => {
        const load = vi.fn(async () => res('hero'));
        const registry = createSkeletonRegistry({ remove: () => undefined });

        const [a, b] = await Promise.all([
            registry.acquire('hero|tex', load),
            registry.acquire('hero|tex', load),
        ]);

        expect(load).toHaveBeenCalledTimes(1);
        expect(a.dataName).toBe('hero');
        expect(b.dataName).toBe('hero');
        expect(registry.stats()).toEqual({ entries: 1, refs: 2 });
    });

    it('引用归零才移除数据，且只移除一次', async () => {
        const remove = vi.fn();
        const registry = createSkeletonRegistry({ remove });

        const a = await registry.acquire('hero', async () => res('hero'));
        const b = await registry.acquire('hero', async () => res('hero'));

        a.release();
        expect(remove).not.toHaveBeenCalled();
        expect(registry.stats().refs).toBe(1);

        b.release();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(remove).toHaveBeenCalledWith('hero');
        expect(registry.stats()).toEqual({ entries: 0, refs: 0 });

        b.release();
        expect(remove).toHaveBeenCalledTimes(1);
    });

    it('同一张票重复释放不会把引用减成负数', async () => {
        const registry = createSkeletonRegistry({ remove: () => undefined });
        const a = await registry.acquire('hero', async () => res('hero'));

        a.release();
        a.release();
        a.release();

        expect(registry.stats()).toEqual({ entries: 0, refs: 0 });
    });

    it('加载失败会把条目摘掉，下次还能重新加载', async () => {
        const remove = vi.fn();
        const registry = createSkeletonRegistry({ remove });
        const load = vi
            .fn<() => Promise<ReturnType<typeof res>>>()
            .mockRejectedValueOnce(new Error('404'))
            .mockResolvedValueOnce(res('hero'));

        await expect(registry.acquire('hero', load)).rejects.toThrow('404');
        expect(registry.stats()).toEqual({ entries: 0, refs: 0 });

        const ticket = await registry.acquire('hero', load);
        expect(ticket.dataName).toBe('hero');
        expect(load).toHaveBeenCalledTimes(2);
        expect(remove).not.toHaveBeenCalled();
    });

    it('clear 移除全部数据并清空计数，之后的释放不再生效', async () => {
        const remove = vi.fn();
        const registry = createSkeletonRegistry({ remove });

        const a = await registry.acquire('hero', async () => res('hero'));
        const b = await registry.acquire('enemy', async () => res('enemy'));
        registry.clear();

        expect(remove.mock.calls.map(([name]) => name).sort()).toEqual(['enemy', 'hero']);
        expect(registry.stats()).toEqual({ entries: 0, refs: 0 });

        a.release();
        b.release();
        expect(remove).toHaveBeenCalledTimes(2);
    });
});
