/**
 * FairyGUI 的 UBB 标记解析器（[color=red]…[/color] 这种），
 * 输出的是 HTML 片段，交给 pixi 的 HTMLText 或 DOM 去渲染。
 *
 * 与 egret 版一致：解析逻辑纯字符串处理，与平台无关，直接移植。
 */
export class UBBParser {
    private _text: string = '';
    private _readPos: number = 0;

    protected _handlers: { [index: string]: (tagName: string, end: boolean, attr: string | null) => string | null };

    public smallFontSize: number = 12;
    public normalFontSize: number = 14;
    public largeFontSize: number = 16;

    public defaultImgWidth: number = 0;
    public defaultImgHeight: number = 0;

    public static readonly inst: UBBParser = new UBBParser();

    public constructor() {
        this._handlers = {};
        this._handlers['url'] = this.onTag_URL;
        this._handlers['img'] = this.onTag_IMG;
        this._handlers['b'] = this.onTag_Simple;
        this._handlers['i'] = this.onTag_Simple;
        this._handlers['u'] = this.onTag_Simple;
        this._handlers['sup'] = this.onTag_Simple;
        this._handlers['sub'] = this.onTag_Simple;
        this._handlers['color'] = this.onTag_COLOR;
        this._handlers['font'] = this.onTag_FONT;
        this._handlers['size'] = this.onTag_SIZE;
    }

    protected onTag_URL(_tagName: string, end: boolean, attr: string | null): string | null {
        if (!end) {
            if (attr != null)
                return '<a href="' + attr + '" target="_blank">';

            const href = this.getTagText();
            return '<a href="' + href + '" target="_blank">';
        }
        return '</a>';
    }

    protected onTag_IMG(_tagName: string, end: boolean, _attr: string | null): string | null {
        if (!end) {
            const src = this.getTagText(true);
            if (!src)
                return null;

            if (this.defaultImgWidth)
                return '<img src="' + src + '" width="' + this.defaultImgWidth + '" height="' + this.defaultImgHeight + '"/>';
            return '<img src="' + src + '"/>';
        }
        return null;
    }

    protected onTag_Simple(tagName: string, end: boolean, _attr: string | null): string | null {
        return end ? ('</' + tagName + '>') : ('<' + tagName + '>');
    }

    protected onTag_COLOR(_tagName: string, end: boolean, attr: string | null): string | null {
        if (!end)
            return '<font color="' + attr + '">';
        return '</font>';
    }

    protected onTag_FONT(_tagName: string, end: boolean, attr: string | null): string | null {
        if (!end)
            return '<font face="' + attr + '">';
        return '</font>';
    }

    protected onTag_SIZE(_tagName: string, end: boolean, attr: string | null): string | null {
        if (!end) {
            let size = attr ?? '';
            if (size === 'normal')
                size = String(this.normalFontSize);
            else if (size === 'small')
                size = String(this.smallFontSize);
            else if (size === 'large')
                size = String(this.largeFontSize);
            else if (size.length > 0 && size.charAt(0) === '+')
                size = String(this.smallFontSize + parseInt(size.substr(1)));
            else if (size.length > 0 && size.charAt(0) === '-')
                size = String(this.smallFontSize - parseInt(size.substr(1)));
            // 注意：不能用 <font size="16">。浏览器只把 font 的 size 属性当 1~7 的
            // 等级解释，超出范围会按最大值渲染，字号会爆炸。HTMLText 最终是真实
            // DOM，必须给 font-size 的 CSS 像素值。
            return '<font style="font-size:' + size + 'px">';
        }
        return '</font>';
    }

    protected getTagText(remove: boolean = false): string | null {
        let pos1 = this._readPos;
        let pos2: number;
        let result = '';

        while ((pos2 = this._text.indexOf('[', pos1)) !== -1) {
            if (this._text.charCodeAt(pos2 - 1) === 92) { // backslash
                result += this._text.substring(pos1, pos2 - 1);
                result += '[';
                pos1 = pos2 + 1;
            }
            else {
                result += this._text.substring(pos1, pos2);
                break;
            }
        }
        if (pos2 === -1)
            return null;

        if (remove)
            this._readPos = pos2;

        return result;
    }

    public parse(text: string, remove?: boolean): string {
        this._text = text;

        let pos1 = 0;
        let pos2: number;
        let pos3: number;
        let end: boolean;
        let tag: string;
        let attr: string | null;
        let repl: string | null;
        let func: ((tagName: string, end: boolean, attr: string | null) => string | null) | undefined;
        let result = '';

        while ((pos2 = this._text.indexOf('[', pos1)) !== -1) {
            if (pos2 > 0 && this._text.charCodeAt(pos2 - 1) === 92) { // backslash
                result += this._text.substring(pos1, pos2 - 1);
                result += '[';
                pos1 = pos2 + 1;
                continue;
            }

            result += this._text.substring(pos1, pos2);
            pos1 = pos2;
            pos2 = this._text.indexOf(']', pos1);
            if (pos2 === -1)
                break;

            end = this._text.charAt(pos1 + 1) === '/';
            tag = this._text.substring(end ? pos1 + 2 : pos1 + 1, pos2);
            this._readPos = pos2 + 1;
            attr = null;
            repl = null;
            pos3 = tag.indexOf('=');
            if (pos3 !== -1) {
                attr = tag.substring(pos3 + 1);
                tag = tag.substring(0, pos3);
            }
            tag = tag.toLowerCase();
            func = this._handlers[tag];
            if (func) {
                if (!remove) {
                    repl = func.call(this, tag, end, attr);
                    if (repl != null)
                        result += repl;
                }
            }
            else {
                result += this._text.substring(pos1, this._readPos);
            }
            pos1 = this._readPos;
        }

        if (pos1 < this._text.length)
            result += this._text.substr(pos1);

        this._text = '';
        return result;
    }
}
