import { GComponent } from './GComponent.js';
import { ObjectPropID } from './FieldTypes.js';
import { GTextField } from './GTextField.js';
import { GTextInput } from './GTextInput.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GObject } from './GObject.js';

/**
 * 标签：一个"带标题文本的容器"。
 *
 * 组件内部约定两个子对象名：`title`（文本）与 `icon`（图标），
 * 本类只做转发（title/icon 写进去、color/fontSize 打到内部 GTextField），不画任何东西。
 * 如果 `title` 本身是 GTextInput，`setup_afterAdd` 还会读出输入框的 prompt/restrict/maxLength。
 */
export class GLabel extends GComponent {
    protected _titleObject: GObject | null = null;
    protected _iconObject: GObject | null = null;

    public constructor() {
        super();
    }

    public override get icon(): string | null {
        return this._iconObject ? this._iconObject.icon : null;
    }

    public override set icon(value: string | null) {
        if (this._iconObject)
            this._iconObject.icon = value;
        this.updateGear(7);
    }

    public get title(): string {
        return this._titleObject ? (this._titleObject.text ?? '') : '';
    }

    public set title(value: string) {
        if (this._titleObject)
            this._titleObject.text = value;
        this.updateGear(6);
    }

    public override get text(): string {
        return this.title;
    }

    public override set text(value: string) {
        this.title = value;
    }

    public get titleColor(): number {
        const tf = this.getTextField();
        return tf ? tf.color : 0;
    }

    public set titleColor(value: number) {
        const tf = this.getTextField();
        if (tf)
            tf.color = value;
        this.updateGear(4);
    }

    public get titleFontSize(): number {
        const tf = this.getTextField();
        return tf ? tf.fontSize : 0;
    }

    public set titleFontSize(value: number) {
        const tf = this.getTextField();
        if (tf)
            tf.fontSize = value;
    }

    public get editable(): boolean {
        const tf = this.getTextField();
        return (tf && tf.isA('GTextInput')) ? (tf as unknown as GTextInput).editable : false;
    }

    public set editable(value: boolean) {
        const tf = this.getTextField();
        if (tf && tf.isA('GTextInput'))
            (tf as unknown as GTextInput).editable = value;
    }

    public getTextField(): GTextField | null {
        if (this._titleObject && this._titleObject.isA('GTextField'))
            return this._titleObject as GTextField;
        if (this._titleObject && (this._titleObject.isA('GLabel') || this._titleObject.isA('GButton')))
            return (this._titleObject as unknown as GLabel).getTextField();
        return null;
    }

    public override getProp(index: number): unknown {
        switch (index) {
            case ObjectPropID.Color:
                return this.titleColor;
            case ObjectPropID.OutlineColor: {
                const tf = this.getTextField();
                return tf ? tf.strokeColor : 0;
            }
            case ObjectPropID.FontSize:
                return this.titleFontSize;
            default:
                return super.getProp(index);
        }
    }

    public override setProp(index: number, value: any): void {
        switch (index) {
            case ObjectPropID.Color:
                this.titleColor = value as number;
                break;
            case ObjectPropID.OutlineColor: {
                const tf = this.getTextField();
                if (tf)
                    tf.strokeColor = value as number;
                break;
            }
            case ObjectPropID.FontSize:
                this.titleFontSize = value as number;
                break;
            default:
                super.setProp(index, value);
                break;
        }
    }

    protected override constructExtension(_buffer: ByteBuffer): void {
        this._titleObject = this.getChild('title');
        this._iconObject = this.getChild('icon');
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!buffer.seek(beginPos, 6))
            return;
        if (buffer.readByte() !== this.packageItem!.objectType)
            return;

        let str = buffer.readS();
        if (str != null)
            this.title = str;
        str = buffer.readS();
        if (str != null)
            this.icon = str;

        if (buffer.readBool())
            this.titleColor = buffer.readColor();
        const iv = buffer.readInt();
        if (iv !== 0)
            this.titleFontSize = iv;

        if (buffer.readBool()) {
            const input = this.getTextField();
            if (input && input.isA('GTextInput')) {
                const ti = input as unknown as GTextInput;
                str = buffer.readS();
                if (str != null)
                    ti.promptText = str;
                str = buffer.readS();
                if (str != null)
                    ti.restrict = str;
                const ml = buffer.readInt();
                if (ml !== 0)
                    ti.maxLength = ml;
                buffer.readInt(); // keyboardType
                if (buffer.readBool())
                    ti.password = true;
            }
            else {
                buffer.skip(13);
            }
        }
    }
}

registerKind('GLabel', GLabel);
