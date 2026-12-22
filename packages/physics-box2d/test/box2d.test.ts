import { describe, expect, it } from 'vitest';
import { createBox2dPhysicsModule } from '../src/index.js';
import { BODY, type PhysicsApi } from '@loongbones-engine/contracts';

interface FakeEntity {
    tags: Set<string>;
    comps: Map<string, unknown>;
}

/** 只实现模块用到的那几项 WorldApi，够单测用 */
function createHarness() {
    const entities = new Map<number, FakeEntity>();
    let nextId = 1;
    const stepHooks: ((dtMs: number) => void)[] = [];
    // 模块现在同时注册 physics 与 rigid，测试只关心前者，按 key 存
    const provided = new Map<string, unknown>();

    const world = {
        create(tags: string[] = [], comps: Record<string, unknown> = {}) {
            const id = nextId++;
            entities.set(id, { tags: new Set(tags), comps: new Map(Object.entries(comps)) });
            return id;
        },
        destroy(id: number) {
            entities.delete(id);
        },
        alive(id: number) {
            return entities.has(id);
        },
        get size() {
            return entities.size;
        },
        hasTag(id: number, tag: string) {
            return entities.get(id)?.tags.has(tag) ?? false;
        },
        addTag(id: number, tag: string) {
            entities.get(id)?.tags.add(tag);
        },
        removeTag(id: number, tag: string) {
            entities.get(id)?.tags.delete(tag);
        },
        get<T>(id: number, comp: string) {
            return entities.get(id)?.comps.get(comp) as T | undefined;
        },
        set(id: number, comp: string, value: unknown) {
            entities.get(id)?.comps.set(comp, value);
        },
        remove(id: number, comp: string) {
            entities.get(id)?.comps.delete(comp);
        },
        query(...tags: string[]) {
            const out: number[] = [];
            for (const [id, e] of entities) {
                if (tags.every((t) => e.tags.has(t))) out.push(id);
            }
            return out;
        },
        addSystem() {},
        removeSystem() {},
    };

    const host = {
        world,
        onStep(hook: (dtMs: number) => void) {
            stepHooks.push(hook);
            return () => undefined;
        },
        provide(key: string, impl: unknown) {
            provided.set(key, impl);
        },
        get() {
            return undefined;
        },
    };

    const module = createBox2dPhysicsModule();
    module.setup(host as never);

    return {
        world,
        api: () => {
            const api = provided.get('physics') as PhysicsApi | undefined;
            if (!api) throw new Error('physics 能力没有注册');
            return api;
        },
        step(dtMs = 16) {
            for (const hook of stepHooks) hook(dtMs);
        },
    };
}

const bodyAt = (x: number, y: number, r: number) => ({ [BODY]: { x, y, r } });

describe('physics-box2d', () => {
    it('注册 physics 能力，并且查询返回附近的实体', () => {
        const h = createHarness();
        const a = h.world.create([], bodyAt(100, 100, 10));
        const b = h.world.create([], bodyAt(128, 100, 10));
        const far = h.world.create([], bodyAt(400, 400, 10));
        h.step();

        const near = h.api().queryCircle(100, 100, 24);
        expect(near).toContain(a);
        expect(near).toContain(b);
        expect(near).not.toContain(far);
    });

    it('实体移动后查询跟着走', () => {
        const h = createHarness();
        const id = h.world.create([], bodyAt(50, 50, 10));
        h.step();
        expect(h.api().queryCircle(50, 50, 16)).toContain(id);

        h.world.set(id, BODY, { x: 300, y: 300, r: 10 });
        h.step();
        expect(h.api().queryCircle(50, 50, 16)).not.toContain(id);
        expect(h.api().queryCircle(300, 300, 16)).toContain(id);
    });

    it('实体销毁后不再出现在查询里', () => {
        const h = createHarness();
        const id = h.world.create([], bodyAt(80, 80, 12));
        h.step();
        expect(h.api().queryCircle(80, 80, 20)).toContain(id);

        h.world.destroy(id);
        h.step();
        expect(h.api().queryCircle(80, 80, 20)).not.toContain(id);
    });

    it('tag 过滤生效', () => {
        const h = createHarness();
        const enemy = h.world.create(['enemy'], bodyAt(200, 200, 10));
        const player = h.world.create(['player'], bodyAt(205, 200, 10));
        h.step();

        expect(h.api().queryCircle(200, 200, 16, { tag: 'enemy' })).toEqual([enemy]);
        expect(h.api().queryCircle(200, 200, 16, { tag: 'player' })).toEqual([player]);
    });

    it('方形体按半宽半高建立，盒查询能命中', () => {
        const h = createHarness();
        const wall = h.world.create([], { [BODY]: { x: 120, y: 300, r: 10, hw: 40, hh: 8 } });
        h.step();
        expect(h.api().queryBox(100, 290, 30, 20)).toContain(wall);
        expect(h.api().queryBox(100, 400, 30, 20)).not.toContain(wall);
    });

    it('raycast 返回最近的实体与命中比例', () => {
        const h = createHarness();
        const first = h.world.create([], bodyAt(150, 100, 12));
        const second = h.world.create([], bodyAt(300, 100, 12));
        h.step();

        const hit = h.api().raycast?.(100, 100, 400, 100);
        expect(hit?.id).toBe(first);
        expect(hit?.t).toBeGreaterThan(0);
        expect(hit?.t).toBeLessThan(0.5);

        // 越过两个目标之后没有东西
        expect(h.api().raycast?.(350, 100, 400, 100)).toBeNull();
        expect(second).toBe(second);
    });
});
