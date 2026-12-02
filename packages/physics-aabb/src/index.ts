import type { EntityId, Module, PhysicsApi, PhysicsBody } from '@loongbones-engine/contracts';
import { BODY } from '@loongbones-engine/contracts';
import { SpatialHash, circleHit } from './spatial.js';

export { SpatialHash, circleHit } from './spatial.js';
export { BODY, type PhysicsBody } from '@loongbones-engine/contracts';

export interface AabbPhysicsOptions {
    /** 网格边长，默认按最大半径自适应：64 */
    cellSize?: number;
}

/**
 * 物理模块（broadphase）。
 *
 * 它不推进任何东西：每逻辑步把世界里的 body 组件重新灌进网格，成本 O(实体数)；
 * 对几百个实体来说重建比增量维护更简单，也不会因为漏更新而留下幽灵。
 *
 * 实体坐标由玩法自己改，物理只管"谁跟谁可能在附近"。
 */
export function createAabbPhysicsModule(options: AabbPhysicsOptions = {}): Module<'physics'> {
    const cellSize = options.cellSize ?? 64;
    const grid = new SpatialHash(cellSize);
    let unsubscribe: (() => void) | null = null;

    return {
        id: 'physics-aabb',
        provides: ['physics'],
        setup(host) {
            const build = (): void => {
                grid.clear();
                for (const id of host.world.query()) {
                    const body = host.world.get<PhysicsBody>(id, BODY);
                    if (body) grid.insert(id, body.x, body.y, Math.max(body.r, body.hw ?? 0, body.hh ?? 1));
                }
            };

            build();
            unsubscribe = host.onStep(build);

            const tagFilter = (ids: EntityId[], tag?: string): EntityId[] => {
                if (!tag) return ids;
                return ids.filter((id) => host.world.hasTag(id, tag));
            };

            const api: PhysicsApi = {
                // 网格在 onStep 里已经重建过，这里留空：插件不应该自己推进物理
                step: () => undefined,
                queryCircle: (x, y, radius, filter) =>
                    tagFilter(grid.queryCircle(x, y, radius), filter?.tag),
                queryBox: (x, y, w, h, filter) =>
                    tagFilter(grid.queryBox(x, y, w, h), filter?.tag),
            };

            host.provide('physics', api);
        },
        dispose() {
            unsubscribe?.();
            unsubscribe = null;
            grid.clear();
        },
    };
}
