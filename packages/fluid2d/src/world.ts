import {
    b2BodyType,
    b2CircleShape,
    b2PolygonShape,
    b2Transform,
    b2Vec2,
    b2World,
    type b2Body,
    type b2ContactFilter,
    type b2Fixture,
} from '@box2d/core';
/** 原型增强：给 b2World 加 CreateParticleSystem / GetParticleSystemList */
import '@box2d/particles/dist/particles/src/dynamics/b2_world.js';
import {
    b2ParticleDef,
    b2ParticleFlag,
    b2ParticleGroupDef,
    b2ParticleSystemDef,
    type b2ParticleGroup,
    type b2ParticleSystem,
} from '@box2d/particles/dist/particles/src/index.js';

export { b2ParticleFlag };

/** 对外只暴露别名，demo 不需要直接依赖 @box2d/core */
export type FluidBody = b2Body;

/**
 * 粒子与某个刚体的接触回调：`(粒子下标) => 是否按普通碰撞处理`。
 * 返回 false 表示这一次接触不算碰撞（粒子能穿过去），原版靠这个做
 * 阀门吞水、星星吃粒子、炸弹触发。
 */
export type ParticleContactHandler = (particleIndex: number) => boolean;

/**
 * 粒子与刚体的接触回调必须先满足两个前提，否则回调根本不会被调用：
 *   1. world 上设置了 b2ContactFilter（构造时已装）；
 *   2. 粒子自身 flags 带 `b2_fixtureContactFilterParticle`。
 * 所以这里把第二个 flag 并进所有水的默认 flags，见 addGroup / createParticle。
 */
const FIXTURE_FILTER_FLAG = b2ParticleFlag.b2_fixtureContactFilterParticle;

export interface FluidWorldOptions {
    /** 设计分辨率宽（像素），粒子坐标对外都用像素 */
    width: number;
    /** 设计分辨率高（像素），内部 y 轴翻转 */
    height: number;
    /** 像素/米。默认 60：960×540 的世界约 16×9 米 */
    pixelsPerMeter?: number;
    /** 重力（米/秒²，正值向下） */
    gravity?: number;
    /** 粒子自身的重力倍率（刚体不受影响）。原版鳄鱼是 0.5：世界重力 10、粒子只吃一半 */
    particleGravityScale?: number;
    /** 粒子半径（米）。间距约 2r，越小越细腻也越贵 */
    particleRadius?: number;
    /** 粒子密度（kg/m²），影响浮力大小 */
    density?: number;
    damping?: number;
    velocityIterations?: number;
    positionIterations?: number;
    particleIterations?: number;
}

export interface FluidRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface FluidGroupOptions extends FluidRect {
    kind?: 'box' | 'circle';
    /** b2ParticleFlag 位或；默认 waterParticle */
    flags?: number;
    /** b2ParticleGroupFlag 位或 */
    groupFlags?: number;
    /** 0–1 的 RGBA，渲染层读它决定液体的基色 */
    color?: { r: number; g: number; b: number; a: number };
    /** 0–1，弹性/弹簧粒子的刚度 */
    strength?: number;
    angle?: number;
}

export interface FluidParticleGroup {
    group: b2ParticleGroup;
    /** 组内粒子在系统缓冲里的起始下标（LiquidFun 按创建顺序连续分配） */
    start: number;
    count: number;
}

export interface FluidBodyOptions extends FluidRect {
    density?: number;
    friction?: number;
    angle?: number;
}

/**
 * LiquidFun 粒子的最薄封装：坐标对外用「设计像素、y 向下」，
 * 对内转换成 Box2D 的米制、y 向上，两层只在 readPositions 边界上翻转一次。
 *
 * 用法：建 world → addStaticRect 摆地形 → addGroup 放水体 → 每帧 step(dt) →
 * readPositions 交给渲染层。粒子本身不渲染，渲染见 examples/fluid-lab 的 metaball 层。
 */
export class FluidWorld {
    readonly world: b2World;
    readonly system: b2ParticleSystem;
    readonly ppm: number;
    readonly width: number;
    readonly height: number;
    private readonly velocityIterations: number;
    private readonly positionIterations: number;
    private readonly particleIterations: number;
    private readonly bodies: b2Body[] = [];
    /** 刚体 → 粒子接触回调（阀门/星星/机关） */
    private readonly contactHandlers = new Map<b2Body, ParticleContactHandler>();

    constructor(options: FluidWorldOptions) {
        const ppm = options.pixelsPerMeter ?? 60;
        const gravity = options.gravity ?? 9.8;
        this.ppm = ppm;
        this.width = options.width;
        this.height = options.height;
        this.velocityIterations = options.velocityIterations ?? 3;
        this.positionIterations = options.positionIterations ?? 3;
        this.particleIterations = options.particleIterations ?? 3;

        // Box2D 的 y 向上，屏幕 y 向下，重力取负
        this.world = b2World.Create({ x: 0, y: -gravity });

        const sysDef = new b2ParticleSystemDef();
        this.system = this.world.CreateParticleSystem(sysDef);
        this.system.SetRadius(options.particleRadius ?? 0.08);
        this.system.SetDensity(options.density ?? 1.0);
        this.system.SetDamping(options.damping ?? 0.35);
        this.system.SetGravityScale(options.particleGravityScale ?? 1);

        this.installParticleContactFilter();
    }

    /** 像素 x → 米 */
    toWorldX(px: number): number {
        return px / this.ppm;
    }

    /** 像素 y（向下）→ 米（向上） */
    toWorldY(py: number): number {
        return (this.height - py) / this.ppm;
    }

    /** 米 x → 像素 */
    toPixelX(mx: number): number {
        return mx * this.ppm;
    }

    /** 米 y（向上）→ 像素 y（向下） */
    toPixelY(my: number): number {
        return this.height - my * this.ppm;
    }

    addStaticRect(rect: FluidRect): b2Body {
        const body = this.world.CreateBody({
            type: b2BodyType.b2_staticBody,
            position: this.toVec(rect.x + rect.w / 2, rect.y + rect.h / 2),
        });
        const shape = new b2PolygonShape();
        shape.SetAsBox(rect.w / 2 / this.ppm, rect.h / 2 / this.ppm);
        body.CreateFixture({ shape, density: 0 });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    /**
     * 静态凸多边形（顶点是设计像素、y 向下，绕序随意）。顶点数须 ≤ 8（Box2D 上限）。
     *
     * 地形用它对上「画出来的那条平滑轮廓」：矩形拼出来的斜边永远是 6px 台阶，
     * 法向只有 0°/90° 两种，水撞上去会被两个垂直面轮流推、散成一片。
     */
    addStaticPoly(points: readonly { x: number; y: number }[]): b2Body {
        const verts = points.map((p) => ({ x: p.x / this.ppm, y: (this.height - p.y) / this.ppm }));
        let cx = 0;
        let cy = 0;
        for (const v of verts) {
            cx += v.x;
            cy += v.y;
        }
        cx /= verts.length;
        cy /= verts.length;
        const body = this.world.CreateBody({
            type: b2BodyType.b2_staticBody,
            position: { x: cx, y: cy },
        });
        const shape = new b2PolygonShape();
        // Set 会按凸包重排顶点；退化输入（细长/极小的多边形）会返回 false。这种块没有碰撞面积，
        // 建一个不带夹具的空体就行 —— 直接建夹具会让 ComputeAABB 读到空顶点表而崩。
        const ok = shape.Set(verts.map((v) => ({ x: v.x - cx, y: v.y - cy })));
        if (ok && shape.m_count >= 3) body.CreateFixture({ shape, density: 0 });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    /** 动态矩形（浮箱、船体都用它） */
    addDynamicRect(rect: FluidBodyOptions): b2Body {
        const body = this.world.CreateBody({
            type: b2BodyType.b2_dynamicBody,
            position: this.toVec(rect.x + rect.w / 2, rect.y + rect.h / 2),
            angle: -(rect.angle ?? 0),
        });
        const shape = new b2PolygonShape();
        shape.SetAsBox(rect.w / 2 / this.ppm, rect.h / 2 / this.ppm);
        body.CreateFixture({
            shape,
            density: rect.density ?? 0.5,
            friction: rect.friction ?? 0.4,
        });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    /** 运动学矩形：造波机、活塞这类由代码驱动的边界 */
    addKinematicRect(rect: FluidRect): b2Body {
        const body = this.world.CreateBody({
            type: b2BodyType.b2_kinematicBody,
            position: this.toVec(rect.x + rect.w / 2, rect.y + rect.h / 2),
        });
        const shape = new b2PolygonShape();
        shape.SetAsBox(rect.w / 2 / this.ppm, rect.h / 2 / this.ppm);
        body.CreateFixture({ shape, density: 0, friction: 0.4 });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    /**
     * 运动学圆：炸弹、滚球这类圆形障碍（原版 `addBomb` 就是 `b2CircleShape(12)` 的静态体，
     * 会滑动的那些挂 `addBodyMoveTween`，所以这里给的是运动学体，位置每帧由代码摆）。
     * 圆心/半径都用像素。
     */
    addKinematicCircle(cx: number, cy: number, radiusPx: number): b2Body {
        const body = this.world.CreateBody({
            type: b2BodyType.b2_kinematicBody,
            position: this.toVec(cx, cy),
        });
        const shape = new b2CircleShape(radiusPx / this.ppm);
        body.CreateFixture({ shape, density: 0, friction: 0.4 });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    /** 用像素坐标直接摆刚体位姿（运动学边界每帧调用） */
    setBodyTransform(body: b2Body, x: number, y: number, angle = 0): void {
        body.SetTransformXY(this.toWorldX(x), this.toWorldY(y), -angle);
    }

    /**
     * 径向爆开：圆心 `radius` 内的粒子速度按「离圆心的位移」加一笔 —— 照原版
     * `explode(pos, r)`：`velocity.AddScaled(100, p - c)`。系数 100 是原版写死的，
     * 量纲是「本工程世界单位」，所以离圆心 0.2 单位的粒子瞬间被推到 20 单位/秒。
     * 原版只推不删，水不会被炸没，只会被炸散。
     */
    explode(cx: number, cy: number, radiusPx: number, strength = 100): number {
        const pos = this.system.GetPositionBuffer();
        const vel = this.system.GetVelocityBuffer();
        const count = this.system.GetParticleCount();
        const cxw = this.toWorldX(cx);
        const cyw = this.toWorldY(cy);
        const r2 = (radiusPx / this.ppm) ** 2;
        let pushed = 0;
        for (let i = 0; i < count; i += 1) {
            const p = pos[i] as unknown as { x: number; y: number } | undefined;
            if (!p) continue;
            const dx = p.x - cxw;
            const dy = p.y - cyw;
            if (dx * dx + dy * dy > r2) continue;
            const v = vel[i] as unknown as { x: number; y: number } | undefined;
            if (!v) continue;
            v.x += strength * dx;
            v.y += strength * dy;
            pushed += 1;
        }
        return pushed;
    }

    /** 动态凸多边形：像素点数组，自动按逆时针顺序喂给 Box2D */    addDynamicPoly(points: readonly { x: number; y: number }[], options: { density?: number; friction?: number } = {}): b2Body {
        const xs = points.map((p) => p.x);
        const ys = points.map((p) => p.y);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        const body = this.world.CreateBody({
            type: b2BodyType.b2_dynamicBody,
            position: this.toVec(cx, cy),
        });
        const verts = points.map(
            (p) => new b2Vec2((p.x - cx) / this.ppm, -(p.y - cy) / this.ppm),
        );
        const shape = new b2PolygonShape();
        shape.Set(verts);
        body.CreateFixture({ shape, density: options.density ?? 0.4, friction: options.friction ?? 0.4 });
        this.syncPreviousTransform(body);
        this.bodies.push(body);
        return body;
    }

    addGroup(options: FluidGroupOptions): FluidParticleGroup {
        const def = new b2ParticleGroupDef();
        // 默认水体也带上接触过滤 flag，否则阀门/星星的接触回调收不到它
        def.flags = ((options.flags ?? b2ParticleFlag.b2_waterParticle) | FIXTURE_FILTER_FLAG) as b2ParticleFlag;
        if (options.groupFlags !== undefined) def.groupFlags = options.groupFlags;
        if (options.color) {
            def.color.r = options.color.r;
            def.color.g = options.color.g;
            def.color.b = options.color.b;
            def.color.a = options.color.a;
        }
        if (options.strength !== undefined) def.strength = options.strength;
        if (options.angle !== undefined) def.angle = -options.angle;

        const cx = options.x + options.w / 2;
        const cy = options.y + options.h / 2;
        def.position.Set(this.toWorldX(cx), this.toWorldY(cy));

        if (options.kind === 'circle') {
            def.shape = new b2CircleShape(Math.max(options.w, options.h) / 2 / this.ppm);
        } else {
            const box = new b2PolygonShape();
            box.SetAsBox(options.w / 2 / this.ppm, options.h / 2 / this.ppm);
            def.shape = box;
        }

        const group = this.system.CreateParticleGroup(def);
        return { group, start: group.GetBufferIndex(), count: group.GetParticleCount() };
    }

    /**
     * 装接触过滤器。`@box2d/particles` 把「粒子 vs 刚体」的过滤交给
     * `world.SetContactFilter` 上的 `ShouldCollideFixtureParticle(fixture, system, index)`，
     * 但只有粒子 flags 带 `b2_fixtureContactFilterParticle` 时才会问进来。
     *
     * 三层分派：刚体上挂了 handler 就交给它（阀门/星星/机关），否则一律按普通碰撞处理。
     * 另两个方法（刚体 vs 刚体、粒子 vs 粒子）保持 always-true，等于没装过滤器。
     */
    private installParticleContactFilter(): void {
        const filter = {
            ShouldCollide: () => true,
            ShouldCollideParticleParticle: () => true,
            ShouldCollideFixtureParticle: (
                fixture: b2Fixture,
                _system: b2ParticleSystem,
                particleIndex: number,
            ): boolean => {
                const handler = this.contactHandlers.get(fixture.GetBody());
                return handler ? handler(particleIndex) : true;
            },
        } as unknown as b2ContactFilter;
        this.world.SetContactFilter(filter);
    }

    /** 给刚体挂粒子接触回调；对同一个刚体再调一次会覆盖 */
    onParticleContact(body: b2Body, handler: ParticleContactHandler): void {
        this.contactHandlers.set(body, handler);
    }

    /** 摘掉接触回调（阀门吃完水、开关触发过之后就该摘） */
    offParticleContact(body: b2Body): void {
        this.contactHandlers.delete(body);
    }

    /**
     * 销毁一个粒子；**延迟到本步结束才真正移除**（LiquidFun 的语义），
     * 所以可以在接触回调里安全调用。真正删除后会由 SolveZombie 把末尾粒子挪过来，
     * 屏幕上的下标会变，别把它当稳定 id 用。
     */
    destroyParticle(index: number): void {
        this.system.DestroyParticle(index, false);
    }

    /**
     * 在步外面补一颗粒子（花洒洒出的水、水管补的水都在这里出生）。
     * 速度给像素/秒、y 向下为正，和 readVelocities 一致。
     * **不能在 world 被锁住时调**（也就是不能在接触回调里调），要排队到 step 之后。
     */
    createParticle(x: number, y: number, vx: number, vy: number, flags?: number): number {
        const def = new b2ParticleDef();
        def.position.Set(this.toWorldX(x), this.toWorldY(y));
        def.velocity.Set(vx / this.ppm, -vy / this.ppm);
        def.flags = (flags ?? b2ParticleFlag.b2_waterParticle) | FIXTURE_FILTER_FLAG;
        const index = this.system.CreateParticle(def);
        this.setParticleTag(index, null);
        return index;
    }

    /**
     * 给粒子贴一个自定义标记（走 LiquidFun 的 userData 缓冲，粒子挪位时标记跟着走）。
     * 用途：区分「关卡里的水」和「花洒洒出的水」——后者落到阀门上不该被吞掉。
     */
    setParticleTag(index: number, tag: unknown): void {
        const buffer = this.system.GetUserDataBuffer() as unknown as unknown[];
        buffer[index] = tag;
    }

    getParticleTag(index: number): unknown {
        const buffer = this.system.GetUserDataBuffer() as unknown as unknown[];
        return buffer[index];
    }

    step(dt: number): void {
        this.world.Step(dt, {
            velocityIterations: this.velocityIterations,
            positionIterations: this.positionIterations,
            particleIterations: this.particleIterations,
        });
    }

    get particleCount(): number {
        return this.system.GetParticleCount();
    }

    /**
     * 粒子位置写到两个 Float32Array（像素坐标，y 向下）。
     * 用 out 参数而不是返回数组：每帧 1500 个对象会让 GC 抖动。
     */
    readPositions(outX: Float32Array, outY: Float32Array): number {
        const buffer = this.system.GetPositionBuffer();
        const count = this.system.GetParticleCount();
        const ppm = this.ppm;
        const height = this.height;
        for (let i = 0; i < count; i += 1) {
            const p = buffer[i];
            if (!p) continue;
            outX[i] = p.x * ppm;
            outY[i] = height - p.y * ppm;
        }
        return count;
    }

    /** 速度（像素/秒），y 向下为正 */
    readVelocities(outX: Float32Array, outY: Float32Array): number {
        const buffer = this.system.GetVelocityBuffer();
        const count = this.system.GetParticleCount();
        const ppm = this.ppm;
        for (let i = 0; i < count; i += 1) {
            const v = buffer[i];
            if (!v) continue;
            outX[i] = v.x * ppm;
            outY[i] = -v.y * ppm;
        }
        return count;
    }

    /**
     * 把跑出 rect 的粒子夹回来（位置 + 速度清零），返回被夹回来的粒子数。
     *
     * 地形是「挖土 → 重建静态刚体」，重建那一帧如果有粒子正好落在新刚体里，
     * 解穿透会把它们以极高速度弹出去，薄一点的边界墙会被直接穿过去。
     * 没有 setParticlePosition/setVelocity 这类 API 时只能整场重建，所以补一个每帧可调的兜底。
     */
    clampParticles(rect: FluidRect, pad = 0): number {
        const pos = this.system.GetPositionBuffer();
        const vel = this.system.GetVelocityBuffer();
        const count = this.system.GetParticleCount();
        const left = (rect.x + pad) / this.ppm;
        const right = (rect.x + rect.w - pad) / this.ppm;
        // 世界 y 向上，屏幕 y 向下
        const top = (this.height - (rect.y + pad)) / this.ppm;
        const bottom = (this.height - (rect.y + rect.h - pad)) / this.ppm;
        let clamped = 0;
        for (let i = 0; i < count; i += 1) {
            const p = pos[i] as unknown as { x: number; y: number } | undefined;
            if (!p) continue;
            let x = p.x;
            let y = p.y;
            if (x < left) x = left;
            else if (x > right) x = right;
            if (y > top) y = top;
            else if (y < bottom) y = bottom;
            if (x === p.x && y === p.y) continue;
            p.x = x;
            p.y = y;
            const v = vel[i] as unknown as { x: number; y: number } | undefined;
            if (v) {
                v.x = 0;
                v.y = 0;
            }
            clamped += 1;
        }
        return clamped;
    }

    /** 刚体位置/角度，给渲染层画浮体 */
    bodyTransform(body: b2Body): { x: number; y: number; angle: number } {
        const p = body.GetPosition();
        return { x: p.x * this.ppm, y: this.height - p.y * this.ppm, angle: -body.GetAngle() };
    }

    /** 删除一个刚体（挖土、销毁障碍用），同时从内部列表里摘掉 */
    removeBody(body: b2Body): void {
        const index = this.bodies.indexOf(body);
        if (index < 0) return;
        this.bodies.splice(index, 1);
        this.world.DestroyBody(body);
    }

    dispose(): void {
        for (const body of this.bodies) this.world.DestroyBody(body);
        this.bodies.length = 0;
        this.world.DestroyParticleSystem(this.system);
    }

    /**
     * 修 `@box2d/particles` 的一个坑：粒子穿越检测（SolveCollision）在第一个子步里
     * 用 `body.m_xf0`（上一帧变换）把粒子位置换算回「上一帧的局部空间」，再射一条从
     * 上一帧位置到「这一帧位置 + dt * 速度」的射线；打中就把速度改写成
     * `inv_dt * (命中点 - 当前位置)`，目的是让粒子正好停到表面外。
     *
     * 但新建刚体的 `m_xf0` 只是一个单位变换——它要等这一次 `world.Solve` 结束才被
     * 填成真实位姿（见 particles 包对 b2World.Solve 的增强）。于是新建刚体的第一帧：
     *   射线起点 = 真实位姿 * 粒子位置 = 粒子位置 + 刚体平移
     *   起点被平移到刚体另一边，射线从错误的地方射出去，命中点离粒子很远，
     *   速度被写成 inv_dt * (命中点 - 位置)，随后被 LimitVelocity 截到临界速度
     *   `直径 / 子步长`（本工程 = 0.1m * 180 ≈ 18 m/s ≈ 1080px/s）。
     *
     * 表现：建关、以及挖土「销毁 + 重建」泥土刚体的那一帧，贴着地形的粒子会突然以
     * 18 m/s 向右上方飞出，穿过薄地形、撞到画布右边堆成一坨。方向由刚体自身的平移量
     * 决定，所以偏向右上的居多。
     *
     * 修法：刚体一创建就把 `m_xf0` 同步成它自己的位姿。静态体本来就不动，这样射线
     * 起点永远等于真相；动态/运动学体也等于「这一步没移动」，物理上是对的。
     */
    private syncPreviousTransform(body: b2Body): void {
        const holder = body as unknown as { m_xf0?: b2Transform };
        if (!holder.m_xf0) holder.m_xf0 = new b2Transform();
        holder.m_xf0.Copy(body.GetTransform());
    }

    private toVec(px: number, py: number): b2Vec2 {
        return new b2Vec2(this.toWorldX(px), this.toWorldY(py));
    }
}

/** 一次建好、反复重建场景用：先 dispose 旧的，再 new 一个新的 */
export function createFluidWorld(options: FluidWorldOptions): FluidWorld {
    return new FluidWorld(options);
}
