// 诊断脚本：验证「新建静态刚体首帧 m_xf0 未初始化 → SolveCollision 射线错位 → 粒子被弹飞」
// 用法：node packages/fluid2d/scripts/fluid-probe.mjs
import { b2World, b2BodyType, b2PolygonShape, b2Vec2 } from '@box2d/core';
import '@box2d/particles/dist/particles/src/dynamics/b2_world.js';
import { b2ParticleFlag, b2ParticleGroupDef, b2ParticleSystemDef } from '@box2d/particles/dist/particles/src/index.js';

const PPM = 60;
const H = 720;
const R = 0.05; // 半径 3px，直径 6px

function makeWorld() {
    const world = b2World.Create({ x: 0, y: -9.8 });
    const sys = world.CreateParticleSystem(new b2ParticleSystemDef());
    sys.SetRadius(R);
    sys.SetDensity(1.0);
    sys.SetDamping(0.35);
    sys.SetGravityScale(1);
    return { world, sys };
}

function staticRect(world, x, y, w, h, syncXf0) {
    const body = world.CreateBody({
        type: b2BodyType.b2_staticBody,
        position: { x: (x + w / 2) / PPM, y: (H - (y + h / 2)) / PPM },
    });
    const shape = new b2PolygonShape();
    shape.SetAsBox(w / 2 / PPM, h / 2 / PPM);
    body.CreateFixture({ shape, density: 0 });
    // 关键：新建刚体的 m_xf0 是单位变换，这里手动同步成真实位姿
    if (syncXf0) body.m_xf0.Copy(body.GetTransform());
    return body;
}

function pointGroup(sys, x, y, w, h) {
    const pts = [];
    for (let gy = y + 3; gy < y + h; gy += 6) {
        for (let gx = x + 3; gx < x + w; gx += 6) pts.push([gx, gy]);
    }
    const def = new b2ParticleGroupDef();
    def.flags = b2ParticleFlag.b2_waterParticle;
    def.position.Set(0, 0);
    def.positionData = pts.map(([px, py]) => new b2Vec2(px / PPM, (H - py) / PPM));
    def.particleCount = pts.length;
    return sys.CreateParticleGroup(def);
}

function stats(sys, label) {
    const pos = sys.GetPositionBuffer();
    const vel = sys.GetVelocityBuffer();
    const n = sys.GetParticleCount();
    let maxSp = 0;
    let at = [0, 0];
    let fastN = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < n; i += 1) {
        const v = vel[i];
        const sp = Math.hypot(v.x, v.y) * PPM;
        if (sp > 400) fastN += 1;
        if (sp > maxSp) {
            maxSp = sp;
            at = [pos[i].x * PPM, H - pos[i].y * PPM];
        }
        const px = pos[i].x * PPM;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
    }
    console.log(`${label.padEnd(26)} max=${maxSp.toFixed(0).padStart(5)}px/s  >400:${String(fastN).padStart(4)}  x=[${minX.toFixed(0)},${maxX.toFixed(0)}]  at=(${at[0].toFixed(0)},${at[1].toFixed(0)})`);
}

const step = (world) => world.Step(1 / 60, { velocityIterations: 3, positionIterations: 3, particleIterations: 3 });

/** 场景：左右墙 + 一块地形，水贴着它们；跑 6 帧后再「重建」地形，模拟挖土 */
function scenario(label, syncXf0) {
    console.log(`\n=== ${label} ===`);
    const { world, sys } = makeWorld();
    let walls = [];
    const build = () => {
        walls = [
            staticRect(world, 0, 0, 150, 200, syncXf0),
            staticRect(world, 350, 0, 150, 200, syncXf0),
            staticRect(world, 150, 190, 200, 40, syncXf0), // 水下游的地形（水会落上去）
        ];
    };
    build();
    pointGroup(sys, 150, 60, 200, 100);
    stats(sys, '建关后（首帧前）');
    for (let f = 1; f <= 6; f += 1) {
        step(world);
        stats(sys, `建关 帧 ${f}`);
    }
    // —— 模拟「挖土 → 销毁重建泥土刚体」——
    for (const b of walls) world.DestroyBody(b);
    build();
    console.log('--- 重建刚体后 ---');
    for (let f = 1; f <= 6; f += 1) {
        step(world);
        stats(sys, `重建 帧 ${f}`);
    }
}

scenario('A 不修 m_xf0（现状）', false);
scenario('B 创建即同步 m_xf0', true);
