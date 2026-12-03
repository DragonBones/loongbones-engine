import { PixiFactory } from 'dragonbones-pixijs';
import type { AnimApi, Module, Unsubscribe } from '@loongbones-engine/contracts';
import { DragonBonesAnimHandle } from './handle.js';
import { createSkeletonRegistry, type SkeletonRegistry } from './registry.js';

export interface DragonBonesModuleOptions {
    /** 单步推进上限（毫秒）。掉帧后一次补太多会让动画跳帧，默认 100ms */
    maxStepMs?: number;
}

/**
 * dragonbones-pixijs 把 `DragonBones` 实例（连同它内部的 WorldClock）缓存在
 * `PixiFactory` 的私有静态字段上：第一个 factory 创建后，后续 `new PixiFactory`
 * 都会复用同一个实例。同一个页面里两个 Game 各装一个模块时，两个 `onStep`
 * 会推进同一个时钟，动画速度直接翻倍。
 *
 * 这里在 setup 前把该字段清空，让每个模块拿到自己的实例和时钟。已经创建过的
 * factory 把实例存进了实例字段 `_dragonBones`，不受影响。
 */
function resetSharedRuntime(): void {
    (PixiFactory as unknown as { _dragonBonesInstance: unknown })._dragonBonesInstance = null;
}

/**
 * 龙骨动画模块：提供 `anim` 能力。
 *
 * 时钟跟随逻辑步（`host.onStep`），不是渲染帧——这样动画速度不受帧率影响，
 * 与物理、玩法系统保持同一时间基准。骨架数据按 URL 引用计数，最后一个实例
 * 销毁时才从 factory 上移除。
 */
export function createDragonBonesModule(
    options: DragonBonesModuleOptions = {},
): Module<'anim'> {
    const maxStepMs = options.maxStepMs ?? 100;
    const handles = new Set<DragonBonesAnimHandle>();
    let factory: PixiFactory | null = null;
    let registry: SkeletonRegistry | null = null;
    let unsubscribeStep: Unsubscribe | null = null;

    return {
        id: 'anim-dragonbones',
        provides: ['anim'],
        setup(host) {
            resetSharedRuntime();
            // useSharedTicker=false：不挂 pixi 的共享 ticker，动画只由逻辑步推进
            const instance = new PixiFactory(null, false);
            factory = instance;
            registry = createSkeletonRegistry({
                remove: (dataName) => {
                    // disposeData=false：数据对象交给 GC，避免和 Assets 缓存里的纹理互相销毁
                    instance.removeTextureAtlasData(dataName, false);
                    instance.removeDragonBonesData(dataName, false);
                },
            });
            unsubscribeStep = host.onStep((dtMs) => {
                instance.clock.advanceTime(Math.min(dtMs, maxStepMs) / 1000);
            });

            const skeletons = registry;
            const api: AnimApi = {
                create(url, createOptions) {
                    const handle = new DragonBonesAnimHandle(instance, skeletons, url, createOptions);
                    handles.add(handle);
                    return handle;
                },
                update(dtMs) {
                    instance.clock.advanceTime(dtMs / 1000);
                },
            };
            host.provide('anim', api);
        },
        dispose() {
            unsubscribeStep?.();
            unsubscribeStep = null;
            for (const handle of handles) handle.dispose();
            handles.clear();
            // 兜底：正常情况下每个 handle 已经释放过自己的引用
            registry?.clear();
            registry = null;
            factory?.clear(false);
            factory = null;
        },
    };
}
