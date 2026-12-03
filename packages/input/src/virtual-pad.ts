/**
 * 虚拟摇杆的数学部分 + 一个 DOM 覆盖层实现。
 *
 * 拆成两半是为了可测：`stickAxis` 只做数算，单测不碰 DOM；
 * `VirtualPad` 负责画界面和收指针，喂给 `KeyboardInput` 的虚拟输入接口。
 */

export interface StickVector {
    /** -1..1 的横向轴值 */
    x: number;
    /** -1..1 的纵向轴值 */
    y: number;
    /** 是否超过死区（手指真的在推） */
    active: boolean;
}

/**
 * 指针相对摇杆中心的位移 → 轴值。
 * 死区内归零（手指自然抖动不该让角色动），超出半径按单位向量钳制。
 */
export function stickAxis(dx: number, dy: number, radius: number, deadzone = 0.18): StickVector {
    if (!(radius > 0)) return { x: 0, y: 0, active: false };
    const length = Math.hypot(dx, dy);
    const normalized = length / radius;
    if (normalized <= deadzone) return { x: 0, y: 0, active: false };
    // 超出半径时按方向归一，避免摇杆推到底速度无限大
    const scale = Math.min(1, normalized) / length;
    return { x: dx * scale, y: dy * scale, active: true };
}

/** 虚拟输入汇：KeyboardInput 实现了它，手柄/摇杆都能往这里喂 */
export interface VirtualInputSink {
    setVirtualAxis(action: string, x: number, y?: number): void;
    setVirtualAction(action: string, down: boolean): void;
}

export interface VirtualPadOptions {
    /** 挂载容器，默认 document.body */
    container?: HTMLElement;
    /** 摇杆喂给哪个轴 action，默认 move */
    stickAction?: string;
    /** 按钮文案 → action 名，默认 跳/暂停 */
    buttons?: Record<string, string>;
    /** 摇杆半径（像素），默认 56 */
    radius?: number;
    /** 死区比例，默认 0.18 */
    deadzone?: number;
    /** 强制显示；默认只在粗指针设备（手机/平板）显示 */
    force?: boolean;
    /** 整体不透明度，默认 0.42 */
    opacity?: number;
}

const STYLE_ID = 'loongbones-virtual-pad-style';

const PAD_CSS = `
.lb-pad{position:fixed;inset:auto 0 0 0;height:160px;pointer-events:none;z-index:20;
  display:flex;justify-content:space-between;align-items:flex-end;padding:0 18px 96px;box-sizing:border-box}
.lb-stick{width:112px;height:112px;border-radius:50%;pointer-events:auto;touch-action:none;
  border:1.5px solid rgba(110,231,160,.5);background:rgba(6,18,12,.35);
  display:flex;align-items:center;justify-content:center}
.lb-knob{width:46px;height:46px;border-radius:50%;background:rgba(110,231,160,.55);
  border:1.5px solid rgba(110,231,160,.9);transition:transform .06s linear}
.lb-buttons{display:flex;gap:14px;align-items:flex-end}
.lb-btn{width:64px;height:64px;border-radius:50%;pointer-events:auto;touch-action:none;
  display:flex;align-items:center;justify-content:center;font:600 15px/1 system-ui,sans-serif;
  color:#d7ffe9;border:1.5px solid rgba(110,231,160,.6);background:rgba(6,18,12,.4);user-select:none}
.lb-btn:active,.lb-btn.lb-on{background:rgba(110,231,160,.35);transform:scale(.96)}
`;

/**
 * 虚拟摇杆 + 按钮覆盖层。只在触摸设备显示，桌面端完全不出现。
 * 不依赖 pixi，用的是普通的绝对定位 DOM。
 */
export class VirtualPad {
    readonly root: HTMLDivElement;

    private readonly sink: VirtualInputSink;
    private readonly stickAction: string;
    private readonly radius: number;
    private readonly deadzone: number;
    private readonly stick: HTMLDivElement;
    private readonly knob: HTMLDivElement;
    private readonly buttonNodes: { node: HTMLDivElement; action: string }[] = [];

    private stickPointer: number | null = null;
    private stickCenter = { x: 0, y: 0 };
    private disposed = false;

    constructor(sink: VirtualInputSink, options: VirtualPadOptions = {}) {
        this.sink = sink;
        this.stickAction = options.stickAction ?? 'move';
        this.radius = options.radius ?? 56;
        this.deadzone = options.deadzone ?? 0.18;

        ensureStyle();
        const container = options.container ?? (globalThis.document?.body as HTMLElement);
        const opacity = options.opacity ?? 0.42;

        this.root = document.createElement('div');
        this.root.className = 'lb-pad';
        this.root.style.opacity = String(opacity);

        this.stick = document.createElement('div');
        this.stick.className = 'lb-stick';
        this.knob = document.createElement('div');
        this.knob.className = 'lb-knob';
        this.stick.appendChild(this.knob);
        this.root.appendChild(this.stick);

        const buttons = document.createElement('div');
        buttons.className = 'lb-buttons';
        for (const [label, action] of Object.entries(options.buttons ?? { '跳': 'jump', '暂停': 'pause' })) {
            const node = document.createElement('div');
            node.className = 'lb-btn';
            node.textContent = label;
            node.addEventListener('pointerdown', (ev) => this.onButtonDown(ev, node, action));
            node.addEventListener('pointerup', (ev) => this.onButtonUp(ev, node, action));
            node.addEventListener('pointercancel', (ev) => this.onButtonUp(ev, node, action));
            buttons.appendChild(node);
            this.buttonNodes.push({ node, action });
        }
        this.root.appendChild(buttons);

        this.stick.addEventListener('pointerdown', this.onStickDown);
        this.stick.addEventListener('pointermove', this.onStickMove);
        this.stick.addEventListener('pointerup', this.onStickUp);
        this.stick.addEventListener('pointercancel', this.onStickUp);

        container.appendChild(this.root);

        const visible = options.force || isTouchDevice();
        this.root.style.display = visible ? 'flex' : 'none';
    }

    destroy(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.stick.removeEventListener('pointerdown', this.onStickDown);
        this.stick.removeEventListener('pointermove', this.onStickMove);
        this.stick.removeEventListener('pointerup', this.onStickUp);
        this.stick.removeEventListener('pointercancel', this.onStickUp);
        for (const { node, action } of this.buttonNodes) {
            node.replaceWith(node.cloneNode(true));
            this.sink.setVirtualAction(action, false);
        }
        this.buttonNodes.length = 0;
        this.sink.setVirtualAxis(this.stickAction, 0, 0);
        this.stickPointer = null;
        this.root.remove();
    }

    // ------------------------------------------------------------------ 内部

    private onStickDown = (ev: PointerEvent): void => {
        if (this.stickPointer !== null) return;
        this.stickPointer = ev.pointerId;
        // 合成事件或非活跃 pointerId 会让 setPointerCapture 抛异常，捕获掉即可
        try {
            this.stick.setPointerCapture(ev.pointerId);
        }
        catch {
            /* 没有真实指针时跳过捕获 */
        }
        const rect = this.stick.getBoundingClientRect();
        this.stickCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        this.applyStick(ev);
    };

    private onStickMove = (ev: PointerEvent): void => {
        if (ev.pointerId !== this.stickPointer) return;
        this.applyStick(ev);
    };

    private onStickUp = (ev: PointerEvent): void => {
        if (ev.pointerId !== this.stickPointer) return;
        this.stickPointer = null;
        this.sink.setVirtualAxis(this.stickAction, 0, 0);
        this.knob.style.transform = '';
    };

    private applyStick(ev: PointerEvent): void {
        const vector = stickAxis(
            ev.clientX - this.stickCenter.x,
            ev.clientY - this.stickCenter.y,
            this.radius,
            this.deadzone,
        );
        this.sink.setVirtualAxis(this.stickAction, vector.x, vector.y);
        // 视觉反馈：摇杆头跟着手指走，最多到半径
        const limit = this.radius;
        const dx = clampRange(ev.clientX - this.stickCenter.x, -limit, limit);
        const dy = clampRange(ev.clientY - this.stickCenter.y, -limit, limit);
        this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    }

    private onButtonDown = (ev: PointerEvent, node: HTMLDivElement, action: string): void => {
        ev.preventDefault();
        node.classList.add('lb-on');
        try {
            node.setPointerCapture(ev.pointerId);
        }
        catch {
            /* 合成事件没有真实指针 */
        }
        this.sink.setVirtualAction(action, true);
    };

    private onButtonUp = (ev: PointerEvent, node: HTMLDivElement, action: string): void => {
        node.classList.remove('lb-on');
        this.sink.setVirtualAction(action, false);
    };
}

function clampRange(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function isTouchDevice(): boolean {
    try {
        const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
        if (coarse) return true;
        return (globalThis.navigator?.maxTouchPoints ?? 0) > 0;
    }
    catch {
        return false;
    }
}

function ensureStyle(): void {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = PAD_CSS;
    document.head.appendChild(style);
}
