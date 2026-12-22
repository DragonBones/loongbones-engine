/**
 * 需求计量表：0~max 的数值 + 每小时衰减 + 三档等级。
 *
 * 每个带"会掉下去的状态"的游戏都要这一套：宠物三围、角色体力、基地资源、
 * 庄稼水分。它们共同的形状是「一个当前值、一个上限、一个随时间变坏的速度」，
 * 以及「低于某个线就算糟糕」——把这层抽出来，存档与离线补算就只需要一张快照。
 */

export interface MeterSpec {
    /** 存档键，也是运行时取值用的 id */
    id: string;
    /** 上限，默认 100 */
    max?: number;
    /** 初始值，默认等于 max */
    initial?: number;
    /** 每小时下降多少（0 表示不衰减），默认 0 */
    decayPerHour?: number;
    /** 低于它算 `low`，默认 max * 0.5 */
    lowAt?: number;
    /** 低于它算 `critical`，默认 max * 0.4 */
    criticalAt?: number;
}

export type NeedLevel = 'critical' | 'low' | 'good';

export interface MeterState {
    readonly id: string;
    value: number;
    readonly max: number;
    readonly decayPerHour: number;
    readonly lowAt: number;
    readonly criticalAt: number;
}

export interface MetersOptions {
    /** 任一数值发生变化时回调（UI 直接挂这里刷新条就够了） */
    onChange?: (state: MeterState) => void;
}

export interface Meters {
    readonly list: readonly MeterState[];
    get(id: string): number;
    /** 夹到 0~max，返回写入后的值 */
    set(id: string, value: number): number;
    /** 加减并夹紧，返回写入后的值 */
    add(id: string, delta: number): number;
    /** 0~1，喂进度条用 */
    ratio(id: string): number;
    level(id: string): NeedLevel;
    /** 推进 hours 小时：每个表按自己的 decayPerHour 掉；传 perHour 可临时改速率（离线补算用） */
    tick(hours: number, perHour?: Record<string, number>): void;
    /** 存档快照：只存数值，规格由代码里的 spec 决定 */
    snapshot(): Record<string, number>;
    /** 读档：缺项保留 spec 的初始值，脏值夹紧（不抛错） */
    restore(data: Record<string, number> | null | undefined): void;
}

const clamp = (value: number, min: number, max: number): number =>
    (value < min ? min : value > max ? max : value);

/**
 * 建一组计量表。id 重复直接抛错——存档键撞车比运行时悄悄打架更难查。
 */
export function createMeters(specs: readonly MeterSpec[], options: MetersOptions = {}): Meters {
    const states = new Map<string, MeterState>();

    for (const spec of specs) {
        if (states.has(spec.id)) throw new Error(`utility-ai: 重复的 meter id "${spec.id}"`);
        const max = spec.max ?? 100;
        const lowAt = spec.lowAt ?? max * 0.5;
        const criticalAt = spec.criticalAt ?? max * 0.4;
        states.set(spec.id, {
            id: spec.id,
            value: clamp(spec.initial ?? max, 0, max),
            max,
            decayPerHour: spec.decayPerHour ?? 0,
            lowAt,
            criticalAt,
        });
    }

    const call = (state: MeterState): void => options.onChange?.(state);

    const api: Meters = {
        get list() {
            return [...states.values()];
        },
        get(id) {
            return states.get(id)?.value ?? 0;
        },
        set(id, value) {
            const state = states.get(id);
            if (!state) throw new Error(`utility-ai: 未知 meter "${id}"`);
            const next = clamp(value, 0, state.max);
            if (next !== state.value) {
                state.value = next;
                call(state);
            }
            return state.value;
        },
        add(id, delta) {
            return api.set(id, api.get(id) + delta);
        },
        ratio(id) {
            const state = states.get(id);
            if (!state || state.max <= 0) return 0;
            return state.value / state.max;
        },
        level(id) {
            const state = states.get(id);
            if (!state) return 'good';
            if (state.value < state.criticalAt) return 'critical';
            if (state.value < state.lowAt) return 'low';
            return 'good';
        },
        tick(hours, perHour) {
            if (!(hours > 0)) return;
            for (const state of states.values()) {
                const rate = perHour?.[state.id] ?? state.decayPerHour;
                if (rate <= 0) continue;
                const next = clamp(state.value - rate * hours, 0, state.max);
                if (next !== state.value) {
                    state.value = next;
                    call(state);
                }
            }
        },
        snapshot() {
            const out: Record<string, number> = {};
            for (const state of states.values()) out[state.id] = Math.round(state.value * 100) / 100;
            return out;
        },
        restore(data) {
            if (!data || typeof data !== 'object') return;
            for (const state of states.values()) {
                const raw = (data as Record<string, unknown>)[state.id];
                if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
                const next = clamp(raw, 0, state.max);
                if (next !== state.value) {
                    state.value = next;
                    call(state);
                }
            }
        },
    };

    return api;
}
