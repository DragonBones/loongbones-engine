import { GObject } from './GObject.js';
import { GroupLayoutType } from './FieldTypes.js';
import { GTimers } from './utils/GTimers.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 分组容器：本身不可见，只对"属于该组"的兄弟子对象做布局/尺寸联动。
 * 与 egret 版一致，所有子对象仍是父 GComponent 的直接 children，group 只是一层归属标记。
 */
export class GGroup extends GObject {
    private _layout: GroupLayoutType = GroupLayoutType.None;
    private _lineGap: number = 0;
    private _columnGap: number = 0;
    private _excludeInvisibles: boolean = false;
    private _autoSizeDisabled: boolean = false;
    private _mainGridIndex: number = -1;
    private _mainGridMinSize: number = 50;

    private _boundsChanged: boolean = false;
    private _percentReady: boolean = true;
    private _mainChildIndex: number = -1;
    private _totalSize: number = 0;
    private _numChildren: number = 0;

    /** 位标记：1 = 正在改坐标，2 = 正在改尺寸。防止互相递归。 */
    public _updating: number = 0;

    public constructor() {
        super();
    }

    public override dispose(): void {
        this._boundsChanged = false;
        super.dispose();
    }

    public get layout(): GroupLayoutType {
        return this._layout;
    }

    public set layout(value: GroupLayoutType) {
        if (this._layout !== value) {
            this._layout = value;
            this.setBoundsChangedFlag();
        }
    }

    public get lineGap(): number {
        return this._lineGap;
    }

    public set lineGap(value: number) {
        if (this._lineGap !== value) {
            this._lineGap = value;
            this.setBoundsChangedFlag(true);
        }
    }

    public get columnGap(): number {
        return this._columnGap;
    }

    public set columnGap(value: number) {
        if (this._columnGap !== value) {
            this._columnGap = value;
            this.setBoundsChangedFlag(true);
        }
    }

    public get excludeInvisibles(): boolean {
        return this._excludeInvisibles;
    }

    public set excludeInvisibles(value: boolean) {
        if (this._excludeInvisibles !== value) {
            this._excludeInvisibles = value;
            this.setBoundsChangedFlag();
        }
    }

    public get autoSizeDisabled(): boolean {
        return this._autoSizeDisabled;
    }

    public set autoSizeDisabled(value: boolean) {
        this._autoSizeDisabled = value;
    }

    public get mainGridMinSize(): number {
        return this._mainGridMinSize;
    }

    public set mainGridMinSize(value: number) {
        if (this._mainGridMinSize !== value) {
            this._mainGridMinSize = value;
            this.setBoundsChangedFlag();
        }
    }

    public get mainGridIndex(): number {
        return this._mainGridIndex;
    }

    public set mainGridIndex(value: number) {
        if (this._mainGridIndex !== value) {
            this._mainGridIndex = value;
            this.setBoundsChangedFlag();
        }
    }

    public setBoundsChangedFlag(positionChangedOnly?: boolean): void {
        if (this._updating === 0 && this._parent) {
            if (!positionChangedOnly)
                this._percentReady = false;

            if (!this._boundsChanged) {
                this._boundsChanged = true;
                if (this._layout !== GroupLayoutType.None)
                    GTimers.inst.callLater(this.ensureBoundsCorrect, this);
            }
        }
    }

    public override ensureSizeCorrect(): void {
        if (this._parent == null || !this._boundsChanged || this._layout === GroupLayoutType.None)
            return;

        this._boundsChanged = false;
        if (this._autoSizeDisabled)
            this.resizeChildren(0, 0);
        else {
            this.handleLayout();
            this.updateBounds();
        }
    }

    public ensureBoundsCorrect(): void {
        if (this._parent == null || !this._boundsChanged)
            return;

        this._boundsChanged = false;
        if (this._layout === GroupLayoutType.None)
            this.updateBounds();
        else {
            if (this._autoSizeDisabled)
                this.resizeChildren(0, 0);
            else {
                this.handleLayout();
                this.updateBounds();
            }
        }
    }

    private updateBounds(): void {
        GTimers.inst.remove(this.ensureBoundsCorrect, this);

        const cnt = this._parent!.numChildren;
        let ax = Number.POSITIVE_INFINITY, ay = Number.POSITIVE_INFINITY;
        let ar = Number.NEGATIVE_INFINITY, ab = Number.NEGATIVE_INFINITY;
        let empty = true;

        for (let i = 0; i < cnt; i++) {
            const child = this._parent!.getChildAt(i);
            if (child.group !== this || (this._excludeInvisibles && !child.internalVisible3))
                continue;

            if (child.xMin < ax) ax = child.xMin;
            if (child.yMin < ay) ay = child.yMin;
            if (child.xMin + child.width > ar) ar = child.xMin + child.width;
            if (child.yMin + child.height > ab) ab = child.yMin + child.height;
            empty = false;
        }

        let w = 0, h = 0;
        if (!empty) {
            this._updating |= 1;
            this.setXY(ax, ay);
            this._updating &= 2;

            w = ar - ax;
            h = ab - ay;
        }

        if ((this._updating & 2) === 0) {
            this._updating |= 2;
            this.setSize(w, h);
            this._updating &= 1;
        }
        else {
            this._updating &= 1;
            this.resizeChildren(this._width - w, this._height - h);
        }
    }

    private handleLayout(): void {
        this._updating |= 1;

        const cnt = this._parent!.numChildren;

        if (this._layout === GroupLayoutType.Horizontal) {
            let curX = this.x;
            for (let i = 0; i < cnt; i++) {
                const child = this._parent!.getChildAt(i);
                if (child.group !== this)
                    continue;
                if (this._excludeInvisibles && !child.internalVisible3)
                    continue;

                child.xMin = curX;
                if (child.width !== 0)
                    curX += child.width + this._columnGap;
            }
        }
        else if (this._layout === GroupLayoutType.Vertical) {
            let curY = this.y;
            for (let i = 0; i < cnt; i++) {
                const child = this._parent!.getChildAt(i);
                if (child.group !== this)
                    continue;
                if (this._excludeInvisibles && !child.internalVisible3)
                    continue;

                child.yMin = curY;
                if (child.height !== 0)
                    curY += child.height + this._lineGap;
            }
        }

        this._updating &= 2;
    }

    public moveChildren(dx: number, dy: number): void {
        if ((this._updating & 1) !== 0 || this._parent == null)
            return;

        this._updating |= 1;

        const cnt = this._parent.numChildren;
        for (let i = 0; i < cnt; i++) {
            const child = this._parent.getChildAt(i);
            if (child.group === this)
                child.setXY(child.x + dx, child.y + dy);
        }

        this._updating &= 2;
    }

    public resizeChildren(dw: number, dh: number): void {
        if (this._layout === GroupLayoutType.None || (this._updating & 2) !== 0 || this._parent == null)
            return;

        this._updating |= 2;

        if (this._boundsChanged) {
            this._boundsChanged = false;
            if (!this._autoSizeDisabled) {
                this.updateBounds();
                return;
            }
        }

        const cnt = this._parent.numChildren;
        let child: GObject;

        if (!this._percentReady) {
            this._percentReady = true;
            this._numChildren = 0;
            this._totalSize = 0;
            this._mainChildIndex = -1;

            let j = 0;
            for (let i = 0; i < cnt; i++) {
                child = this._parent.getChildAt(i);
                if (child.group !== this)
                    continue;

                if (!this._excludeInvisibles || child.internalVisible3) {
                    if (j === this._mainGridIndex)
                        this._mainChildIndex = i;

                    this._numChildren++;

                    if (this._layout === GroupLayoutType.Horizontal)
                        this._totalSize += child.width;
                    else
                        this._totalSize += child.height;
                }

                j++;
            }

            if (this._mainChildIndex !== -1) {
                child = this._parent.getChildAt(this._mainChildIndex);
                if (this._layout === GroupLayoutType.Horizontal) {
                    this._totalSize += this._mainGridMinSize - child.width;
                    child._sizePercentInGroup = this._mainGridMinSize / this._totalSize;
                }
                else {
                    this._totalSize += this._mainGridMinSize - child.height;
                    child._sizePercentInGroup = this._mainGridMinSize / this._totalSize;
                }
            }

            for (let i = 0; i < cnt; i++) {
                child = this._parent.getChildAt(i);
                if (child.group !== this)
                    continue;

                if (i === this._mainChildIndex)
                    continue;

                if (this._totalSize > 0)
                    child._sizePercentInGroup = (this._layout === GroupLayoutType.Horizontal ? child.width : child.height) / this._totalSize;
                else
                    child._sizePercentInGroup = 0;
            }
        }

        let remainSize = 0;
        let remainPercent = 1;
        let priorHandled = false;

        if (this._layout === GroupLayoutType.Horizontal) {
            remainSize = this.width - (this._numChildren - 1) * this._columnGap;
            if (this._mainChildIndex !== -1 && remainSize >= this._totalSize) {
                child = this._parent.getChildAt(this._mainChildIndex);
                child.setSize(remainSize - (this._totalSize - this._mainGridMinSize), child._rawHeight + dh, true);
                remainSize -= child.width;
                remainPercent -= child._sizePercentInGroup;
                priorHandled = true;
            }

            let curX = this.x;
            for (let i = 0; i < cnt; i++) {
                child = this._parent.getChildAt(i);
                if (child.group !== this)
                    continue;

                if (this._excludeInvisibles && !child.internalVisible3) {
                    child.setSize(child._rawWidth, child._rawHeight + dh, true);
                    continue;
                }

                if (!priorHandled || i !== this._mainChildIndex) {
                    child.setSize(Math.round(child._sizePercentInGroup / remainPercent * remainSize), child._rawHeight + dh, true);
                    remainPercent -= child._sizePercentInGroup;
                    remainSize -= child.width;
                }

                child.xMin = curX;
                if (child.width !== 0)
                    curX += child.width + this._columnGap;
            }
        }
        else {
            remainSize = this.height - (this._numChildren - 1) * this._lineGap;
            if (this._mainChildIndex !== -1 && remainSize >= this._totalSize) {
                child = this._parent.getChildAt(this._mainChildIndex);
                child.setSize(child._rawWidth + dw, remainSize - (this._totalSize - this._mainGridMinSize), true);
                remainSize -= child.height;
                remainPercent -= child._sizePercentInGroup;
                priorHandled = true;
            }

            let curY = this.y;
            for (let i = 0; i < cnt; i++) {
                child = this._parent.getChildAt(i);
                if (child.group !== this)
                    continue;

                if (this._excludeInvisibles && !child.internalVisible3) {
                    child.setSize(child._rawWidth + dw, child._rawHeight, true);
                    continue;
                }

                if (!priorHandled || i !== this._mainChildIndex) {
                    child.setSize(child._rawWidth + dw, Math.round(child._sizePercentInGroup / remainPercent * remainSize), true);
                    remainPercent -= child._sizePercentInGroup;
                    remainSize -= child.height;
                }

                child.yMin = curY;
                if (child.height !== 0)
                    curY += child.height + this._lineGap;
            }
        }

        this._updating &= 1;
    }

    protected override handleAlphaChanged(): void {
        if (this._underConstruct)
            return;

        const cnt = this._parent!.numChildren;
        for (let i = 0; i < cnt; i++) {
            const child = this._parent!.getChildAt(i);
            if (child.group === this)
                child.alpha = this.alpha;
        }
    }

    public override handleVisibleChanged(): void {
        if (!this._parent)
            return;

        const cnt = this._parent.numChildren;
        for (let i = 0; i < cnt; i++) {
            const child = this._parent.getChildAt(i);
            if (child.group === this)
                child.handleVisibleChanged();
        }
    }

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        this._layout = buffer.readByte();
        this._lineGap = buffer.readInt();
        this._columnGap = buffer.readInt();
        if (buffer.version >= 2) {
            this._excludeInvisibles = buffer.readBool();
            this._autoSizeDisabled = buffer.readBool();
            this._mainGridIndex = buffer.readInt();
        }
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!this.visible)
            this.handleVisibleChanged();
    }
}

registerKind('GGroup', GGroup);
