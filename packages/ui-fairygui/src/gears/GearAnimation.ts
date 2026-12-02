import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { ObjectPropID } from '../FieldTypes.js';
import { GearBase } from './GearBase.js';

interface GearAnimationValue {
    playing?: boolean;
    frame?: number;
}

export class GearAnimation extends GearBase {
    private _storage: { [index: string]: GearAnimationValue } = {};
    private _default!: GearAnimationValue;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = {
            playing: this._owner.getProp(ObjectPropID.Playing),
            frame: this._owner.getProp(ObjectPropID.Frame)
        };
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearAnimationValue;
        if (pageId == null)
            gv = this._default;
        else
            this._storage[pageId] = gv = {};
        gv.playing = buffer.readBool();
        gv.frame = buffer.readInt();
    }

    public override apply(): void {
        this._owner._gearLocked = true;

        const gv = this._storage[this._controller!.selectedPageId!] ?? this._default;
        this._owner.setProp(ObjectPropID.Playing, gv.playing);
        this._owner.setProp(ObjectPropID.Frame, gv.frame);

        this._owner._gearLocked = false;
    }

    public override updateState(): void {
        const key = this._controller!.selectedPageId!;
        let gv = this._storage[key];
        if (!gv)
            this._storage[key] = gv = {};

        gv.playing = this._owner.getProp(ObjectPropID.Playing);
        gv.frame = this._owner.getProp(ObjectPropID.Frame);
    }
}

registerKind('GearAnimation', GearAnimation);
