import type { EntityId, Module, PhysicsApi, PhysicsBody } from '@loongbones-engine/contracts';
import { BODY } from '@loongbones-engine/contracts';
import {
    b2AABB,
    b2BodyType,
    b2CircleShape,
    b2PolygonShape,
    b2World,
    type b2Body,
} from '@box2d/core';

export { BODY, type PhysicsBody } from '@loongbones-engine/contracts';

export interface Box2dPhysicsOptions {
    /**
     * 像素 → 米 的换算。Box2D 的舒适区是 0.1–10 米，默认 1/64：
     * 玩家半径 13px ≈ 0.2m、整屏 480×720 ≈ 7.5×11m。
     */
    pixelsPerMeter?: number;
    /** 求解迭代。纯 broadphase 用法可以给 0，需要刚体动力学时再调高 */
    velocityIterations?: number;
    positionIterations?: number;
}

interface Entry {
    body: b2Body;
    shapeKey: string;
}

const shapeKeyOf = (def: PhysicsBody): string =>
    def.hw !== undefined && def.hh !== undefined
        ? `box:${def.hw}x${def.hh}`
        : `circle:${def.r}`;

/**
 * Box2D 版物理模块：与 physics-aabb 提供同一个 `physics` 能力，玩法代码不用改。
 *
 * 所有实体都建成 **kinematic + sensor** 的 body：
 * - kinematic 之间不产生碰撞对，world.Step 只用来同步 broadphase 的 proxy；
 * - 真正的穿透/触发语义仍由玩法自己判定（和 aabb 版一样，契约只承诺"候选集"）。
 *
 * 什么时候该换它：需要关节、刚体堆叠、射线命中的狭窄相位，或者实体数量到了网格
 * broadphase 的瓶颈。只是"谁在我附近"的话，aabb 版更轻。
 */
export function createBox2dPhysicsModule(
    options: Box2dPhysicsOptions = {},
): Module<'physics'> {
    const pixelsPerMeter = options.pixelsPerMeter ?? 64;
    const inv = 1 / pixelsPerMeter;
    const velocityIterations = options.velocityIterations ?? 3;
    const positionIterations = options.positionIterations ?? 1;

    const world = b2World.Create({ x: 0, y: 0 });
    const entries = new Map<EntityId, Entry>();
    const bodyToId = new Map<b2Body, EntityId>();
    let unsubscribe: (() => void) | null = null;

    const applyShape = (body: b2Body, def: PhysicsBody): void => {
        const shape =
            def.hw !== undefined && def.hh !== undefined
                ? new b2PolygonShape().SetAsBox(
                      Math.max(1, def.hw) * inv,
                      Math.max(1, def.hh) * inv,
                  )
                : new b2CircleShape(Math.max(1, def.r) * inv);
        if (shape instanceof b2CircleShape) shape.m_p.Set(0, 0);
        // sensor：不做碰撞响应，只占 broadphase 的坑
        body.CreateFixture({ shape, isSensor: true });
    };

    const clearFixtures = (body: b2Body): void => {
        let fixture = body.GetFixtureList();
        while (fixture) {
            const next = fixture.GetNext();
            body.DestroyFixture(fixture);
            fixture = next;
        }
    };

    return {
        id: 'physics-box2d',
        provides: ['physics'],
        setup(host) {
            const sync = (dtMs: number): void => {
                const seen = new Set<EntityId>();

                for (const id of host.world.query()) {
                    const def = host.world.get<PhysicsBody>(id, BODY);
                    if (!def) continue;
                    seen.add(id);

                    const mx = def.x * inv;
                    const my = def.y * inv;
                    const key = shapeKeyOf(def);

                    let entry = entries.get(id);
                    if (!entry) {
                        const body = world.CreateBody({
                            type: b2BodyType.b2_kinematicBody,
                            position: { x: mx, y: my },
                        });
                        applyShape(body, def);
                        entry = { body, shapeKey: key };
                        entries.set(id, entry);
                        bodyToId.set(body, id);
                    }
                    else {
                        entry.body.SetTransformXY(mx, my, 0);
                        if (entry.shapeKey !== key) {
                            clearFixtures(entry.body);
                            applyShape(entry.body, def);
                            entry.shapeKey = key;
                        }
                    }
                }

                for (const [id, entry] of entries) {
                    if (seen.has(id)) continue;
                    bodyToId.delete(entry.body);
                    world.DestroyBody(entry.body);
                    entries.delete(id);
                }

                // Step 让 broadphase 的 proxy 跟上这一帧的位置。
                // 全部是 kinematic，不产生碰撞对；迭代给 0 也不会算错位置。
                if (dtMs > 0) {
                    world.Step(dtMs / 1000, {
                        velocityIterations,
                        positionIterations,
                    });
                }
            };

            const collect = (
                minX: number,
                minY: number,
                maxX: number,
                maxY: number,
                tag?: string,
            ): EntityId[] => {
                const aabb = new b2AABB();
                aabb.lowerBound.Set(minX * inv, minY * inv);
                aabb.upperBound.Set(maxX * inv, maxY * inv);

                const out: EntityId[] = [];
                world.QueryAABB(aabb, (fixture) => {
                    const id = bodyToId.get(fixture.GetBody());
                    if (id !== undefined && (!tag || host.world.hasTag(id, tag))) out.push(id);
                    return true;
                });
                return out;
            };

            sync(0);
            unsubscribe = host.onStep(sync);

            const api: PhysicsApi = {
                // 位置由玩法写，世界在 onStep 里推进；插件不应该自己调
                step: () => undefined,
                queryCircle: (x, y, radius, filter) =>
                    collect(x - radius, y - radius, x + radius, y + radius, filter?.tag),
                queryBox: (x, y, w, h, filter) =>
                    collect(x, y, x + w, y + h, filter?.tag),
                raycast: (x0, y0, x1, y1) => {
                    let bestId: EntityId | undefined;
                    let bestT = Number.POSITIVE_INFINITY;
                    world.RayCast(
                        { x: x0 * inv, y: y0 * inv },
                        { x: x1 * inv, y: y1 * inv },
                        (fixture, _point, _normal, fraction) => {
                            const id = bodyToId.get(fixture.GetBody());
                            if (id !== undefined && fraction < bestT) {
                                bestId = id;
                                bestT = fraction;
                            }
                            return 1;
                        },
                    );
                    return bestId === undefined ? null : { id: bestId, t: bestT };
                },
            };

            host.provide('physics', api);
        },
        dispose() {
            unsubscribe?.();
            unsubscribe = null;
            for (const [id, entry] of entries) {
                bodyToId.delete(entry.body);
                world.DestroyBody(entry.body);
                entries.delete(id);
            }
        },
    };
}
