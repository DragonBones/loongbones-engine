import type { Components, EntityId, WorldApi } from '@loongbones-engine/contracts';

export interface System {
    readonly id: string;
    /** 小的先跑，默认 0 */
    readonly order?: number;
    update(world: World, dtMs: number): void;
}

interface EntityRecord {
    tags: Set<string>;
    comps: Components;
}

/**
 * 轻量实体世界：实体 = id + tag 集合 + 组件字典。
 *
 * 不是 SoA ECS，也不追求它。查询走 tag 索引（先取最小集合再逐个校验），
 * 在这个规模（几百到几千实体）足够快，且调试时能直接看到对象内容。
 * 如果以后真需要 SoA，只替换这个类，WorldApi 接口不变。
 */
export class World implements WorldApi {
    private nextId = 1;
    private readonly entities = new Map<EntityId, EntityRecord>();
    private readonly byTag = new Map<string, Set<EntityId>>();
    private readonly systems: System[] = [];
    private systemsDirty = false;

    // ------------------------------------------------------------------ 实体

    create(tags: readonly string[] = [], comps: Components = {}): EntityId {
        const id = this.nextId++;
        const record: EntityRecord = {
            tags: new Set(tags),
            comps: { ...comps },
        };
        this.entities.set(id, record);
        for (const tag of record.tags) this.tagSet(tag).add(id);
        return id;
    }

    destroy(id: EntityId): void {
        const record = this.entities.get(id);
        if (!record) return;
        for (const tag of record.tags) {
            const set = this.byTag.get(tag);
            set?.delete(id);
            if (set && set.size === 0) this.byTag.delete(tag);
        }
        this.entities.delete(id);
    }

    alive(id: EntityId): boolean {
        return this.entities.has(id);
    }

    get size(): number {
        return this.entities.size;
    }

    // -------------------------------------------------------------------- tag

    hasTag(id: EntityId, tag: string): boolean {
        return this.entities.get(id)?.tags.has(tag) ?? false;
    }

    addTag(id: EntityId, tag: string): void {
        const record = this.entities.get(id);
        if (!record || record.tags.has(tag)) return;
        record.tags.add(tag);
        this.tagSet(tag).add(id);
    }

    removeTag(id: EntityId, tag: string): void {
        const record = this.entities.get(id);
        if (!record || !record.tags.has(tag)) return;
        record.tags.delete(tag);
        const set = this.byTag.get(tag);
        set?.delete(id);
        if (set && set.size === 0) this.byTag.delete(tag);
    }

    query(...tags: readonly string[]): readonly EntityId[] {
        if (tags.length === 0) return [...this.entities.keys()];

        let candidates: Set<EntityId> | undefined;
        for (const tag of tags) {
            const set = this.byTag.get(tag);
            if (!set) return [];
            if (!candidates || set.size < candidates.size) candidates = set;
        }

        const result: EntityId[] = [];
        for (const id of candidates!) {
            if (tags.every((tag) => this.hasTag(id, tag))) result.push(id);
        }
        return result;
    }

    // ------------------------------------------------------------------ 组件

    get<T = unknown>(id: EntityId, comp: string): T | undefined {
        return this.entities.get(id)?.comps[comp] as T | undefined;
    }

    set(id: EntityId, comp: string, value: unknown): void {
        const record = this.entities.get(id);
        if (!record) return;
        record.comps[comp] = value;
    }

    remove(id: EntityId, comp: string): void {
        const record = this.entities.get(id);
        if (!record) return;
        delete record.comps[comp];
    }

    // ------------------------------------------------------------------ 系统

    addSystem(system: System): void {
        if (this.systems.some((s) => s.id === system.id)) {
            throw new Error(`World.addSystem: 系统 id "${system.id}" 已存在`);
        }
        this.systems.push(system);
        this.systemsDirty = true;
    }

    removeSystem(id: string): void {
        const index = this.systems.findIndex((s) => s.id === id);
        if (index >= 0) this.systems.splice(index, 1);
    }

    /** 由 Engine 每逻辑步调用，顺序按 order 升序 */
    step(dtMs: number): void {
        if (this.systemsDirty) {
            this.systems.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
            this.systemsDirty = false;
        }
        for (const system of this.systems) system.update(this, dtMs);
    }

    clear(): void {
        this.entities.clear();
        this.byTag.clear();
        this.nextId = 1;
    }

    private tagSet(tag: string): Set<EntityId> {
        let set = this.byTag.get(tag);
        if (!set) {
            set = new Set();
            this.byTag.set(tag, set);
        }
        return set;
    }
}
