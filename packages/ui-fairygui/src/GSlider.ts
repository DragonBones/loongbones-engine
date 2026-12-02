import { Point } from 'pixi.js';
import { GComponent } from './GComponent.js';
import { GTextField } from './GTextField.js';
import { ObjectPropID, ProgressTitleType } from './FieldTypes.js';
import { UIEvent } from './event/UIEvent.js';
import { StateChangeEvent } from './event/StateChangeEvent.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GObject } from './GObject.js';

/**
 * 滑动条。
 *
 * 结构约定：`title`（文本）、`bar`/`bar_v`（已走过部分）、`grip`（把手）。
 * 交互两条路径：拖把手（相对位移）、点轨道（跳到点击处，`changeOnClick` 控制）。
 *
 * 与 egret 版的差异：拖动时 move 监听挂在 slider 自身 displayObject 而不是 `stage`——
 * pixi 的 move 沿命中链派发，挂 stage 上游容器收不到（ScrollPane 那边已经踩过）。
 */
export class GSlider extends GComponent {
    private _min: number = 0;
    private _max: number = 100;
    private _value: number = 50;
    private _titleType: ProgressTitleType = ProgressTitleType.Percent;
    private _reverse: boolean = false;
    private _wholeNumbers: boolean = false;

    private _titleObject: GObject | null = null;
    private _barObjectH: GObject | null = null;
    private _barObjectV: GObject | null = null;
    private _barMaxWidth: number = 0;
    private _barMaxHeight: number = 0;
    private _barMaxWidthDelta: number = 0;
    private _barMaxHeightDelta: number = 0;
    private _barStartX: number = 0;
    private _barStartY: number = 0;
    private _gripObject: GObject | null = null;

    private _clickPos: Point = new Point();
    private _clickPercent: number = 0;

    public changeOnClick: boolean = true;
    public canDrag: boolean = true;

    public constructor() {
        super();
    }

    public get titleType(): ProgressTitleType {
        return this._titleType;
    }

    public set titleType(value: ProgressTitleType) {
        this._titleType = value;
    }

    public get wholeNumbers(): boolean {
        return this._wholeNumbers;
    }

    public set wholeNumbers(value: boolean) {
        if (this._wholeNumbers !== value) {
            this._wholeNumbers = value;
            this.update();
        }
    }

    public get min(): number {
        return this._min;
    }

    public set min(value: number) {
        if (this._min !== value) {
            this._min = value;
            this.update();
        }
    }

    public get max(): number {
        return this._max;
    }

    public set max(value: number) {
        if (this._max !== value) {
            this._max = value;
            this.update();
        }
    }

    public get value(): number {
        return this._value;
    }

    public set value(value: number) {
        if (this._value !== value) {
            this._value = value;
            this.update();
        }
    }

    public get gripObject(): GObject | null {
        return this._gripObject;
    }

    public get titleObject(): GObject | null {
        return this._titleObject;
    }

    public get barObjectH(): GObject | null {
        return this._barObjectH;
    }

    public get barObjectV(): GObject | null {
        return this._barObjectV;
    }

    public update(): void {
        this.updateWithPercent((this._value - this._min) / (this._max - this._min || 1));
    }

    private updateWithPercent(percent: number, manual?: boolean): void {
        percent = percent < 0 ? 0 : (percent > 1 ? 1 : percent);

        if (manual) {
            let newValue = this._min + (this._max - this._min) * percent;
            newValue = newValue < this._min ? this._min : (newValue > this._max ? this._max : newValue);
            if (this._wholeNumbers) {
                newValue = Math.round(newValue);
                percent = (newValue - this._min) / (this._max - this._min || 1);
                percent = percent < 0 ? 0 : (percent > 1 ? 1 : percent);
            }
            if (newValue !== this._value) {
                this._value = newValue;
                this.dispatchEvent(new StateChangeEvent(StateChangeEvent.CHANGED));
            }
        }

        if (this._titleObject) {
            switch (this._titleType) {
                case ProgressTitleType.Percent:
                    this._titleObject.text = Math.floor(percent * 100) + '%';
                    break;
                case ProgressTitleType.ValueAndMax:
                    this._titleObject.text = this._value + '/' + this._max;
                    break;
                case ProgressTitleType.Value:
                    this._titleObject.text = '' + this._value;
                    break;
                case ProgressTitleType.Max:
                    this._titleObject.text = '' + this._max;
                    break;
            }
        }

        const fullWidth = this.width - this._barMaxWidthDelta;
        const fullHeight = this.height - this._barMaxHeightDelta;

        if (!this._reverse) {
            if (this._barObjectH)
                this._barObjectH.width = Math.round(fullWidth * percent);
            if (this._barObjectV)
                this._barObjectV.height = Math.round(fullHeight * percent);
        }
        else {
            if (this._barObjectH) {
                this._barObjectH.width = Math.round(fullWidth * percent);
                this._barObjectH.x = this._barStartX + (fullWidth - this._barObjectH.width);
            }
            if (this._barObjectV) {
                this._barObjectV.height = Math.round(fullHeight * percent);
                this._barObjectV.y = this._barStartY + (fullHeight - this._barObjectV.height);
            }
        }
    }

    protected override constructExtension(buffer: ByteBuffer): void {
        buffer.seek(0, 6);

        this._titleType = buffer.readByte();
        this._reverse = buffer.readBool();
        if (buffer.version >= 2) {
            this._wholeNumbers = buffer.readBool();
            this.changeOnClick = buffer.readBool();
        }

        this._titleObject = this.getChild('title');
        this._barObjectH = this.getChild('bar');
        this._barObjectV = this.getChild('bar_v');
        this._gripObject = this.getChild('grip');

        if (this._barObjectH) {
            this._barMaxWidth = this._barObjectH.width;
            this._barMaxWidthDelta = this.width - this._barMaxWidth;
            this._barStartX = this._barObjectH.x;
        }
        if (this._barObjectV) {
            this._barMaxHeight = this._barObjectV.height;
            this._barMaxHeightDelta = this.height - this._barMaxHeight;
            this._barStartY = this._barObjectV.y;
        }

        if (this._gripObject)
            this._gripObject.addEventListener(UIEvent.TOUCH_BEGIN, this.__gripMouseDown, this);

        this.addEventListener(UIEvent.TOUCH_BEGIN, this.__barMouseDown, this);
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();

        if (this._barObjectH)
            this._barMaxWidth = this.width - this._barMaxWidthDelta;
        if (this._barObjectV)
            this._barMaxHeight = this.height - this._barMaxHeightDelta;
        if (!this._underConstruct)
            this.update();
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!buffer.seek(beginPos, 6)) {
            this.update();
            return;
        }
        if (buffer.readByte() !== this.packageItem!.objectType) {
            this.update();
            return;
        }

        this._value = buffer.readInt();
        this._max = buffer.readInt();
        if (buffer.version >= 2)
            this._min = buffer.readInt();

        this.update();
    }

    public override getProp(index: number): unknown {
        if (index === ObjectPropID.Color) {
            const tf = this._titleObject && this._titleObject.isA('GTextField') ? this._titleObject as GTextField : null;
            return tf ? tf.color : 0;
        }
        return super.getProp(index);
    }

    public override setProp(index: number, value: any): void {
        if (index === ObjectPropID.Color && this._titleObject && this._titleObject.isA('GTextField'))
            (this._titleObject as GTextField).color = value as number;
        else
            super.setProp(index, value);
    }

    private __gripMouseDown(e: any): void {
        this.canDrag = true;
        e.stopPropagation?.();

        this._clickPos = this.globalToLocal(e.global.x, e.global.y, this._clickPos);
        this._clickPercent = (this._value - this._min) / (this._max - this._min || 1);

        this.displayObject.on('pointermove', this.__gripMouseMove, this);
        this.displayObject.on('pointerup', this.__gripMouseUp, this);
        this.displayObject.on('pointerupoutside', this.__gripMouseUp, this);
    }

    private __gripMouseMove(e: any): void {
        if (!this.canDrag)
            return;

        const pt = this.globalToLocal(e.global.x, e.global.y);
        let deltaX = pt.x - this._clickPos.x;
        let deltaY = pt.y - this._clickPos.y;
        if (this._reverse) {
            deltaX = -deltaX;
            deltaY = -deltaY;
        }

        let percent: number;
        if (this._barObjectH && this._barMaxWidth)
            percent = this._clickPercent + deltaX / this._barMaxWidth;
        else
            percent = this._clickPercent + deltaY / this._barMaxHeight;
        this.updateWithPercent(percent, true);
    }

    private __gripMouseUp(_e: any): void {
        this.displayObject.off('pointermove', this.__gripMouseMove, this);
        this.displayObject.off('pointerup', this.__gripMouseUp, this);
        this.displayObject.off('pointerupoutside', this.__gripMouseUp, this);
    }

    private __barMouseDown(e: any): void {
        if (!this.changeOnClick || !this._gripObject)
            return;

        const pt = this._gripObject.globalToLocal(e.global.x, e.global.y);
        let percent = (this._value - this._min) / (this._max - this._min || 1);
        let delta = 0;
        if (this._barObjectH && this._barMaxWidth)
            delta = pt.x / this._barMaxWidth;
        if (this._barObjectV && this._barMaxHeight)
            delta = pt.y / this._barMaxHeight;
        if (this._reverse)
            percent -= delta;
        else
            percent += delta;
        this.updateWithPercent(percent, true);
    }
}

registerKind('GSlider', GSlider);
