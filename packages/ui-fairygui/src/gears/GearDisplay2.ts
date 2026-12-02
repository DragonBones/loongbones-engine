import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { GearBase } from './GearBase.js';

export class GearDisplay2 extends GearBase {
    public pages: string[] | null = null;
    public condition: number = 0;

    private _visible: number = 0;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this.pages = null;
    }

    public override apply(): void {
        if (this.pages == null || this.pages.length === 0
            || this.pages.indexOf(this._controller!.selectedPageId!) !== -1)
            this._visible = 1;
        else
            this._visible = 0;
    }

    public evaluate(connected: boolean): boolean {
        let v = this._controller == null || this._visible > 0;
        if (this.condition === 0)
            v = v && connected;
        else
            v = v || connected;
        return v;
    }

    protected override addStatus(_pageId: string | null, _buffer: ByteBuffer): void {
        // 同 GearDisplay，pages 由 GearBase.setup 读取
    }
}

registerKind('GearDisplay2', GearDisplay2);
