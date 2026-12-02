import { describe, expect, it, vi } from 'vitest';
import { Engine, Scene, World, ObjectPool } from '../src/index';

describe('Engine 固定步长', () => {
    it('不足一步不推进，够一步才推进', () => {
        const engine = new Engine({ stepMs: 10 });
        let steps = 0;
        engine.onStep(() => {
            steps += 1;
        });
        engine.start();

        engine.advance(6);
        expect(steps).toBe(0);

        engine.advance(6); // 累计 12 → 1 步，余 2
        expect(steps).toBe(1);

        engine.advance(8); // 余 2 + 8 = 10 → 1 步
        expect(steps).toBe(2);
    });

    it('掉帧时最多追 maxCatchUp 步，余量直接丢弃', () => {
        const engine = new Engine({ stepMs: 10, maxCatchUp: 3 });
        let steps = 0;
        engine.onStep(() => {
            steps += 1;
        });
        engine.start();

        engine.advance(500); // 本该 50 步，被截到 3 步
        expect(steps).toBe(3);

        engine.advance(10);
        expect(steps).toBe(4);
    });

    it('暂停时不推进，恢复后接着走', () => {
        const engine = new Engine({ stepMs: 10 });
        let steps = 0;
        engine.onStep(() => {
            steps += 1;
        });
        engine.start();
        engine.pause();
        engine.advance(50);
        expect(steps).toBe(0);
        engine.resume();
        engine.advance(20);
        expect(steps).toBe(2);
    });

    it('60fps 与 30fps 喂入，1 秒的总位移一致', () => {
        const make = () => {
            const engine = new Engine({ stepMs: 1000 / 60 });
            let x = 0;
            const scene = new Scene('s');
            scene.update = (dtMs) => {
                x += (100 * dtMs) / 1000;
            };
            engine.scenes.push(scene);
            engine.start();
            return { engine, getX: () => x };
        };

        const fast = make();
        for (let i = 0; i < 60; i += 1) fast.engine.advance(1000 / 60);

        const slow = make();
        for (let i = 0; i < 30; i += 1) slow.engine.advance(1000 / 30);

        expect(Math.abs(fast.getX() - slow.getX())).toBeLessThan(2);
    });
});

describe('场景栈', () => {
    it('只 tick 栈顶', () => {
        const engine = new Engine({ stepMs: 10 });
        engine.start();

        const a = new Scene('a');
        const b = new Scene('b');
        const tickA = vi.fn();
        const tickB = vi.fn();
        a.update = tickA;
        b.update = tickB;

        engine.scenes.push(a);
        engine.scenes.push(b);
        engine.advance(10);

        expect(tickB).toHaveBeenCalledTimes(1);
        expect(tickA).not.toHaveBeenCalled();

        engine.scenes.pop();
        engine.advance(10);
        expect(tickA).toHaveBeenCalledTimes(1);
        expect(tickB).toHaveBeenCalledTimes(1);
    });

    it('enter / exit 只在进栈出栈时各一次', () => {
        const engine = new Engine({ stepMs: 10 });
        const a = new Scene('a');
        const enter = vi.fn();
        const exit = vi.fn();
        a.enter = enter;
        a.exit = exit;

        engine.scenes.push(a);
        engine.advance(10);
        engine.advance(10);
        expect(enter).toHaveBeenCalledTimes(1);

        engine.scenes.pop();
        expect(exit).toHaveBeenCalledTimes(1);
    });
});

describe('World', () => {
    it('query 取 tag 交集，destroy 后从索引移除', () => {
        const world = new World();
        const boss = world.create(['enemy', 'boss']);
        const mob = world.create(['enemy']);

        expect(world.query('enemy')).toHaveLength(2);
        expect(world.query('enemy', 'boss')).toEqual([boss]);

        world.destroy(boss);
        expect(world.query('enemy')).toEqual([mob]);
        expect(world.alive(boss)).toBe(false);
    });

    it('组件读写与 tag 增删', () => {
        const world = new World();
        const id = world.create(['player']);
        world.set(id, 'transform', { x: 1, y: 2 });
        expect(world.get(id, 'transform')).toEqual({ x: 1, y: 2 });

        world.addTag(id, 'flying');
        expect(world.query('player', 'flying')).toEqual([id]);
        world.removeTag(id, 'flying');
        expect(world.query('player', 'flying')).toEqual([]);
    });

    it('系统按 order 升序执行', () => {
        const world = new World();
        const calls: string[] = [];
        world.addSystem({ id: 'late', order: 2, update: () => calls.push('late') });
        world.addSystem({ id: 'early', order: -1, update: () => calls.push('early') });
        world.step(16);
        expect(calls).toEqual(['early', 'late']);
    });
});

describe('ObjectPool', () => {
    it('liveCount 只统计取出未归还的数量', () => {
        const pool = new ObjectPool();
        const first = pool.acquire('bullet', () => ({ v: 1 }));
        expect(pool.liveCount).toBe(1);

        pool.release('bullet', first);
        expect(pool.liveCount).toBe(0);
        expect(pool.freeCount).toBe(1);

        const reuseFactory = vi.fn(() => ({ v: 2 }));
        const second = pool.acquire('bullet', reuseFactory, (item) => {
            item.v = 0;
        });
        expect(reuseFactory).not.toHaveBeenCalled();
        expect(second.v).toBe(0);
    });

    it('重复归还会被拦下，不制造两份引用', () => {
        const pool = new ObjectPool();
        const item = pool.acquire('fx', () => ({ id: 'x' }));
        pool.release('fx', item);
        pool.release('fx', item);
        expect(pool.freeCount).toBe(1);
    });
});
