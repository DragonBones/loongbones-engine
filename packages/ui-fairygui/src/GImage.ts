import { GObject } from './GObject.js';
import { Image } from './display/Image.js';
import { FlipType, ObjectPropID } from './FieldTypes.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import { Texture } from 'pixi.js';

/**
 * 图片对象。底层是 display/Image（pixi Sprite 子类，带填充遮罩）。
 * flip 用 scaleX/scaleY = -1 实现，因此覆盖 handleXYChanged 补一次位移，
 * 否则镜像后会跑到自身包围盒左/上方。
 */
export class GImage extends GObject {
    /** 在 createDisplayObject() 里赋值，故用 declare 避免字段初始化器覆盖。 */
    private declare _content: Image;
    private _flip: FlipType = FlipType.None;
    private _scale9: boolean = false;
    private _tiling: boolean = false;

    public constructor() {
        super();
        this._flip = FlipType.None;
    }

    public get color(): number {
        return this._content.color;
    }

    public set color(value: number) {
        if (this._content.color !== value) {
            this._content.color = value;
            this.updateGear(4);
        }
    }

    public get flip(): FlipType {
        return this._flip;
    }

    public set flip(value: FlipType) {
        if (this._flip !== value) {
            this._flip = value;

            let sx = 1, sy = 1;
            if (this._flip === FlipType.Horizontal || this._flip === FlipType.Both)
                sx = -1;
            if (this._flip === FlipType.Vertical || this._flip === FlipType.Both)
                sy = -1;

            this._content.scale.set(sx, sy);
            this.handleXYChanged();
        }
    }

    public get fillMethod(): number {
        return this._content.fillMethod;
    }

    public set fillMethod(value: number) {
        this._content.fillMethod = value;
    }

    public get fillOrigin(): number {
        return this._content.fillOrigin;
    }

    public set fillOrigin(value: number) {
        this._content.fillOrigin = value;
    }

    public get fillClockwise(): boolean | undefined {
        return this._content.fillClockwise;
    }

    public set fillClockwise(value: boolean | undefined) {
        this._content.fillClockwise = value;
    }

    public get fillAmount(): number {
        return this._content.fillAmount;
    }

    public set fillAmount(value: number) {
        this._content.fillAmount = value;
    }

    public get texture(): Texture | null {
        return this._content.texture;
    }

    public set texture(value: Texture | null) {
        if (value) {
            this.sourceWidth = value.width;
            this.sourceHeight = value.height;
        }
        else {
            this.sourceWidth = 0;
            this.sourceHeight = 0;
        }
        this.initWidth = this.sourceWidth;
        this.initHeight = this.sourceHeight;

        this._scale9 = false;
        this._tiling = false;
        this._content.clearScale9();
        this._content.clearTiling();
        this._content.texture = value ?? Texture.EMPTY;
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();
        // 九宫格/平铺按目标尺寸排版；普通图保持旧行为，仅整图缩放由调用方处理
        if (this._scale9 || this._tiling)
            this._content.setContentSize(this._width, this._height);
    }

    protected override createDisplayObject(): void {
        this._content = new Image();
        this._content.eventMode = 'none';
        this.setDisplayObject(this._content);
    }

    /** 尺寸变化后让底层 Image 重算填充遮罩（Sprite 的缩放不产生事件，只能上层通知）。 */
    public override setSize(wv: number, hv: number, ignorePivot?: boolean): void {
        super.setSize(wv, hv, ignorePivot);
        this._content.refreshFill();
    }

    protected override handleXYChanged(): void {
        super.handleXYChanged();

        if (this._flip !== FlipType.None) {
            if (this._content.scale.x === -1)
                this._content.x += this.width;
            if (this._content.scale.y === -1)
                this._content.y += this.height;
        }
    }

    public override getProp(index: number): unknown {
        if (index === ObjectPropID.Color)
            return this.color;
        return super.getProp(index);
    }

    public override setProp(index: number, value: any): void {
        if (index === ObjectPropID.Color)
            this.color = value;
        else
            super.setProp(index, value);
    }

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        if (buffer.readBool())
            this.color = buffer.readColor();
        this.flip = buffer.readByte();
        this._content.fillMethod = buffer.readByte();
        if (this._content.fillMethod !== 0) {
            this._content.fillOrigin = buffer.readByte();
            this._content.fillClockwise = buffer.readBool();
            this._content.fillAmount = buffer.readFloat();
        }
    }

    public override constructFromResource(): void {
        let contentItem = this.packageItem!.getBranch();

        this.sourceWidth = contentItem.width;
        this.sourceHeight = contentItem.height;
        this.initWidth = this.sourceWidth;
        this.initHeight = this.sourceHeight;
        this.setSize(this.sourceWidth, this.sourceHeight);

        contentItem = contentItem.getHighResolution();

        const texture = contentItem.owner.getItemAsset(contentItem) as Texture | null;
        if (texture && contentItem.smoothing === false)
            texture.source.scaleMode = 'nearest';

        // 九宫格：按导出文件里的 scale9Grid 切边，四角不参与拉伸
        // 平铺：按原图重复铺满，不缩放（优先于九宫格）
        // 边距用 PackageItem 的原始尺寸换算（被 trim 过的图未做偏移修正，边框类底图通常不 trim）
        const grid = contentItem.scale9Grid;
        if (texture && contentItem.scaleByTile) {
            this._tiling = true;
            this._content.useTiling(texture);
        }
        else if (texture && grid) {
            this._scale9 = this._content.useScale9(texture, {
                left: grid.x,
                top: grid.y,
                right: contentItem.width - (grid.x + grid.width),
                bottom: contentItem.height - (grid.y + grid.height),
            });
            if (!this._scale9)
                this._content.texture = texture;
        }
        else {
            this._content.texture = texture ?? Texture.EMPTY;
        }

        this.setSize(this.sourceWidth, this.sourceHeight);
    }
}

registerKind('GImage', GImage);
