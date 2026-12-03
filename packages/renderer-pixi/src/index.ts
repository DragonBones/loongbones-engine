import { Application, Assets, Container, Graphics, Sprite, Text, Texture, TilingSprite } from 'pixi.js';
import type {
    DisplayFactoryApi,
    RenderApi,
    RendererHandle,
    RendererOptions,
    Unsubscribe,
} from '@loongbones-engine/contracts';

export { createDebugDraw, type DebugDraw, type DebugDrawOptions, type DebugShapeStyle } from './debug.js';

export interface PixiRendererOptions extends RendererOptions {    /** 挂载容器。不传则铺满 window，并自动 append 到 document.body */
    parent?: HTMLElement;
    antialias?: boolean;
}

export interface PixiRendererHandle extends RendererHandle {
    readonly app: Application;
    /** 设计坐标系根容器。所有游戏内容挂这里，app.stage 保持原样 */
    readonly stage: Container;
    readonly render: RenderApi;
    onTick(cb: (dtMs: number) => void): Unsubscribe;
    /** 客户端坐标（pointer 事件的 clientX/Y）→ 设计坐标 */
    toDesignSpace(clientX: number, clientY: number): { x: number; y: number };
    /**
     * 限制渲染帧率（0 = 不限）。用于降帧验证：
     * ticker 降到 30fps 后 deltaMS 变大，但引擎内部仍按 60 步/秒补偿。
     */
    setMaxFps(fps: number): void;
}

/**
 * PixiJS v8 渲染器封装。三件事：
 * 1. 固定设计分辨率 + fit/cover/none，把缩放统一收在一个 root 容器上；
 * 2. 对外只暴露平台无关的 RenderApi（contracts 里的接口），pixi 类型不外泄；
 * 3. 提供 onTick，让调用方把 deltaMS 喂给 Engine.advance。
 */
export async function pixiRenderer(options: PixiRendererOptions): Promise<PixiRendererHandle> {
    const designWidth = options.designWidth;
    const designHeight = options.designHeight;
    const fit = options.fit ?? 'fit';

    if (!(designWidth > 0) || !(designHeight > 0)) {
        throw new Error('pixiRenderer: designWidth / designHeight 必须为正数');
    }

    const app = new Application();

    const measure = (): { width: number; height: number } => {
        if (options.parent) {
            const rect = options.parent.getBoundingClientRect();
            return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
        }
        return {
            width: Math.max(1, globalThis.innerWidth || 1),
            height: Math.max(1, globalThis.innerHeight || 1),
        };
    };

    const initial = measure();
    await app.init({
        canvas: options.canvas as HTMLCanvasElement | undefined,
        background: options.background ?? '#101014',
        width: initial.width,
        height: initial.height,
        resolution: Math.min(options.maxResolution ?? 2, globalThis.devicePixelRatio || 1),
        autoDensity: true,
        antialias: options.antialias ?? true,
    });

    if (!options.canvas) {
        app.canvas.style.display = 'block';
        (options.parent ?? document.body).appendChild(app.canvas);
    }

    const root = new Container();
    root.label = 'design-root';
    app.stage.addChild(root);

    let scale = 1;

    const layout = (): void => {
        const screenW = app.screen.width;
        const screenH = app.screen.height;
        if (fit === 'none') {
            scale = 1;
        } else {
            const kx = screenW / designWidth;
            const ky = screenH / designHeight;
            scale = fit === 'cover' ? Math.max(kx, ky) : Math.min(kx, ky);
        }
        root.scale.set(scale);
        root.position.set(
            (screenW - designWidth * scale) / 2,
            (screenH - designHeight * scale) / 2,
        );
    };

    const onResize = (): void => {
        const next = measure();
        app.renderer.resize(next.width, next.height);
        layout();
    };

    globalThis.addEventListener('resize', onResize);
    layout();

    // 同一 URL 只加载一次；失败时删掉缓存项，允许下次重试。
    // 缓存挂在实例上而不是模块级，避免 destroy 后拿到已销毁的纹理。
    const textureCache = new Map<string, Promise<Texture>>();
    const loadTexture = (url: string): Promise<Texture> => {
        const cached = textureCache.get(url);
        if (cached) return cached;
        const pending = Assets.load<Texture>(url).catch((error: unknown) => {
            textureCache.delete(url);
            throw error;
        });
        textureCache.set(url, pending);
        return pending;
    };

    const factory: DisplayFactoryApi = {
        container: () => new Container(),
        sprite: (texture) => new Sprite(texture as Texture | undefined),
        graphics: () => new Graphics(),
        text: (value, style) => new Text({ text: value, style: style as never }),
        tilingSprite: (texture, width, height) =>
            new TilingSprite({ texture: texture as Texture, width, height }),
        texture: (key) => Texture.from(key),
        loadTexture,
    };

    const render: RenderApi = {
        get native() {
            return app;
        },
        get stage() {
            return root;
        },
        factory,
        get scale() {
            return scale;
        },
    };

    const toDesignSpace = (clientX: number, clientY: number): { x: number; y: number } => {
        const rect = app.canvas.getBoundingClientRect();
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        // canvas 的 CSS 尺寸与 app.screen 的逻辑尺寸一致（autoDensity 负责像素比）
        const sx = rect.width > 0 ? (px / rect.width) * app.screen.width : px;
        const sy = rect.height > 0 ? (py / rect.height) * app.screen.height : py;
        return { x: (sx - root.x) / scale, y: (sy - root.y) / scale };
    };

    const registerFrame = (cb: (dtMs: number) => void): Unsubscribe => {
        const fn = (): void => cb(app.ticker.deltaMS);
        app.ticker.add(fn);
        return () => {
            app.ticker.remove(fn);
        };
    };

    const handle: PixiRendererHandle = {
        app,
        stage: root,
        render,
        get native() {
            return app;
        },
        get width() {
            return app.screen.width;
        },
        get height() {
            return app.screen.height;
        },
        get scale() {
            return scale;
        },
        start(): void {
            app.ticker.start();
        },
        stop(): void {
            app.ticker.stop();
        },
        resize(): void {
            onResize();
        },
        destroy(): void {
            globalThis.removeEventListener('resize', onResize);
            textureCache.clear();
            app.destroy(true, { children: true });
        },
        onTick(cb: (dtMs: number) => void): Unsubscribe {
            return registerFrame(cb);
        },
        onFrame(cb: (dtMs: number) => void): Unsubscribe {
            return registerFrame(cb);
        },
        toDesignSpace,
        setMaxFps(fps: number): void {
            app.ticker.maxFPS = fps > 0 ? fps : 0;
        },
    };

    return handle;
}
