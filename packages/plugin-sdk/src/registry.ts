import type {
    CapabilityKey,
    CapabilityMap,
    EngineHost,
    Module,
    ModuleHost,
} from '@loongbones-engine/contracts';

/** 能力 → 建议安装的包，写进报错信息里，让人不用翻文档 */
export const CAPABILITY_HINTS: Record<CapabilityKey, string> = {
    render: '@loongbones-engine/renderer-pixi',
    physics: '@loongbones-engine/physics-aabb 或 @loongbones-engine/physics-box2d',
    rigid: '@loongbones-engine/physics-box2d（真动力学：关节/接触/重力方向）',
    ui: '@loongbones-engine/ui-fairygui',
    anim: '@loongbones-engine/anim-dragonbones',
    audio: '@loongbones-engine/audio',
    storage: '@loongbones-engine/storage',
};

/**
 * 按能力依赖做拓扑排序。
 *
 * 依赖用能力键表达而不是模块 id：模块 A 说"我要 ui"，谁来提供由装配现场决定，
 * 这样 aabb / box2d 二选一时插件代码完全不用改。
 */
export function planModules(
    modules: readonly Module[],
    available: readonly CapabilityKey[] = [],
): Module[] {
    const provider = new Map<CapabilityKey, Module>();
    // 渲染器这类"装配前就已存在"的能力不在 modules 里，但模块可以依赖它
    const preset = new Set<CapabilityKey>(available);
    for (const mod of modules) {
        for (const capability of mod.provides) {
            const existing = provider.get(capability);
            if (existing && existing !== mod) {
                throw new Error(
                    `能力冲突：${existing.id} 与 ${mod.id} 都提供 "${capability}"，一个游戏只能选一个。` +
                    `请从 modules 数组里去掉其中一个。`,
                );
            }
            provider.set(capability, mod);
        }
    }

    const visited = new Set<Module>();
    const visiting = new Set<Module>();
    const ordered: Module[] = [];

    const visit = (mod: Module, trail: string[]): void => {
        if (visited.has(mod)) return;
        if (visiting.has(mod)) {
            throw new Error(`模块循环依赖：${[...trail, mod.id].join(' → ')}`);
        }
        visiting.add(mod);
        for (const capability of mod.requires ?? []) {
            const dependency = provider.get(capability);
            if (!dependency) {
                if (preset.has(capability)) continue;
                throw new Error(
                    `模块 ${mod.id} 需要能力 "${capability}"，但没有任何已装配模块提供它。` +
                    `请安装 ${CAPABILITY_HINTS[capability]} 并加入 modules。`,
                );
            }
            if (dependency !== mod) visit(dependency, [...trail, mod.id]);
        }
        visiting.delete(mod);
        visited.add(mod);
        ordered.push(mod);
    };

    for (const mod of modules) visit(mod, []);
    return ordered;
}

export interface AssembleResult {
    caps: Partial<CapabilityMap>;
    /** 逆序 dispose 已装配成功的模块 */
    dispose(): void;
}

/**
 * 逐个 setup 模块，把 provide 的能力收进 caps。
 *
 * 任何一步抛错都会回滚：已经 setup 的模块按逆序 dispose，引擎不会停在半装配状态。
 */
export async function assembleModules(
    engine: EngineHost,
    modules: readonly Module[],
    initialCaps: Partial<CapabilityMap> = {},
): Promise<AssembleResult> {
    const ordered = planModules(modules, Object.keys(initialCaps) as CapabilityKey[]);
    const caps: Partial<CapabilityMap> = { ...initialCaps };
    const started: Module[] = [];

    let current: Module | null = null;

    const host: ModuleHost = {
        clock: engine.clock,
        events: engine.events,
        world: engine.world,
        log: engine.log,
        rng: engine.rng,
        onStep(hook) {
            return engine.onStep(hook);
        },
        onPreStep(hook) {
            return engine.onPreStep(hook);
        },
        get<K extends CapabilityKey>(key: K): CapabilityMap[K] | undefined {
            return caps[key];
        },
        provide<K extends CapabilityKey>(key: K, impl: CapabilityMap[K]): void {
            if (!current) throw new Error(`provide("${key}") 只能在模块 setup 期间调用`);
            if (!current.provides.includes(key)) {
                throw new Error(`模块 ${current.id} 未声明提供 "${key}"，不能注册它`);
            }
            if (Object.prototype.hasOwnProperty.call(caps, key)) {
                throw new Error(`能力 "${key}" 已被注册，不能重复覆盖`);
            }
            (caps as Record<string, unknown>)[key] = impl;
        },
    };

    try {
        for (const mod of ordered) {
            current = mod;
            await mod.setup(host);
            started.push(mod);
        }
    } catch (error) {
        current = null;
        for (let i = started.length - 1; i >= 0; i -= 1) {
            try {
                started[i]!.dispose?.();
            } catch {
                // 回滚阶段的异常不该淹没原始错误
            }
        }
        throw error;
    }

    current = null;

    return {
        caps,
        dispose(): void {
            for (let i = started.length - 1; i >= 0; i -= 1) started[i]!.dispose?.();
        },
    };
}
