import {
    b2BodyType,
    b2CircleShape,
    b2ContactListener,
    b2DistanceJoint,
    b2DistanceJointDef,
    b2PolygonShape,
    b2RevoluteJoint,
    b2RevoluteJointDef,
    b2World,
    b2WorldManifold,
    type b2Body,
    type b2Contact,
} from '@box2d/core';
import type {
    BodyDef,
    BodyId,
    ContactEvent,
    DistanceJointOptions,
    JointId,
    RigidApi,
    RevoluteJointOptions,
    ShapeDef,
    ShapePart,
    Unsubscribe,
} from '@loongbones-engine/contracts';

/** 中间层：b2 世界用米、y 向上；对外一律设计像素、y 向下 */
export interface RigidOptions {
    /** 像素 → 米。b2 舒适区 0.1–10 米，默认 64 对应 480×720 屏幕约 7.5×11 米 */
    pixelsPerMeter: number;
}

/**
 * 软关节的长度上限 = 静止长度的几倍。
 * box2d 的软约束要求 minLength < maxLength 才生效，这个倍数只是兜底限位，不参与手感。
 */
const SPRING_RANGE = 4;

export interface RigidSubsystem {
    readonly api: RigidApi;
    /** 由模块在固定步长里调用（和 broadphase 同步共用一次 Step） */
    step(dtMs: number): void;
    /** 供 broadphase 的 contact 回调把 b2Body 映射回显式刚体句柄 */
    idOf(body: b2Body): BodyId | null;
}

function polygonArea(verts: readonly { x: number; y: number }[]): number {
    let area = 0;
    for (let i = 0; i < verts.length; i += 1) {
        const a = verts[i]!;
        const b = verts[(i + 1) % verts.length]!;
        area += a.x * b.y - b.x * a.y;
    }
    return area * 0.5;
}

export function createRigidSubsystem(
    world: b2World,
    options: RigidOptions,
    stepConfig: { velocityIterations: number; positionIterations: number },
): RigidSubsystem {
    const ppm = options.pixelsPerMeter;

    const px = (x: number, y: number): { x: number; y: number } => ({ x: x / ppm, y: -y / ppm });
    const unPx = (x: number, y: number): { x: number; y: number } => ({ x: x * ppm, y: -y * ppm });
    const ang = (a: number): number => -a;
    const unAng = (a: number): number => -a;

    const bodies = new Map<BodyId, b2Body>();
    const handles = new Map<b2Body, BodyId>();
    type JointEntry =
        | { kind: 'distance'; joint: b2DistanceJoint; a: b2Body; b: b2Body }
        | { kind: 'revolute'; joint: b2RevoluteJoint; a: b2Body; b: b2Body };
    const joints = new Map<JointId, JointEntry>();
    const contacts = new Set<(event: ContactEvent) => void>();
    let nextBody: BodyId = 1;
    let nextJoint: JointId = 1;

    const gravityPx = { x: 0, y: 0 };

    /**
     * 一块夹具：形状 + 局部偏移/旋转。
     * b2 的 box/circle 自带中心与角度参数（SetAsBox 的 center/angle、b2CircleShape 的 m_p），
     * 多边形则先把顶点按偏移与旋转变换过去 —— 复合刚体（齿轮）靠这个拼出来。
     */
    const buildShape = (
        def: ShapeDef,
        at?: { x?: number; y?: number; angle?: number },
    ): b2CircleShape | b2PolygonShape | null => {
        const ox = (at?.x ?? 0) / ppm;
        const oy = -(at?.y ?? 0) / ppm;
        const oa = ang(at?.angle ?? 0);
        if (def.type === 'circle') {
            const shape = new b2CircleShape(Math.max(1e-3, def.r / ppm));
            shape.m_p.Set(ox, oy);
            return shape;
        }
        if (def.type === 'box') {
            const shape = new b2PolygonShape();
            shape.SetAsBox(
                Math.max(1e-3, def.hw / ppm),
                Math.max(1e-3, def.hh / ppm),
                { x: ox, y: oy },
                oa,
            );
            return shape;
        }
        const cos = Math.cos(oa);
        const sin = Math.sin(oa);
        const verts = def.points.map(([x, y]) => {
            const vx = x / ppm;
            const vy = -y / ppm;
            return { x: ox + vx * cos - vy * sin, y: oy + vx * sin + vy * cos };
        });
        // y 翻转会把绕向镜像过来，b2 只接受逆时针
        if (polygonArea(verts) < 0) verts.reverse();
        const shape = new b2PolygonShape();
        const ok = shape.Set(verts);
        return ok && shape.m_count >= 3 ? shape : null;
    };

    const requireBody = (id: BodyId): b2Body => {
        const body = bodies.get(id);
        if (!body) throw new Error(`rigid: 刚体 ${id} 不存在`);
        return body;
    };

    /**
     * 频率 + 阻尼比 → b2 的 stiffness/damping；0 表示硬约束。
     *
     * 等效质量必须是 Box2D 求解器用的那一个 `1 / (1/mA + 1/mB)`（两端点都锚在质心，
     * 没有转动项）。早先用 `min(mA, mB)` 近似，在两端质量不同的关节上偏差明显：
     * 两个等质量节点会偏硬 2 倍 —— 软体的「软」全靠这个系数，不能近似。
     */
    const springOf = (
        a: b2Body,
        b: b2Body,
        frequencyHz?: number,
        dampingRatio = 0,
    ): { stiffness: number; damping: number } => {
        if (!frequencyHz || frequencyHz <= 0) return { stiffness: 0, damping: 0 };
        const invA = a.GetMass() > 0 ? 1 / a.GetMass() : 0;
        const invB = b.GetMass() > 0 ? 1 / b.GetMass() : 0;
        const m = invA + invB > 0 ? 1 / (invA + invB) : 1;
        const k = m * (2 * Math.PI * frequencyHz) ** 2;
        const c = 2 * dampingRatio * Math.sqrt(k * m);
        return { stiffness: k, damping: c };
    };

    const emit = (phase: 'begin' | 'end', contact: b2Contact): void => {
        const fixtureA = contact.GetFixtureA();
        const fixtureB = contact.GetFixtureB();
        const bodyA = fixtureA.GetBody();
        const bodyB = fixtureB.GetBody();

        const manifold = new b2WorldManifold();
        contact.GetWorldManifold(manifold);
        const n = manifold.normal;
        const point = manifold.points[0] ?? { x: 0, y: 0 };
        const separation = (manifold.separations[0] ?? 0) * ppm;

        const event: ContactEvent = {
            phase,
            a: handles.get(bodyA) ?? null,
            b: handles.get(bodyB) ?? null,
            normal: { x: n.x, y: -n.y },
            point: unPx(point.x, point.y),
            separation,
        };
        for (const cb of contacts) cb(event);
    };

    const listener = new b2ContactListener();
    listener.BeginContact = (contact: b2Contact): void => emit('begin', contact);
    listener.EndContact = (contact: b2Contact): void => emit('end', contact);
    world.SetContactListener(listener);

    const api: RigidApi = {
        setGravity(gx: number, gy: number): void {
            gravityPx.x = gx;
            gravityPx.y = gy;
            world.SetGravity({ x: gx / ppm, y: -gy / ppm });
        },
        getGravity(): { x: number; y: number } {
            return { ...gravityPx };
        },

        create(def: BodyDef): BodyId {
            const type =
                def.kind === 'static'
                    ? b2BodyType.b2_staticBody
                    : def.kind === 'kinematic'
                      ? b2BodyType.b2_kinematicBody
                      : b2BodyType.b2_dynamicBody;

            const position = px(def.x, def.y);
            const body = world.CreateBody({
                type,
                position,
                angle: ang(def.angle ?? 0),
                linearDamping: def.linearDamping ?? 0,
                angularDamping: def.angularDamping ?? 0,
                fixedRotation: def.fixedRotation ?? false,
                bullet: def.bullet ?? false,
            });

            const filter = def.filter
                ? {
                      categoryBits: def.filter.category ?? 0x0001,
                      maskBits: def.filter.mask ?? 0xffff,
                      groupIndex: def.filter.group ?? 0,
                  }
                : undefined;
            const density = def.density ?? (def.kind === 'static' ? 0 : 1);
            const parts = Array.isArray(def.shape) ? (def.shape as readonly ShapePart[]) : null;
            const fixtures = parts
                ? parts.map((part) => buildShape(part.shape, part))
                : [buildShape(def.shape as ShapeDef)];
            for (const shape of fixtures) {
                if (!shape) continue;
                body.CreateFixture({
                    shape,
                    density,
                    friction: def.friction ?? 0.2,
                    restitution: def.restitution ?? 0,
                    filter,
                });
            }

            const id = nextBody++;
            bodies.set(id, body);
            handles.set(body, id);
            return id;
        },

        destroy(id: BodyId): void {
            const body = bodies.get(id);
            if (!body) return;
            // b2 销毁刚体时会连带销毁挂在它上面的关节，这里同步清掉句柄，避免后续读到野对象
            for (const [jointId, entry] of joints) {
                if (entry.a === body || entry.b === body) joints.delete(jointId);
            }
            bodies.delete(id);
            handles.delete(body);
            world.DestroyBody(body);
        },

        has(id: BodyId): boolean {
            return bodies.has(id);
        },

        forEach(cb: (id: BodyId) => void): void {
            for (const id of bodies.keys()) cb(id);
        },

        position(id: BodyId): { x: number; y: number } {
            const p = requireBody(id).GetPosition();
            return unPx(p.x, p.y);
        },

        angle(id: BodyId): number {
            return unAng(requireBody(id).GetAngle());
        },

        setTransform(id: BodyId, x: number, y: number, angle?: number): void {
            const body = requireBody(id);
            const p = px(x, y);
            body.SetTransformXY(p.x, p.y, ang(angle ?? unAng(body.GetAngle())));
        },

        velocity(id: BodyId): { x: number; y: number; angular: number } {
            const body = requireBody(id);
            const v = body.GetLinearVelocity();
            return { x: v.x * ppm, y: -v.y * ppm, angular: unAng(body.GetAngularVelocity()) };
        },

        setVelocity(id: BodyId, vx: number, vy: number, angular?: number): void {
            const body = requireBody(id);
            body.SetLinearVelocity({ x: vx / ppm, y: -vy / ppm });
            if (angular !== undefined) body.SetAngularVelocity(ang(angular));
        },

        mass(id: BodyId): number {
            return requireBody(id).GetMass();
        },

        applyImpulse(id: BodyId, ix: number, iy: number): void {
            // J 的语义是「px·kg/s」：Δv = J/m 直接是 px/s，所以换算到米时除以 ppm
            requireBody(id).ApplyLinearImpulseToCenter({ x: ix / ppm, y: -iy / ppm }, true);
        },

        applyAngularImpulse(id: BodyId, j: number): void {
            requireBody(id).ApplyAngularImpulse(ang(j), true);
        },

        createDistanceJoint(aId: BodyId, bId: BodyId, opts?: DistanceJointOptions): JointId {
            const a = requireBody(aId);
            const b = requireBody(bId);
            const def = new b2DistanceJointDef();
            def.bodyA = a;
            def.bodyB = b;
            def.collideConnected = false;

            const ca = a.GetWorldCenter();
            const cb = b.GetWorldCenter();
            const anchorA = opts?.anchorA ? px(opts.anchorA.x, opts.anchorA.y) : { x: ca.x, y: ca.y };
            const anchorB = opts?.anchorB ? px(opts.anchorB.x, opts.anchorB.y) : { x: cb.x, y: cb.y };
            def.Initialize(a, b, anchorA, anchorB);

            const defaultRest = Math.hypot(anchorA.x - anchorB.x, anchorA.y - anchorB.y) * ppm;
            def.length = Math.max(0, (opts?.rest ?? defaultRest) / ppm);
            const spring = springOf(a, b, opts?.frequencyHz, opts?.dampingRatio);
            if (spring.stiffness > 0) {
                def.stiffness = spring.stiffness;
                def.damping = spring.damping;
                // box2d 只在 minLength < maxLength 时才走软约束分支，而 Initialize 会把两者
                // 都设成 rest（等于硬杆）。这里放开区间，让弹簧真的在起作用；
                // 区间本身留着兜底，防止节点被扯到几百像素外。
                def.minLength = 0;
                def.maxLength = def.length * SPRING_RANGE;
            }

            const joint = world.CreateJoint(def);
            const id = nextJoint++;
            joints.set(id, { kind: 'distance', joint, a, b });
            return id;
        },

        createRevoluteJoint(aId: BodyId, bId: BodyId, opts?: RevoluteJointOptions): JointId {
            const a = requireBody(aId);
            const b = requireBody(bId);
            const def = new b2RevoluteJointDef();
            def.bodyA = a;
            def.bodyB = b;
            def.collideConnected = false;

            // 世界锚点：省略就钉在 b 的质心上（=原地打转的跷跷板）
            const cb = b.GetWorldCenter();
            const anchor = opts?.anchor ? px(opts.anchor.x, opts.anchor.y) : { x: cb.x, y: cb.y };
            def.Initialize(a, b, anchor);

            if (opts?.lowerAngle !== undefined && opts?.upperAngle !== undefined) {
                def.enableLimit = true;
                // 我们的角度是屏幕约定（y 向下），box2d 是 y 向上：取反后上下限要对调
                def.lowerAngle = ang(opts.upperAngle);
                def.upperAngle = ang(opts.lowerAngle);
            }
            if (opts?.maxMotorTorque !== undefined) {
                def.enableMotor = true;
                def.motorSpeed = ang(opts.motorSpeed ?? 0);
                def.maxMotorTorque = opts.maxMotorTorque;
            }

            const joint = world.CreateJoint(def) as b2RevoluteJoint;
            const id = nextJoint++;
            joints.set(id, { kind: 'revolute', joint, a, b });
            return id;
        },

        destroyJoint(id: JointId): void {
            const entry = joints.get(id);
            if (!entry) return;
            joints.delete(id);
            world.DestroyJoint(entry.joint);
        },

        setJointRest(id: JointId, rest: number): void {
            const entry = joints.get(id);
            if (!entry || entry.kind !== 'distance') return;
            entry.joint.SetLength(Math.max(0, rest / ppm));
        },

        setJointFrequency(id: JointId, frequencyHz: number, dampingRatio = 0): void {
            const entry = joints.get(id);
            if (!entry || entry.kind !== 'distance') return;
            const spring = springOf(entry.a, entry.b, frequencyHz, dampingRatio);
            entry.joint.SetStiffness(spring.stiffness);
            entry.joint.SetDamping(spring.damping);
            const len = entry.joint.GetLength();
            if (spring.stiffness > 0) {
                entry.joint.SetMaxLength(Math.max(len * SPRING_RANGE, len));
                entry.joint.SetMinLength(0);
            }
            else {
                // 频率归零 = 回到硬杆，区间也收回成一点
                entry.joint.SetMinLength(len);
                entry.joint.SetMaxLength(len);
            }
        },

        setJointLimits(id: JointId, lowerAngle: number, upperAngle: number): void {
            const entry = joints.get(id);
            if (!entry || entry.kind !== 'revolute') return;
            entry.joint.SetLimits(ang(upperAngle), ang(lowerAngle));
        },

        setJointMotor(id: JointId, motorSpeed: number, maxMotorTorque: number): void {
            const entry = joints.get(id);
            if (!entry || entry.kind !== 'revolute') return;
            entry.joint.EnableMotor(maxMotorTorque > 0);
            entry.joint.SetMotorSpeed(ang(motorSpeed));
            entry.joint.SetMaxMotorTorque(maxMotorTorque);
        },

        onContact(cb: (event: ContactEvent) => void): Unsubscribe {
            contacts.add(cb);
            return () => {
                contacts.delete(cb);
            };
        },
    };

    return {
        api,
        step(dtMs: number): void {
            if (!(dtMs > 0)) return;
            world.Step(dtMs / 1000, stepConfig);
        },
        idOf(body: b2Body): BodyId | null {
            return handles.get(body) ?? null;
        },
    };
}

/** 关节默认长度：两体质心当前距离（px） */
function optsAnchorX(
    _opts: DistanceJointOptions | undefined,
    _key: 'a',
    _c: { x: number; y: number },
    _ppm: number,
): number {
    return 0;
}

function optsAnchorY(
    _opts: DistanceJointOptions | undefined,
    _key: 'a',
    _c: { x: number; y: number },
    _ppm: number,
): number {
    return 0;
}
