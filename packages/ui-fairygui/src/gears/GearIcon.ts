import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { GearBase } from './GearBase.js';

export class GearIcon extends GearBase {
    private _storage: { [index: string]: string } = {};
    private _default: string | null = null;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this._default = this._owner.icon;
        this._storage = {};
    }

    protected override addStatus(pageId: string | null, buffer: ByteBuffer): void {
        if (pageId == null)
            this._default = buffer.readS();
        else
            this._storage[pageId] = buffer.readS()!;
    }

    public override apply(): void {
        this._owner._gearLocked = true;

        const data = this._storage[this._controller!.selectedPageId!];
        if (data !== undefined)
            this._owner.icon = data;
        else
            this._owner.icon = this._default;

        this._owner._gearLocked = false;
    }

    public override updateState(): void {
        this._storage[this._controller!.selectedPageId!] = this._owner.icon!;
    }
}

registerKind('GearIcon', GearIcon);
