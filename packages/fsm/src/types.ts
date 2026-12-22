import type { SystemLike } from '@loongbones-engine/contracts';

/**
 * 状态机规格与句柄类型。
 *
 * 设计约束：规格必须能原样序列化成 JSON（AI 可写、编辑器可存），行为一律通过
 * 注册表（actions / guards）注入，规格里只出现字符串 id。这样"配置"和"代码"的
 * 边界是清楚的：换行为不动数据，改数据不碰代码。
 */

/** 一条转移。`when` 缺省 = 时间驱动（只在 `update` 里评估）。 */
export interface FsmTransitionSpec {
    /** 目标状态名；在同一作用域的兄弟状态里查找 */
    to: string;
    /** 触发事件名；`'*'` 表示任意事件；缺省表示自动转移 */
    when?: string;
    /** 守卫 id，返回 false 则不转移；未注册会被校验报错 */
    guard?: string;
    /** 越大越先评估，缺省 0；同分时深的（更靠近叶子）先评估 */
    priority?: number;
    /** 进入"声明该转移的状态"后，至少等待多少毫秒才允许转移 */
    delayMs?: number;
}

/** 一个状态。带 `states` 时是复合状态，进入后自动落到 `initial` 子状态。 */
export interface FsmStateSpec {
    /** 进入时执行的动作 id */
    onEnter?: string;
    /** 离开时执行的动作 id */
    onExit?: string;
    /** 每帧执行的动作 id（只在叶子状态上跑，避免父状态重复触发） */
    onUpdate?: string;
    transitions?: readonly FsmTransitionSpec[];
    /** 子状态入口；未声明且存在子状态时取声明顺序第一个 */
    initial?: string;
    states?: Record<string, FsmStateSpec>;
}

/** 整机规格。 */
export interface FsmSpec {
    initial: string;
    states: Record<string, FsmStateSpec>;
    /** 声明式事件白名单，仅用于校验（拼错事件名会被抓出来） */
    events?: readonly string[];
}

/** 动作能拿到的状态机操作面。给 api 而不是让动作闭包抓 handle：
 *  初始状态的 onEnter 在建机过程中就会执行，此时外部变量还没赋值。 */
export interface FsmActionApi {
    send(event: string, payload?: unknown): boolean;
}

export type FsmAction<C> = (ctx: C, payload: unknown, api: FsmActionApi) => void;
export type FsmGuard<C> = (ctx: C, payload: unknown) => boolean;

/** 一次成功转移的记录。 */
export interface FsmTransitionRecord {
    /** 叶子状态名（转移前） */
    from: string;
    /** 叶子状态名（转移后） */
    to: string;
    fromPath: readonly string[];
    toPath: readonly string[];
    /** 触发事件；自动转移为 undefined */
    event?: string;
    at: number;
}

/** 一次被拒绝的候选转移，只用于调试展示。 */
export interface FsmRejection {
    from: string;
    to: string;
    /** 声明该转移的状态路径 */
    declaredBy: string;
    reason: 'unknown-target' | 'guard' | 'delay' | 'unregistered-guard';
    detail?: string;
}

/** 校验问题，形状对齐 `config` 包的 `path: message` 风格。 */
export interface FsmIssue {
    path: string;
    code: string;
    message: string;
}

export interface FsmOptions<C> {
    context: C;
    actions?: Record<string, FsmAction<C>>;
    guards?: Record<string, FsmGuard<C>>;
    /** 注入时钟（默认 Date.now），便于测试与回放 */
    now?: () => number;
    /** 历史条数上限，默认 100 */
    historyLimit?: number;
}

/** 状态机句柄。 */
export interface FsmHandle<C> {
    /** 当前叶子状态名 */
    readonly state: string;
    /** 从根到叶子的完整路径，例如 ['pet', 'seek'] */
    readonly statePath: readonly string[];
    /** 在当前叶子状态停留了多久（毫秒） */
    readonly timeInStateMs: number;
    /** 转移历史（有上限） */
    readonly history: readonly FsmTransitionRecord[];
    /** 最近一次评估里被拒绝的候选（有上限），用于 ?debug HUD */
    readonly lastRejections: readonly FsmRejection[];

    /** 投递事件；真的发生转移才返回 true。转移中投递会排队，避免递归爆炸 */
    send(event: string, payload?: unknown): boolean;
    /** 推进时间：跑 onUpdate + 评估自动转移 */
    update(dtMs: number): void;
    /** 回到初始状态并清空历史 */
    reset(): void;
    /** 订阅转移；返回取消函数 */
    onTransition(fn: (record: FsmTransitionRecord) => void): () => void;
    /** 挂到 ECS：作为 `SystemLike` 驱动 update */
    toSystem(id: string, order?: number): SystemLike;
    dispose(): void;
}
