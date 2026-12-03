/**
 * 骨架数据引用计数。
 *
 * 同一个 URL 被多个 handle 创建时（比如角色 + 预览图），以前每个 handle 都会
 * `parseDragonBonesData` 一遍：解析开销重复，而且 `dispose` 时没有任何回收，
 * 数据会一直挂在 factory 的 map 上。
 *
 * 这里只做两件事：同 key 共享一次解析、按引用计数归零时移除。
 * 刻意不 import pixi / dragonbones——加载和移除都由调用方注入，逻辑可以脱离
 * 运行时环境单测。
 */

export interface SkeletonResource {
    /** 解析时用的缓存名，`buildArmatureDisplay` 也用它 */
    dataName: string;
    /** 数据里的第一个骨架名（没有再退回 dataName） */
    armatureName: string;
}

export interface SkeletonTicket extends SkeletonResource {
    readonly key: string;
    /** 归零时移除数据。同一个 ticket 重复调用只会生效一次 */
    release(): void;
}

export interface SkeletonRegistryOptions {
    /** 最后一个引用释放后调用，通常是 factory.removeDragonBonesData */
    remove(dataName: string): void;
}

export interface SkeletonRegistry {
    /**
     * 取一份骨架数据。同 key 只执行一次 load；load 失败会把条目摘掉，
     * 下次 acquire 会重新加载。
     */
    acquire(key: string, load: () => Promise<SkeletonResource>): Promise<SkeletonTicket>;
    /** 当前缓存条目数与总引用数，调试用 */
    stats(): { entries: number; refs: number };
    /** 清空所有条目（模块 dispose 兜底） */
    clear(): void;
}

interface Entry {
    key: string;
    refs: number;
    promise: Promise<SkeletonResource>;
    resource: SkeletonResource | null;
    released: boolean;
}

export function createSkeletonRegistry(options: SkeletonRegistryOptions): SkeletonRegistry {
    const entries = new Map<string, Entry>();

    function removeEntry(entry: Entry): void {
        entries.delete(entry.key);
        if (entry.resource) options.remove(entry.resource.dataName);
    }

    return {
        acquire(key, load) {
            let entry = entries.get(key);
            if (!entry) {
                const created: Entry = {
                    key,
                    refs: 0,
                    promise: Promise.resolve({ dataName: '', armatureName: '' }),
                    resource: null,
                    released: false,
                };
                created.promise = load().then((res) => {
                    created.resource = res;
                    return res;
                });
                created.promise.catch(() => {
                    if (entries.get(key) === created) entries.delete(key);
                });
                entries.set(key, created);
                entry = created;
            }
            entry.refs += 1;

            const owner = entry;
            return entry.promise.then((resource) => {
                // 每个 ticket 自己的幂等标记：同一张票只减一次
                let released = false;
                return {
                    key: owner.key,
                    dataName: resource.dataName,
                    armatureName: resource.armatureName,
                    release: () => {
                        if (released) return;
                        released = true;
                        if (owner.released) return;
                        owner.refs -= 1;
                        if (owner.refs > 0) return;
                        owner.released = true;
                        if (entries.get(owner.key) === owner) removeEntry(owner);
                        else if (owner.resource) options.remove(owner.resource.dataName);
                    },
                };
            });
        },
        stats() {
            let refs = 0;
            for (const entry of entries.values()) refs += entry.refs;
            return { entries: entries.size, refs };
        },
        clear() {
            for (const entry of entries.values()) {
                entry.released = true;
                if (entry.resource) options.remove(entry.resource.dataName);
            }
            entries.clear();
        },
    };
}
