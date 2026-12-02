import { describe, expect, it, vi } from 'vitest';
import { Engine } from '@loongbones-engine/core';

describe('Engine 错误边界', () => {
    it('system 抛错时记录并停止，不会把 ticker 拖死', () => {
        const engine = new Engine({ stepMs: 10 });
        engine.world.addSystem({
            id: 'boom',
            update() {
                throw new Error('system 炸了');
            },
        });
        engine.start();

        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        engine.advance(10);
        errorSpy.mockRestore();

        expect(engine.errorCount).toBe(1);
        expect(engine.isRunning).toBe(false);

        // 停了之后再喂也不会继续累计
        engine.advance(10);
        expect(engine.errorCount).toBe(1);
    });

    it('提供 onError 时由调用方决定是否继续', () => {
        const seen: string[] = [];
        const engine = new Engine({
            stepMs: 10,
            onError: (_error, phase) => {
                seen.push(phase);
            },
        });

        let calls = 0;
        engine.onStep(() => {
            calls += 1;
            if (calls === 1) throw new Error('hook 炸了');
        });
        engine.world.addSystem({
            id: 'ok',
            update() {
                throw new Error('system 炸了');
            },
        });

        engine.start();
        engine.advance(10);

        expect(seen).toEqual(['hook', 'world']);
        expect(engine.errorCount).toBe(2);
        // 接管错误后引擎仍在跑，状态由调用方负责
        expect(engine.isRunning).toBe(true);
        engine.stop();
    });
});
