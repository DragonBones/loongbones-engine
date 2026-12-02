import type { SceneApi, SceneLike } from '@loongbones-engine/contracts';

/** 场景基类。子类按需覆盖 enter/exit/update，不必三个都写。 */
export class Scene implements SceneLike {
    constructor(readonly name: string) {}

    enter(): void {}

    exit(): void {}

    update(_dtMs: number): void {}
}

/**
 * 栈式场景：只有栈顶 tick。
 *
 * 语义刻意简单——push 不暂停也不退出下层，pop 才调下层 exit。
 * 所以"弹窗压在游戏上"这类需求，正确做法是 push 一个只有 UI 的场景，
 * 下层因为不 tick 自然静止，不需要额外的 pauseLower 开关。
 */
export class SceneStack implements SceneApi {
    private readonly stack: SceneLike[] = [];

    get current(): SceneLike | null {
        return this.stack.length > 0 ? this.stack[this.stack.length - 1]! : null;
    }

    get depth(): number {
        return this.stack.length;
    }

    push(scene: SceneLike): void {
        this.stack.push(scene);
        scene.enter?.();
    }

    pop(): void {
        const top = this.stack.pop();
        top?.exit?.();
    }

    replace(scene: SceneLike): void {
        const top = this.stack.pop();
        top?.exit?.();
        this.stack.push(scene);
        scene.enter?.();
    }

    /** 由 Engine 每逻辑步调用，只到栈顶 */
    update(dtMs: number): void {
        this.current?.update(dtMs);
    }

    clear(): void {
        while (this.stack.length > 0) this.stack.pop()?.exit?.();
    }
}
