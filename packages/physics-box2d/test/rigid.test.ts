import { describe, expect, it } from 'vitest';
import { createBox2dPhysicsModule } from '../src/index.js';
import type { RigidApi } from '@loongbones-engine/contracts';

/** 只实现 rigid 子系统需要的宿主接口 */
function createRigidHarness() {
    const provided = new Map<string, unknown>();
    const stepHooks: ((dtMs: number) => void)[] = [];
    const world = { query: () => [], get: () => undefined, hasTag: () => false };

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

    const module = createBox2dPhysicsModule({ pixelsPerMeter: 30, velocityIterations: 8, positionIterations: 3 });
    module.setup(host as never);

    return {
        rigid(): RigidApi {
            const api = provided.get('rigid') as RigidApi | undefined;
            if (!api) throw new Error('rigid 能力没有注册');
            return api;
        },
        /** 推进 n 帧固定步（模块内部是 1/60 定步，这里给 16ms 就够） */
        run(n: number) {
            for (let i = 0; i < n; i += 1) for (const hook of stepHooks) hook(16);
        },
    };
}

describe('physics-box2d · rigid 复合刚体', () => {
    it('同一刚体的多块夹具各自挡东西（齿轮的齿不是摆设）', () => {
        const h = createRigidHarness();
        const r = h.rigid();
        r.setGravity(0, 500);

        // 一根「偏心横臂」：中心一块 + 右侧 200px 处一块
        r.create({
            kind: 'static',
            x: 0,
            y: 0,
            shape: [
                { shape: { type: 'box', hw: 20, hh: 10 } },
                { shape: { type: 'box', hw: 60, hh: 10 }, x: 200, y: 0 },
            ],
            friction: 0.3,
        });

        const ball = r.create({
            kind: 'dynamic',
            x: 200,
            y: -400,
            shape: { type: 'circle', r: 20 },
            density: 1,
            restitution: 0,
        });

        h.run(240);
        // 球落在横臂上（臂面在 y=-10），而不是穿过去掉到无穷远
        const p = r.position(ball);
        expect(p.y).toBeLessThan(0);
        expect(p.y).toBeGreaterThan(-80);
    });

    it('复合刚体的质量是各块之和', () => {
        const h = createRigidHarness();
        const r = h.rigid();
        r.setGravity(0, 0);

        const single = r.create({
            kind: 'dynamic',
            x: 0,
            y: 0,
            shape: { type: 'box', hw: 50, hh: 50 },
            density: 1,
        });
        const compound = r.create({
            kind: 'dynamic',
            x: 400,
            y: 0,
            shape: [
                { shape: { type: 'box', hw: 50, hh: 50 } },
                { shape: { type: 'box', hw: 50, hh: 50 }, x: 150, y: 0 },
            ],
            density: 1,
        });

        const m1 = r.mass(single);
        const m2 = r.mass(compound);
        expect(m2 / m1).toBeGreaterThan(1.9);
        expect(m2 / m1).toBeLessThan(2.1);
    });
});

describe('physics-box2d · rigid 铰链', () => {
    it('有限位的铰链挡住转动（跷跷板不会翻过去）', () => {
        const h = createRigidHarness();
        const r = h.rigid();
        r.setGravity(0, 0);

        const pivot = r.create({ kind: 'static', x: 0, y: 0, shape: { type: 'circle', r: 2 } });
        const plank = r.create({
            kind: 'dynamic',
            x: 0,
            y: 0,
            shape: { type: 'box', hw: 100, hh: 10 },
            density: 0.5,
        });
        r.createRevoluteJoint(pivot, plank, {
            anchor: { x: 0, y: 0 },
            lowerAngle: -0.2,
            upperAngle: 0.2,
        });

        r.applyAngularImpulse(plank, 200);
        h.run(600);

        expect(Math.abs(r.angle(plank))).toBeLessThanOrEqual(0.22);
        expect(Math.abs(r.angle(plank))).toBeGreaterThan(0.1);
    });

    it('铰链马达能把物体转起来', () => {
        const h = createRigidHarness();
        const r = h.rigid();
        r.setGravity(0, 0);

        const pivot = r.create({ kind: 'static', x: 0, y: 0, shape: { type: 'circle', r: 2 } });
        const plank = r.create({
            kind: 'dynamic',
            x: 0,
            y: 0,
            shape: { type: 'box', hw: 100, hh: 10 },
            density: 0.5,
        });
        r.createRevoluteJoint(pivot, plank, { anchor: { x: 0, y: 0 }, motorSpeed: 2, maxMotorTorque: 500 });

        h.run(60);
        // 1 秒 2 rad/s：允许起步损耗，但必须明显转起来
        expect(Math.abs(r.angle(plank))).toBeGreaterThan(1.2);
        expect(Math.abs(r.angle(plank))).toBeLessThan(2.2);
    });
});
