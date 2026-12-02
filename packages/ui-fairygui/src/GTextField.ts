import { CanvasTextMetrics, Container, Graphics, Text } from 'pixi.js';
import type { AbstractText, TextStyle } from 'pixi.js';

import { GObject } from './GObject.js';
import { AlignType, AutoSizeType, ObjectPropID, VertAlignType } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { GTimers } from './utils/GTimers.js';
import { registerKind } from './utils/Kind.js';
import { ToolSet } from './utils/ToolSet.js';
import { UBBParser } from './utils/UBBParser.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 文本对象（普通文本，不带富文本标签）。
 *
 * 与 egret 版的差异与取舍：
 * 1. 底层从 egret.TextField 换成 pixi.Text。egret 的 TextField 自带 textWidth/textHeight、
 *    textAlign/verticalAlign、lineSpacing，pixi.Text 只有 align（且仅对多行生效），
 *    没有垂直对齐概念。这里改成"测量 + 手工定位"：用 CanvasTextMetrics 量出文本块尺寸，
 *    再按 align/verticalAlign 算出文本块在自身框内的左上角偏移。好处是像素可控、
 *    不依赖 anchor（anchor 会覆盖 GObject 用来做轴心的 pivot）。
 * 2. 下划线 pixi.TextStyle 不支持，用一个 Graphics 叠加层按 measure 的逐行宽度绘制。
 * 3. 位图字体（BitmapFont）本批不做渲染，字体以 ui:// 开头时回退到系统字体，
 *    真正按 BMGlyph 逐字排版的部分留 TODO（需要与 BitmapFont 的 glyph 表对齐）。
 */
export class GTextField extends GObject {
    /** createDisplayObject() 在基类构造期间被调用，故用 declare 防止字段初始化器覆盖。 */
    protected declare _content: Container;
    /**
     * 声明为 AbstractText：普通文本用 pixi.Text，富文本子类换成 pixi.HTMLText，
     * 两者是 AbstractText 的两个分支，不是父子关系。
     */
    protected declare _textField: AbstractText;
    protected declare _underlineG: Graphics;

    protected _text: string = '';
    protected _font: string = '';
    protected _fontSize: number = 12;
    protected _color: number = 0x000000;
    protected _align: AlignType = AlignType.Left;
    protected _verticalAlign: VertAlignType = VertAlignType.Top;
    protected _leading: number = 3;
    protected _letterSpacing: number = 0;
    protected _underline: boolean = false;
    protected _ubbEnabled: boolean = false;
    protected _bold: boolean = false;
    protected _italic: boolean = false;
    protected _singleLine: boolean = false;
    protected _stroke: number = 0;
    protected _strokeColor: number = 0;
    protected _templateVars: { [index: string]: string } | null = null;

    protected _autoSize: AutoSizeType = AutoSizeType.Both;
    protected _widthAutoSize: boolean = true;
    protected _heightAutoSize: boolean = true;

    protected _updatingSize: boolean = false;
    protected _sizeDirty: boolean = false;
    protected _textWidth: number = 0;
    protected _textHeight: number = 0;
    protected _requireRender: boolean = false;

    private _lastMetrics: CanvasTextMetrics | null = null;

    public constructor() {
        super();

        this._fontSize = 12;
        this._align = AlignType.Left;
        this._verticalAlign = VertAlignType.Top;
        this._text = '';
        this._leading = 3;
        this._color = 0x000000;

        this._autoSize = AutoSizeType.Both;
        this._widthAutoSize = true;
        this._heightAutoSize = true;
    }

    protected override createDisplayObject(): void {
        const container = new Container();

        this._textField = new Text({
            text: '',
            style: {
                fontFamily: UIConfig.defaultFont,
                fontSize: this._fontSize,
                fill: this._color,
                align: 'left',
                wordWrap: false,
                padding: 0,
            }
        });
        this._textField.eventMode = 'none';
        container.addChild(this._textField);

        this._underlineG = new Graphics();
        this._underlineG.eventMode = 'none';
        container.addChild(this._underlineG);

        this._content = container;
        this.setDisplayObject(container);
        // 纯展示文本不接收触摸（原版 GTextField 的 touchable setter 直接 return 就是这个意思）
        container.eventMode = 'none';
    }

    public override dispose(): void {
        super.dispose();
        this._lastMetrics = null;
    }

    public override get text(): string {
        return this._text;
    }

    public override set text(value: string) {
        this._text = value ?? '';
        this.updateGear(6);

        if (this._parent && this._parent._underConstruct)
            this.renderNow();
        else
            this.render();
    }

    public get font(): string {
        return this._font;
    }

    public set font(value: string) {
        if (this._font !== value) {
            this._font = value;
            this.updateTextFormat();
        }
    }

    public get fontSize(): number {
        return this._fontSize;
    }

    public set fontSize(value: number) {
        if (value < 0)
            return;

        if (this._fontSize !== value) {
            this._fontSize = value;
            this.updateTextFormat();
        }
    }

    public get color(): number {
        return this._color;
    }

    public set color(value: number) {
        if (this._color !== value) {
            this._color = value;
            this.updateGear(4);
            this.updateTextFormat();
        }
    }

    public get align(): AlignType {
        return this._align;
    }

    public set align(value: AlignType) {
        if (this._align !== value) {
            this._align = value;
            this._textField.style.align = this.getAlignTypeString(value);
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

    private getAlignTypeString(type: AlignType): 'left' | 'center' | 'right' {
        if (type === AlignType.Center)
            return 'center';
        if (type === AlignType.Right)
            return 'right';
        return 'left';
    }

    public get leading(): number {
        return this._leading;
    }

    public set leading(value: number) {
        if (this._leading !== value) {
            this._leading = value;
            this.updateTextFormat();
        }
    }

    public get letterSpacing(): number {
        return this._letterSpacing;
    }

    public set letterSpacing(value: number) {
        if (this._letterSpacing !== value) {
            this._letterSpacing = value;
            this.updateTextFormat();
        }
    }

    public get underline(): boolean {
        return this._underline;
    }

    public set underline(value: boolean) {
        if (this._underline !== value) {
            this._underline = value;
            this.render();
        }
    }

    public get bold(): boolean {
        return this._bold;
    }

    public set bold(value: boolean) {
        if (this._bold !== value) {
            this._bold = value;
            this.updateTextFormat();
        }
    }

    public get italic(): boolean {
        return this._italic;
    }

    public set italic(value: boolean) {
        if (this._italic !== value) {
            this._italic = value;
            this.updateTextFormat();
        }
    }

    public get singleLine(): boolean {
        return this._singleLine;
    }

    public set singleLine(value: boolean) {
        if (this._singleLine !== value) {
            this._singleLine = value;
            this.render();
        }
    }

    public get stroke(): number {
        return this._stroke;
    }

    public set stroke(value: number) {
        this._stroke = value;
        this.updateTextFormat();
    }

    public get strokeColor(): number {
        return this._strokeColor;
    }

    public set strokeColor(value: number) {
        this._strokeColor = value;
        this.updateGear(4);
        this.updateTextFormat();
    }

    public get ubbEnabled(): boolean {
        return this._ubbEnabled;
    }

    public set ubbEnabled(value: boolean) {
        if (this._ubbEnabled !== value) {
            this._ubbEnabled = value;
            this.render();
        }
    }

    public get autoSize(): AutoSizeType {
        return this._autoSize;
    }

    public set autoSize(value: AutoSizeType) {
        if (this._autoSize !== value) {
            this._autoSize = value;
            this._widthAutoSize = value === AutoSizeType.Both;
            this._heightAutoSize = value === AutoSizeType.Both || value === AutoSizeType.Height;
            this.render();
        }
    }

    public get textWidth(): number {
        if (this._requireRender)
            this.renderNow();
        return this._textWidth;
    }

    public get textHeight(): number {
        if (this._requireRender)
            this.renderNow();
        return this._textHeight;
    }

    public override ensureSizeCorrect(): void {
        if (this._sizeDirty && this._requireRender)
            this.renderNow();
    }

    protected updateTextFormat(): void {
        if (this._font && !ToolSet.startsWith(this._font, 'ui://'))
            this._textField.style.fontFamily = this._font;
        else
            this._textField.style.fontFamily = UIConfig.defaultFont;

        const st = this._textField.style;
        st.fontSize = this._fontSize;
        st.fill = this.grayed ? 0xAAAAAA : this._color;

        // pixi 的 lineHeight 是"每行总高"，egret 的 lineSpacing 是"额外行距"。
        st.lineHeight = this._fontSize + this._leading;
        st.letterSpacing = this._letterSpacing;

        st.fontWeight = this._bold ? 'bold' : 'normal';
        st.fontStyle = this._italic ? 'italic' : 'normal';

        if (this._stroke > 0)
            st.stroke = { color: this._strokeColor, width: this._stroke, join: 'round' };
        else
            this.clearStroke();

        if (!this._underConstruct)
            this.render();
    }

    /** pixi 的 TextStyle.stroke 声明类型不含 null，但 setter 实际接受 null 清空描边。 */
    private clearStroke(): void {
        (this._textField.style as unknown as { stroke: unknown }).stroke = null;
    }

    protected render(): void {
        if (!this._requireRender) {
            this._requireRender = true;
            GTimers.inst.callLater(this.__render, this);
        }

        if (!this._sizeDirty && (this._widthAutoSize || this._heightAutoSize)) {
            this._sizeDirty = true;
            this.dispatchEventWith(GObject.SIZE_DELAY_CHANGE);
        }
    }

    private __render(): void {
        if (this._requireRender)
            this.renderNow();
    }

    /**
     * 实际要渲染的文本。子类可覆盖（例如输入框在文本为空时显示 promptText）。
     */
    protected getDisplayText(): string {
        return this._text;
    }

    protected renderNow(updateBounds: boolean = true): void {
        this._requireRender = false;
        this._sizeDirty = false;

        const st = this._textField.style;
        const wrap = !this._widthAutoSize && !this._singleLine;

        let plain = this.getDisplayText();
        if (this._templateVars)
            plain = this.parseTemplate(plain);
        // UBB 标记在普通文本里按"去标签取纯文本"处理；富文本子类会把标签转成 HTML。
        if (this._ubbEnabled)
            plain = UBBParser.inst.parse(ToolSet.encodeHTML(plain), true);

        this._textField.text = plain;

        st.wordWrap = wrap;
        if (wrap)
            st.wordWrapWidth = Math.max(1, Math.ceil(this._width));

        const m = CanvasTextMetrics.measureText(plain, st as TextStyle);
        this._lastMetrics = m;
        this._textWidth = Math.ceil(m.width);
        this._textHeight = Math.ceil(m.height);

        const w = this._widthAutoSize ? this._textWidth : this._width;
        const h = this._heightAutoSize ? this._textHeight : this._height;

        if (updateBounds) {
            this._updatingSize = true;
            this.setSize(w, h);
            this._updatingSize = false;
        }

        this.updateLayout();
    }

    /** 按 align / verticalAlign 把文本块摆到自身框内的对应位置，并重画下划线。 */
    protected updateLayout(): void {
        let x = 0;
        let y = 0;

        if (this._align === AlignType.Center)
            x = (this._width - this._textWidth) / 2;
        else if (this._align === AlignType.Right)
            x = this._width - this._textWidth;

        if (this._verticalAlign === VertAlignType.Middle)
            y = (this._height - this._textHeight) / 2;
        else if (this._verticalAlign === VertAlignType.Bottom)
            y = this._height - this._textHeight;

        this._textField.position.set(Math.round(x), Math.round(y));
        this.drawUnderline(Math.round(x), Math.round(y));
    }

    private drawUnderline(x: number, y: number): void {
        const g = this._underlineG;
        g.clear();

        if (!this._underline || !this._lastMetrics)
            return;

        const m = this._lastMetrics;
        const lineCount = Math.max(1, m.lines.length);
        const lineHeight = m.lineHeight || (this._fontSize + this._leading);

        for (let i = 0; i < lineCount; i++) {
            const lw = m.lineWidths[i] ?? this._textWidth;
            if (lw <= 0)
                continue;

            let lx = x;
            if (this._align === AlignType.Center)
                lx = x + (this._textWidth - lw) / 2;
            else if (this._align === AlignType.Right)
                lx = x + this._textWidth - lw;

            const ly = y + (i + 1) * lineHeight - 2;
            g.moveTo(lx, ly).lineTo(lx + lw, ly);
        }

        g.stroke({ color: this.grayed ? 0xAAAAAA : this._color, width: 1, alpha: 1 });
    }

    protected override handleSizeChanged(): void {
        if (this._updatingSize)
            return;

        if (!this._widthAutoSize || !this._heightAutoSize)
            this.render();
        else
            this.updateLayout();
    }

    protected override handleGrayedChanged(): void {
        super.handleGrayedChanged();
        this.updateTextFormat();
    }

    protected parseTemplate(template: string): string {
        const vars = this._templateVars;
        if (!vars)
            return template;

        let pos1 = 0;
        let pos2: number, pos3: number;
        let tag: string;
        let value: string | undefined;
        let result = '';

        while ((pos2 = template.indexOf('{', pos1)) !== -1) {
            if (pos2 > 0 && template.charCodeAt(pos2 - 1) === 92) { // backslash
                result += template.substring(pos1, pos2 - 1);
                result += '{';
                pos1 = pos2 + 1;
                continue;
            }

            result += template.substring(pos1, pos2);
            pos1 = pos2;
            pos2 = template.indexOf('}', pos1);
            if (pos2 === -1)
                break;

            if (pos2 === pos1 + 1) {
                result += template.substr(pos1, 2);
                pos1 = pos2 + 1;
                continue;
            }

            tag = template.substring(pos1 + 1, pos2);
            pos3 = tag.indexOf('=');
            if (pos3 !== -1) {
                value = vars[tag.substring(0, pos3)];
                result += (value != null) ? value : tag.substring(pos3 + 1);
            }
            else {
                value = vars[tag];
                if (value != null)
                    result += value;
            }
            pos1 = pos2 + 1;
        }

        if (pos1 < template.length)
            result += template.substr(pos1);

        return result;
    }

    public get templateVars(): { [index: string]: string } | null {
        return this._templateVars;
    }

    public set templateVars(value: { [index: string]: string } | null) {
        this._templateVars = value;
        this.flushVars();
    }

    public setVar(name: string, value: string): GTextField {
        if (!this._templateVars)
            this._templateVars = {};
        this._templateVars[name] = value;
        return this;
    }

    public flushVars(): void {
        this.render();
    }

    public override getProp(index: number): unknown {
        switch (index) {
            case ObjectPropID.Color:
                return this.color;
            case ObjectPropID.OutlineColor:
                return this.strokeColor;
            case ObjectPropID.FontSize:
                return this.fontSize;
            default:
                return super.getProp(index);
        }
    }

    public override setProp(index: number, value: any): void {
        switch (index) {
            case ObjectPropID.Color:
                this.color = value;
                break;
            case ObjectPropID.OutlineColor:
                this.strokeColor = value;
                break;
            case ObjectPropID.FontSize:
                this.fontSize = value;
                break;
            default:
                super.setProp(index, value);
                break;
        }
    }

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        this._font = buffer.readS() ?? '';
        this._fontSize = buffer.readShort();
        this._color = buffer.readColor();
        this._align = buffer.readByte();
        this._verticalAlign = buffer.readByte();
        this._leading = buffer.readShort();
        this._letterSpacing = buffer.readShort();
        this._ubbEnabled = buffer.readBool();
        this._autoSize = buffer.readByte();
        this._widthAutoSize = this._autoSize === AutoSizeType.Both;
        this._heightAutoSize = this._autoSize === AutoSizeType.Both || this._autoSize === AutoSizeType.Height;
        this._underline = buffer.readBool();
        this._italic = buffer.readBool();
        this._bold = buffer.readBool();
        this._singleLine = buffer.readBool();
        if (buffer.readBool()) {
            this._strokeColor = buffer.readColor();
            this._stroke = buffer.readFloat() + 1;
        }

        if (buffer.readBool()) // shadow
            buffer.skip(12);

        if (buffer.readBool())
            this._templateVars = {};
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        this.updateTextFormat();

        buffer.seek(beginPos, 6);

        const str = buffer.readS();
        if (str != null)
            this.text = str;
        this._sizeDirty = false;
    }
}

registerKind('GTextField', GTextField);
