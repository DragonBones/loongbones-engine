import { Event } from './Event.js';

export class DragEvent extends Event {
    public static readonly DRAG_START: string = '__dragStart';
    public static readonly DRAG_END: string = '__dragEnd';
    public static readonly DRAG_MOVING: string = '__dragMoving';

    public stageX: number;
    public stageY: number;
    public touchPointID: number;

    private _prevented: boolean = false;

    public constructor(type: string, stageX: number = 0, stageY: number = 0, touchPointID: number = -1) {
        super(type, false);
        this.stageX = stageX;
        this.stageY = stageY;
        this.touchPointID = touchPointID;
    }

    public override preventDefault(): void {
        this._prevented = true;
    }

    public override isDefaultPrevented(): boolean {
        return this._prevented;
    }
}
