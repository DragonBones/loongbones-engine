import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { ObjectPropID } from '../FieldTypes.js';
import { GearBase } from './GearBase.js';

interface GearColorValue {
    color?: number;
    strokeColor?: number;
}

export class GearColor extends GearBase {
    private _storage: { [index: string]: GearColorValue } = {};
    private _default!: GearColorValue;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = {
            color: this._owner.getProp(ObjectPropID.Color),
            strokeColor: this._owner.getProp(ObjectPropID.OutlineColor)
        };
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        let gv: GearColorValue;
        if (pageId == null)
            gv = this._default;
        else
            this._storage[pageId] = gv = {};
        gv.color = buffer.readColor();
        gv.strokeColor = buffer.readColor();
    }

    public override apply(): void {
        this._owner._gearLocked = true;

        const gv = this._storage[this._controller!.selectedPageId!] ?? this._default;
        this._owner.setProp(ObjectPropID.Color, gv.color);
        this._owner.setProp(ObjectPropID.OutlineColor, gv.strokeColor);

        this._owner._gearLocked = false;
    }

    public override updateState(): void {
        const key = this._controller!.selectedPageId!;
        let gv = this._storage[key];
        if (!gv)
            this._storage[key] = gv = {};

        gv.color = this._owner.getProp(ObjectPropID.Color);
        gv.strokeColor = this._owner.getProp(ObjectPropID.OutlineColor);
    }
}

registerKind('GearColor', GearColor);
