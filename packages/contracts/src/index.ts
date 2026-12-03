/**
 * loongbones-engine 能力契约层
 *
 * 这一层只放「跨包边界必须共享的类型」，没有一行运行时实现，也不依赖任何第三方库。
 * 目的是让 core 能声明"可能有物理/UI/动画"，而不需要反向依赖任何可选模块的包。
 */

// ---------------------------------------------------------------------------
// 基础
// ---------------------------------------------------------------------------

/** 实体句柄。具体是 number 还是 object 由 core 决定，这里只约定"可传递"。 */
export type EntityId = number;

export interface Logger {
    debug(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}

/** 可种子化随机源。引擎内不允许直接用 Math.random()，否则回放不可复现。 */
export interface Rng {
    next(): number;
    int(min: number, max: number): number;
    pick<T>(items: readonly T[]): T;
}

// ---------------------------------------------------------------------------
// 时钟与事件
// ---------------------------------------------------------------------------

export interface ClockApi {
    /** 从引擎启动到现在的毫秒数 */
    readonly elapsedMs: number;
    /** 本帧逻辑步长（固定步长，不是墙钟时间） */
    readonly deltaMs: number;
    /** 已执行的逻辑帧数 */
    readonly frame: number;
}

export type Unsubscribe = () => void;

export interface EventBus {
    on<T = unknown>(type: string, handler: (payload: T) => void): Unsubscribe;
    once<T = unknown>(type: string, handler: (payload: T) => void): Unsubscribe;
    off<T = unknown>(type: string, handler: (payload: T) => void): void;
    emit<T = unknown>(type: string, payload: T): void;
    clear(type?: string): void;
}

// ---------------------------------------------------------------------------
// 世界与实体（轻量 tag + system，不是 SoA ECS）
// ---------------------------------------------------------------------------

export type Components = Record<string, unknown>;

export interface EntitySnapshot {
    readonly id: EntityId;
    readonly tags: readonly string[];
    readonly comps: Components;
}

export interface WorldApi {
    create(tags?: readonly string[], comps?: Components): EntityId;
    destroy(id: EntityId): void;
    alive(id: EntityId): boolean;
    readonly size: number;

    hasTag(id: EntityId, tag: string): boolean;
    addTag(id: EntityId, tag: string): void;
    removeTag(id: EntityId, tag: string): void;

    get<T = unknown>(id: EntityId, comp: string): T | undefined;
    set(id: EntityId, comp: string, value: unknown): void;
    remove(id: EntityId, comp: string): void;

    /** 返回同时拥有全部给定 tag 的实体。标签顺序不影响结果。 */
    query(...tags: readonly string[]): readonly EntityId[];

    /** 注册系统：每逻辑步按 order 升序执行，id 必须唯一 */
    addSystem(system: SystemLike): void;
    removeSystem(id: string): void;
}

/** 玩法系统：只通过 WorldApi 操作实体，不假设具体世界实现 */
export interface SystemLike {
    readonly id: string;
    /** 小的先跑，默认 0 */
    readonly order?: number;
    update(world: WorldApi, dtMs: number): void;
}

// ---------------------------------------------------------------------------
// 能力（装了哪个模块，就多出哪个键）
// ---------------------------------------------------------------------------

export interface PhysicsApi {
    /** 推进物理世界；由引擎在固定步长回调里调用，插件不应自己调 */
    step(dtMs: number): void;
    queryCircle(x: number, y: number, radius: number, filter?: { tag?: string }): readonly EntityId[];
    queryBox(x: number, y: number, w: number, h: number, filter?: { tag?: string }): readonly EntityId[];
    raycast?(x0: number, y0: number, x1: number, y1: number): { id: EntityId; t: number } | null;
}

/**
 * 物理组件约定：实体上放这个组件，任何物理实现都会把它当作碰撞体。
 * 放在 contracts 而不是某个物理包里，是为了 aabb / box2d 之间可以直接换。
 */
export const BODY = 'body';

export interface PhysicsBody {
    x: number;
    y: number;
    /** 圆半径；方形体也用它的外接半径覆盖网格 */
    r: number;
    /** 可选方形半宽 / 半高，queryBox 用 */
    hw?: number;
    hh?: number;
}

export interface UiLayerRef {
    readonly name: string;
    readonly native: unknown;
}

export interface UiApi {
    /** 底层根节点。FairyGUI 实现里就是 GRoot，引擎不假设任何 UI 体系 */
    readonly root: unknown;
    createObject<T = unknown>(url: string): T;
    layer(name: 'hud' | 'popup' | 'top'): UiLayerRef;
    /** 屏幕坐标系 → UI 坐标系（考虑设计分辨率缩放） */
    toUiSpace(screenX: number, screenY: number): { x: number; y: number };
}

export interface AnimCreateOptions {
    /** 骨架名。省略时用数据里的第一个骨架，或 URL 同名骨架 */
    armature?: string;
    /** 图集 json 地址。省略时按 DragonBones 导出规范推导 */
    atlas?: string;
    /** 图集贴图地址。省略时按 DragonBones 导出规范推导 */
    texture?: string;
}

export interface AnimHandle {
    /** 显示根节点，挂到场景用。具体类型由实现决定（pixi 实现是 Container） */
    readonly node: unknown;
    /** 资源解析完成；失败时 reject */
    readonly ready: Promise<void>;
    play(name: string, loop?: boolean): void;
    stop(): void;
    readonly finished: boolean;
    dispose(): void;
}

export interface AnimApi {
    create(url: string, options?: AnimCreateOptions): AnimHandle;
    update(dtMs: number): void;
}

export interface AudioHandle {
    stop(): void;
    readonly playing: boolean;
}

/** 背景音乐通道：单曲、可暂停恢复、音量独立于音效 */
export interface AudioMusicHandle {
    readonly playing: boolean;
    readonly paused: boolean;
    setVolume(volume: number): void;
    pause(): void;
    resume(): void;
    stop(): void;
}

export interface AudioApi {
    play(key: string, opts?: { loop?: boolean; volume?: number }): AudioHandle;
    setVolume(volume: number): void;
    stopAll(): void;
    /**
     * 播放背景音乐。同一 URL 再次调用返回同一个 handle（不会重启曲目），
     * 换 URL 会先停掉旧的。`loop` 默认 true。
     */
    music(url: string, opts?: { loop?: boolean; volume?: number }): AudioMusicHandle;
}

export interface StorageApi {
    get<T = unknown>(key: string): T | undefined;
    set(key: string, value: unknown): void;
    remove(key: string): void;
    clear(): void;
}

/** 渲染对象工厂。返回值一律 unknown，由实现包（renderer-pixi）强转。 */
export interface DisplayFactoryApi {
    container(): unknown;
    sprite(texture?: unknown): unknown;
    graphics(): unknown;
    text(value: string, style?: unknown): unknown;
    tilingSprite(texture: unknown, width: number, height: number): unknown;
    texture(key: string): unknown;
    /**
     * 按 URL 加载纹理（同一 URL 只加载/下载一次）。
     * 可选：能力桩可以不实现，调用方必须准备好退回程序化图形。
     */
    loadTexture?(url: string): Promise<unknown>;
}

export interface RenderApi {
    /** 底层渲染器实例（renderer-pixi 里是 pixi Application） */
    readonly native: unknown;
    /** 场景根容器，插件把显示对象挂这里 */
    readonly stage: unknown;
    readonly factory: DisplayFactoryApi;
    /** 设计分辨率 → 屏幕的缩放系数 */
    readonly scale: number;
}

export interface CapabilityMap {
    render: RenderApi;
    physics: PhysicsApi;
    ui: UiApi;
    anim: AnimApi;
    audio: AudioApi;
    storage: StorageApi;
}

export type CapabilityKey = keyof CapabilityMap;

// ---------------------------------------------------------------------------
// 模块（编译期 import 决定在不在包里；运行期显式 provide 注册能力）
// ---------------------------------------------------------------------------

/** 模块能看到的引擎面：不含任何可选能力，避免模块之间互相依赖 */
export interface EngineHost {
    readonly clock: ClockApi;
    readonly events: EventBus;
    readonly world: WorldApi;
    readonly log: Logger;
    readonly rng: Rng;
    /** 每逻辑步回调（不是每渲染帧）。动画、输入队列、玩法系统都挂这里 */
    onStep(hook: (dtMs: number) => void): Unsubscribe;
}

export interface ModuleHost extends EngineHost {
    /** 显式注册能力。重复注册同一个 key 由装配器报错，模块内部不自行覆盖 */
    provide<K extends CapabilityKey>(key: K, impl: CapabilityMap[K]): void;
    /**
     * 读取已经装配好的能力。只能拿到 requires 里声明过、且排序在前的模块提供的，
     * 装配器会按能力依赖顺序 setup，所以这里不会是 undefined。
     */
    get<K extends CapabilityKey>(key: K): CapabilityMap[K] | undefined;
}

export interface Module<K extends CapabilityKey = CapabilityKey> {
    readonly id: string;
    readonly provides: readonly K[];
    readonly requires?: readonly CapabilityKey[];
    setup(host: ModuleHost): void | Promise<void>;
    dispose?(): void;
}

/** 从模块元组里推出装配后的能力集合 */
export type CapabilityOf<M> = M extends Module<infer K> ? K : never;
export type InferCaps<M extends readonly Module[]> = {
    [K in CapabilityOf<M[number]>]: CapabilityMap[K];
};

// ---------------------------------------------------------------------------
// 配置 / 输入 / 场景 / 资源 / 对象池
// ---------------------------------------------------------------------------

export interface ConfigApi {
    /** 按点路径读取已校验配置，例如 get('waves.difficulty') */
    get<T = unknown>(path?: string): T;
    readonly raw: unknown;
}

export interface AxisState {
    x: number;
    y: number;
}

export interface InputApi {
    isDown(action: string): boolean;
    justPressed(action: string): boolean;
    justReleased(action: string): boolean;
    axis(action: string): AxisState;
    readonly pointer: { x: number; y: number; down: boolean };
    update(): void;
}

export interface SceneLike {
    readonly name: string;
    enter?(): void;
    exit?(): void;
    update(dtMs: number): void;
}

export interface SceneApi {
    push(scene: SceneLike): void;
    pop(): void;
    replace(scene: SceneLike): void;
    readonly current: SceneLike | null;
    readonly depth: number;
}

export interface AssetApi {
    loadBundle(name: string, onProgress?: (ratio: number) => void): Promise<void>;
    get<T = unknown>(key: string): T | undefined;
    release(name: string): void;
}

export interface PoolApi {
    acquire<T>(key: string, factory: () => T, reset?: (item: T) => void): T;
    release<T>(key: string, item: T): void;
    /** 未归还数量，用于验收泄漏 */
    readonly liveCount: number;
}

// ---------------------------------------------------------------------------
// 插件（玩法装配单元）
// ---------------------------------------------------------------------------

export interface PluginContext<C extends Partial<CapabilityMap> = {}> {
    readonly engine: EngineHost;
    readonly clock: ClockApi;
    readonly world: WorldApi;
    readonly events: EventBus;
    readonly config: ConfigApi;
    readonly input: InputApi;
    readonly scene: SceneApi;
    readonly assets: AssetApi;
    readonly pool: PoolApi;
    readonly log: Logger;
    readonly rng: Rng;
    /** 只有装配了对应模块才有这个键，编译期可查 */
    readonly caps: C;
}

export interface GamePlugin<C extends Partial<CapabilityMap> = Partial<CapabilityMap>> {
    readonly id: string;
    readonly version?: string;
    readonly requires?: readonly CapabilityKey[];
    setup(ctx: PluginContext<C>): void | Promise<void>;
    start?(ctx: PluginContext<C>): void;
    stop?(ctx: PluginContext<C>): void;
    dispose?(ctx: PluginContext<C>): void;
}

// ---------------------------------------------------------------------------
// 渲染与游戏外壳
// ---------------------------------------------------------------------------

export type FitMode = 'fit' | 'cover' | 'none';

export interface RendererOptions {
    canvas?: unknown;
    designWidth: number;
    designHeight: number;
    fit?: FitMode;
    background?: number | string;
    /** 设备像素比上限，默认 2 */
    maxResolution?: number;
}

export interface RendererHandle {
    readonly native: unknown;
    /** 渲染能力面：插件通过它拿 stage / factory，不接触渲染库类型 */
    readonly render: RenderApi;
    readonly width: number;
    readonly height: number;
    /** 设计分辨率 → 屏幕的缩放系数 */
    readonly scale: number;
    /** 注册每帧回调，参数是真实经过的毫秒数。装配层用它把时间喂给 Engine.advance */
    onFrame(cb: (dtMs: number) => void): Unsubscribe;
    start(): void;
    stop(): void;
    resize(): void;
    destroy(): void;
}

export type RendererFactory = (options: RendererOptions) => RendererHandle | Promise<RendererHandle>;

export interface Game<C extends Partial<CapabilityMap> = {}> {
    readonly ctx: PluginContext<C>;
    readonly renderer: RendererHandle;
    start(): Promise<void>;
    stop(): void;
    destroy(): void;
}
