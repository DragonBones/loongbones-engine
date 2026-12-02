import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { GObject } from '../GObject.js';
import { registerKind } from '../utils/Kind.js';
import { GearBase } from './GearBase.js';

export class GearDisplay extends GearBase {
    public pages: string[] | null = null;

    private _visible: number = 0;
    private _displayLockToken: number = 1;

    public constructor(owner: GObject) {
        super(owner);
    }

    protected override init(): void {
        this.pages = null;
    }

    public override apply(): void {
        this._displayLockToken++;
        if (this._displayLockToken === 0)
            this._displayLockToken = 1;

        if (this.pages == null || this.pages.length === 0
            || this.pages.indexOf(this._controller!.selectedPageId!) !== -1)
            this._visible = 1;
        else
            this._visible = 0;
    }

    public addLock(): number {
        this._visible++;
        return this._displayLockToken;
    }

    public releaseLock(token: number): void {
        if (token === this._displayLockToken)
            this._visible--;
    }

    public get connected(): boolean {
        return this._controller == null || this._visible > 0;
    }

    protected override addStatus(_pageId: string | null, _buffer: ByteBuffer): void {
        // GearDisplay 的状态是 pages 列表，由 GearBase.setup 直接读取，不走 addStatus
    }
}

registerKind('GearDisplay', GearDisplay);
