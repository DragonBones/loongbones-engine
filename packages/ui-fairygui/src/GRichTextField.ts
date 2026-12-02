import { Container, HTMLText } from 'pixi.js';

import { GTextField } from './GTextField.js';
import { AlignType, VertAlignType } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { registerKind } from './utils/Kind.js';
import { ToolSet } from './utils/ToolSet.js';
import { UBBParser } from './utils/UBBParser.js';

/**
 * 富文本对象。
 *
 * 实现路径：FairyGUI 的 UBB 标记（[color=red]…[/color]、[b]、[size=large]…）
 * 先转成 HTML 片段，再交给 pixi 的 HTMLText 渲染 —— 对应 egret 版
 * "UBBParser → HtmlTextParser → TextField.textFlow" 的三段式，只是中间层
 * 从 egret 自带的解析器换成了浏览器的 HTML/CSS。
 *
 * 已知差异（可接受，后续按需补）：
 * - pixi HTMLText 支持的标签比 egret 窄：<b>/<i>/<u>/<br>/<font color,size,face>/<span style>。
 *   [url]、[img] 会被 UBBParser 转成 <a>/<img>，HTMLText 不认，会退化成纯文本。
 * - 富文本的 underline 由 <u> 承担，不使用父类那套 Graphics 逐行下划线。
 * - 测量用 HTMLText 自身的 bounds（HTMLText 不走 CanvasTextMetrics）。
 */
export class GRichTextField extends GTextField {
    protected override createDisplayObject(): void {
        const container = new Container();

        this._textField = new HTMLText({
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

        this._content = container;
        this.setDisplayObject(container);
    }

    /** UBB → HTML；纯文本部分先做 HTML 转义，避免 < > & 破坏标签结构。 */
    protected buildHTML(): string {
        let t = this._text;
        if (this._templateVars)
            t = this.parseTemplate(t);
        return UBBParser.inst.parse(ToolSet.encodeHTML(t));
    }

    protected override renderNow(updateBounds: boolean = true): void {
        this._requireRender = false;
        this._sizeDirty = false;

        const htf = this._textField as HTMLText;
        const st = htf.style;

        const wrap = !this._widthAutoSize && !this._singleLine;
        st.wordWrap = wrap;
        if (wrap)
            st.wordWrapWidth = Math.max(1, Math.ceil(this._width));

        htf.text = this.buildHTML();

        this._textWidth = Math.ceil(htf.width);
        this._textHeight = Math.ceil(htf.height);

        const w = this._widthAutoSize ? this._textWidth : this._width;
        const h = this._heightAutoSize ? this._textHeight : this._height;

        if (updateBounds) {
            this._updatingSize = true;
            this.setSize(w, h);
            this._updatingSize = false;
        }

        this.updateLayout();
    }

    /** 富文本没有额外下划线层，只做文本块定位。 */
    protected override updateLayout(): void {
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
    }

    /** 暴露底层 HTMLText，便于业务方设置 innerStyle / 富文本事件。 */
    public get textField(): HTMLText {
        return this._textField as HTMLText;
    }
}

registerKind('GRichTextField', GRichTextField);
