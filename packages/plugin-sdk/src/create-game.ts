import { Engine, ObjectPool, type EngineOptions, type EnginePhase } from '@loongbones-engine/core';
import type {
    AssetApi,
    CapabilityKey,
    CapabilityMap,
    Game,
    GamePlugin,
    InferCaps,
    InputApi,
    Module,
    PluginContext,
    RendererFactory,
    RendererHandle,
    RendererOptions,
} from '@loongbones-engine/contracts';
import { CAPABILITY_HINTS, assembleModules } from './registry.js';
import { createAssetStub, createInputStub } from './context.js';

/**
 * 启动画面。引擎只认这一组能力，不依赖具体实现：
 * 用 @loongbones-engine/splash，或者你自己的 DOM 层，甚至一个固定 150ms 假进度都行。
 */
export interface SplashLike {
    setProgress(ratio: number, label?: string): void;
    done(): Promise<void>;
    /** 可选：启动失败时把错误留在画面上，而不是让用户对着白屏 */
    fail?(message: string): void;
}

export interface CreateGameOptions<M extends readonly Module[]> {
    renderer: RendererFactory;
    rendererOptions: RendererOptions;
    modules?: M;
    plugins?: readonly GamePlugin[];
    config: PluginContext['config'];
    input?: InputApi;
    assets?: AssetApi;
    engine?: EngineOptions;
    /** 启动画面：装配期推进度，首帧渲染后自动淡出 */
    splash?: SplashLike;
    /**
     * 资源预加载钩子：在渲染器与模块就绪之后、插件 setup 之前执行。
     * 进度会映射到启动画面的 0.5 → 0.75 区间，插件阶段顺延到 0.75 → 1.0。
     * 典型用法是 `(report) => assets.loadBundle('game', (r) => report(r, 'ASSETS'))`。
     */
    preload?: (report: (ratio: number, label?: string) => void) => Promise<void>;
    /** 逻辑步异常回调；不传则引擎记日志后停止（避免每帧刷屏） */
    onError?: (error: unknown, phase: EnginePhase) => void;
}

type AnyCtx = PluginContext<Partial<CapabilityMap>>;

/**
 * 装配入口：渲染器 + 可选模块 + 玩法插件 → 一个可 start/stop/destroy 的 Game。
 *
 * 顺序是有讲究的：
 * 1. 先建 renderer（它本身提供 render 能力，模块可能依赖它）；
 * 2. 模块按能力拓扑排序装配，任何一步失败都回滚并销毁 renderer；
 * 3. 再校验插件声明的能力是否齐全——缺能力在启动时报，而不是跑到 UI 时才 undefined；
 * 4. 最后才 setup 插件，给它们一个能力已经齐备的 ctx。
 */
export async function createGame<M extends readonly Module[]>(
    options: CreateGameOptions<M>,
): Promise<Game<InferCaps<M>>> {
    const splash = options.splash;
    const failBoot = (error: unknown): void => {
        const message = error instanceof Error ? error.message : String(error);
        splash?.fail?.(`启动失败：${message}`);
    };

    splash?.setProgress(0.08, 'BOOT');
    const engine = new Engine({
        ...options.engine,
        onError: options.onError ?? options.engine?.onError,
    });
    let handle: RendererHandle;
    try {
        handle = await options.renderer(options.rendererOptions);
    } catch (error) {
        failBoot(error);
        engine.destroy();
        throw error;
    }
    splash?.setProgress(0.28, 'RENDERER');
    const pool = new ObjectPool();

    const plugins = options.plugins ?? [];
    const assets = options.assets ?? createAssetStub();

    let assembled;
    try {
        assembled = await assembleModules(engine, options.modules ?? [], { render: handle.render });
    } catch (error) {
        failBoot(error);
        handle.destroy();
        engine.destroy();
        throw error;
    }
    splash?.setProgress(0.5, 'MODULES');

    // 资源预加载：宿主在这里拉 bundle，进度接到启动画面；失败按启动失败处理
    const hasPreload = typeof options.preload === 'function';
    if (hasPreload) {
        const report = (ratio: number, label = 'ASSETS'): void => {
            const clamped = ratio < 0 ? 0 : ratio > 1 ? 1 : ratio;
            splash?.setProgress(0.5 + 0.25 * clamped, label);
        };
        try {
            report(0);
            await options.preload!(report);
            report(1);
        }
        catch (error) {
            failBoot(error);
            assembled.dispose();
            handle.destroy();
            engine.destroy();
            throw error;
        }
    }

    // 有 preload 时插件区间从 0.75 起，进度条不会先冲高再回退
    const pluginBase = hasPreload ? 0.75 : 0.5;
    const pluginSpan = hasPreload ? 0.25 : 0.4;

    const missing = new Map<string, CapabilityKey[]>();
    for (const plugin of plugins) {
        for (const key of plugin.requires ?? []) {
            if (assembled.caps[key] === undefined) {
                const list = missing.get(plugin.id) ?? [];
                list.push(key);
                missing.set(plugin.id, list);
            }
        }
    }
    if (missing.size > 0) {
        const detail = [...missing.entries()]
            .map(([pluginId, keys]) => `  插件 ${pluginId} 缺少：${keys.join('、')}`)
            .join('\n');
        const hints = [...new Set([...missing.values()].flat())]
            .map((key) => `  ${key} → ${CAPABILITY_HINTS[key]}`)
            .join('\n');
        assembled.dispose();
        handle.destroy();
        engine.destroy();
        throw new Error(`插件依赖的能力没有装配：\n${detail}\n请安装并加入 modules：\n${hints}`);
    }

    // input 不进能力表：插件通过 ctx.input 固定拿到它，没传就是空实现
    const input = options.input ?? createInputStub();
    // 每逻辑步推一次输入队列：justPressed 的语义依赖这个节拍
    engine.onStep(() => input.update());

    const ctx = {
        engine,
        clock: engine.clock,
        world: engine.world,
        events: engine.events,
        config: options.config,
        input,
        scene: engine.scenes,
        assets,
        pool,
        log: engine.log,
        rng: engine.rng,
        caps: assembled.caps,
    } as unknown as PluginContext<InferCaps<M>>;

    const startedPlugins: GamePlugin[] = [];
    try {
        for (const plugin of plugins) {
            await plugin.setup(ctx as unknown as AnyCtx);
            startedPlugins.push(plugin);
            splash?.setProgress(
                pluginBase + pluginSpan * (startedPlugins.length / Math.max(1, plugins.length)),
                'PLUGINS',
            );
        }
    } catch (error) {
        failBoot(error);
        for (let i = startedPlugins.length - 1; i >= 0; i -= 1) {
            try {
                startedPlugins[i]!.dispose?.(ctx as unknown as AnyCtx);
            } catch {
                /* 回滚异常不覆盖原始错误 */
            }
        }
        assembled.dispose();
        handle.destroy();
        engine.destroy();
        throw error;
    }

    let unsubscribeFrame: (() => void) | null = null;
    let unsubscribeFirstFrame: (() => void) | null = null;
    let running = false;
    let destroyed = false;

    const game: Game<InferCaps<M>> = {
        ctx,
        renderer: handle,
        async start(): Promise<void> {
            if (running) return;
            running = true;
            for (const plugin of startedPlugins) plugin.start?.(ctx as unknown as AnyCtx);
            unsubscribeFrame = handle.onFrame((dtMs) => engine.advance(dtMs));
            // 首帧真正画出来之后再撤启动画面，否则会先看到一帧黑底
            if (splash) {
                let fired = false;
                unsubscribeFirstFrame = handle.onFrame(() => {
                    if (fired) return;
                    fired = true;
                    unsubscribeFirstFrame?.();
                    unsubscribeFirstFrame = null;
                    void splash.done().catch(() => undefined);
                });
            }
            engine.start();
            handle.start();
        },
        stop(): void {
            if (!running) return;
            running = false;
            handle.stop();
            engine.stop();
            unsubscribeFrame?.();
            unsubscribeFrame = null;
            unsubscribeFirstFrame?.();
            unsubscribeFirstFrame = null;
            for (let i = startedPlugins.length - 1; i >= 0; i -= 1) {
                startedPlugins[i]!.stop?.(ctx as unknown as AnyCtx);
            }
        },
        destroy(): void {
            // 幂等：宿主在 React 卸载和 window beforeunload 里都可能各调一次
            if (destroyed) return;
            destroyed = true;
            game.stop();
            for (let i = startedPlugins.length - 1; i >= 0; i -= 1) {
                startedPlugins[i]!.dispose?.(ctx as unknown as AnyCtx);
            }
            assembled.dispose();
            handle.destroy();
            engine.destroy();
        },
    };

    return game;
}
