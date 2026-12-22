import type { AssetApi, InputApi } from '@loongbones-engine/contracts';

/** 没装 assets 模块时的空实现：不报错，只是拿不到资源 */
export function createAssetStub(): AssetApi {
    return {
        async loadBundle(): Promise<void> {
            /* 空实现：装配层不假设资源一定存在 */
        },
        get<T = unknown>(_key: string): T | undefined {
            return undefined;
        },
        release(): void {
            /* noop */
        },
    };
}

export function createInputStub(): InputApi {
    return {
        isDown: () => false,
        justPressed: () => false,
        justReleased: () => false,
        axis: () => ({ x: 0, y: 0 }),
        pointer: { x: 0, y: 0, down: false },
        onPointer: () => () => {
            /* noop：没装 input 时手势流永远不发事件 */
        },
        update: () => {
            /* noop */
        },
    };
}
