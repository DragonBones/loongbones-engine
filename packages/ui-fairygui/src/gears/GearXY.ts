import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { RuntimeState } from '../utils/RuntimeState.js';
import { GTween } from '../tween/GTween.js';
import type { GTweener } from '../tween/GTweener.js';
import { GearBase } from './GearBase.js';

interface GearXYValue {
    x?: number;
    y?: number;
    px?: number;
    py?: number;
}

export class GearXY extends GearBase {
    public positionsInPercent: boolean = false;

    private _storage: { [index: string]: GearXYValue } = {};
    private _default!: GearXYValue;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        const parent = this._owner.parent!;
        this._default = {
            x: this._owner.x,
            y: this._owner.y,
            px: this._owner.x / parent.width,
            py: this._owner.y / parent.height
        };
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearXYValue;
        if (pageId == null)
            gv = this._default;
        else
            this._storage[pageId] = gv = {};
        gv.x = buffer.readInt();
        gv.y = buffer.readInt();
    }

    public addExtStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearXYValue;
        if (pageId == null)
            gv = this._default;
        else
            gv = this._storage[pageId];
        gv.px = buffer.readFloat();
        gv.py = buffer.readFloat();
    }

    public override apply(): void {
        const gv = this._storage[this._controller!.selectedPageId!] ?? this._default;

        let ex: number;
        let ey: number;

        if (this.positionsInPercent && this._owner.parent) {
            ex = gv.px! * this._owner.parent.width;
            ey = gv.py! * this._owner.parent.height;
        }
        else {
            ex = gv.x!;
            ey = gv.y!;
        }

        if (this._tweenConfig && this._tweenConfig.tween && !RuntimeState.constructingPackage && !GearBase.disableAllTweenEffect) {
            if (this._tweenConfig._tweener) {
                if (this._tweenConfig._tweener.endValue.x !== ex || this._tweenConfig._tweener.endValue.y !== ey) {
                    this._tweenConfig._tweener.kill(true);
                    this._tweenConfig._tweener = null;
                }
                else
                    return;
            }

            const ox = this._owner.x;
            const oy = this._owner.y;

            if (ox !== ex || oy !== ey) {
                if (this._owner.checkGearController(0, this._controller!))
                    this._tweenConfig._displayLockToken = this._owner.addDisplayLock();

                this._tweenConfig._tweener = GTween.to2(ox, oy, ex, ey, this._tweenConfig.duration)
                    .setDelay(this._tweenConfig.delay)
                    .setEase(this._tweenConfig.easeType)
                    .setTarget(this)
                    .onUpdate(this.__tweenUpdate, this)
                    .onComplete(this.__tweenComplete, this);
            }
        }
        else {
            this._owner._gearLocked = true;
            this._owner.setXY(ex, ey);
            this._owner._gearLocked = false;
        }
    }

    private __tweenUpdate(tweener: GTweener): void {
        this._owner._gearLocked = true;
        this._owner.setXY(tweener.value.x, tweener.value.y);
        this._owner._gearLocked = false;
    }

    private __tweenComplete(): void {
        if (this._tweenConfig!._displayLockToken !== 0) {
            this._owner.releaseDisplayLock(this._tweenConfig!._displayLockToken);
            this._tweenConfig!._displayLockToken = 0;
        }
        this._tweenConfig!._tweener = null;
    }

    public override updateState(): void {
        const key = this._controller!.selectedPageId!;
        let gv = this._storage[key];
        if (!gv)
            this._storage[key] = gv = {};

        gv.x = this._owner.x;
        gv.y = this._owner.y;
        gv.px = this._owner.x / this._owner.parent!.width;
        gv.py = this._owner.y / this._owner.parent!.height;
    }

    public override updateFromRelations(dx: number, dy: number): void {
        if (this._controller == null || this._storage == null || this.positionsInPercent)
            return;

        for (const key in this._storage) {
            const pt = this._storage[key];
            pt.x = (pt.x ?? 0) + dx;
            pt.y = (pt.y ?? 0) + dy;
        }
        this._default.x = (this._default.x ?? 0) + dx;
        this._default.y = (this._default.y ?? 0) + dy;

        this.updateState();
    }
}

registerKind('GearXY', GearXY);
