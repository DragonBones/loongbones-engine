import { describe, expect, it, vi } from 'vitest';
import { Engine } from '@loongbones-engine/core';
import type { Module, RendererFactory, RendererHandle, SceneLike } from '@loongbones-engine/contracts';
import { assembleModules, createGame, diffRuntime, planModules, snapshotRuntime } from '../src/index';

const storageStub = {
    get: () => undefined,
    set: () => undefined,
    remove: () => undefined,
    clear: () => undefined,
};

const audioStub = {
    play: () => ({ stop: () => undefined, playing: false }),
    setVolume: () => undefined,
    stopAll: () => undefined,
};

function storageModule(): Module<'storage'> {
    return {
        id: 'storage',
        provides: ['storage'],
        setup(host) {
            host.provide('storage', storageStub);
        },
    };
}

function audioModule(): Module<'audio'> {
    return {
        id: 'audio',
        provides: ['audio'],
        requires: ['storage'],
        setup(host) {
            host.provide('audio', audioStub);
        },
    };
}

function fakeRenderer(onDestroy: () => void = () => undefined): RendererFactory {
    return (): RendererHandle => ({
        native: {},
        render: {
            native: {},
            stage: {},
            factory: {
                container: () => ({}),
                sprite: () => ({}),
                graphics: () => ({}),
                text: () => ({}),
                tilingSprite: () => ({}),
                texture: () => ({}),
            },
            scale: 1,
        },
        width: 800,
        height: 600,
        scale: 1,
        onFrame: () => () => undefined,
        start: () => undefined,
        stop: () => undefined,
        resize: () => undefined,
        destroy: onDestroy,
    });
}

const fakeConfig = { get: () => undefined, raw: {} };

describe('planModules', () => {
    it('按能力依赖排序：被依赖的先 setup', () => {
        const ordered = planModules([audioModule(), storageModule()]);
        expect(ordered.map((m) => m.id)).toEqual(['storage', 'audio']);
    });

    it('两个模块提供同一能力直接拒绝', () => {
        const a: Module<'physics'> = {
            id: 'aabb',
            provides: ['physics'],
            setup: () => undefined,
        };
        const b: Module<'physics'> = {
            id: 'box2d',
            provides: ['physics'],
            setup: () => undefined,
        };
        expect(() => planModules([a, b])).toThrow(/能力冲突/);
    });

    it('依赖的能力没人提供时给出安装建议', () => {
        expect(() => planModules([audioModule()])).toThrow(
            /@loongbones-engine\/storage/,
        );
    });

    it('循环依赖可被检测', () => {
        const a: Module<'audio'> = {
            id: 'a',
            provides: ['audio'],
            requires: ['storage'],
            setup: () => undefined,
        };
        const b: Module<'storage'> = {
            id: 'b',
            provides: ['storage'],
            requires: ['audio'],
            setup: () => undefined,
        };
        expect(() => planModules([a, b])).toThrow(/循环依赖/);
    });
});

describe('assembleModules', () => {
    it('能力收进 caps', async () => {
        const engine = new Engine();
        const result = await assembleModules(engine, [storageModule()]);
        expect(result.caps.storage).toBe(storageStub);
    });

    it('setup 抛错时回滚已装配模块', async () => {
        const engine = new Engine();
        const dispose = vi.fn();
        const broken: Module<'audio'> = {
            id: 'broken',
            provides: ['audio'],
            requires: ['storage'],
            setup() {
                throw new Error('boom');
            },
        };
        const withDispose: Module<'storage'> = {
            ...storageModule(),
            dispose,
        };

        await expect(assembleModules(engine, [broken, withDispose])).rejects.toThrow('boom');
        expect(dispose).toHaveBeenCalledTimes(1);
    });

    it('模块注册未声明的能力会被拒绝', async () => {
        const engine = new Engine();
        const sneaky: Module<'audio'> = {
            id: 'sneaky',
            provides: ['audio'],
            setup(host) {
                host.provide('storage', storageStub as never);
            },
        };
        await expect(assembleModules(engine, [sneaky])).rejects.toThrow(/未声明提供 "storage"/);
    });
});

describe('createGame', () => {
    it('插件 setup 拿到模块提供的能力', async () => {        const engineOptions = { stepMs: 10 };
        const setup = vi.fn();
        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [storageModule()],
            plugins: [{ id: 'p', setup }],
            config: fakeConfig,
            engine: engineOptions,
        });

        expect(setup).toHaveBeenCalledTimes(1);
        expect(setup.mock.calls[0]![0].caps.storage).toBe(storageStub);
        game.destroy();
    });

    it('preload 在插件 setup 之前跑，进度映射到 0.5~0.75', async () => {
        const progress: Array<{ ratio: number; label?: string }> = [];
        const order: string[] = [];
        const splash = {
            setProgress: (ratio: number, label?: string): void => {
                progress.push({ ratio, label });
            },
            done: async (): Promise<void> => undefined,
        };

        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [storageModule()],
            plugins: [{ id: 'p', setup: (): void => { order.push('plugin'); } }],
            config: fakeConfig,
            splash,
            preload: async (report): Promise<void> => {
                order.push('preload:start');
                report(0.5, 'ASSETS');
                order.push('preload:end');
            },
        });

        expect(order).toEqual(['preload:start', 'preload:end', 'plugin']);
        const assets = progress.filter((p) => p.label === 'ASSETS');
        expect(assets[0]!.ratio).toBeCloseTo(0.5, 5);
        expect(assets[assets.length - 1]!.ratio).toBeCloseTo(0.75, 5);
        const plugins = progress.filter((p) => p.label === 'PLUGINS');
        expect(plugins[plugins.length - 1]!.ratio).toBeCloseTo(1, 5);
        game.destroy();
    });

    it('没有 preload 时插件区间仍是 0.5~0.9 起算', async () => {
        const progress: number[] = [];
        const splash = {
            setProgress: (ratio: number, label?: string): void => {
                if (label === 'PLUGINS') progress.push(ratio);
            },
            done: async (): Promise<void> => undefined,
        };
        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            plugins: [{ id: 'p', setup: () => undefined }],
            config: fakeConfig,
            splash,
        });
        expect(progress).toEqual([0.9]);
        game.destroy();
    });

    it('preload 抛错时启动失败并回滚渲染器与模块', async () => {
        const onRendererDestroy = vi.fn();
        const onModuleDispose = vi.fn();
        const failMessage = vi.fn();
        const mod: Module<'storage'> = {
            id: 'storage',
            provides: ['storage'],
            setup: (host): void => { host.provide('storage', storageStub); },
            dispose: onModuleDispose,
        };

        await expect(createGame({
            renderer: fakeRenderer(onRendererDestroy),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [mod],
            plugins: [{ id: 'p', setup: () => undefined }],
            config: fakeConfig,
            splash: { setProgress: () => undefined, done: async () => undefined, fail: failMessage },
            preload: async () => { throw new Error('bundle 404'); },
        })).rejects.toThrow(/bundle 404/);

        expect(onModuleDispose).toHaveBeenCalledTimes(1);
        expect(onRendererDestroy).toHaveBeenCalledTimes(1);
        expect(failMessage).toHaveBeenCalledTimes(1);
        expect(failMessage.mock.calls[0]![0]).toContain('bundle 404');
    });

    it('插件要求的能力缺失时启动失败并指出包名', async () => {
        await expect(createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [],
            plugins: [{ id: 'needs-ui', requires: ['ui'], setup: () => undefined }],
            config: fakeConfig,
        })).rejects.toThrow(/ui-fairygui/);
    });

    it('start 触发插件 start 与引擎运行', async () => {
        const pluginStart = vi.fn();
        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            plugins: [{ id: 'p', setup: () => undefined, start: pluginStart }],
            config: fakeConfig,
            engine: { stepMs: 10 },
        });

        await game.start();
        expect(pluginStart).toHaveBeenCalledTimes(1);
        expect(game.ctx.engine.clock.frame).toBe(0);

        game.stop();
        game.destroy();
    });

    it('destroy 逆序调用插件与模块的清理', async () => {
        const order: string[] = [];
        const moduleDispose = vi.fn(() => order.push('module'));
        const pluginDispose = vi.fn(() => order.push('plugin'));
        const mod: Module<'storage'> = {
            ...storageModule(),
            dispose: moduleDispose,
        };

        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [mod],
            plugins: [{ id: 'p', setup: () => undefined, dispose: pluginDispose }],
            config: fakeConfig,
        });

        game.destroy();
        expect(order).toEqual(['plugin', 'module']);
    });

    it('destroy 幂等：重复调用只销毁一次渲染器', async () => {
        const onDestroy = vi.fn();
        const game = await createGame({
            renderer: fakeRenderer(onDestroy),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            modules: [storageModule()],
            config: fakeConfig,
        });

        game.destroy();
        game.destroy();
        expect(onDestroy).toHaveBeenCalledTimes(1);
    });

    it('diffRuntime 只把数量变多当成泄漏', () => {
        const base = { entities: 3, poolLive: 2, stageChildren: 4 };
        expect(diffRuntime(base, { entities: 0, poolLive: 0, stageChildren: 0 })).toBeNull();
        expect(diffRuntime(base, { entities: 5, poolLive: 2, stageChildren: 4 })).toBe('实体残留 2');
        expect(diffRuntime(base, { entities: 3, poolLive: 4, stageChildren: 7 })).toBe(
            '池未归还 2；显示对象残留 3',
        );
    });

    it('场景来回切换 500 次不留实体与池对象', async () => {
        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            config: fakeConfig,
        });
        const base = snapshotRuntime(game);

        class LevelScene implements SceneLike {
            readonly name: string;
            private entity = 0;
            private bullets: { alive: boolean }[] = [];

            constructor(index: number) {
                this.name = `level-${index}`;
            }

            enter(): void {
                this.entity = game.ctx.world.create(['level']);
                for (let i = 0; i < 8; i += 1) {
                    this.bullets.push(game.ctx.pool.acquire('bullet', () => ({ alive: true })));
                }
            }

            exit(): void {
                game.ctx.world.destroy(this.entity);
                for (const bullet of this.bullets) game.ctx.pool.release('bullet', bullet);
                this.bullets = [];
            }

            update(_dtMs: number): void {}
        }

        for (let i = 0; i < 500; i += 1) {
            game.ctx.scene.push(new LevelScene(i));
            expect(game.ctx.world.size).toBe(1);
            game.ctx.scene.pop();
        }

        expect(game.ctx.scene.depth).toBe(0);
        expect(game.ctx.pool.liveCount).toBe(0);
        expect(diffRuntime(base, snapshotRuntime(game))).toBeNull();
    });

    it('snapshotRuntime 能在清理后回到基线', async () => {
        const game = await createGame({
            renderer: fakeRenderer(),
            rendererOptions: { designWidth: 800, designHeight: 600 },
            config: fakeConfig,
        });

        expect(snapshotRuntime(game).entities).toBe(0);
        game.ctx.world.create(['temp']);
        expect(snapshotRuntime(game).entities).toBe(1);

        game.destroy();
        expect(snapshotRuntime(game).entities).toBe(0);
    });
});
