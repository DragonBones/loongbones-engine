import type { StorageApi } from '@loongbones-engine/contracts';

/**
 * 关卡进度：三星评价 + 本地存档。
 *
 * 星星规则（对齐原作的手感，不照抄具体阈值）：
 * - 3 星：**一滴血没掉**（原作里这是唯一的满分条件）
 * - 2 星：活过 60% 生命
 * - 1 星：通关就行
 *
 * 存档只记「历史最好」：先比星，再比剩余生命。这样重打一次更差的成绩不会把记录刷掉。
 */

export interface LevelRecord {
    stars: number;
    /** 通关时的剩余生命 */
    lives: number;
    /** 通关时的最大生命（旧存档没有时就按当前关卡的算） */
    maxLives?: number;
    /** 时间戳，方便以后做"最近通关"列表 */
    at?: number;
}

const STORAGE_PREFIX = 'tower-defense:record:';

export function storageKey(levelId: number): string {
    return `${STORAGE_PREFIX}${levelId}`;
}

/** 生命 → 星数（0 = 没通关，不该调用；返回 1~3） */
export function evaluateStars(lives: number, maxLives: number): number {
    if (maxLives <= 0) return 1;
    if (lives >= maxLives) return 3;
    if (lives >= Math.ceil(maxLives * 0.6)) return 2;
    return 1;
}

export function readRecord(storage: StorageApi | undefined, levelId: number): LevelRecord | null {
    if (!storage) return null;
    const value = storage.get<LevelRecord>(storageKey(levelId));
    if (!value || typeof value !== 'object') return null;
    if (typeof value.stars !== 'number' || typeof value.lives !== 'number') return null;
    return value;
}

/** 通关成绩是否比存档更好（星多的赢；星一样比剩余生命） */
export function isBetter(next: LevelRecord, best: LevelRecord | null): boolean {
    if (!best) return true;
    if (next.stars !== best.stars) return next.stars > best.stars;
    return next.lives > best.lives;
}

/**
 * 写入通关记录，返回是否刷新了记录。
 *
 * 没接 `storage` 能力时静默返回 false：存档是锦上添花，不该因为宿主没装就报错。
 */
export function saveRecord(storage: StorageApi | undefined, levelId: number, record: LevelRecord): boolean {
    if (!storage) return false;
    const best = readRecord(storage, levelId);
    if (!isBetter(record, best)) return false;
    storage.set(storageKey(levelId), { ...record, at: Date.now() });
    return true;
}
