import { PixiFactory } from 'dragonbones-pixijs';
import type { AnimApi, Module, Unsubscribe } from '@loongbones-engine/contracts';
import { DragonBonesAnimHandle } from './handle.js';

export interface DragonBonesModuleOptions {
    /** 单步推进上限（毫秒）。掉帧后一次补太多会让动画跳帧，默认 100ms */
    maxStepMs?: number;
}

/**
 * 龙骨动画模块：提供 `anim` 能力。
 *
 * 时钟跟随逻辑步（`host.onStep`），不是渲染帧——这样动画速度不受帧率影响，
 * 与物理、玩法系统保持同一时间基准。
 *
 * 注意：dragonbones 运行时的 DragonBones 实例是进程级单例，所以同一个页面里
 * 只应该有一个 Game 装这个模块；加载两个会让动画被两个时钟一起推进。
 */
export function createDragonBonesModule(
    options: DragonBonesModuleOptions = {},
): Module<'anim'> {
    const maxStepMs = options.maxStepMs ?? 100;
    const handles = new Set<DragonBonesAnimHandle>();
    let factory: PixiFactory | null = null;
    let unsubscribeStep: Unsubscribe | null = null;

    return {
        id: 'anim-dragonbones',
        provides: ['anim'],
        setup(host) {
            // useSharedTicker=false：不挂 pixi 的共享 ticker，动画只由逻辑步推进
            const instance = new PixiFactory(null, false);
            factory = instance;
            unsubscribeStep = host.onStep((dtMs) => {
                instance.clock.advanceTime(Math.min(dtMs, maxStepMs) / 1000);
            });

            const api: AnimApi = {
                create(url, createOptions) {
                    const handle = new DragonBonesAnimHandle(instance, url, createOptions);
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
            factory?.clear();
            factory = null;
        },
    };
}
