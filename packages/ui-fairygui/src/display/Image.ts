import { Graphics, Sprite } from 'pixi.js';
import { FillMethod } from '../FieldTypes.js';
import { GTimers } from '../utils/GTimers.js';
import { fillImage } from './FillUtils.js';

export class Image extends Sprite {
    private _fillMethod: number = 0;
    private _fillOrigin: number = 0;
    private _fillAmount: number = 0;
    private _fillClockwise?: boolean;
    private _mask?: Graphics;
    private _maskDirtyFlag?: boolean;

    public constructor() {
        super();
    }

    public get color(): number {
        return this.tint;
    }

    public set color(value: number) {
        this.tint = value;
    }

    public get fillMethod(): FillMethod {
        return this._fillMethod;
    }

    public set fillMethod(value: FillMethod) {
        if (this._fillMethod !== value) {
            this._fillMethod = value;

            if (this._fillMethod !== 0) {
                if (!this._mask) {
                    // mask 必须是本 Sprite 的子对象：pixi 的遮罩按 mask 的世界变换生效，
                    // 挂在场景树之外时它的世界变换是单位矩阵，会与本精灵的实际位置错开，
                    // 结果就是整张图被裁成空（Cooldown 的 60×60 环只显示边框就是这个坑）。
                    this._mask = new Graphics();
                    // 子对象形式的遮罩也会进命中测试，必须排除，否则填充图会挡住上层点击。
                    this._mask.eventMode = 'none';
                    this._mask.interactiveChildren = false;
                    this._mask.label = 'img-mask';
                    this.addChild(this._mask);
                }
                this.mask = this._mask!;
                this.markChanged();
            }
            else if (this.mask) {
                this._mask!.clear();
                this.mask = null;
            }
        }
    }

    public get fillOrigin(): number {
        return this._fillOrigin;
    }

    public set fillOrigin(value: number) {
        if (this._fillOrigin !== value) {
            this._fillOrigin = value;
            if (this._fillMethod !== 0)
                this.markChanged();
        }
    }

    public get fillClockwise(): boolean | undefined {
        return this._fillClockwise;
    }

    public set fillClockwise(value: boolean | undefined) {
        if (this._fillClockwise !== value) {
            this._fillClockwise = value;
            if (this._fillMethod !== 0)
                this.markChanged();
        }
    }

    public get fillAmount(): number {
        return this._fillAmount;
    }

    public set fillAmount(value: number) {
        if (this._fillAmount !== value) {
            this._fillAmount = value;
            if (this._fillMethod !== 0)
                this.markChanged();
        }
    }

    /** 尺寸变化后重算填充遮罩：pixi 的 Sprite 尺寸靠缩放实现，不会触发任何事件，必须由上层显式通知。 */
    public refreshFill(): void {
        if (this._fillMethod !== 0)
            this.markChanged();
    }

    private markChanged(): void {
        if (!this._maskDirtyFlag) {
            this._maskDirtyFlag = true;
            GTimers.inst.callLater(this.doFill, this);
        }
    }

    private doFill(): void {
        this._maskDirtyFlag = false;

        if (!this._mask)
            return;

        const w = this.texture?.width ?? this.width;
        const h = this.texture?.height ?? this.height;
        const g = this._mask;
        g.clear();

        if (w === 0 || h === 0)
            return;

        const points = fillImage(w, h, this._fillMethod, this._fillOrigin, this._fillClockwise ?? false, this._fillAmount);
        if (!points)
            return;

        g.poly(points).fill(0xffffff);
    }
}
