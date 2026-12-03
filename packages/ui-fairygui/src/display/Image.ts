import { Graphics, NineSliceSprite, Sprite, Texture, TilingSprite } from 'pixi.js';
import { FillMethod } from '../FieldTypes.js';
import { GTimers } from '../utils/GTimers.js';
import { fillImage } from './FillUtils.js';

/** 九宫格边距（纹理像素）。四角不拉伸，中间与四条边按目标尺寸铺开 */
export interface Scale9Insets {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export class Image extends Sprite {
    private _fillMethod: number = 0;
    private _fillOrigin: number = 0;
    private _fillAmount: number = 0;
    private _fillClockwise?: boolean;
    private _mask?: Graphics;
    private _maskDirtyFlag?: boolean;

    private _nine: NineSliceSprite | null = null;
    private _nineTexture: Texture | null = null;
    private _nineInsets: Scale9Insets | null = null;

    private _tiling: TilingSprite | null = null;
    private _tilingTexture: Texture | null = null;

    public constructor() {
        super();
    }

    /**
     * 启用九宫格渲染。
     *
     * pixi 的 Sprite 只会整图缩放（角跟着拉伸，所以按钮/面板边框会糊），
     * 九宫格改由 NineSliceSprite 绘制：自身 texture 清空，改成子对象。
     * 边距加起来超过纹理尺寸时（数据坏了）返回 false，调用方退回整图拉伸。
     *
     * 注：v8 之后 Sprite 严格来说不是 Container，addChild 会打一条弃用警告；
     * 目前 8.x 仍允许，且子对象确实进了渲染树。等 pixi 真移除时再换成外层 Container。
     */
    public useScale9(texture: Texture, insets: Scale9Insets): boolean {
        if (this._tiling)
            this.clearTiling();
        const left = Math.max(0, Math.round(insets.left));
        const top = Math.max(0, Math.round(insets.top));
        const right = Math.max(0, Math.round(insets.right));
        const bottom = Math.max(0, Math.round(insets.bottom));
        if (left + right >= texture.width || top + bottom >= texture.height)
            return false;

        if (!this._nine) {
            this._nine = new NineSliceSprite({
                texture,
                leftWidth: left,
                topHeight: top,
                rightWidth: right,
                bottomHeight: bottom,
            });
            this._nine.eventMode = 'none';
            this._nine.label = 'img-scale9';
            this.addChild(this._nine);
        }
        else {
            this._nine.texture = texture;
            this._nine.leftWidth = left;
            this._nine.topHeight = top;
            this._nine.rightWidth = right;
            this._nine.bottomHeight = bottom;
        }

        this._nineTexture = texture;
        this._nineInsets = { left, top, right, bottom };
        // 自身不再整图画一遍，否则九宫格与拉伸图会叠在一起
        this.texture = Texture.EMPTY;
        return true;
    }

    /** 关闭九宫格，恢复成普通整图 */
    public clearScale9(): void {
        if (!this._nine)
            return;
        this.removeChild(this._nine);
        this._nine.destroy({ texture: false, textureSource: false });
        this._nine = null;
        const texture = this._nineTexture;
        this._nineTexture = null;
        this._nineInsets = null;
        if (texture)
            this.texture = texture;
    }

    public get scale9Active(): boolean {
        return this._nine !== null;
    }

    public get scale9Insets(): Scale9Insets | null {
        return this._nineInsets;
    }

    /** 目标尺寸：九宫格/平铺走各自尺寸，普通图仍按 Sprite 缩放 */
    public setContentSize(w: number, h: number): void {
        if (this._nine) {
            this._nine.width = w;
            this._nine.height = h;
            return;
        }
        if (this._tiling) {
            this._tiling.width = w;
            this._tiling.height = h;
            return;
        }
        this.width = w;
        this.height = h;
    }

    /**
     * 平铺渲染（scaleByTile）：按原图尺寸重复铺满目标区域，不缩放。
     * 与九宫格互斥，启用时会关掉九宫格。
     */
    public useTiling(texture: Texture): void {
        if (this._nine)
            this.clearScale9();

        if (!this._tiling) {
            this._tiling = new TilingSprite({
                texture,
                width: texture.width,
                height: texture.height,
            });
            this._tiling.eventMode = 'none';
            this._tiling.label = 'img-tiling';
            this.addChild(this._tiling);
        }
        else {
            this._tiling.texture = texture;
        }

        this._tilingTexture = texture;
        this.texture = Texture.EMPTY;
    }

    public clearTiling(): void {
        if (!this._tiling)
            return;
        this.removeChild(this._tiling);
        this._tiling.destroy({ texture: false, textureSource: false });
        this._tiling = null;
        const texture = this._tilingTexture;
        this._tilingTexture = null;
        if (texture)
            this.texture = texture;
    }

    public get tilingActive(): boolean {
        return this._tiling !== null;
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
