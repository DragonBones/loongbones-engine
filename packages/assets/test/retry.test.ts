import { describe, expect, it, vi } from 'vitest';
import { withRetry } from '../src/retry.js';

describe('withRetry', () => {
    it('首次成功不等待、不重试', async () => {
        const run = vi.fn(async () => 'ok');
        const sleep = vi.fn(async () => undefined);

        await expect(withRetry(run, { sleep })).resolves.toBe('ok');
        expect(run).toHaveBeenCalledTimes(1);
        expect(sleep).not.toHaveBeenCalled();
    });

    it('失败两次后成功，延迟按 2 的幂递增', async () => {
        const run = vi
            .fn<() => Promise<string>>()
            .mockRejectedValueOnce(new Error('1'))
            .mockRejectedValueOnce(new Error('2'))
            .mockResolvedValueOnce('ok');
        const sleep = vi.fn(async () => undefined);
        const retries: { attempt: number; delayMs: number }[] = [];

        const result = await withRetry(run, {
            attempts: 3,
            delayMs: 100,
            sleep,
            onRetry: (_error, attempt, delayMs) => retries.push({ attempt, delayMs }),
        });

        expect(result).toBe('ok');
        expect(run).toHaveBeenCalledTimes(3);
        expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200]);
        expect(retries).toEqual([
            { attempt: 1, delayMs: 100 },
            { attempt: 2, delayMs: 200 },
        ]);
    });

    it('重试延迟封顶', async () => {
        const run = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('down'));
        const sleep = vi.fn(async () => undefined);

        await expect(
            withRetry(run, { attempts: 5, delayMs: 100, maxDelayMs: 300, sleep }),
        ).rejects.toThrow('down');

        expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 300, 300]);
    });

    it('retryIf 返回 false 时立刻放弃', async () => {
        const run = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('404'));
        const sleep = vi.fn(async () => undefined);

        await expect(
            withRetry(run, { attempts: 3, sleep, retryIf: () => false }),
        ).rejects.toThrow('404');

        expect(run).toHaveBeenCalledTimes(1);
        expect(sleep).not.toHaveBeenCalled();
    });

    it('次数用尽后抛出最后一个错误', async () => {
        const run = vi
            .fn<() => Promise<string>>()
            .mockRejectedValueOnce(new Error('first'))
            .mockRejectedValueOnce(new Error('last'));
        const sleep = vi.fn(async () => undefined);

        await expect(withRetry(run, { attempts: 2, sleep })).rejects.toThrow('last');
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('非 Error 的 reject 也会包成 Error', async () => {
        const run = vi.fn<() => Promise<string>>().mockRejectedValue('boom');
        const sleep = vi.fn(async () => undefined);

        const error = await withRetry(run, { attempts: 1, sleep }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('withRetry');
    });
});
