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

// ---------------------------------------------------------------------------
// 刚体动力学（软体角色、拼装机械、可破坏物都要它）
// ---------------------------------------------------------------------------

/** 刚体句柄。与 EntityId 无关：显式刚体不进 ECS，避免"软体 17 个节点占 17 个实体" */
export type BodyId = number;
export type JointId = number;

export type BodyKind = 'static' | 'dynamic' | 'kinematic';

export type ShapeDef =
    | { type: 'circle'; r: number }
    | { type: 'box'; hw: number; hh: number }
    | { type: 'poly'; points: readonly (readonly [number, number])[] };

/**
 * 复合刚体里的一块夹具：形状 + 它在刚体局部坐标里的偏移与旋转（设计像素 / 弧度，顺时针为正）。
 * 齿轮这种「一个圆心 + 六根齿」必须是一个刚体才能整体转，不能拆成七个。
 */
export interface ShapePart {
    shape: ShapeDef;
    x?: number;
    y?: number;
    angle?: number;
}

/** 碰撞分组：同 group 且 group 相同（非 0）的夹具永不碰撞 */
export interface CollisionFilterDef {
    category?: number;
    mask?: number;
    group?: number;
}

export interface BodyDef {
    kind: BodyKind;
    /** 设计像素，y 向下 */
    x: number;
    y: number;
    /** 弧度，顺时针为正（与渲染旋转一致） */
    angle?: number;
    /** 单夹具写形状本身；复合刚体写 `ShapePart[]`（带偏移/旋转） */
    shape: ShapeDef | readonly ShapePart[];
    friction?: number;
    restitution?: number;
    density?: number;
    filter?: CollisionFilterDef;
    fixedRotation?: boolean;
    linearDamping?: number;
    angularDamping?: number;
    /** 高速穿透保护（弹射球、炸弹碎片用） */
    bullet?: boolean;
}

export interface DistanceJointOptions {
    /** 静止长度（px）。省略时取两体质心当前距离 */
    rest?: number;
    /** 弹簧频率 Hz。0 或省略 = 硬约束 */
    frequencyHz?: number;
    dampingRatio?: number;
    /** 世界坐标（px）锚点，省略时取质心 */
    anchorA?: { x: number; y: number };
    anchorB?: { x: number; y: number };
}

export interface RevoluteJointOptions {
    /** 世界锚点（px）。省略 = b 的质心；两体都只能绕这一点相对转动 */
    anchor?: { x: number; y: number };
    /** 相对角限位（弧度，游戏约定：正角 = 屏幕上顺时针）。两者都给才启用限位 */
    lowerAngle?: number;
    upperAngle?: number;
    /** 马达目标角速度（rad/s，同一约定）；配合 maxMotorTorque 才生效 */
    motorSpeed?: number;
    /** 马达力矩上限（N·m）。省略 = 不加马达 */
    maxMotorTorque?: number;
}

/**
 * 接触事件。`a`/`b` 为显式刚体句柄；
 * 由 ECS 实体同步出来的 kinematic 传感器不占句柄，对应一侧为 null。
 */
export interface ContactEvent {
    phase: 'begin' | 'end';
    a: BodyId | null;
    b: BodyId | null;
    /** 由 a 指向 b 的单位法线，设计坐标（y 向下） */
    normal: { x: number; y: number };
    point: { x: number; y: number };
    /** 两夹具的分离距离（px），负值表示穿透 */
    separation: number;
}

export interface RigidApi {
    /** 重力，设计像素/秒²，y 向下为正 */
    setGravity(gx: number, gy: number): void;
    getGravity(): { x: number; y: number };

    create(def: BodyDef): BodyId;
    destroy(id: BodyId): void;
    has(id: BodyId): boolean;
    /** 遍历全部显式刚体（调试叠加与快照用） */
    forEach(cb: (id: BodyId) => void): void;

    position(id: BodyId): { x: number; y: number };
    angle(id: BodyId): number;
    setTransform(id: BodyId, x: number, y: number, angle?: number): void;

    velocity(id: BodyId): { x: number; y: number; angular: number };
    setVelocity(id: BodyId, vx: number, vy: number, angular?: number): void;

    /** 质量（kg）。按质量分配冲量时用 */
    mass(id: BodyId): number;
    /** 冲量：单位是「px·kg/s」，即 Δv = J / mass（px/s） */
    applyImpulse(id: BodyId, ix: number, iy: number): void;
    applyAngularImpulse(id: BodyId, j: number): void;

    createDistanceJoint(a: BodyId, b: BodyId, opts?: DistanceJointOptions): JointId;
    /** 铰链：两体共享一个锚点，可绕它相对转动；给上下限就变成「有限位的跷跷板」 */
    createRevoluteJoint(a: BodyId, b: BodyId, opts?: RevoluteJointOptions): JointId;
    destroyJoint(id: JointId): void;
    setJointRest(id: JointId, rest: number): void;
    setJointFrequency(id: JointId, frequencyHz: number, dampingRatio?: number): void;
    /** 改铰链限位（弧度，游戏约定）；对距离关节无效果 */
    setJointLimits(id: JointId, lowerAngle: number, upperAngle: number): void;
    /** 开关铰链马达；对距离关节无效果 */
    setJointMotor(id: JointId, motorSpeed: number, maxMotorTorque: number): void;

    onContact(cb: (event: ContactEvent) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// 相机（世界层平移/缩放/旋转；固定设计分辨率只管"屏幕 → 设计"这一层）
// ---------------------------------------------------------------------------

export interface CameraBounds {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface CameraEaseOptions {
    /** 每帧向目标逼近的比例（0~1）。1 或省略 = 立即到位 */
    ease?: number;
}

export interface CameraFollowOptions extends CameraEaseOptions {
    /** 沿运动方向的前瞻距离（px，结果会被钳在这个范围内） */
    lookAhead?: number;
    /**
     * 死区半径（px）：目标偏离相机中心不到这个距离时相机不动。
     * 平台跳跃用它避免「走一步镜头抖一下」；做 0 就是硬跟随。
     */
    deadzone?: { x: number; y: number };
}

/** 跟随目标：每帧读它的 x/y，所以可以传一个持续变化的对象 */
export interface CameraTarget {
    x: number;
    y: number;
}

/**
 * 相机坐标以「视口中心对应的世界点」表示：x/y 是中心点，zoom/rotation 是变换。
 * 默认 x = 设计宽/2、y = 设计高/2、zoom 1、rotation 0，此时与无相机完全等价。
 */
export interface CameraApi {
    readonly x: number;
    readonly y: number;
    readonly zoom: number;
    readonly rotation: number;

    set(x: number, y: number, zoom?: number, rotation?: number): void;
    moveTo(x: number, y: number, opts?: CameraEaseOptions): void;
    zoomTo(zoom: number, opts?: CameraEaseOptions): void;
    rotateTo(radians: number, opts?: CameraEaseOptions): void;
    follow(target: CameraTarget | null, opts?: CameraFollowOptions): void;
    bounds(rect: CameraBounds | null): void;
    /** 一次定时震屏（原有语义：本次震 durationMs 毫秒后衰减到 0） */
    shake(intensity: number, durationMs: number): void;
    /** 叠加式震屏：0..1.5 的强度，按秒衰减，可连续 kick（受击/落地这类事件用这个） */
    kick(strength: number): void;
    /** 清掉震屏状态（重开关卡时用） */
    reset(): void;
    /** 设计坐标 → 世界坐标（反变换；命中判定在世界坐标里做时用） */
    toWorld(x: number, y: number): { x: number; y: number };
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
    /**
     * 声明式 UI：吃一份 JSON 规格，产出「组件名 → UI 组件」。
     *
     * 能力桩可以不实现；调用方需要准备降级（自己拼界面）。实现方负责校验，
     * 规格非法应 reject（不要静默跳过错误节点）。
     */
    createFromJson?(spec: unknown): Promise<Record<string, unknown>>;
    /**
     * 设计坐标点上是否有 UI 控件（在 UI 坐标系里做命中，含按钮、列表项、弹窗）。
     *
     * 游戏用它决定「这次 pointerdown 交给 UI 还是玩法」——UI 命中时不应该再拖家具、
     * 开火、移动角色。缺省时调用方按「没命中」处理。
     */
    hitTest?(x: number, y: number): boolean;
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

/** 一次性音效：`ended` 在播完或 stop 之后 resolve，连播用得上 */
export interface AudioHandle {
    stop(): void;
    setVolume(volume: number): void;
    /** 播放倍速（0.5~2 常见），用于同一个音效按力度变调 */
    setRate(rate: number): void;
    readonly playing: boolean;
    readonly ended: Promise<void>;
}

export interface AudioMusicOptions {
    loop?: boolean;
    volume?: number;
    /** 淡入秒数（换曲时避免硬切） */
    fade?: number;
}

/** 背景音乐通道：单曲、可暂停恢复、音量独立于音效、能按曲末切歌 */
export interface AudioMusicHandle {
    readonly playing: boolean;
    readonly paused: boolean;
    /** 已经播了多久（秒，跨暂停累加） */
    readonly time: number;
    setVolume(volume: number): void;
    /** 在 seconds 内线性把音量过渡到 volume（0 就是淡出） */
    fadeTo(volume: number, seconds: number): void;
    /** 当前这一圈播完时回调（循环曲目每圈一次）；返回取消订阅 */
    onEnded(fn: () => void): () => void;
    pause(): void;
    resume(): void;
    stop(): void;
}

export interface AudioApi {
    play(url: string, opts?: { loop?: boolean; volume?: number; rate?: number }): AudioHandle;
    /** 主音量（0~1），同时作用在音效与音乐总线上 */
    setVolume(volume: number): void;
    /** 音效总线音量，与音乐独立 */
    setSfxVolume(volume: number): void;
    /** 音乐总线音量，与音效独立 */
    setMusicVolume(volume: number): void;
    /** 静音（不改各总线原有音量，取消静音后恢复） */
    setMuted(muted: boolean): void;
    readonly muted: boolean;
    stopAll(): void;
    /**
     * 播放背景音乐。同一 URL 再次调用返回同一个 handle（不会重启曲目），
     * 换 URL 会先停掉旧的。`loop` 默认 true。
     */
    music(url: string, opts?: AudioMusicOptions): AudioMusicHandle;
    /**
     * 排在当前曲目之后：等这一圈播完再切（原作 Sequencer 的 `playSequence(next,0,false)`）。
     * 停掉音乐后队列作废。
     */
    queueMusic(url: string, opts?: AudioMusicOptions): void;
    /** 预解码（首次播放不会卡在 fetch + decode 上） */
    preload(urls: readonly string[]): Promise<void>;
}

export interface StorageApi {
    get<T = unknown>(key: string): T | undefined;
    set(key: string, value: unknown): void;
    remove(key: string): void;
    clear(): void;
}

/** 渲染对象工厂。返回值一律 unknown，由实现包（renderer-pixi）强转。 */
/**
 * 最小可组合显示节点：只承诺"挂/摘子对象 + 基本变换"，不暴露渲染器类型。
 *
 * 有了它，纯逻辑包（部件化角色、UI 布局、场景图工具）可以拼装显示层级，
 * 而不需要 `import pixi.js`。pixi Container 天然满足这组字段。
 */
export interface DisplayNode {
    addChild(child: unknown): unknown;
    removeChild(child: unknown): unknown;
    x: number;
    y: number;
    alpha: number;
    visible: boolean;
    /**
     * 顺时针旋转角度（单位：度）。pixi 的 `Container.angle` 就是度，直接映射；
     * 用弧度会跟矢量 `setTransform({ rotation })` 的度制混在一起，所以契约只认度。
     */
    angle?: number;
    /**
     * 同层排序键（越大越靠前）。渲染器实现支持时才生效：pixi 的 Container 有 `zIndex`，
     * 但父容器必须把 `sortableChildren` 打开才会按它排序。
     */
    zIndex?: number;
    /** 打开后父容器按子项的 `zIndex` 排序；不设就是纯插入顺序 */
    sortableChildren?: boolean;
}

export interface DisplayFactoryApi {
    container(): unknown;
    /** 空的显示节点（带 addChild/变换）。可选：能力桩可以不实现 */
    node?(): DisplayNode;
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
    /**
     * 给一个显示节点加「外发光」高亮（鼠标悬停 / 选中提示），传 `null` 取消。
     *
     * 语义是 `flash` 的慢速版：只做表现，不该影响玩法——能力桩可以不实现，
     * 调用方必须有降级（画个描边圈也行）。
     *
     * 为什么放在工厂而不是做一个 filter 包：外发光是「整个对象轮廓外面亮一圈」，
     * 只有渲染后端知道怎么便宜地做（pixi 是「染色副本 + 模糊」），
     * 上层拿到的永远是 `unknown` 节点，没法自己拼。
     */
    glow?(target: unknown, spec?: GlowSpec | null): void;
    /**
     * 像素级命中：设计坐标 `(x, y)` 是否落在该节点**不透明**的像素上？
     *
     * 返回 `null` 表示判不了（没有贴图 / 贴图还没加载 / 像素读不出来），
     * 调用方必须退回包围盒判定，不能当成「没命中」。
     *
     * 为什么放在工厂：只有在渲染后端才拿得到贴图像素和节点的世界变换。
     * 上层拿到的节点是 `unknown`，自己算不了「点在这个像素上吗」。
     * 典型用途：原作 `InteractivePNG`（背景装饰物逐像素命中）、不规则形状的塔/单位。
     */
    hitTestAlpha?(target: unknown, x: number, y: number, threshold?: number): boolean | null;
}

/**
 * 外发光参数。默认值对齐原作 Kingdom Rush 的 `GlowFilter(0xFFF9C4, 0.9, 4, 4, 8)`：
 * 暖白、模糊 4px、强度 8。
 */
export interface GlowSpec {
    /** 发光颜色，默认 0xFFF9C4（暖白） */
    color?: number;
    /** 最内层的不透明度，默认 0.8 */
    alpha?: number;
    /** 模糊半径（设计像素），默认 4 */
    blur?: number;
    /** 扩散强度（1~10），默认 8；越大光圈越厚 */
    strength?: number;
}

export interface RenderApi {
    /** 底层渲染器实例（renderer-pixi 里是 pixi Application） */
    readonly native: unknown;
    /** 世界层根容器（相机之下）。插件把显示对象挂这里 */
    readonly stage: unknown;
    /**
     * 屏幕层容器（相机之上、不受世界变换影响）。视差背景、屏幕特效挂这里。
     * 顺序：screen 在 world 之前，所以它永远在内容后面。
     */
    readonly screen: unknown;
    /**
     * 覆盖层容器：在 world **之后**、同样不受相机变换。HUD、固定 UI、震屏特效挂这里。
     * 缺省时（能力桩）退回 `stage`，相机静止的游戏看不出区别。
     */
    readonly overlay?: unknown;
    readonly factory: DisplayFactoryApi;
    /**
     * 客户端坐标（`pointer` 事件的 clientX/Y）→ 设计坐标。
     * 有了它，输入模块不必知道画布在页面哪个位置、缩放多少；缺省时调用方自行换算。
     */
    toDesign?(clientX: number, clientY: number): { x: number; y: number };
    /**
     * 设计坐标 → 该点最上层的显示对象（没有则 null）。
     *
     * 游戏拿它做「UI 是否吃掉了这次点击」判断：UI 层和场景层各有自己的命中逻辑，
     * 没有这个接口游戏只能靠 DOM 元素猜，或者干脆让 UI 点击穿透到玩法里。
     * 缺省时调用方自行降级（当作没命中）。
     */
    hitTest?(x: number, y: number): unknown;
    /** 设计分辨率 → 屏幕的缩放系数 */
    readonly scale: number;
    /** 相机。默认恒等，不影响不关心它的游戏 */
    readonly camera: CameraApi;
    /** 矢量几何层：把离线烘焙好的「外轮廓 + 洞」画成显示对象 */
    readonly vector: VectorApi;
}

// ---------------------------------------------------------------------------
// 矢量几何（离线烘焙的几何 JSON → 显示对象）
// ---------------------------------------------------------------------------

/**
 * 一块填充：`outer` 是扁平化外轮廓，`holes` 是若干个要挖掉的环。
 *
 * 这些 JSON 由 SWF 烘焙工具产出（even-odd 嵌套关系在烘焙期就解算好了），
 * 运行时只负责「画出来」——不做 SVG 解析、不做布尔运算。
 */
export interface VectorShape {
    fill: string;
    /** 0–1，缺省 1；半透明色块（光带、雾气）必须保留 */
    alpha?: number;
    /**
     * 颜色槽 id（如 `primary` / `secondary`）。带槽的填充在 `view()` 句柄里可以整体换色，
     * 没有槽的保留烘焙颜色。原版宠物部件的染色就是这套东西：几何只烘焙一次，
     * 换配色时只换槽色，不重新导出美术。
     */
    slot?: string;
    outer: readonly number[];
    holes?: readonly (readonly number[])[];
}

/** 一条描边（原版 `LINESTYLE2`）：带宽度的折线，画在填充之上 */
export interface VectorStroke {
    fill: string;
    alpha?: number;
    /** 设计像素，烘焙期已按放置矩阵缩放过 */
    width: number;
    pts: readonly number[];
}

export type VectorItem = VectorShape | VectorStroke;

export interface VectorGraphicSpec {
    shapes: readonly VectorItem[];
    /** 包围盒 [x0,y0,x1,y1]，仅供参考，不参与绘制 */
    bbox?: readonly [number, number, number, number];
}

/**
 * 一个「件」：整体可摆位、可缩放旋转的矢量精灵（机关美术、植物、UI 装饰都用它）。
 * 原点 = `anchor`，运行时把 `scale` / `angle` 还回去。
 */
export interface VectorSpriteSpec extends VectorGraphicSpec {
    anchor?: readonly [number, number];
    scale?: readonly [number, number];
    angle?: number;
    /** 初始槽色 `slot → #rrggbb`；缺省用烘焙色 */
    paints?: Readonly<Record<string, string>>;
}

/**
 * 可换色的矢量显示对象（`render.vector.view` 的返回值）。
 *
 * 换色走「同一份几何、换填充色重画」，几何不会重烘焙；没有 `slot` 的填充不受影响。
 * 目前实现是整张 Graphics 重画（一笔订单量的部件几十个形状，换色是低频操作），
 * 按槽分层的增量缓存留到性能真正需要时再上。
 */
export interface VectorHandle {
    /** 渲染器自己的显示对象，调用方只当不透明对象挂到舞台上 */
    readonly object: unknown;
    /** 替换当前槽色表（整体替换，不是合并）。空表 = 回到烘焙色 */
    setPaints(paints: Readonly<Record<string, string>>): void;
    readonly paints: Readonly<Record<string, string>>;
    /** 这份几何里出现过的槽 id（去重，按出现顺序），用于调色板/编辑器列槽 */
    readonly slots: readonly string[];
    /**
     * 摆位/缩放/角度（设计像素）。可选：有了它，玩法代码不必为了挪一个精灵
     * 去摸渲染器的具体类型；缺省时调用方自行处理 `object`。
     */
    setTransform?(transform: {
        x?: number;
        y?: number;
        scaleX?: number;
        scaleY?: number;
        /** 角度（度），不是弧度；渲染器自己换算 */
        rotation?: number;
    }): void;
}

export interface VectorApi {
    /** 几何 → 显示对象（返回渲染器自己的容器；调用方只当不透明对象挂到舞台上） */
    graphic(spec: VectorGraphicSpec): unknown;
    /** 几何 + 锚点/缩放/角度 → 可以整体摆位的显示对象 */
    sprite(spec: VectorSpriteSpec): unknown;
    /**
     * 可换色的 sprite。可选：能力桩可以不实现，调用方需准备降级（用 `sprite` 但不可染色）。
     */
    view?(spec: VectorSpriteSpec): VectorHandle;
    /**
     * 按 URL 读几何 JSON 并构建成 sprite。
     * 可选：能力桩可以不实现，调用方需要准备好降级（画程序化形状）。
     */
    loadSprite?(url: string): Promise<unknown>;
}

export interface CapabilityMap {
    render: RenderApi;
    physics: PhysicsApi;
    /** 真刚体动力学；physics 只承诺 broadphase 查询，两者可以装同一个世界 */
    rigid: RigidApi;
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
    /**
     * 每逻辑步、**在所有 onStep 之前**回调。
     *
     * 物理模块自己就是挂在 onStep 上的，所以「改重力、给冲量、写位置」这类
     * 必须在本步积分前落地的动作只能放这里。软体的形态匹配/接触拖拽尤其如此：
     * 放到 onStep 里等于晚一步生效，求出的修正量会与实际受力错开一帧（实测跳高低 3%）。
     */
    onPreStep(hook: (dtMs: number) => void): Unsubscribe;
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

export type PointerPhase = 'down' | 'move' | 'up' | 'cancel';

/**
 * 指针手势样本（设计坐标）。
 *
 * 拖拽类玩法（挖土、画线、拖拽摆件）只需要这些：按下的点、移动的增量、松手。
 * 以前这些信息只能由宿主自己挂 DOM 再喂给插件，等于引擎缺了一块输入能力。
 */
export interface PointerSample {
    phase: PointerPhase;
    x: number;
    y: number;
    /** 相对上一个样本的位移，设计像素 */
    dx: number;
    dy: number;
    /** 当前是否按住（move 时为 true 才算拖拽） */
    down: boolean;
    pointerId: number;
}

export interface InputApi {
    isDown(action: string): boolean;
    justPressed(action: string): boolean;
    justReleased(action: string): boolean;
    axis(action: string): AxisState;
    readonly pointer: { x: number; y: number; down: boolean };
    /** 指针手势流：down / move / up / cancel，坐标已经是设计坐标 */
    onPointer(handler: (sample: PointerSample) => void): Unsubscribe;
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

/**
 * 图集：一张贴图 + 名字 → 纹理。
 * `frames` 的具体值是渲染库纹理对象（unknown，由实现包强转），和 DisplayFactoryApi 的约定一致。
 */
export interface Atlas {
    texture: unknown;
    frames: Record<string, unknown>;
    /** 命名约定（`name_0001`）推出的动画序列；没有命名规律时为空 */
    animations?: Record<string, readonly unknown[]>;
}

export interface AssetApi {
    loadBundle(name: string, onProgress?: (ratio: number) => void): Promise<void>;
    get<T = unknown>(key: string): T | undefined;
    release(name: string): void;
    /** 加载图集（json + 贴图）。可选：能力桩可以不实现 */
    loadAtlas?(url: string): Promise<Atlas>;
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
