import { GComponent } from './GComponent.js';
import { GImage } from './GImage.js';

import { FillMethod, ObjectPropID, ProgressTitleType } from './FieldTypes.js';
import { GTimers } from './utils/GTimers.js';

import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GObject } from './GObject.js';

/**
 * 进度条。
 *
 * 约定三个内部子对象名：`title`（文本）、`bar`/`bar_v`（横/竖条）、`ani`（分段动画）。
 * 横向条优先走 GImage/GLoader 的 fillAmount（真正的裁剪填充，九宫格图不会变形），
 * 该对象没有填充能力时退回"改宽度"。
 *
 * egret 版的 tweenValue 依赖 GTween（未移植），这里用 GTimers 做等价线性补间：
 * 每次调用先杀掉上一个 tween，再按 16ms 步进逼近目标值。
 */
export class GProgressBar extends GComponent {
    private _min: number = 0;
    private _max: number = 100;
    private _value: number = 50;
    private _titleType: ProgressTitleType = ProgressTitleType.Percent;
    private _reverse: boolean = false;

    protected _titleObject: GObject | null = null;
    protected _aniObject: GObject | null = null;
    protected _barObjectH: GObject | null = null;
    protected _barObjectV: GObject | null = null;
    private _barMaxWidth: number = 0;
    private _barMaxHeight: number = 0;
    private _barMaxWidthDelta: number = 0;
    private _barMaxHeightDelta: number = 0;
    private _barStartX: number = 0;
    private _barStartY: number = 0;
    private _tweening: boolean = false;

    public constructor() {
        super();
    }

    public get titleType(): ProgressTitleType {
        return this._titleType;
    }

    public set titleType(value: ProgressTitleType) {
        if (this._titleType !== value) {
            this._titleType = value;
            this.update(this._value);
        }
    }

    public get min(): number {
        return this._min;
    }

    public set min(value: number) {
        if (this._min !== value) {
            this._min = value;
            this.update(this._value);
        }
    }

    public get max(): number {
        return this._max;
    }

    public set max(value: number) {
        if (this._max !== value) {
            this._max = value;
            this.update(this._value);
        }
    }

    public get value(): number {
        return this._value;
    }

    public set value(value: number) {
        if (this._value === value)
            return;
        this._tweening = false;
        this._value = value;
        this.update(value);
    }

    public tweenValue(value: number, duration: number): void {
        const oldValue = this._value;
        if (this._value !== value) {
            this._value = value;
            this._tweening = true;
        }

        if (duration <= 0 || oldValue === value) {
            this._tweening = false;
            this.update(value);
            return;
        }

        const start = oldValue;
        const delta = value - start;
        let elapsed = 0;
        const step = (): void => {
            elapsed += 16;
            const p = (elapsed / duration > 1 ? 1 : elapsed / duration);
            this.update(start + delta * p, false);
            if (p >= 1) {
                this._tweening = false;
                this.update(value, false);
                return;
            }
            if (this._tweening)
                GTimers.inst.add(16, 1, step, this);
        };
        this.update(start, false);
        GTimers.inst.add(16, 1, step, this);
    }

    public update(newValue: number, keepValue: boolean = true): void {
        if (keepValue)
            this._value = newValue;

        const raw = (newValue - this._min) / (this._max - this._min || 1);
        const percent = raw < 0 ? 0 : (raw > 1 ? 1 : raw);

        if (this._titleObject) {
            switch (this._titleType) {
                case ProgressTitleType.Percent:
                    this._titleObject.text = Math.floor(percent * 100) + '%';
                    break;
                case ProgressTitleType.ValueAndMax:
                    this._titleObject.text = Math.floor(newValue) + '/' + Math.floor(this._max);
                    break;
                case ProgressTitleType.Value:
                    this._titleObject.text = '' + Math.floor(newValue);
                    break;
                case ProgressTitleType.Max:
                    this._titleObject.text = '' + Math.floor(this._max);
                    break;
            }
        }

        const fullWidth = this.width - this._barMaxWidthDelta;
        const fullHeight = this.height - this._barMaxHeightDelta;

        if (!this._reverse) {
            if (this._barObjectH) {
                if (!this.setFillAmount(this._barObjectH, percent))
                    this._barObjectH.width = Math.round(fullWidth * percent);
            }
            if (this._barObjectV) {
                if (!this.setFillAmount(this._barObjectV, percent))
                    this._barObjectV.height = Math.round(fullHeight * percent);
            }
        }
        else {
            if (this._barObjectH) {
                if (!this.setFillAmount(this._barObjectH, 1 - percent)) {
                    this._barObjectH.width = Math.round(fullWidth * percent);
                    this._barObjectH.x = this._barStartX + (fullWidth - this._barObjectH.width);
                }
            }
            if (this._barObjectV) {
                if (!this.setFillAmount(this._barObjectV, 1 - percent)) {
                    this._barObjectV.height = Math.round(fullHeight * percent);
                    this._barObjectV.y = this._barStartY + (fullHeight - this._barObjectV.height);
                }
            }
        }

        if (this._aniObject)
            this._aniObject.setProp(ObjectPropID.Frame, Math.floor(percent * 100));
    }

    private setFillAmount(bar: GObject, percent: number): boolean {
        if (bar.isA('GImage')) {
            const img = bar as unknown as GImage;
            if (img.fillMethod !== FillMethod.None) {
                img.fillAmount = percent;
                return true;
            }
        }
        return false;
    }

    protected override constructExtension(buffer: ByteBuffer): void {
        buffer.seek(0, 6);

        this._titleType = buffer.readByte();
        this._reverse = buffer.readBool();

        this._titleObject = this.getChild('title');
        this._barObjectH = this.getChild('bar');
        this._barObjectV = this.getChild('bar_v');
        this._aniObject = this.getChild('ani');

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
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();

        if (this._barObjectH)
            this._barMaxWidth = this.width - this._barMaxWidthDelta;
        if (this._barObjectV)
            this._barMaxHeight = this.height - this._barMaxHeightDelta;
        if (!this._underConstruct)
            this.update(this._value);
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!buffer.seek(beginPos, 6)) {
            this.update(this._value);
            return;
        }
        if (buffer.readByte() !== this.packageItem!.objectType) {
            this.update(this._value);
            return;
        }

        this._value = buffer.readInt();
        this._max = buffer.readInt();
        if (buffer.version >= 2)
            this._min = buffer.readInt();

        this.update(this._value);
    }
}

registerKind('GProgressBar', GProgressBar);
