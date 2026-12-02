import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { RuntimeState } from '../utils/RuntimeState.js';
import { GTween } from '../tween/GTween.js';
import type { GTweener } from '../tween/GTweener.js';
import { GearBase } from './GearBase.js';

interface GearSizeValue {
    width?: number;
    height?: number;
    scaleX?: number;
    scaleY?: number;
}

export class GearSize extends GearBase {
    private _storage: { [index: string]: GearSizeValue } = {};
    private _default!: GearSizeValue;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = {
            width: this._owner.width,
            height: this._owner.height,
            scaleX: this._owner.scaleX,
            scaleY: this._owner.scaleY
        };
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearSizeValue;
        if (pageId == null)
            gv = this._default;
        else
            this._storage[pageId] = gv = {};

        gv.width = buffer.readInt();
        gv.height = buffer.readInt();
        gv.scaleX = buffer.readFloat();
        gv.scaleY = buffer.readFloat();
    }

    public override apply(): void {
        const gv = this._storage[this._controller!.selectedPageId!] ?? this._default;

        if (this._tweenConfig && this._tweenConfig.tween && !RuntimeState.constructingPackage && !GearBase.disableAllTweenEffect) {
            if (this._tweenConfig._tweener) {
                if (this._tweenConfig._tweener.endValue.x !== gv.width || this._tweenConfig._tweener.endValue.y !== gv.height
                    || this._tweenConfig._tweener.endValue.z !== gv.scaleX || this._tweenConfig._tweener.endValue.w !== gv.scaleY) {
                    this._tweenConfig._tweener.kill(true);
                    this._tweenConfig._tweener = null;
                }
                else
                    return;
            }

            const a = gv.width !== this._owner.width || gv.height !== this._owner.height;
            const b = gv.scaleX !== this._owner.scaleX || gv.scaleY !== this._owner.scaleY;
            if (a || b) {
                if (this._owner.checkGearController(0, this._controller!))
                    this._tweenConfig._displayLockToken = this._owner.addDisplayLock();

                this._tweenConfig._tweener = GTween.to4(
                    this._owner.width, this._owner.height, this._owner.scaleX, this._owner.scaleY,
                    gv.width!, gv.height!, gv.scaleX!, gv.scaleY!, this._tweenConfig.duration)
                    .setDelay(this._tweenConfig.delay)
                    .setEase(this._tweenConfig.easeType)
                    .setUserData((a ? 1 : 0) + (b ? 2 : 0))
                    .setTarget(this)
                    .onUpdate(this.__tweenUpdate, this)
                    .onComplete(this.__tweenComplete, this);
            }
        }
        else {
            this._owner._gearLocked = true;
            this._owner.setSize(gv.width!, gv.height!, this._owner.gearXY.controller === this._controller);
            this._owner.setScale(gv.scaleX!, gv.scaleY!);
            this._owner._gearLocked = false;
        }
    }

    private __tweenUpdate(tweener: GTweener): void {
        const flag: number = tweener.userData;
        this._owner._gearLocked = true;
        if ((flag & 1) !== 0)
            this._owner.setSize(tweener.value.x, tweener.value.y, this._owner.checkGearController(1, this._controller!));
        if ((flag & 2) !== 0)
            this._owner.setScale(tweener.value.z, tweener.value.w);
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
        gv.width = this._owner.width;
        gv.height = this._owner.height;
        gv.scaleX = this._owner.scaleX;
        gv.scaleY = this._owner.scaleY;
    }

    public override updateFromRelations(dx: number, dy: number): void {
        if (this._controller == null || this._storage == null)
            return;

        for (const key in this._storage) {
            const gv = this._storage[key];
            gv.width = (gv.width ?? 0) + dx;
            gv.height = (gv.height ?? 0) + dy;
        }
        this._default.width = (this._default.width ?? 0) + dx;
        this._default.height = (this._default.height ?? 0) + dy;

        this.updateState();
    }
}

registerKind('GearSize', GearSize);
