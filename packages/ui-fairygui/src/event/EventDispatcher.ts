import { Event } from './Event.js';

interface EventBin {
    listener: Function;
    thisObject: unknown;
    priority: number;
    useCapture: boolean;
    dispatchOnce: boolean;
}

/**
 * pixi 原生 FederatedEvent 没有 egret Event 的这两个方法，
 * 统一做存在性判断，避免重派发原生事件时崩。
 */
function isDefaultPrevented(evt: Event): boolean {
    const fn = (evt as unknown as { isDefaultPrevented?: () => boolean }).isDefaultPrevented;
    return typeof fn === 'function' ? fn.call(evt) : false;
}

function isPropagationImmediateStopped(evt: Event): boolean {
    const fn = (evt as unknown as { isPropagationImmediateStopped?: () => boolean }).isPropagationImmediateStopped;
    return typeof fn === 'function' ? fn.call(evt) : false;
}

/**
 * 平台无关事件派发器，替代 egret.EventDispatcher。
 */
export class EventDispatcher {
    private _target: unknown;
    private _eventsMap: Map<string, EventBin[]>;

    public constructor(target?: unknown) {
        this._target = target ?? this;
        this._eventsMap = new Map();
    }

    public addEventListener(type: string, listener: Function, thisObject?: unknown, useCapture?: boolean, priority?: number): void {
        this._add(type, listener, thisObject, useCapture ?? false, priority ?? 0, false);
    }

    public once(type: string, listener: Function, thisObject?: unknown, useCapture?: boolean, priority?: number): void {
        this._add(type, listener, thisObject, useCapture ?? false, priority ?? 0, true);
    }

    private _add(type: string, listener: Function, thisObject: unknown, useCapture: boolean, priority: number, dispatchOnce: boolean): void {
        let list = this._eventsMap.get(type);
        if (!list) {
            list = [];
            this._eventsMap.set(type, list);
        }

        const p = priority | 0;
        let insertIndex = -1;
        for (let i = 0; i < list.length; i++) {
            const bin = list[i];
            if (bin.listener === listener && bin.thisObject === thisObject)
                return;
            if (insertIndex === -1 && bin.priority < p)
                insertIndex = i;
        }

        const bin: EventBin = {
            listener,
            thisObject,
            priority: p,
            useCapture: !!useCapture,
            dispatchOnce
        };

        if (insertIndex !== -1)
            list.splice(insertIndex, 0, bin);
        else
            list.push(bin);
    }

    public removeEventListener(type: string, listener: Function, thisObject?: unknown, useCapture?: boolean): void {
        const list = this._eventsMap.get(type);
        if (!list)
            return;

        for (let i = 0; i < list.length; i++) {
            const bin = list[i];
            if (bin.listener === listener && bin.thisObject === thisObject && bin.useCapture === !!useCapture) {
                list.splice(i, 1);
                break;
            }
        }

        if (list.length === 0)
            this._eventsMap.delete(type);
    }

    public hasEventListener(type: string): boolean {
        const list = this._eventsMap.get(type);
        return !!list && list.length > 0;
    }

    public dispatchEvent(event: Event): boolean {
        // pixi 的 FederatedEvent 带 nativeEvent 字段，它的 target/currentTarget 属于渲染层的事件链。
        // 这里如果照 egret 的习惯改成 GObject，pixi 的 propagate 下一步就会拿 GObject 去调
        // isInteractive()，直接崩掉（实测 pointerdown 时报 "isInteractive is not a function"）。
        const isNativeEvent = (event as unknown as { nativeEvent?: unknown }).nativeEvent !== undefined;
        if (!isNativeEvent) {
            event.target = this._target;
            event.currentTarget = this._target;
        }

        const list = this._eventsMap.get(event.type);
        if (!list || list.length === 0)
            return !isDefaultPrevented(event);

        const snapshot = list.slice();
        const onceBins: EventBin[] = [];
        for (const bin of snapshot) {
            bin.listener.call(bin.thisObject, event);
            if (bin.dispatchOnce)
                onceBins.push(bin);
            if (isPropagationImmediateStopped(event))
                break;
        }

        for (const bin of onceBins)
            this.removeEventListener(event.type, bin.listener, bin.thisObject, bin.useCapture);

        return !isDefaultPrevented(event);
    }

    public dispatchEventWith(type: string, bubbles?: boolean, data?: any, cancelable?: boolean): boolean {
        if (bubbles || this.hasEventListener(type)) {
            const event = new Event(type, bubbles, cancelable);
            event.data = data;
            return this.dispatchEvent(event);
        }
        return true;
    }
}
