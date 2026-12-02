import type { Event } from './event/Event.js';
import { GObject } from './GObject.js';
import { RelationType } from './FieldTypes.js';

export class RelationDef {
    public percent: boolean = false;
    public type: number = 0;
    public axis: number = 0;

    public copyFrom(source: RelationDef): void {
        this.percent = source.percent;
        this.type = source.type;
        this.axis = source.axis;
    }
}

/**
 * 单条关联定义的持有者：一个 RelationItem 对应一个 target，
 * 内部可挂多条 RelationDef（如同时 Left_Left + Top_Top）。
 * 逻辑与 FairyGUI-egret 原版一致，仅把 egret 事件换成自研 Event。
 */
export class RelationItem {
    private _owner: GObject;
    private _target: GObject | null = null;
    private _defs: RelationDef[] = [];
    private _targetX: number = 0;
    private _targetY: number = 0;
    private _targetWidth: number = 0;
    private _targetHeight: number = 0;

    public constructor(owner: GObject) {
        this._owner = owner;
    }

    public get owner(): GObject {
        return this._owner;
    }

    public set target(value: GObject | null) {
        if (this._target !== value) {
            if (this._target)
                this.releaseRefTarget(this._target);
            this._target = value;
            if (this._target)
                this.addRefTarget(this._target);
        }
    }

    public get target(): GObject | null {
        return this._target;
    }

    public add(relationType: number, usePercent: boolean): void {
        if (relationType === RelationType.Size) {
            this.add(RelationType.Width, usePercent);
            this.add(RelationType.Height, usePercent);
            return;
        }

        const length = this._defs.length;
        for (let i = 0; i < length; i++) {
            if (this._defs[i].type === relationType)
                return;
        }

        this.internalAdd(relationType, usePercent);
    }

    public internalAdd(relationType: number, usePercent: boolean): void {
        if (relationType === RelationType.Size) {
            this.internalAdd(RelationType.Width, usePercent);
            this.internalAdd(RelationType.Height, usePercent);
            return;
        }

        const info = new RelationDef();
        info.percent = usePercent;
        info.type = relationType;
        // 左/右/宽度类走 x 轴（0），上/下/高度类走 y 轴（1）
        info.axis = (relationType <= RelationType.Right_Right
            || relationType === RelationType.Width
            || (relationType >= RelationType.LeftExt_Left && relationType <= RelationType.RightExt_Right)) ? 0 : 1;
        this._defs.push(info);

        // 中线关联要除以 2，百分比关联会算出小数坐标，这两种自动开启 pixelSnapping
        if (usePercent
            || relationType === RelationType.Left_Center
            || relationType === RelationType.Center_Center
            || relationType === RelationType.Right_Center
            || relationType === RelationType.Top_Middle
            || relationType === RelationType.Middle_Middle
            || relationType === RelationType.Bottom_Middle)
            this._owner.pixelSnapping = true;
    }

    public remove(relationType: number = 0): void {
        if (relationType === RelationType.Size) {
            this.remove(RelationType.Width);
            this.remove(RelationType.Height);
            return;
        }

        const dc = this._defs.length;
        for (let k = 0; k < dc; k++) {
            if (this._defs[k].type === relationType) {
                this._defs.splice(k, 1);
                break;
            }
        }
    }

    public copyFrom(source: RelationItem): void {
        this.target = source.target;

        this._defs.length = 0;
        const length = source._defs.length;
        for (let i = 0; i < length; i++) {
            const info2 = new RelationDef();
            info2.copyFrom(source._defs[i]);
            this._defs.push(info2);
        }
    }

    public dispose(): void {
        if (this._target) {
            this.releaseRefTarget(this._target);
            this._target = null;
        }
    }

    public get isEmpty(): boolean {
        return this._defs.length === 0;
    }

    public applyOnSelfResized(dWidth: number, dHeight: number, applyPivot: boolean): void {
        const ox = this._owner.x;
        const oy = this._owner.y;

        const length = this._defs.length;
        for (let i = 0; i < length; i++) {
            const info = this._defs[i];
            switch (info.type) {
                case RelationType.Center_Center:
                    this._owner.x -= (0.5 - (applyPivot ? this._owner.pivotX : 0)) * dWidth;
                    break;
                case RelationType.Right_Center:
                case RelationType.Right_Left:
                case RelationType.Right_Right:
                    this._owner.x -= (1 - (applyPivot ? this._owner.pivotX : 0)) * dWidth;
                    break;

                case RelationType.Middle_Middle:
                    this._owner.y -= (0.5 - (applyPivot ? this._owner.pivotY : 0)) * dHeight;
                    break;
                case RelationType.Bottom_Middle:
                case RelationType.Bottom_Top:
                case RelationType.Bottom_Bottom:
                    this._owner.y -= (1 - (applyPivot ? this._owner.pivotY : 0)) * dHeight;
                    break;
            }
        }

        if (ox !== this._owner.x || oy !== this._owner.y) {
            const dx = this._owner.x - ox;
            const dy = this._owner.y - oy;

            this._owner.updateGearFromRelations(1, dx, dy);
            this.owner.parent?.notifyTransitionsRelations(this._owner.id, dx, dy);
        }
    }

    private applyOnXYChanged(info: RelationDef, dx: number, dy: number): void {
        let tmp: number;

        switch (info.type) {
            case RelationType.Left_Left:
            case RelationType.Left_Center:
            case RelationType.Left_Right:
            case RelationType.Center_Center:
            case RelationType.Right_Left:
            case RelationType.Right_Center:
            case RelationType.Right_Right:
                this._owner.x += dx;
                break;

            case RelationType.Top_Top:
            case RelationType.Top_Middle:
            case RelationType.Top_Bottom:
            case RelationType.Middle_Middle:
            case RelationType.Bottom_Top:
            case RelationType.Bottom_Middle:
            case RelationType.Bottom_Bottom:
                this._owner.y += dy;
                break;

            case RelationType.Width:
            case RelationType.Height:
                break;

            case RelationType.LeftExt_Left:
            case RelationType.LeftExt_Right:
                if (this._owner !== this._target!.parent) {
                    tmp = this._owner.xMin;
                    this._owner.width = this._owner._rawWidth - dx;
                    this._owner.xMin = tmp + dx;
                }
                else
                    this._owner.width = this._owner._rawWidth - dx;
                break;

            case RelationType.RightExt_Left:
            case RelationType.RightExt_Right:
                if (this._owner !== this._target!.parent) {
                    tmp = this._owner.xMin;
                    this._owner.width = this._owner._rawWidth + dx;
                    this._owner.xMin = tmp;
                }
                else
                    this._owner.width = this._owner._rawWidth + dx;
                break;

            case RelationType.TopExt_Top:
            case RelationType.TopExt_Bottom:
                if (this._owner !== this._target!.parent) {
                    tmp = this._owner.yMin;
                    this._owner.height = this._owner._rawHeight - dy;
                    this._owner.yMin = tmp + dy;
                }
                else
                    this._owner.height = this._owner._rawHeight - dy;
                break;

            case RelationType.BottomExt_Top:
            case RelationType.BottomExt_Bottom:
                if (this._owner !== this._target!.parent) {
                    tmp = this._owner.yMin;
                    this._owner.height = this._owner._rawHeight + dy;
                    this._owner.yMin = tmp;
                }
                else
                    this._owner.height = this._owner._rawHeight + dy;
                break;
        }
    }

    private applyOnSizeChanged(info: RelationDef): void {
        let pos = 0, pivot = 0, delta = 0;
        let v: number, tmp: number;

        if (info.axis === 0) {
            if (this._target !== this._owner.parent) {
                pos = this._target!.x;
                if (this._target!.pivotAsAnchor)
                    pivot = this._target!.pivotX;
            }

            if (info.percent) {
                if (this._targetWidth !== 0)
                    delta = this._target!._width / this._targetWidth;
            }
            else
                delta = this._target!._width - this._targetWidth;
        }
        else {
            if (this._target !== this._owner.parent) {
                pos = this._target!.y;
                if (this._target!.pivotAsAnchor)
                    pivot = this._target!.pivotY;
            }

            if (info.percent) {
                if (this._targetHeight !== 0)
                    delta = this._target!._height / this._targetHeight;
            }
            else
                delta = this._target!._height - this._targetHeight;
        }

        switch (info.type) {
            case RelationType.Left_Left:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin - pos) * delta;
                else if (pivot !== 0)
                    this._owner.x += delta * (-pivot);
                break;
            case RelationType.Left_Center:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin - pos) * delta;
                else
                    this._owner.x += delta * (0.5 - pivot);
                break;
            case RelationType.Left_Right:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin - pos) * delta;
                else
                    this._owner.x += delta * (1 - pivot);
                break;
            case RelationType.Center_Center:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin + this._owner._rawWidth * 0.5 - pos) * delta - this._owner._rawWidth * 0.5;
                else
                    this._owner.x += delta * (0.5 - pivot);
                break;
            case RelationType.Right_Left:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin + this._owner._rawWidth - pos) * delta - this._owner._rawWidth;
                else if (pivot !== 0)
                    this._owner.x += delta * (-pivot);
                break;
            case RelationType.Right_Center:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin + this._owner._rawWidth - pos) * delta - this._owner._rawWidth;
                else
                    this._owner.x += delta * (0.5 - pivot);
                break;
            case RelationType.Right_Right:
                if (info.percent)
                    this._owner.xMin = pos + (this._owner.xMin + this._owner._rawWidth - pos) * delta - this._owner._rawWidth;
                else
                    this._owner.x += delta * (1 - pivot);
                break;

            case RelationType.Top_Top:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin - pos) * delta;
                else if (pivot !== 0)
                    this._owner.y += delta * (-pivot);
                break;
            case RelationType.Top_Middle:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin - pos) * delta;
                else
                    this._owner.y += delta * (0.5 - pivot);
                break;
            case RelationType.Top_Bottom:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin - pos) * delta;
                else
                    this._owner.y += delta * (1 - pivot);
                break;
            case RelationType.Middle_Middle:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin + this._owner._rawHeight * 0.5 - pos) * delta - this._owner._rawHeight * 0.5;
                else
                    this._owner.y += delta * (0.5 - pivot);
                break;
            case RelationType.Bottom_Top:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin + this._owner._rawHeight - pos) * delta - this._owner._rawHeight;
                else if (pivot !== 0)
                    this._owner.y += delta * (-pivot);
                break;
            case RelationType.Bottom_Middle:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin + this._owner._rawHeight - pos) * delta - this._owner._rawHeight;
                else
                    this._owner.y += delta * (0.5 - pivot);
                break;
            case RelationType.Bottom_Bottom:
                if (info.percent)
                    this._owner.yMin = pos + (this._owner.yMin + this._owner._rawHeight - pos) * delta - this._owner._rawHeight;
                else
                    this._owner.y += delta * (1 - pivot);
                break;

            case RelationType.Width:
                if (this._owner._underConstruct && this._owner === this._target!.parent)
                    v = this._owner.sourceWidth - this._target!.initWidth;
                else
                    v = this._owner._rawWidth - this._targetWidth;
                if (info.percent)
                    v = v * delta;
                if (this._target === this._owner.parent) {
                    if (this._owner.pivotAsAnchor) {
                        tmp = this._owner.xMin;
                        this._owner.setSize(this._target!._width + v, this._owner._rawHeight, true);
                        this._owner.xMin = tmp;
                    }
                    else
                        this._owner.setSize(this._target!._width + v, this._owner._rawHeight, true);
                }
                else
                    this._owner.width = this._target!._width + v;
                break;
            case RelationType.Height:
                if (this._owner._underConstruct && this._owner === this._target!.parent)
                    v = this._owner.sourceHeight - this._target!.initHeight;
                else
                    v = this._owner._rawHeight - this._targetHeight;
                if (info.percent)
                    v = v * delta;
                if (this._target === this._owner.parent) {
                    if (this._owner.pivotAsAnchor) {
                        tmp = this._owner.yMin;
                        this._owner.setSize(this._owner._rawWidth, this._target!._height + v, true);
                        this._owner.yMin = tmp;
                    }
                    else
                        this._owner.setSize(this._owner._rawWidth, this._target!._height + v, true);
                }
                else
                    this._owner.height = this._target!._height + v;
                break;

            case RelationType.LeftExt_Left:
                tmp = this._owner.xMin;
                if (info.percent)
                    v = pos + (tmp - pos) * delta - tmp;
                else
                    v = delta * (-pivot);
                this._owner.width = this._owner._rawWidth - v;
                this._owner.xMin = tmp + v;
                break;
            case RelationType.LeftExt_Right:
                tmp = this._owner.xMin;
                if (info.percent)
                    v = pos + (tmp - pos) * delta - tmp;
                else
                    v = delta * (1 - pivot);
                this._owner.width = this._owner._rawWidth - v;
                this._owner.xMin = tmp + v;
                break;
            case RelationType.RightExt_Left:
                tmp = this._owner.xMin;
                if (info.percent)
                    v = pos + (tmp + this._owner._rawWidth - pos) * delta - (tmp + this._owner._rawWidth);
                else
                    v = delta * (-pivot);
                this._owner.width = this._owner._rawWidth + v;
                this._owner.xMin = tmp;
                break;
            case RelationType.RightExt_Right:
                tmp = this._owner.xMin;
                if (info.percent) {
                    if (this._owner === this._target!.parent) {
                        if (this._owner._underConstruct)
                            this._owner.width = pos + this._target!._width - this._target!._width * pivot +
                                (this._owner.sourceWidth - pos - this._target!.initWidth + this._target!.initWidth * pivot) * delta;
                        else
                            this._owner.width = pos + (this._owner._rawWidth - pos) * delta;
                    }
                    else {
                        v = pos + (tmp + this._owner._rawWidth - pos) * delta - (tmp + this._owner._rawWidth);
                        this._owner.width = this._owner._rawWidth + v;
                        this._owner.xMin = tmp;
                    }
                }
                else {
                    if (this._owner === this._target!.parent) {
                        if (this._owner._underConstruct)
                            this._owner.width = this._owner.sourceWidth + (this._target!._width - this._target!.initWidth) * (1 - pivot);
                        else
                            this._owner.width = this._owner._rawWidth + delta * (1 - pivot);
                    }
                    else {
                        v = delta * (1 - pivot);
                        this._owner.width = this._owner._rawWidth + v;
                        this._owner.xMin = tmp;
                    }
                }
                break;
            case RelationType.TopExt_Top:
                tmp = this._owner.yMin;
                if (info.percent)
                    v = pos + (tmp - pos) * delta - tmp;
                else
                    v = delta * (-pivot);
                this._owner.height = this._owner._rawHeight - v;
                this._owner.yMin = tmp + v;
                break;
            case RelationType.TopExt_Bottom:
                tmp = this._owner.yMin;
                if (info.percent)
                    v = pos + (tmp - pos) * delta - tmp;
                else
                    v = delta * (1 - pivot);
                this._owner.height = this._owner._rawHeight - v;
                this._owner.yMin = tmp + v;
                break;
            case RelationType.BottomExt_Top:
                tmp = this._owner.yMin;
                if (info.percent)
                    v = pos + (tmp + this._owner._rawHeight - pos) * delta - (tmp + this._owner._rawHeight);
                else
                    v = delta * (-pivot);
                this._owner.height = this._owner._rawHeight + v;
                this._owner.yMin = tmp;
                break;
            case RelationType.BottomExt_Bottom:
                tmp = this._owner.yMin;
                if (info.percent) {
                    if (this._owner === this._target!.parent) {
                        if (this._owner._underConstruct)
                            this._owner.height = pos + this._target!._height - this._target!._height * pivot +
                                (this._owner.sourceHeight - pos - this._target!.initHeight + this._target!.initHeight * pivot) * delta;
                        else
                            this._owner.height = pos + (this._owner._rawHeight - pos) * delta;
                    }
                    else {
                        v = pos + (tmp + this._owner._rawHeight - pos) * delta - (tmp + this._owner._rawHeight);
                        this._owner.height = this._owner._rawHeight + v;
                        this._owner.yMin = tmp;
                    }
                }
                else {
                    if (this._owner === this._target!.parent) {
                        if (this._owner._underConstruct)
                            this._owner.height = this._owner.sourceHeight + (this._target!._height - this._target!.initHeight) * (1 - pivot);
                        else
                            this._owner.height = this._owner._rawHeight + delta * (1 - pivot);
                    }
                    else {
                        v = delta * (1 - pivot);
                        this._owner.height = this._owner._rawHeight + v;
                        this._owner.yMin = tmp;
                    }
                }
                break;
        }
    }

    private addRefTarget(target: GObject): void {
        if (target !== this._owner.parent)
            target.addEventListener(GObject.XY_CHANGED, this.__targetXYChanged, this);
        target.addEventListener(GObject.SIZE_CHANGED, this.__targetSizeChanged, this);
        target.addEventListener(GObject.SIZE_DELAY_CHANGE, this.__targetSizeWillChange, this);

        this._targetX = target.x;
        this._targetY = target.y;
        this._targetWidth = target._width;
        this._targetHeight = target._height;
    }

    private releaseRefTarget(target: GObject): void {
        target.removeEventListener(GObject.XY_CHANGED, this.__targetXYChanged, this);
        target.removeEventListener(GObject.SIZE_CHANGED, this.__targetSizeChanged, this);
        target.removeEventListener(GObject.SIZE_DELAY_CHANGE, this.__targetSizeWillChange, this);
    }

    private __targetXYChanged(_evt: Event): void {
        if (this._owner.relations.handling != null
            || (this._owner.group != null && this._owner.group._updating)) {
            this._targetX = this._target!.x;
            this._targetY = this._target!.y;
            return;
        }

        this._owner.relations.handling = this._target!;

        const ox = this._owner.x;
        const oy = this._owner.y;
        const dx = this._target!.x - this._targetX;
        const dy = this._target!.y - this._targetY;
        const length = this._defs.length;
        for (let i = 0; i < length; i++)
            this.applyOnXYChanged(this._defs[i], dx, dy);
        this._targetX = this._target!.x;
        this._targetY = this._target!.y;

        if (ox !== this._owner.x || oy !== this._owner.y) {
            const ddx = this._owner.x - ox;
            const ddy = this._owner.y - oy;

            this._owner.updateGearFromRelations(1, ddx, ddy);
            this.owner.parent?.notifyTransitionsRelations(this._owner.id, ddx, ddy);
        }
        this._owner.relations.handling = null;
    }

    private __targetSizeChanged(_evt: Event): void {
        if (this._owner.relations.handling != null)
            return;

        this._owner.relations.handling = this._target!;

        const ox = this._owner.x;
        const oy = this._owner.y;
        const ow = this._owner._rawWidth;
        const oh = this._owner._rawHeight;
        const length = this._defs.length;
        for (let i = 0; i < length; i++)
            this.applyOnSizeChanged(this._defs[i]);
        this._targetWidth = this._target!._width;
        this._targetHeight = this._target!._height;

        if (ox !== this._owner.x || oy !== this._owner.y) {
            const ddx = this._owner.x - ox;
            const ddy = this._owner.y - oy;

            this._owner.updateGearFromRelations(1, ddx, ddy);
            this.owner.parent?.notifyTransitionsRelations(this._owner.id, ddx, ddy);
        }

        if (ow !== this._owner._rawWidth || oh !== this._owner._rawHeight) {
            const ddw = this._owner._rawWidth - ow;
            const ddh = this._owner._rawHeight - oh;

            this._owner.updateGearFromRelations(2, ddw, ddh);
        }

        this._owner.relations.handling = null;
    }

    private __targetSizeWillChange(_evt: Event): void {
        this._owner.relations.sizeDirty = true;
    }
}
