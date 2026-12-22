import type { AxisState, InputApi, PointerPhase, PointerSample, Unsubscribe } from '@loongbones-engine/contracts';
import type { VirtualInputSink } from './virtual-pad.js';

export { VirtualPad, stickAxis, type StickVector, type VirtualPadOptions, type VirtualInputSink } from './virtual-pad.js';

export interface AxisBinding {
    positive: string;
    negative: string;
}

const clampAxis = (value: number): number => (value < -1 ? -1 : value > 1 ? 1 : value);

/**
 * 默认忽略的指针目标：点在按钮/链接/表单控件上时不进入手势流。
 * 否则按下即 setPointerCapture，按钮收不到 pointerup，click 就没了——这个坑每个
 * 「画布上又有按钮」的游戏都会踩一次，直接放进引擎默认值里。
 */
const DEFAULT_POINTER_IGNORE = 'button, a[href], input, select, textarea, [role="button"], [data-pointer-ignore]';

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
    /** 抢指针捕获的元素（一般是画布容器）；拖出画布时仍能收到 move/up */
    captureTarget?: Element | null;
    /** 点在匹配这个选择器内的元素上时不进入手势流，默认见 DEFAULT_POINTER_IGNORE */
    pointerIgnore?: string | null;
    /**
     * 「这一点已经被别的系统吃掉了」——返回 true 时不抢指针捕获、也不发手势。
     *
     * 典型场景：UI 画在画布里（FairyGUI 之类），DOM 里没有按钮可以 `closest` 匹配。
     * 此时如果照常 `setPointerCapture(容器)`，pointerup 会改投到容器上，画布里的
     * 按钮永远收不到抬起事件，click 就没了。传 `(x, y) => ui.hitTest(x, y)` 即可。
     */
    pointerConsumed?: (designX: number, designY: number) => boolean;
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
    private readonly captureTarget: Element | null;
    private readonly pointerIgnore: string | null;
    private readonly pointerConsumed?: (x: number, y: number) => boolean;
    /** 手势订阅者 */
    private readonly pointerHandlers = new Set<(sample: PointerSample) => void>();
    /** 上一个指针样本（算 dx/dy 用） */
    private lastX = 0;
    private lastY = 0;
    private capturedId: number | null = null;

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
        this.captureTarget = options.captureTarget ?? null;
        this.pointerIgnore = options.pointerIgnore === undefined ? DEFAULT_POINTER_IGNORE : options.pointerIgnore;
        this.pointerConsumed = options.pointerConsumed;

        this.target.addEventListener('keydown', this.onKeyDown as EventListener);
        this.target.addEventListener('keyup', this.onKeyUp as EventListener);
        this.target.addEventListener('pointermove', this.onPointerMove as EventListener);
        this.target.addEventListener('pointerdown', this.onPointerDown as EventListener);
        this.target.addEventListener('pointerup', this.onPointerUp as EventListener);
        this.target.addEventListener('pointercancel', this.onPointerCancel as EventListener);
        this.target.addEventListener('blur', this.onBlur as EventListener);
    }

    /** 订阅指针手势流；返回取消订阅 */
    onPointer(handler: (sample: PointerSample) => void): Unsubscribe {
        this.pointerHandlers.add(handler);
        return () => this.pointerHandlers.delete(handler);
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
        this.target.removeEventListener('pointercancel', this.onPointerCancel as EventListener);
        this.target.removeEventListener('blur', this.onBlur as EventListener);
        this.codesDown.clear();
        this.pressedNow.clear();
        this.releasedNow.clear();
        this.pendingPressed.clear();
        this.pendingReleased.clear();
        this.virtualDown.clear();
        this.virtualAxes.clear();
        this.pointerHandlers.clear();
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
        this.emitPointer('move', ev.pointerId);
    };

    private onPointerDown = (ev: PointerEvent): void => {
        // 点在按钮/链接/表单上不算手势：否则抢捕获后按钮的 click 会丢
        if (this.pointerIgnore) {
            const target = ev.target as Element | null;
            if (target && typeof target.closest === 'function' && target.closest(this.pointerIgnore)) return;
        }
        // 画在画布里的 UI（FairyGUI 等）也要走同一条规则：这一下归它，就别抢捕获
        if (this.pointerConsumed) {
            const p = this.toDesign ? this.toDesign(ev.clientX, ev.clientY) : { x: ev.clientX, y: ev.clientY };
            if (this.pointerConsumed(p.x, p.y)) return;
        }
        if (this.preventDefault) ev.preventDefault();
        const el = this.captureTarget;
        if (el && this.capturedId === null) {
            try {
                el.setPointerCapture(ev.pointerId);
                this.capturedId = ev.pointerId;
            } catch {
                // 某些环境（合成事件、iframe）捕获会失败，退回 window 监听即可
            }
        }
        this.pointer.down = true;
        this.setPointer(ev.clientX, ev.clientY);
        this.emitPointer('down', ev.pointerId);
    };

    private onPointerUp = (ev: PointerEvent): void => {
        this.pointer.down = false;
        this.setPointer(ev.clientX, ev.clientY);
        this.emitPointer('up', ev.pointerId);
        this.releaseCapture(ev.pointerId);
    };

    private onPointerCancel = (ev: PointerEvent): void => {
        this.pointer.down = false;
        this.emitPointer('cancel', ev.pointerId);
        this.releaseCapture(ev.pointerId);
    };

    private releaseCapture(pointerId: number): void {
        const el = this.captureTarget;
        if (!el || this.capturedId === null || this.capturedId !== pointerId) return;
        try {
            el.releasePointerCapture(pointerId);
        } catch {
            // 忽略：捕获可能已被浏览器自动释放
        }
        this.capturedId = null;
    }

    /** 把一次指针事件分发给订阅者，dx/dy 是相对上一个样本的设计像素位移 */
    private emitPointer(phase: PointerPhase, pointerId: number): void {
        if (this.pointerHandlers.size === 0) {
            this.lastX = this.pointer.x;
            this.lastY = this.pointer.y;
            return;
        }
        const x = this.pointer.x;
        const y = this.pointer.y;
        const sample: PointerSample = {
            phase,
            x,
            y,
            dx: x - this.lastX,
            dy: y - this.lastY,
            down: this.pointer.down,
            pointerId,
        };
        this.lastX = x;
        this.lastY = y;
        for (const handler of this.pointerHandlers) handler(sample);
    }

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
