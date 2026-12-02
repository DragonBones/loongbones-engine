import { describe, expect, it } from 'vitest';
import { Engine } from '@loongbones-engine/core';
import { BODY, SpatialHash, circleHit, createAabbPhysicsModule } from '../src/index';
import type { PhysicsBody } from '../src/index';

describe('SpatialHash', () => {
    it('只返回覆盖到的候选', () => {
        const grid = new SpatialHash(32);
        grid.insert(1, 10, 10, 5);
        grid.insert(2, 300, 300, 5);
        expect(grid.queryCircle(12, 12, 8)).toEqual([1]);
        expect(grid.queryCircle(300, 300, 8)).toEqual([2]);
    });

    it('大半径跨多格也能被查中', () => {
        const grid = new SpatialHash(16);
        grid.insert(7, 100, 100, 40);
        expect(grid.queryCircle(140, 100, 2)).toContain(7);
        expect(grid.cellCount).toBeGreaterThan(1);
    });

    it('同一实体落入多格时结果去重', () => {
        const grid = new SpatialHash(8);
        grid.insert(3, 16, 16, 20);
        const hits = grid.queryCircle(16, 16, 4);
        expect(hits.filter((id) => id === 3)).toHaveLength(1);
    });

    it('clear 之后查不到', () => {
        const grid = new SpatialHash(8);
        grid.insert(1, 0, 0, 1);
        grid.clear();
        expect(grid.queryCircle(0, 0, 2)).toEqual([]);
    });
});

describe('circleHit', () => {
    it('相切算命中，分开不算', () => {
        expect(circleHit(0, 0, 5, 10, 0, 5)).toBe(true);
        expect(circleHit(0, 0, 5, 11, 0, 5)).toBe(false);
    });
});

describe('createAabbPhysicsModule', () => {
    it('每逻辑步把 body 组件灌进网格，查询可命中', async () => {
        const engine = new Engine({ stepMs: 10 });
        const mod = createAabbPhysicsModule({ cellSize: 64 });

        const caps: Record<string, unknown> = {};
        const host = {
            clock: engine.clock,
            events: engine.events,
            world: engine.world,
            log: engine.log,
            rng: engine.rng,
            onStep: engine.onStep.bind(engine),
            provide: (key: string, impl: unknown) => {
                caps[key] = impl;
            },
        };

        await mod.setup(host as never);

        const id = engine.world.create(['bullet']);
        engine.world.set<PhysicsBody>(id, BODY, { x: 120, y: 80, r: 6 });
        engine.start();
        engine.advance(10);

        const physics = caps.physics as { queryCircle: (x: number, y: number, r: number, f?: { tag?: string }) => readonly number[] };
        expect(physics.queryCircle(122, 82, 10)).toContain(id);
        expect(physics.queryCircle(122, 82, 10, { tag: 'enemy' })).not.toContain(id);

        // 改写坐标不需要手动通知，下个逻辑步自动重建
        engine.world.set<PhysicsBody>(id, BODY, { x: 900, y: 900, r: 6 });
        engine.advance(10);
        expect(physics.queryCircle(122, 82, 10)).not.toContain(id);
        expect(physics.queryCircle(900, 900, 10)).toContain(id);

        mod.dispose?.();
        engine.destroy();
    });

    it('box 查询覆盖方形范围', async () => {
        const engine = new Engine({ stepMs: 10 });
        const mod = createAabbPhysicsModule();
        const caps: Record<string, unknown> = {};
        await mod.setup({
            clock: engine.clock,
            events: engine.events,
            world: engine.world,
            log: engine.log,
            rng: engine.rng,
            onStep: engine.onStep.bind(engine),
            provide: (key: string, impl: unknown) => {
                caps[key] = impl;
            },
        } as never);

        const id = engine.world.create(['cursor']);
        engine.world.set<PhysicsBody>(id, BODY, { x: 200, y: 200, r: 2, hw: 10, hh: 10 });
        engine.start();
        engine.advance(10);
        const physics = caps.physics as { queryBox: (x: number, y: number, w: number, h: number) => readonly number[] };
        expect(physics.queryBox(190, 190, 20, 20)).toContain(id);
        expect(physics.queryBox(260, 260, 10, 10)).not.toContain(id);
    });
});
