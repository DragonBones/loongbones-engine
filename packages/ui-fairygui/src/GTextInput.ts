import { Rectangle } from 'pixi.js';

import { GTextField } from './GTextField.js';
import { AlignType } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { GRoot } from './GRoot.js';
import { GTimers } from './utils/GTimers.js';
import { registerKind } from './utils/Kind.js';
import { ToolSet } from './utils/ToolSet.js';
import { UIEvent } from './event/UIEvent.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 输入框。
 *
 * pixi 没有原生输入控件，因此采用"双层"方案：
 * - 未聚焦：pixi.Text 正常显示文本（与 GTextField 一致），排版/缩放/滤镜仍走渲染管线；
 * - 聚焦：在 canvas 上叠一个透明 DOM <input>/<textarea>，由浏览器负责光标、选区、
 *   输入法（中文 IME）、密码掩码、maxLength，同时隐藏 pixi 文本避免重影。
 *
 * 定位是这套方案的关键：DOM input 必须跟随 GObject 的世界变换，所以聚焦期间用
 * GTimers 挂一个逐帧同步。旋转不跟随（输入框倾斜体验极差），按轴对齐处理。
 */
export class GTextInput extends GTextField {
    private _promptText: string | null = null;
    private _password: boolean = false;
    private _editable: boolean = true;
    private _maxLength: number = 0;
    private _restrict: string | null = null;

    private _dom: HTMLInputElement | HTMLTextAreaElement | null = null;
    private _domContainer: HTMLElement | null = null;
    private _focused: boolean = false;

    public constructor() {
        super();

        // 父类把展示层设成了 'none'，输入框需要能收到点击
        this.displayObject.eventMode = 'static';
        this.displayObject.interactiveChildren = true;

        this._widthAutoSize = false;
        this._heightAutoSize = false;

        this.addEventListener(UIEvent.TOUCH_TAP, this.__onTap, this);
    }

    public override dispose(): void {
        this.closeInput();
        this.removeEventListener(UIEvent.TOUCH_TAP, this.__onTap, this);
        super.dispose();
    }

    // -------------------------------------------------------------------
    // 属性
    // -------------------------------------------------------------------

    public get promptText(): string | null {
        return this._promptText;
    }

    public set promptText(value: string | null) {
        this._promptText = value;
        this.render();
    }

    public get editable(): boolean {
        return this._editable;
    }

    public set editable(value: boolean) {
        this._editable = value;
        if (!value)
            this.closeInput();
    }

    public get password(): boolean {
        return this._password;
    }

    public set password(value: boolean) {
        if (this._password !== value) {
            this._password = value;
            if (this._dom instanceof HTMLInputElement)
                this._dom.type = value ? 'password' : 'text';
            this.render();
        }
    }

    public get maxLength(): number {
        return this._maxLength;
    }

    public set maxLength(value: number) {
        this._maxLength = value;
        if (this._dom)
            this._dom.maxLength = value;
    }

    public get restrict(): string | null {
        return this._restrict;
    }

    public set restrict(value: string | null) {
        this._restrict = value;
    }

    public get isFocused(): boolean {
        return this._focused;
    }

    // -------------------------------------------------------------------
    // 渲染：prompt 与密码掩码交给 pixi 文本
    // -------------------------------------------------------------------

    protected override getDisplayText(): string {
        if (!this._text && this._promptText)
            return this._promptText;
        if (this._password && this._text)
            return '*'.repeat(this._text.length);
        return this._text;
    }

    protected override renderNow(updateBounds: boolean = true): void {
        const isPrompt = !this._text && !!this._promptText;
        this._textField.style.fill = isPrompt ? 0x999999 : (this.grayed ? 0xAAAAAA : this._color);
        super.renderNow(updateBounds);
    }

    protected override handleSizeChanged(): void {
        if (this._updatingSize)
            return;

        // 空容器没有 bounds，不给 hitArea 就收不到 TOUCH_TAP
        this.displayObject.hitArea = new Rectangle(0, 0, Math.max(1, this._width), Math.max(1, this._height));

        if (this._focused)
            this.syncDomPosition();
    }

    // -------------------------------------------------------------------
    // DOM 输入层
    // -------------------------------------------------------------------

    public openInput(): void {
        if (!this._editable || this._focused)
            return;

        const view = GRoot.view;
        if (!view || typeof document === 'undefined')
            return;

        if (!this._dom) {
            const el = this._singleLine
                ? document.createElement('input')
                : document.createElement('textarea');

            el.autocomplete = 'off';
            el.spellcheck = false;

            const st = el.style;
            st.position = 'absolute';
            st.margin = '0';
            st.padding = '0';
            st.border = 'none';
            st.outline = 'none';
            st.background = 'transparent';
            st.boxSizing = 'border-box';
            st.zIndex = '10';
            st.overflow = 'hidden';
            st.resize = 'none';

            el.addEventListener('input', this.__onDomInput);
            el.addEventListener('blur', this.__onDomBlur);
            el.addEventListener('keydown', this.__onDomKeyDown);

            this._dom = el;
        }

        const host = view.parentElement ?? document.body;
        this._domContainer = host;

        if (this._dom.parentElement !== host)
            host.appendChild(this._dom);

        this._dom.value = this._text;
        this._dom.maxLength = this._maxLength > 0 ? this._maxLength : 524288;
        if (this._dom instanceof HTMLInputElement)
            this._dom.type = this._password ? 'password' : 'text';

        this._focused = true;
        this._textField.visible = false;

        this.syncDomPosition();
        this._dom.focus();
        this._dom.setSelectionRange(this._dom.value.length, this._dom.value.length);

        GTimers.inst.add(1, 0, this.syncDomPosition, this);
    }

    public closeInput(): void {
        if (!this._focused)
            return;

        this._focused = false;
        GTimers.inst.remove(this.syncDomPosition, this);

        if (this._dom) {
            this._dom.blur();
            if (this._dom.parentElement)
                this._dom.parentElement.removeChild(this._dom);
        }

        this._textField.visible = true;
    }

    /** 每帧把 DOM input 对齐到 GObject 的世界变换（轴对齐、忽略旋转）。 */
    public syncDomPosition = (): void => {
        const dom = this._dom;
        const view = GRoot.view;
        if (!dom || !view || !this._focused)
            return;

        const canvasRect = view.getBoundingClientRect();
        const hostRect = this._domContainer ? this._domContainer.getBoundingClientRect() : canvasRect;

        // 画布可能被 CSS 缩放过（自适应布局），逻辑坐标要再乘这个系数才能落到屏幕位置
        const root = GRoot.inst;
        const kx = canvasRect.width / Math.max(1, root.width);
        const ky = canvasRect.height / Math.max(1, root.height);

        const wt = this.displayObject.worldTransform;
        const scaleX = (Math.hypot(wt.a, wt.b) || 1) * kx;
        const scaleY = (Math.hypot(wt.c, wt.d) || 1) * ky;

        const st = dom.style;
        st.left = (canvasRect.left - hostRect.left + wt.tx * kx) + 'px';
        st.top = (canvasRect.top - hostRect.top + wt.ty * ky) + 'px';
        st.width = Math.max(1, this._width * scaleX) + 'px';
        st.height = Math.max(1, this._height * scaleY) + 'px';

        const family = (this._font && !ToolSet.startsWith(this._font, 'ui://'))
            ? this._font
            : UIConfig.defaultFont;

        st.fontFamily = family;
        st.fontSize = (this._fontSize * scaleY) + 'px';
        st.lineHeight = String(Math.max(1, this._fontSize + this._leading) * scaleY) + 'px';

        const css = '#' + (this._color & 0xFFFFFF).toString(16).padStart(6, '0');
        st.color = css;
        st.caretColor = css;
        st.textAlign = this._align === AlignType.Center ? 'center'
            : (this._align === AlignType.Right ? 'right' : 'left');
    };

    private __onTap(): void {
        this.openInput();
    }

    private __onDomInput = (): void => {
        if (!this._dom)
            return;

        this._text = this._dom.value;
        this.updateGear(6);
        this.dispatchEventWith('change');
    };

    private __onDomKeyDown = (evt: Event): void => {
        const e = evt as KeyboardEvent;
        if (e.key === 'Enter' && this._singleLine) {
            e.preventDefault();
            this.commitInput();
        }
        else if (e.key === 'Escape') {
            e.preventDefault();
            this.closeInput();
        }
    };

    private __onDomBlur = (): void => {
        this.commitInput();
    };

    /** 把 DOM 里的值写回模型，关闭输入层并重绘。 */
    public commitInput(): void {
        if (this._dom)
            this._text = this._dom.value;
        this.closeInput();
        this.renderNow();
    }

    // -------------------------------------------------------------------
    // 反序列化
    // -------------------------------------------------------------------

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 4);

        let str = buffer.readS();
        if (str != null)
            this._promptText = str;

        str = buffer.readS();
        if (str != null)
            this._restrict = str;

        const iv = buffer.readInt();
        if (iv !== 0)
            this._maxLength = iv;

        buffer.readInt(); // keyboardType：DOM 侧由 inputMode 决定，暂不使用
        if (buffer.readBool())
            this.password = true;

        this.displayObject.hitArea = new Rectangle(0, 0, Math.max(1, this._width), Math.max(1, this._height));
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!this._text && this._promptText)
            this.render();
    }
}

registerKind('GTextInput', GTextInput);
