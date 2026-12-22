import { Application, Assets, Container, Graphics, Sprite, Text, Texture, TilingSprite } from 'pixi.js';
import type {
    DisplayFactoryApi,
    DisplayNode,
    RenderApi,
    RendererHandle,
    RendererOptions,
    Unsubscribe,
} from '@loongbones-engine/contracts';
import { createAlphaHitApi } from './alpha-hit.js';
import { createCamera, type CameraHandle } from './camera.js';
import { createGlowApi } from './glow.js';
import { createVectorApi } from './vector.js';

export { createCamera, type CameraHandle, type CameraOptions } from './camera.js';
export { createAlphaHitApi, type AlphaHitApi } from './alpha-hit.js';
export { createGlowApi, type GlowApi } from './glow.js';
export { createDebugDraw, type DebugDraw, type DebugDrawOptions, type DebugShapeStyle } from './debug.js';
export { buildVectorGraphic, buildVectorSprite, collectSlots, createVectorApi, VectorView } from './vector.js';

export interface PixiRendererOptions extends RendererOptions {    /** 挂载容器。不传则铺满 window，并自动 append 到 document.body */
    parent?: HTMLElement;
    antialias?: boolean;
}

export interface PixiRendererHandle extends RendererHandle {
    readonly app: Application;
    /** 世界层容器（相机之下）。所有游戏内容挂这里，app.stage 保持原样 */
    readonly stage: Container;
    /** 屏幕层容器（相机之上、不受世界变换）。视差背景挂这里 */
    readonly screen: Container;
    /** 覆盖层容器：在 world 之上、不受相机变换。HUD / 固定 UI 挂这里 */
    readonly overlay: Container;
    readonly render: RenderApi;
    /** 相机句柄（与 render.camera 同一个对象） */
    readonly camera: CameraHandle;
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

    // 屏幕层：在 world 之前、不受相机变换。视差背景、屏幕特效挂这里
    const screen = new Container();
    screen.label = 'screen';
    root.addChild(screen);

    // 世界层：相机挂在这一层，老游戏挂到 render.stage 上时看到的是恒等变换，行为不变
    const world = new Container();
    world.label = 'world';
    root.addChild(world);

    // 覆盖层：在 world 之后、同样不受相机变换。HUD、固定 UI、震屏特效挂这里
    const overlay = new Container();
    overlay.label = 'overlay';
    root.addChild(overlay);

    const camera = createCamera(world, { designWidth, designHeight });
    const camTick = (): void => camera.update(app.ticker.deltaMS);
    app.ticker.add(camTick);

    // 外发光要在对象每次换帧/移动后跟着走，所以挂在 ticker 上统一同步（只有 1~2 个高亮时是空转）
    const glowApi = createGlowApi();
    const glowTick = (): void => glowApi.update();
    app.ticker.add(glowTick);

    // 像素级命中：读一次贴图 alpha，之后每次命中只查表
    const alphaHit = createAlphaHitApi();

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
        // 世界位移按「一个物理像素折算回设计空间」的步长量化：
        // 相机跟随时整块世界平移，亚像素步进会让每帧落在不同采样相位上，看起来是边缘双重轮廓。
        camera.setPixelStep(1 / Math.max(1e-6, scale * (app.renderer.resolution || 1)));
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
        node: () => new Container() as unknown as DisplayNode,
        sprite: (texture) => new Sprite(texture as Texture | undefined),
        graphics: () => new Graphics(),
        text: (value, style) => new Text({ text: value, style: style as never }),
        tilingSprite: (texture, width, height) =>
            new TilingSprite({ texture: texture as Texture, width, height }),
        texture: (key) => Texture.from(key),
        loadTexture,
        glow: (target, spec) => glowApi.apply(target, spec),
        hitTestAlpha: (target, x, y, threshold) => alphaHit.test(target, x, y, threshold),
    };

    const render: RenderApi = {
        get native() {
            return app;
        },
        get stage() {
            return world;
        },
        get screen() {
            return screen;
        },
        get overlay() {
            return overlay;
        },
        factory,
        toDesign: (clientX: number, clientY: number) => toDesignSpace(clientX, clientY),
        hitTest: (x: number, y: number) => {
            const boundary = app.renderer.events?.rootBoundary;
            if (!boundary) return null;
            // 设计坐标 → 画布像素：设计根有缩放和居中偏移（见 layout()）
            if (!boundary.rootTarget) boundary.rootTarget = app.stage;
            return boundary.hitTest(x * scale + root.x, y * scale + root.y) ?? null;
        },
        get scale() {
            return scale;
        },
        camera,
        vector: createVectorApi(),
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
        stage: world,
        screen,
        overlay,
        camera,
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
            app.ticker.remove(camTick);
            app.ticker.remove(glowTick);
            glowApi.dispose();
            alphaHit.dispose();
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
