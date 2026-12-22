import { Container } from 'pixi.js';
import type { Module, UiApi, UiLayerRef } from '@loongbones-engine/contracts';
import { GRoot } from './GRoot.js';
import { GComponent } from './GComponent.js';
import { UIPackage } from './UIPackage.js';
import { buildUi } from './json/builder.js';
import type { UiPackageSpec } from './json/types.js';

export interface FairyGuiModuleOptions {
    /** 设计分辨率，GRoot 的虚拟屏幕尺寸 */
    width: number;
    height: number;
}

/**
 * 把 FairyGUI 接到引擎的能力表上。
 *
 * 适配层本身没有变成某一个模块的一部分：这里只是薄薄一层包装，
 * 把 GRoot 挂到 renderer 的设计坐标系根节点，并暴露 createObject / layer / toUiSpace。
 * ui 包不认识 pixi 之外的东西，也不认识玩法。
 */
export function createFairyGuiModule(options: FairyGuiModuleOptions): Module<'ui'> {
    const layers = new Map<string, GComponent>();
    let groot: GRoot | null = null;

    return {
        id: 'ui-fairygui',
        provides: ['ui'],
        requires: ['render'],
        setup(host) {
            const render = host.get('render');
            if (!render) throw new Error('ui-fairygui 需要 render 能力，请先装配渲染器模块');

            // 静态 inst 只留给第一个 Game；第二个 Game 另起一个独立 root，
            // 否则两个 canvas 的 UI 会挤到同一个 root 上
            const existing = GRoot.inst;
            const root = existing.attached ? new GRoot() : existing;
            groot = root;
            // UI 要待在相机之外：优先挂覆盖层（world 之后、不受平移影响），
            // 老渲染器没有 overlay 时才退回 stage（相机静止的游戏对外表现一致）
            root.attach({
                stage: (render.overlay ?? render.stage) as Container,
                screen: { width: options.width, height: options.height },
            });

            const layerOf = (name: UiLayerRef['name']): UiLayerRef => {
                let layer = layers.get(name);
                if (!layer) {
                    layer = new GComponent();
                    layer.setSize(options.width, options.height);
                    root.addChild(layer);
                    layers.set(name, layer);
                }
                return { name, native: layer };
            };

            const api: UiApi = {
                root,
                createObject<T = unknown>(url: string): T {
                    return (UIPackage.createObjectFromURL(url) ?? null) as T;
                },
                layer: layerOf,
                // 设计坐标系已经和 UI 坐标系一致（GRoot 直接挂在 design root 下）
                toUiSpace: (x: number, y: number) => ({ x, y }),
                /**
                 * 设计坐标点上是否有 UI：从渲染器命中的最上层节点往上走，看看是不是
                 * GRoot 的后代。不依赖 pixi 的交互系统把事件派给谁——游戏自己的指针
                 * 输入走 DOM，两套系统互不知情，没有这个判断点按钮就会连带拖动家具。
                 */
                hitTest(x: number, y: number): boolean {
                    const node = render.hitTest?.(x, y) as { parent?: unknown } | null | undefined;
                    let cur = node ?? null;
                    while (cur) {
                        if (cur === root.displayObject) return true;
                        cur = (cur.parent ?? null) as { parent?: unknown } | null;
                    }
                    return false;
                },
                async createFromJson(spec: unknown): Promise<Record<string, unknown>> {
                    let data: UiPackageSpec;
                    if (typeof spec === 'string') {
                        const response = await fetch(spec);
                        if (!response.ok) throw new Error(`${spec}: HTTP ${response.status}`);
                        data = (await response.json()) as UiPackageSpec;
                    } else {
                        data = spec as UiPackageSpec;
                    }
                    const built = buildUi(data);
                    return { ...built.components };
                },
            };

            host.provide('ui', api);
        },
        dispose() {
            // root 销毁时会连带 dispose 所有子对象（含各 layer），这里只清表
            layers.clear();
            groot?.release();
            groot = null;
        },
    };
}
