import type { AxisState, InputApi } from '@loongbones-engine/contracts';
import type { VirtualInputSink } from './virtual-pad.js';

export { VirtualPad, stickAxis, type StickVector, type VirtualPadOptions, type VirtualInputSink } from './virtual-pad.js';

export interface AxisBinding {
    positive: string;
    negative: string;
}

const clampAxis = (value: number): number => (value < -1 ? -1 : value > 1 ? 1 : value);

export interface InputOptions {
    /**
     * action → KeyboardEvent.code 列表。
     * 用 code 而不是 key：不受大小写、中文输入法、键盘布局影响。
     */
    actions?: Record<string, readonly string[]>;
    /** 轴定义，例如 move: { x: { positive: 'right', negative: 'left' }, ... } */
    axes?: Record<string, { x?: AxisBinding; y?: AxisBinding }>;
    /** 事件目标，默认 window */
    target?: EventTarget;
    /** 客户端坐标 → 设计坐标，通常直接传 renderer.toDesignSpace */
    toDesign?: (clientX: number, clientY: number) => { x: number; y: number };
    /** 命中已绑定按键时阻止默认行为（方向键滚页面），默认 true */
    preventDefault?: boolean;
}

/**
 * 动作式输入：代码里永远不读 keyCode，只问 isDown('fire')。
 *
 * justPressed 的语义是"上一个逻辑步到本步之间发生了一次按下"——
 * 所以必须每逻辑步调用一次 update()，由 Engine.onStep 挂钩最稳。
 */
export class KeyboardInput implements InputApi, VirtualInputSink {
    readonly pointer = { x: 0, y: 0, down: false };

    private readonly actions: Record<string, readonly string[]>;
    private readonly axes: Record<string, { x?: AxisBinding; y?: AxisBinding }>;
    private readonly target: EventTarget;
    private readonly toDesign?: (x: number, y: number) => { x: number; y: number };
    private readonly preventDefault: boolean;

    private readonly codesDown = new Set<string>();
    private readonly pressedNow = new Set<string>();
    private readonly releasedNow = new Set<string>();
    private readonly pendingPressed = new Set<string>();
    private readonly pendingReleased = new Set<string>();
    /** 虚拟输入（摇杆/手柄）按住的动作与轴值 */
    private readonly virtualDown = new Set<string>();
    private readonly virtualAxes = new Map<string, { x: number; y: number }>();

    constructor(options: InputOptions = {}) {
        this.actions = options.actions ?? {};
        this.axes = options.axes ?? {};
        this.target = options.target ?? globalThis;
        this.toDesign = options.toDesign;
        this.preventDefault = options.preventDefault ?? true;

        this.target.addEventListener('keydown', this.onKeyDown as EventListener);
        this.target.addEventListener('keyup', this.onKeyUp as EventListener);
        this.target.addEventListener('pointermove', this.onPointerMove as EventListener);
        this.target.addEventListener('pointerdown', this.onPointerDown as EventListener);
        this.target.addEventListener('pointerup', this.onPointerUp as EventListener);
        this.target.addEventListener('blur', this.onBlur as EventListener);
    }

    isDown(action: string): boolean {
        if (this.virtualDown.has(action)) return true;
        const codes = this.actions[action];
        if (!codes) return false;
        for (const code of codes) if (this.codesDown.has(code)) return true;
        return false;
    }

    justPressed(action: string): boolean {
        return this.pressedNow.has(action);
    }

    justReleased(action: string): boolean {
        return this.releasedNow.has(action);
    }

    axis(action: string): AxisState {
        const def = this.axes[action];
        const virtual = this.virtualAxes.get(action);
        if (!def) return { x: clampAxis(virtual?.x ?? 0), y: clampAxis(virtual?.y ?? 0) };
        const keyX = this.resolve(def.x);
        const keyY = this.resolve(def.y);
        // 键盘和摇杆同时给值：键盘优先（桌面调试时不会被摇杆残留拖住）
        return {
            x: clampAxis(keyX !== 0 ? keyX : (virtual?.x ?? 0)),
            y: clampAxis(keyY !== 0 ? keyY : (virtual?.y ?? 0)),
        };
    }

    /**
     * 虚拟输入源（摇杆、手柄）写轴值。键盘同时有输入时以键盘为准。
     * 每帧都可调用，内部直接覆盖。
     */
    setVirtualAxis(action: string, x: number, y = 0): void {
        if (x === 0 && y === 0) this.virtualAxes.delete(action);
        else this.virtualAxes.set(action, { x, y });
    }

    /**
     * 虚拟输入源按住/松开一个动作。按下会走 `justPressed` 的同一套管线，
     * 所以模板里的 `justPressed('jump')` 对触摸按钮同样生效。
     */
    setVirtualAction(action: string, down: boolean): void {
        if (down) {
            if (!this.isDown(action)) this.pendingPressed.add(action);
            this.virtualDown.add(action);
            return;
        }
        const wasDown = this.virtualDown.delete(action);
        if (wasDown && !this.isDown(action)) this.pendingReleased.add(action);
    }

    /** 每逻辑步调用一次：消费累积的按下/松开事件 */
    update(): void {
        this.pressedNow.clear();
        this.releasedNow.clear();
        for (const action of this.pendingPressed) this.pressedNow.add(action);
        for (const action of this.pendingReleased) this.releasedNow.add(action);
        this.pendingPressed.clear();
        this.pendingReleased.clear();
    }

    destroy(): void {
        this.target.removeEventListener('keydown', this.onKeyDown as EventListener);
        this.target.removeEventListener('keyup', this.onKeyUp as EventListener);
        this.target.removeEventListener('pointermove', this.onPointerMove as EventListener);
        this.target.removeEventListener('pointerdown', this.onPointerDown as EventListener);
        this.target.removeEventListener('pointerup', this.onPointerUp as EventListener);
        this.target.removeEventListener('blur', this.onBlur as EventListener);
        this.codesDown.clear();
        this.pressedNow.clear();
        this.releasedNow.clear();
        this.pendingPressed.clear();
        this.pendingReleased.clear();
        this.virtualDown.clear();
        this.virtualAxes.clear();
    }

    // ------------------------------------------------------------------ 内部

    private actionsForCode(code: string): string[] {
        const result: string[] = [];
        for (const [action, codes] of Object.entries(this.actions)) {
            if (codes.includes(code)) result.push(action);
        }
        return result;
    }

    private resolve(binding: AxisBinding | undefined): number {
        if (!binding) return 0;
        const pos = this.isDown(binding.positive) ? 1 : 0;
        const neg = this.isDown(binding.negative) ? 1 : 0;
        return pos - neg;
    }

    private onKeyDown = (ev: KeyboardEvent): void => {
        const actions = this.actionsForCode(ev.code);
        if (actions.length === 0) return;
        if (this.preventDefault) ev.preventDefault();
        // 键盘自动重复：不重复计入 pressed
        if (this.codesDown.has(ev.code)) return;
        // 注意这里不能先 add 再判断：add 之后 isDown 立刻为 true，
        // 条件就永远不成立，justPressed 会整体失效。
        for (const action of actions) {
            // 同一 action 可能绑了多个键，任一键按下就算一次按下
            if (!this.isDown(action)) this.pendingPressed.add(action);
        }
        this.codesDown.add(ev.code);
    };

    private onKeyUp = (ev: KeyboardEvent): void => {
        const actions = this.actionsForCode(ev.code);
        if (actions.length === 0) return;
        this.codesDown.delete(ev.code);
        for (const action of actions) {
            // 该 action 的所有绑定键都松开了，才算 released
            if (!this.isDown(action)) this.pendingReleased.add(action);
        }
    };

    private onPointerMove = (ev: PointerEvent): void => {
        this.setPointer(ev.clientX, ev.clientY);
    };

    private onPointerDown = (ev: PointerEvent): void => {
        this.pointer.down = true;
        this.setPointer(ev.clientX, ev.clientY);
    };

    private onPointerUp = (ev: PointerEvent): void => {
        this.pointer.down = false;
        this.setPointer(ev.clientX, ev.clientY);
    };

    /** 窗口失焦时清空按键，避免"切出去再回来角色一直往左跑" */
    private onBlur = (): void => {
        this.codesDown.clear();
        this.pointer.down = false;
        for (const action of this.virtualDown) this.pendingReleased.add(action);
        this.virtualDown.clear();
        this.virtualAxes.clear();
    };

    private setPointer(clientX: number, clientY: number): void {
        if (this.toDesign) {
            const p = this.toDesign(clientX, clientY);
            this.pointer.x = p.x;
            this.pointer.y = p.y;
        } else {
            this.pointer.x = clientX;
            this.pointer.y = clientY;
        }
    }
}
