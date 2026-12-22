/**
 * 效用评分（utility scoring）：给一堆候选打一个「现在有多想去做」的分，
 * 过阈值就选最高分那个去做，做完把兴趣扣掉、进入冷却。
 *
 * 这是宠物「自己找事做」、NPC 巡逻/打工、塔防选目标、甚至 UI 提示排序的通用骨架。
 * 公式刻意保持可解释：`score = interest + 距离加成`，阈值判定，没有随机噪声——
 * 行为能复盘，调参也只需要动几个数字。
 */

/** 需求等级，来自 `Meters.level()`；决定兴趣涨多快 */
export type InterestLevel = 'critical' | 'low' | 'good';

export interface ProximityRule {
    /** 有效距离：超过这个距离就没有加成（原版是舞台宽的一半） */
    distance: number;
    /** 死区：这个范围内算「就在旁边」，加成封顶 */
    deadzone?: number;
    /** 每多少距离折算 1 分 */
    weight?: number;
}

export interface UtilityOptions {
    /** 低于这个分不动手，默认 100 */
    threshold?: number;
    /** 兴趣上限（也是初始值的天花板），默认 100 */
    interestMax?: number;
    /** 距离加成规则；不传就没有距离项 */
    proximity?: ProximityRule;
    /**
     * 每种需求等级下，兴趣每小时长多少。
     * 默认 `{ critical: 0.2, low: 0.1, good: 0.04 }`（照原版三档）
     */
    growthPerHour?: Partial<Record<InterestLevel, number>>;
    /** 用过之后扣多少兴趣，默认 90 */
    usePenalty?: number;
    /** 用过的候选在多少毫秒内不再参与评分，默认 0 */
    cooldownMs?: number;
    /** 时间源（毫秒），默认 Date.now；单测可注入 */
    now?: () => number;
}

export interface UtilityCandidate<T = unknown> {
    readonly id: string;
    /** 候选绑定的数据（家具实例、目标点…），可以在 add 时替换 */
    data: T;
    interest: number;
}

export interface UtilityScore {
    readonly id: string;
    readonly interest: number;
    /** 距离加成（没有 proximity 时为 0） */
    readonly proximityBonus: number;
    readonly score: number;
}

export interface Utility<T = unknown> {
    add(id: string, data: T, interest?: number): UtilityCandidate<T>;
    remove(id: string): boolean;
    has(id: string): boolean;
    get(id: string): UtilityCandidate<T> | undefined;
    readonly candidates: readonly UtilityCandidate<T>[];
    /** 只做评分，不改状态 */
    score(id: string, distance?: number): UtilityScore | null;
    /** 按分数从高到低排序；冷却中的不计入 */
    rank(distanceOf: (candidate: UtilityCandidate<T>) => number, now?: number): UtilityScore[];
    /** 过阈值的最高分；没有就 null */
    best(distanceOf: (candidate: UtilityCandidate<T>) => number, now?: number): UtilityScore | null;
    /** 记一次使用：扣兴趣 + 起冷却，返回扣完的兴趣 */
    use(id: string, now?: number): number;
    /** 兴趣随时间上涨；`levelOf` 决定用哪一档速率 */
    tick(hours: number, levelOf?: (candidate: UtilityCandidate<T>) => InterestLevel): void;
    /** 存档：`{ id: 兴趣 }`；候选本身由游戏重建 */
    snapshot(): Record<string, number>;
    restore(data: Record<string, number> | null | undefined): void;
    clear(): void;
}

const DEFAULT_GROWTH: Record<InterestLevel, number> = { critical: 0.2, low: 0.1, good: 0.04 };

/**
 * 建一个效用评分器。候选的生命周期归调用方（家具被删就 `remove`），
 * 这里只负责分数与冷却。
 */
export function createUtility<T = unknown>(options: UtilityOptions = {}): Utility<T> {
    const threshold = options.threshold ?? 100;
    const interestMax = options.interestMax ?? 100;
    const growth: Record<InterestLevel, number> = { ...DEFAULT_GROWTH, ...options.growthPerHour };
    const usePenalty = options.usePenalty ?? 90;
    const cooldownMs = options.cooldownMs ?? 0;
    const now = options.now ?? (() => Date.now());
    const proximity = options.proximity;

    const map = new Map<string, UtilityCandidate<T>>();
    const ready = new Map<string, number>();

    const proximityOf = (distance: number | undefined): number => {
        if (!proximity || distance === undefined || !Number.isFinite(distance)) return 0;
        const deadzone = proximity.deadzone ?? 0;
        const weight = proximity.weight ?? 1;
        const room = Math.max(0, proximity.distance - deadzone - Math.max(0, distance));
        return weight > 0 ? room / weight : 0;
    };

    const scoreOf = (candidate: UtilityCandidate<T>, distance?: number): UtilityScore => {
        const bonus = proximityOf(distance);
        return {
            id: candidate.id,
            interest: candidate.interest,
            proximityBonus: bonus,
            score: candidate.interest + bonus,
        };
    };

    const api: Utility<T> = {
        add(id, data, interest = interestMax * 0.35) {
            const existing = map.get(id);
            if (existing) {
                existing.data = data;
                return existing;
            }
            const candidate: UtilityCandidate<T> = { id, data, interest: Math.min(interestMax, Math.max(0, interest)) };
            map.set(id, candidate);
            return candidate;
        },
        remove(id) {
            ready.delete(id);
            return map.delete(id);
        },
        has(id) {
            return map.has(id);
        },
        get(id) {
            return map.get(id);
        },
        get candidates() {
            return [...map.values()];
        },
        score(id, distance) {
            const candidate = map.get(id);
            return candidate ? scoreOf(candidate, distance) : null;
        },
        rank(distanceOf, at = now()) {
            const out: UtilityScore[] = [];
            for (const candidate of map.values()) {
                const until = ready.get(candidate.id);
                if (until !== undefined && until > at) continue;
                out.push(scoreOf(candidate, distanceOf(candidate)));
            }
            out.sort((a, b) => b.score - a.score);
            return out;
        },
        best(distanceOf, at = now()) {
            const ranked = api.rank(distanceOf, at);
            const top = ranked[0];
            return top && top.score >= threshold ? top : null;
        },
        use(id, at = now()) {
            const candidate = map.get(id);
            if (!candidate) throw new Error(`utility-ai: 未知候选 "${id}"`);
            candidate.interest = Math.min(interestMax, Math.max(0, candidate.interest - usePenalty));
            if (cooldownMs > 0) ready.set(id, at + cooldownMs);
            return candidate.interest;
        },
        tick(hours, levelOf) {
            if (!(hours > 0)) return;
            for (const candidate of map.values()) {
                const level = levelOf ? levelOf(candidate) : 'good';
                const rate = growth[level] ?? growth.good;
                candidate.interest = Math.min(interestMax, candidate.interest + rate * hours);
            }
        },
        snapshot() {
            const out: Record<string, number> = {};
            for (const [id, candidate] of map) out[id] = Math.round(candidate.interest * 100) / 100;
            return out;
        },
        restore(data) {
            if (!data || typeof data !== 'object') return;
            for (const [id, candidate] of map) {
                const raw = (data as Record<string, unknown>)[id];
                if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
                candidate.interest = Math.min(interestMax, Math.max(0, raw));
            }
        },
        clear() {
            map.clear();
            ready.clear();
        },
    };

    return api;
}
