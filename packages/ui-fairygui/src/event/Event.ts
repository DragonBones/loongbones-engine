/**
 * 平台无关事件基类，替代 egret.Event。
 * 不使用对象池，现代 JS 直接构造即可。
 */
export class Event {
    public type: string;
    public bubbles: boolean;
    public cancelable: boolean;
    public data: any;

    public target: unknown;
    public currentTarget: unknown;
    public eventPhase: number = 0;

    private _isDefaultPrevented: boolean = false;
    private _isPropagationStopped: boolean = false;
    private _isPropagationImmediateStopped: boolean = false;

    public constructor(type: string, bubbles: boolean = false, cancelable: boolean = false) {
        this.type = type;
        this.bubbles = bubbles;
        this.cancelable = cancelable;
    }

    public preventDefault(): void {
        if (this.cancelable)
            this._isDefaultPrevented = true;
    }

    public isDefaultPrevented(): boolean {
        return this._isDefaultPrevented;
    }

    public stopPropagation(): void {
        this._isPropagationStopped = true;
    }

    public isPropagationStopped(): boolean {
        return this._isPropagationStopped;
    }

    public stopImmediatePropagation(): void {
        this._isPropagationStopped = true;
        this._isPropagationImmediateStopped = true;
    }

    public isPropagationImmediateStopped(): boolean {
        return this._isPropagationImmediateStopped;
    }
}
