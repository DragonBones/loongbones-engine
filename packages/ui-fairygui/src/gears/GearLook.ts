import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { RuntimeState } from '../utils/RuntimeState.js';
import { GTween } from '../tween/GTween.js';
import type { GTweener } from '../tween/GTweener.js';
import { GearBase } from './GearBase.js';

interface GearLookValue {
    alpha?: number;
    rotation?: number;
    grayed?: boolean;
    touchable?: boolean;
}

export class GearLook extends GearBase {
    private _storage: { [index: string]: GearLookValue } = {};
    private _default!: GearLookValue;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = {
            alpha: this._owner.alpha,
            rotation: this._owner.rotation,
            grayed: this._owner.grayed,
            touchable: this._owner.touchable
        };
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearLookValue;
        if (pageId == null)
            gv = this._default;
        else
            this._storage[pageId] = gv = {};
        gv.alpha = buffer.readFloat();
        gv.rotation = buffer.readFloat();
        gv.grayed = buffer.readBool();
        gv.touchable = buffer.readBool();
    }

    public override apply(): void {
        const gv = this._storage[this._controller!.selectedPageId!] ?? this._default;

        if (this._tweenConfig && this._tweenConfig.tween && !RuntimeState.constructingPackage && !GearBase.disableAllTweenEffect) {
            this._owner._gearLocked = true;
            this._owner.grayed = gv.grayed!;
            this._owner.touchable = gv.touchable!;
            this._owner._gearLocked = false;

            if (this._tweenConfig._tweener) {
                if (this._tweenConfig._tweener.endValue.x !== gv.alpha || this._tweenConfig._tweener.endValue.y !== gv.rotation) {
                    this._tweenConfig._tweener.kill(true);
                    this._tweenConfig._tweener = null;
                }
                else
                    return;
            }

            const a = gv.alpha !== this._owner.alpha;
            const b = gv.rotation !== this._owner.rotation;
            if (a || b) {
                if (this._owner.checkGearController(0, this._controller!))
                    this._tweenConfig._displayLockToken = this._owner.addDisplayLock();

                this._tweenConfig._tweener = GTween.to2(this._owner.alpha, this._owner.rotation, gv.alpha!, gv.rotation!, this._tweenConfig.duration)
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
            this._owner.grayed = gv.grayed!;
            this._owner.touchable = gv.touchable!;
            this._owner.alpha = gv.alpha!;
            this._owner.rotation = gv.rotation!;
            this._owner._gearLocked = false;
        }
    }

    private __tweenUpdate(tweener: GTweener): void {
        const flag: number = tweener.userData;
        this._owner._gearLocked = true;
        if ((flag & 1) !== 0)
            this._owner.alpha = tweener.value.x;
        if ((flag & 2) !== 0)
            this._owner.rotation = tweener.value.y;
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

        gv.alpha = this._owner.alpha;
        gv.rotation = this._owner.rotation;
        gv.grayed = this._owner.grayed;
        gv.touchable = this._owner.touchable;
    }
}

registerKind('GearLook', GearLook);
