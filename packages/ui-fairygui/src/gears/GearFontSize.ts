import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { ObjectPropID } from '../FieldTypes.js';
import { GearBase } from './GearBase.js';

export class GearFontSize extends GearBase {
    private _storage: { [index: string]: number } = {};
    private _default: number = 0;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = this._owner.getProp(ObjectPropID.FontSize);
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        if (pageId == null)
            this._default = buffer.readInt();
        else
            this._storage[pageId] = buffer.readInt();
    }

    public override apply(): void {
        this._owner._gearLocked = true;

        const data = this._storage[this._controller!.selectedPageId!];
        if (data !== undefined)
            this._owner.setProp(ObjectPropID.FontSize, data);
        else
            this._owner.setProp(ObjectPropID.FontSize, this._default);

        this._owner._gearLocked = false;
    }

    public override updateState(): void {
        this._storage[this._controller!.selectedPageId!] = this._owner.getProp(ObjectPropID.FontSize);
    }
}

registerKind('GearFontSize', GearFontSize);
