/**
 * 类型注册表：用于打破 GObject ↔ GComponent/GGroup/GRoot/Gear 之间的 ESM 循环依赖。
 *
 * 背景：FairyGUI 的类关系是强双向的（GObject 里有 `instanceof GGroup` 这类判定，
 * 而 GGroup 又 extends GObject）。在 TS namespace 里这不是问题，但在 ES Module 里
 * 会形成硬循环：GGroup 模块顶层执行 `class GGroup extends GObject` 时，
 * GObject 模块可能尚未求值完成，绑定处于 TDZ，直接抛 ReferenceError。
 *
 * 解法：GObject 只用 `import type` 引用下游类（编译后被擦除，不产生运行时依赖），
 * 运行时通过本注册表拿到构造函数再 `instanceof`。每个子类在自己的模块里登记一次。
 *
 * 附带收益：跨包/多副本场景（同时加载两份 @loongbones-engine/ui-fairygui）时，
 * `instanceof` 会因构造函数不同而失效，类型标记不会。
 */

type AnyCtor = new (...args: any[]) => any;

const registry = new Map<string, AnyCtor>();

/** 在子类模块中登记自己，供上游用 isKindOf 判定。 */
export function registerKind(name: string, ctor: AnyCtor): void {
    registry.set(name, ctor);
}

/** 取构造函数；未登记则抛错（通常意味着该模块没被 import，属于编程错误）。 */
export function getKind<T = AnyCtor>(name: string): T {
    const ctor = registry.get(name);
    if (!ctor)
        throw new Error(`[fairy-gui] kind "${name}" is not registered. Import its module before using it.`);
    return ctor as unknown as T;
}

/** 取构造函数；未登记返回 null。适合"该模块可能未加载"的可选路径。 */
export function tryGetKind<T = AnyCtor>(name: string): T | null {
    return (registry.get(name) as T | undefined) ?? null;
}

/** 等价于 `obj instanceof 已登记的 Xxx`，在 Xxx 未加载时安全返回 false。 */
export function isKindOf(obj: unknown, name: string): boolean {
    const ctor = registry.get(name);
    return !!ctor && obj instanceof ctor;
}
