import { describe, expect, it, vi } from 'vitest';
import { Engine } from '@loongbones-engine/core';
import type { Module, RendererFactory, RendererHandle } from '@loongbones-engine/contracts';
import { assembleModules, createGame, planModules } from '../src/index';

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

function fakeRenderer(): RendererFactory {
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
        destroy: () => undefined,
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
    it('插件 setup 拿到模块提供的能力', async () => {
        const engineOptions = { stepMs: 10 };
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
});
