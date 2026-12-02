import { GObject } from './GObject.js';
import { MovieClip } from './display/MovieClip.js';
import { ObjectPropID } from './FieldTypes.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 序列帧对象。底层 display/MovieClip 用 GTimers（pixi Ticker）驱动，
 * 与 egret 版的 ENTER_FRAME 语义等价。
 */
export class GMovieClip extends GObject {
    /** 在 createDisplayObject() 里赋值，故用 declare 避免字段初始化器覆盖。 */
    private declare _content: MovieClip;

    public constructor() {
        super();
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

    protected override createDisplayObject(): void {
        this._content = new MovieClip();
        this._content.eventMode = 'none';
        this.setDisplayObject(this._content);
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

    public get timeScale(): number {
        return this._content.timeScale;
    }

    public set timeScale(value: number) {
        this._content.timeScale = value;
    }

    public rewind(): void {
        this._content.rewind();
    }

    public syncStatus(anotherMc: GMovieClip): void {
        this._content.syncStatus(anotherMc._content);
    }

    public advance(timeInMiniseconds: number): void {
        this._content.advance(timeInMiniseconds);
    }

    public setPlaySettings(start?: number, end?: number, times?: number, endAt?: number, endCallback?: Function, callbackObj?: any): void {
        this._content.setPlaySettings(start, end, times, endAt, endCallback, callbackObj);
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
                return this.timeScale;
            default:
                return super.getProp(index);
        }
    }

    public override setProp(index: number, value: any): void {
        switch (index) {
            case ObjectPropID.Color:
                this.color = value;
                break;
            case ObjectPropID.Playing:
                this.playing = value;
                break;
            case ObjectPropID.Frame:
                this.frame = value;
                break;
            case ObjectPropID.TimeScale:
                this.timeScale = value;
                break;
            case ObjectPropID.DeltaTime:
                this.advance(value);
                break;
            default:
                super.setProp(index, value);
                break;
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

        // 触发 frames 解析（UIPackage.loadMovieClip）
        contentItem.owner.getItemAsset(contentItem);

        this._content.interval = contentItem.interval ?? 0;
        this._content.swing = contentItem.swing ?? false;
        this._content.repeatDelay = contentItem.repeatDelay ?? 0;
        this._content.frames = contentItem.frames ?? [];
        this._content.smoothing = contentItem.smoothing ?? true;
    }

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        if (buffer.readBool())
            this.color = buffer.readColor();
        buffer.readByte(); // flip
        this._content.frame = buffer.readInt();
        this._content.playing = buffer.readBool();
    }
}

registerKind('GMovieClip', GMovieClip);
