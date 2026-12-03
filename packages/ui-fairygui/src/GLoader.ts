import { GObject } from './GObject.js';
import { GComponent } from './GComponent.js';
import { UIContainer } from './display/UIContainer.js';
import { MovieClip } from './display/MovieClip.js';
import { AlignType, LoaderFillType, ObjectPropID, PackageItemType, VertAlignType } from './FieldTypes.js';
import { UIPackage } from './UIPackage.js';
import { registerKind } from './utils/Kind.js';
import { Assets, Texture } from 'pixi.js';

import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { PackageItem } from './PackageItem.js';

/**
 * 加载器：一个"内容槽"，可以是图集里的图、序列帧、另一个组件、或外部 URL 的图片。
 *
 * - 内容载体沿用 `display/MovieClip`（它继承 Image，天然支持 fill 裁剪），与 egret 版结构一致。
 * - `ui://` 走 UIPackage 同步取资源；外部 URL 走 pixi `Assets.load`（异步），用 token 防竞态。
 * - 九宫格（scale9Grid）已接 NineSliceSprite：图集图按 scale9Grid 切边，拉伸时不糊角；
 *   平铺（scaleByTile）走 TilingSprite，按原图尺寸重复铺满。
 * - 失败占位（UIConfig.loaderErrorSign + GObjectPool）暂未移植，失败只 `console.warn` 并留空。
 */
export class GLoader extends GObject {
    protected _url: string = '';
    protected _align: AlignType = AlignType.Left;
    protected _verticalAlign: VertAlignType = VertAlignType.Top;
    protected _autoSize: boolean = false;
    protected _fill: LoaderFillType = LoaderFillType.None;
    protected _shrinkOnly: boolean = false;
    protected _showErrorSign: boolean = true;

    protected declare _container: UIContainer;
    protected declare _content: MovieClip;

    protected _contentItem: PackageItem | null = null;
    protected _content2: GComponent | null = null;
    protected _updatingLayout: boolean = false;
    protected _loadToken: number = 0;

    public constructor() {
        super();
    }

    protected override createDisplayObject(): void {
        this._container = new UIContainer();
        this.setDisplayObject(this._container);

        this._content = new MovieClip();
        this._content.eventMode = 'none';
        this._container.addChild(this._content);
    }

    public get url(): string {
        return this._url;
    }

    public set url(value: string) {
        if (this._url === value)
            return;

        this.clearContent();

        this._url = value;
        this.loadContent();
        this.updateGear(7);
    }

    public override get icon(): string | null {
        return this._url;
    }

    public override set icon(value: string | null) {
        this.url = value ?? '';
    }

    public get align(): AlignType {
        return this._align;
    }

    public set align(value: AlignType) {
        if (this._align !== value) {
            this._align = value;
            this.updateLayout();
        }
    }

    public get verticalAlign(): VertAlignType {
        return this._verticalAlign;
    }

    public set verticalAlign(value: VertAlignType) {
        if (this._verticalAlign !== value) {
            this._verticalAlign = value;
            this.updateLayout();
        }
    }

    public get fill(): LoaderFillType {
        return this._fill;
    }

    public set fill(value: LoaderFillType) {
        if (this._fill !== value) {
            this._fill = value;
            this.updateLayout();
        }
    }

    public get shrinkOnly(): boolean {
        return this._shrinkOnly;
    }

    public set shrinkOnly(value: boolean) {
        if (this._shrinkOnly !== value) {
            this._shrinkOnly = value;
            this.updateLayout();
        }
    }

    public get autoSize(): boolean {
        return this._autoSize;
    }

    public set autoSize(value: boolean) {
        if (this._autoSize !== value) {
            this._autoSize = value;
            this.updateLayout();
        }
    }

    public get showErrorSign(): boolean {
        return this._showErrorSign;
    }

    public set showErrorSign(value: boolean) {
        this._showErrorSign = value;
    }

    public get playing(): boolean {
        return this._content.playing;
    }

    public set playing(value: boolean) {
        if (this._content.playing !== value) {
            this._content.playing = value;
            this.updateGear(5);
        }
    }

    public get frame(): number {
        return this._content.frame;
    }

    public set frame(value: number) {
        if (this._content.frame !== value) {
            this._content.frame = value;
            this.updateGear(5);
        }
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

    public get content(): MovieClip {
        return this._content;
    }

    public get component(): GComponent | null {
        return this._content2;
    }

    public get texture(): Texture | null {
        return this._content.texture;
    }

    public set texture(value: Texture | null) {
        this.clearContent();
        this._url = '';
        this._content.texture = value ?? Texture.EMPTY;
        if (value) {
            this.sourceWidth = value.width;
            this.sourceHeight = value.height;
        }
        else {
            this.sourceWidth = 0;
            this.sourceHeight = 0;
        }
        this.updateLayout();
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

    protected loadContent(): void {
        if (!this._url)
            return;

        if (this._url.startsWith('ui://'))
            this.loadFromPackage(this._url);
        else
            this.loadExternal();
    }

    protected loadFromPackage(itemURL: string): void {
        this._contentItem = UIPackage.getItemByURL(itemURL);
        if (!this._contentItem) {
            this.setErrorState(itemURL);
            return;
        }

        this._contentItem = this._contentItem.getBranch();
        this.sourceWidth = this._contentItem.width;
        this.sourceHeight = this._contentItem.height;
        this._contentItem = this._contentItem.getHighResolution();

        if (this._autoSize)
            this.setSize(this.sourceWidth, this.sourceHeight);

        const pi = this._contentItem;
        if (pi.type === PackageItemType.Image) {
            const tex = pi.owner.getItemAsset(pi) as Texture | null;
            if (!tex) {
                this.setErrorState(itemURL);
                return;
            }
            this._content.texture = tex;
            if (pi.smoothing === false)
                tex.source.scaleMode = 'nearest';
            // 九宫格/平铺底图：拉伸时角不糊，或按原图重复铺满
            const grid = pi.scale9Grid;
            if (pi.scaleByTile) {
                this._content.useTiling(tex);
            }
            else if (grid) {
                this._content.useScale9(tex, {
                    left: grid.x,
                    top: grid.y,
                    right: pi.width - (grid.x + grid.width),
                    bottom: pi.height - (grid.y + grid.height),
                });
            }
            this.updateLayout();
        }
        else if (pi.type === PackageItemType.MovieClip) {
            const mc = this._content;
            mc.interval = pi.interval ?? 0;
            mc.swing = pi.swing ?? false;
            mc.repeatDelay = pi.repeatDelay ?? 0;
            mc.frames = (pi.frames ?? []) as never;
            this.updateLayout();
        }
        else if (pi.type === PackageItemType.Component) {
            const obj = UIPackage.createObjectFromURL(itemURL);
            if (!obj || !obj.isA('GComponent')) {
                obj?.dispose();
                this.setErrorState(itemURL);
                return;
            }
            this._content2 = obj as GComponent;
            this._container.addChild(this._content2.displayObject);
            this.updateLayout();
        }
        else {
            this.setErrorState(itemURL);
        }
    }

    protected loadExternal(): void {
        const url = this._url;
        const token = ++this._loadToken;
        Assets.load(url).then(
            (res: Texture) => {
                if (token !== this._loadToken || url !== this._url)
                    return;
                this.onExternalLoadSuccess(res);
            },
            () => {
                if (token !== this._loadToken || url !== this._url)
                    return;
                this.setErrorState(url);
            }
        );
    }

    protected onExternalLoadSuccess(texture: Texture): void {
        this._content.frames = [];
        this._content.texture = texture;
        this.sourceWidth = texture.width;
        this.sourceHeight = texture.height;
        this.updateLayout();
    }

    protected setErrorState(url: string): void {
        this.clearErrorState();
        console.warn(`[GLoader] 资源加载失败: ${url}`);
    }

    protected clearErrorState(): void {
        // 错误占位（UIConfig.loaderErrorSign）尚未移植
    }

    private updateLayout(): void {
        if (!this._content2 && !this._content) {
            if (this._autoSize) {
                this._updatingLayout = true;
                this.setSize(50, 30);
                this._updatingLayout = false;
            }
            return;
        }

        let cw = this.sourceWidth;
        let ch = this.sourceHeight;

        if (this._autoSize) {
            this._updatingLayout = true;
            if (cw === 0)
                cw = 50;
            if (ch === 0)
                ch = 30;
            this.setSize(cw, ch);
            this._updatingLayout = false;

            if (cw === this._width && ch === this._height) {
                if (this._content2) {
                    this._content2.setXY(0, 0);
                    this._content2.setScale(1, 1);
                }
                else {
                    this._content.x = 0;
                    this._content.y = 0;
                    this._content.setContentSize(cw, ch);
                }
                return;
            }
        }

        let sx = 1, sy = 1;
        if (this._fill !== LoaderFillType.None) {
            sx = this.width / this.sourceWidth;
            sy = this.height / this.sourceHeight;

            if (sx !== 1 || sy !== 1) {
                if (this._fill === LoaderFillType.ScaleMatchHeight)
                    sx = sy;
                else if (this._fill === LoaderFillType.ScaleMatchWidth)
                    sy = sx;
                else if (this._fill === LoaderFillType.Scale) {
                    if (sx > sy)
                        sx = sy;
                    else
                        sy = sx;
                }
                else if (this._fill === LoaderFillType.ScaleNoBorder) {
                    if (sx > sy)
                        sy = sx;
                    else
                        sx = sy;
                }
                if (this._shrinkOnly) {
                    if (sx > 1)
                        sx = 1;
                    if (sy > 1)
                        sy = 1;
                }
                cw = this.sourceWidth * sx;
                ch = this.sourceHeight * sy;
            }
        }

        if (this._content2)
            this._content2.setScale(sx, sy);
        else
            this._content.setContentSize(cw, ch);

        let nx: number, ny: number;
        if (this._align === AlignType.Center)
            nx = Math.floor((this.width - cw) / 2);
        else if (this._align === AlignType.Right)
            nx = this.width - cw;
        else
            nx = 0;

        if (this._verticalAlign === VertAlignType.Middle)
            ny = Math.floor((this.height - ch) / 2);
        else if (this._verticalAlign === VertAlignType.Bottom)
            ny = this.height - ch;
        else
            ny = 0;

        if (this._content2)
            this._content2.setXY(nx, ny);
        else {
            this._content.x = nx;
            this._content.y = ny;
        }
    }

    private clearContent(): void {
        this.clearErrorState();

        this._content.frames = [];
        this._content.clearScale9();
        this._content.clearTiling();
        this._content.texture = Texture.EMPTY;

        if (this._content2) {
            this._container.removeChild(this._content2.displayObject);
            this._content2.dispose();
            this._content2 = null;
        }
        this._contentItem = null;
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();

        if (!this._updatingLayout)
            this.updateLayout();
    }

    public override getProp(index: number): unknown {
        switch (index) {
            case ObjectPropID.Color:
                return this.color;
            case ObjectPropID.Playing:
                return this.playing;
            case ObjectPropID.Frame:
                return this.frame;
            case ObjectPropID.TimeScale:
                return this._content.timeScale;
            default:
                return super.getProp(index);
        }
    }

    public override setProp(index: number, value: any): void {
        switch (index) {
            case ObjectPropID.Color:
                this.color = value as number;
                break;
            case ObjectPropID.Playing:
                this.playing = !!value;
                break;
            case ObjectPropID.Frame:
                this.frame = value as number;
                break;
            case ObjectPropID.TimeScale:
                this._content.timeScale = value as number;
                break;
            case ObjectPropID.DeltaTime:
                this._content.advance(value as number);
                break;
            default:
                super.setProp(index, value);
                break;
        }
    }

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        this._url = buffer.readS() ?? '';
        this._align = buffer.readByte();
        this._verticalAlign = buffer.readByte();
        this._fill = buffer.readByte();
        this._shrinkOnly = buffer.readBool();
        this._autoSize = buffer.readBool();
        this._showErrorSign = buffer.readBool();
        this._content.playing = buffer.readBool();
        this._content.frame = buffer.readInt();

        if (buffer.readBool())
            this.color = buffer.readColor();

        this._content.fillMethod = buffer.readByte();
        if (this._content.fillMethod !== 0) {
            this._content.fillOrigin = buffer.readByte();
            this._content.fillClockwise = buffer.readBool();
            this._content.fillAmount = buffer.readFloat();
        }

        if (this._url)
            this.loadContent();
    }
}

registerKind('GLoader', GLoader);
