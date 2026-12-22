import { Container, Graphics } from 'pixi.js';
import { GObject } from './GObject.js';
import { ObjectPropID } from './FieldTypes.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 图形对象（矩形/椭圆/多边形/正多边形）。原版每次 draw 只记录参数，
 * 在 updateGraph 里按当前 width/height 重绘；这里同样保持"参数 + 重绘"模型，
 * 只是把 egret.Graphics 换成 pixi.Graphics。
 */
export class GGraph extends GObject {
    public declare _graphics: Graphics;

    private _type: number = 0;
    private _lineSize: number = 1;
    private _lineColor: number = 0;
    private _lineAlpha: number = 1;
    private _fillColor: number = 0xFFFFFF;
    private _fillAlpha: number = 1;
    private _cornerRadius: Array<number> | null = null;
    private _sides: number = 0;
    private _startAngle: number = 0;
    private _distances: Array<number> | null = null;
    private _polygonPoints: Array<number> | null = null;

    /** 通过 setNativeObject 塞进来的外部显示对象。 */
    private _nativeObject: Container | null = null;

    public constructor() {
        super();

        this._lineSize = 1;
        this._lineAlpha = 1;
        this._fillAlpha = 1;
        this._fillColor = 0xFFFFFF;
    }

    public override get touchable(): boolean {
        return false;
    }

    public override set touchable(_value: boolean) {
        // 图上不做点击，忽略外部赋值
    }

    protected override createDisplayObject(): void {
        // GGraph 只负责绘制，绝不参与命中。
        this._graphics = new Graphics();
        this._graphics.eventMode = 'none';
        this._graphics.interactiveChildren = false;
        this._graphics.label = 'ggraph';
        // setDisplayObject 会按 touchable 把 eventMode 覆盖成 static，这里立即压回。
        this.setDisplayObject(this._graphics);
        this._graphics.eventMode = 'none';
        this._graphics.interactiveChildren = false;
        this._graphics.label = `ggraph:${this.name || '-'}`;
    }

    public get graphics(): Graphics {
        return this._graphics;
    }

    public drawRect(lineSize: number, lineColor: number, lineAlpha: number,
        fillColor: number, fillAlpha: number, corner?: Array<number>): void {
        this._type = 1;
        this._lineSize = lineSize;
        this._lineColor = lineColor;
        this._lineAlpha = lineAlpha;
        this._fillColor = fillColor;
        this._fillAlpha = fillAlpha;
        this._cornerRadius = corner ?? null;
        this.updateGraph();
    }

    public drawEllipse(lineSize: number, lineColor: number, lineAlpha: number,
        fillColor: number, fillAlpha: number): void {
        this._type = 2;
        this._lineSize = lineSize;
        this._lineColor = lineColor;
        this._lineAlpha = lineAlpha;
        this._fillColor = fillColor;
        this._fillAlpha = fillAlpha;
        this._cornerRadius = null;
        this.updateGraph();
    }

    public drawRegularPolygon(lineSize: number, lineColor: number, lineAlpha: number,
        fillColor: number, fillAlpha: number, sides: number, startAngle?: number, distances?: Array<number>): void {
        this._type = 4;
        this._lineSize = lineSize;
        this._lineColor = lineColor;
        this._lineAlpha = lineAlpha;
        this._fillColor = fillColor;
        this._fillAlpha = fillAlpha;
        this._sides = sides;
        this._startAngle = startAngle ?? 0;
        this._distances = distances ?? null;
        this.updateGraph();
    }

    public drawPolygon(lineSize: number, lineColor: number, lineAlpha: number,
        fillColor: number, fillAlpha: number, points: Array<number>): void {
        this._type = 3;
        this._lineSize = lineSize;
        this._lineColor = lineColor;
        this._lineAlpha = lineAlpha;
        this._fillColor = fillColor;
        this._fillAlpha = fillAlpha;
        this._polygonPoints = points;
        this.updateGraph();
    }

    public get distances(): Array<number> | null {
        return this._distances;
    }

    public set distances(value: Array<number> | null) {
        this._distances = value;
        if (this._type === 3)
            this.updateGraph();
    }

    public clearGraphics(): void {
        this._type = 0;
        this._polygonPoints = null;
        this._graphics.clear();

        if (this._nativeObject) {
            this._graphics.removeChild(this._nativeObject);
            this._nativeObject = null;
        }
    }

    public get color(): number {
        return this._fillColor;
    }

    public set color(value: number) {
        this._fillColor = value;
        this.updateGraph();
    }

    public setNativeObject(obj: Container | null): void {
        if (this._nativeObject) {
            this._graphics.removeChild(this._nativeObject);
            this._nativeObject = null;
        }

        if (obj) {
            this._nativeObject = obj;
            this._graphics.addChild(obj);
            obj.eventMode = 'none';
        }
    }

    /** 由 GObject.handleSizeChanged 触发；GGraph 自己按绘制方式重算路径。 */
    protected override handleSizeChanged(): void {
        this.updateGraph();
    }

    private updateGraph(): void {
        const g = this._graphics;
        g.clear();

        if (this._type === 0)
            return;

        const w = this._width;
        const h = this._height;
        if (w <= 0 || h <= 0)
            return;

        const fill = { color: this._fillColor, alpha: this._fillAlpha };
        const stroke = this._lineSize > 0
            ? { width: this._lineSize, color: this._lineColor, alpha: this._lineAlpha }
            : null;

        switch (this._type) {
            case 1: {
                if (this._cornerRadius && this._cornerRadius.length >= 4) {
                    // pixi v8 的 roundRect 只接单一 radius；四角不同半径在这里退化为左上角，
                    // 保证"有圆角"而不是把数组当数字传进去变成 NaN。
                    g.roundRect(0, 0, w, h, this._cornerRadius[0] ?? 0);
                }
                else {
                    g.rect(0, 0, w, h);
                }
                g.fill(fill);
                if (stroke) g.stroke(stroke);
                break;
            }
            case 2: {
                g.ellipse(w / 2, h / 2, w / 2, h / 2);
                g.fill(fill);
                if (stroke) g.stroke(stroke);
                break;
            }
            case 3: {
                if (this._polygonPoints && this._polygonPoints.length >= 4) {
                    g.poly(this._polygonPoints);
                    g.fill(fill);
                    if (stroke) g.stroke(stroke);
                }
                break;
            }
            case 4: {
                const sides = Math.max(3, this._sides);
                const cx = w / 2, cy = h / 2;
                const rx = w / 2, ry = h / 2;
                const pts: Array<number> = [];
                for (let i = 0; i < sides; i++) {
                    const angle = (Math.PI * 2 * i) / sides - this._startAngle;
                    const r = this._distances && this._distances[i] !== undefined ? this._distances[i] : 1;
                    pts.push(cx + Math.cos(angle) * rx * r, cy + Math.sin(angle) * ry * r);
                }
                g.poly(pts);
                g.fill(fill);
                if (stroke) g.stroke(stroke);
                break;
            }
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

        this._type = buffer.readByte();
        if (this._type !== 0) {
            this._lineSize = buffer.readInt();

            // 线色与填充色都是「一个 ARGB int」，不是 color+alpha 两个字段：
            // 分开读会多吃 4 字节，后面读 polygon/distances 时整段错位（Demo_Graph 越界就是这个）。
            let c = buffer.readColor(true);
            this._lineColor = c & 0xFFFFFF;
            this._lineAlpha = ((c >> 24) & 0xFF) / 0xFF;
            c = buffer.readColor(true);
            this._fillColor = c & 0xFFFFFF;
            this._fillAlpha = ((c >> 24) & 0xFF) / 0xFF;

            if (buffer.readBool()) {
                this._cornerRadius = [
                    buffer.readFloat(), buffer.readFloat(),
                    buffer.readFloat(), buffer.readFloat()
                ];
            }

            if (this._type === 3) {
                let cnt = buffer.readShort();
                this._polygonPoints = [];
                for (let i = 0; i < cnt; i++)
                    this._polygonPoints[i] = buffer.readFloat();
            }
            else if (this._type === 4) {
                this._sides = buffer.readShort();
                this._startAngle = buffer.readFloat();
                const cnt = buffer.readShort();
                if (cnt > 0) {
                    this._distances = [];
                    for (let i = 0; i < cnt; i++)
                        this._distances[i] = buffer.readFloat();
                }
            }

            this.updateGraph();
        }
    }
}

registerKind('GGraph', GGraph);
