import { GComponent } from './GComponent.js';
import { GLabel } from './GLabel.js';
import { GTextField } from './GTextField.js';
import { ButtonMode, ObjectPropID } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { UIEvent } from './event/UIEvent.js';
import { StateChangeEvent } from './event/StateChangeEvent.js';
import { GTimers } from './utils/GTimers.js';
import { registerKind } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { Controller } from './Controller.js';
import type { GObject } from './GObject.js';

/**
 * 按钮。
 *
 * 按钮在显示层上只是一个普通 GComponent：底图/文字/图标全部是包内的子对象，
 * "状态"由名为 `button` 的控制器切页（up/down/over/selectedOver/disabled/selectedDisabled）。
 * 所以这里没有任何 pixi 绘制逻辑，只需把状态映射到控制器页、把 title/icon 转发给子对象。
 *
 * 与 egret 版的唯一结构性差异：按下后监听抬起不再挂 `GRoot.nativeStage`，
 * 而是挂在自身 displayObject 上（`pointerup` / `pointerupoutside`）——
 * pixi 的 move/up 只沿命中链派发，挂到父链顶端那层 pixi 内部容器会收不到事件。
 */
export class GButton extends GComponent {
    public static readonly UP: string = 'up';
    public static readonly DOWN: string = 'down';
    public static readonly OVER: string = 'over';
    public static readonly SELECTED_OVER: string = 'selectedOver';
    public static readonly DISABLED: string = 'disabled';
    public static readonly SELECTED_DISABLED: string = 'selectedDisabled';

    public relatedController: Controller | null = null;
    public relatedPageId: string | null = null;
    public linkedPopup: GObject | null = null;

    protected _mode: ButtonMode = ButtonMode.Common;
    protected _selected: boolean = false;
    protected _title: string = '';
    protected _selectedTitle: string = '';
    protected _icon: string | null = null;
    protected _selectedIcon: string | null = null;
    protected _titleObject: GObject | null = null;
    protected _iconObject: GObject | null = null;
    protected _buttonController: Controller | null = null;
    protected _sound: string = '';
    protected _soundVolumeScale: number = 1;
    protected _changeStateOnClick: boolean = true;
    protected _downEffect: number = 0;
    protected _downEffectValue: number = 0.8;
    protected _downScaled: boolean = false;
    protected _down: boolean = false;
    protected _over: boolean = false;

    public constructor() {
        super();

        this._sound = UIConfig.buttonSound;
        this._soundVolumeScale = UIConfig.buttonSoundVolumeScale;
    }

    public override get icon(): string | null {
        return this._icon;
    }

    public override set icon(value: string | null) {
        this._icon = value;
        const shown = (this._selected && this._selectedIcon) ? this._selectedIcon : this._icon;
        if (this._iconObject)
            this._iconObject.icon = shown;
        this.updateGear(7);
    }

    public get selectedIcon(): string | null {
        return this._selectedIcon;
    }

    public set selectedIcon(value: string | null) {
        this._selectedIcon = value;
        const shown = (this._selected && this._selectedIcon) ? this._selectedIcon : this._icon;
        if (this._iconObject)
            this._iconObject.icon = shown;
    }

    public get title(): string {
        return this._title;
    }

    public set title(value: string) {
        this._title = value;
        if (this._titleObject)
            this._titleObject.text = (this._selected && this._selectedTitle) ? this._selectedTitle : this._title;
        this.updateGear(6);
    }

    public override get text(): string {
        return this._title;
    }

    public override set text(value: string) {
        this.title = value;
    }

    public get selectedTitle(): string {
        return this._selectedTitle;
    }

    public set selectedTitle(value: string) {
        this._selectedTitle = value;
        if (this._titleObject)
            this._titleObject.text = (this._selected && this._selectedTitle) ? this._selectedTitle : this._title;
    }

    public get titleColor(): number {
        const tf = this.getTextField();
        return tf ? tf.color : 0;
    }

    public set titleColor(value: number) {
        const tf = this.getTextField();
        if (tf)
            tf.color = value;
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

    public get sound(): string {
        return this._sound;
    }

    public set sound(value: string) {
        this._sound = value;
    }

    public get soundVolumeScale(): number {
        return this._soundVolumeScale;
    }

    public set soundVolumeScale(value: number) {
        this._soundVolumeScale = value;
    }

    public get selected(): boolean {
        return this._selected;
    }

    public set selected(value: boolean) {
        if (this._mode === ButtonMode.Common)
            return;
        if (this._selected === value)
            return;

        this._selected = value;
        if (this.grayed && this._buttonController && this._buttonController.hasPage(GButton.DISABLED))
            this.setState(this._selected ? GButton.SELECTED_DISABLED : GButton.DISABLED);
        else
            this.setState(this._selected ? (this._over ? GButton.SELECTED_OVER : GButton.DOWN) : (this._over ? GButton.OVER : GButton.UP));

        if (this._selectedTitle && this._titleObject)
            this._titleObject.text = this._selected ? this._selectedTitle : this._title;
        if (this._selectedIcon && this._iconObject)
            this._iconObject.icon = this._selected ? this._selectedIcon : this._icon;

        if (this.relatedController && this._parent && !this._parent._buildingDisplayList) {
            if (this._selected) {
                this.relatedController.selectedPageId = this.relatedPageId;
                if (this.relatedController.autoRadioGroupDepth)
                    this._parent.adjustRadioGroupDepth(this, this.relatedController);
            }
            else if (this._mode === ButtonMode.Check && this.relatedController.selectedPageId === this.relatedPageId) {
                this.relatedController.oppositePageId = this.relatedPageId ?? '';
            }
        }
    }

    public get mode(): ButtonMode {
        return this._mode;
    }

    public set mode(value: ButtonMode) {
        if (this._mode === value)
            return;
        if (value === ButtonMode.Common)
            this.selected = false;
        this._mode = value;
    }

    public get changeStateOnClick(): boolean {
        return this._changeStateOnClick;
    }

    public set changeStateOnClick(value: boolean) {
        this._changeStateOnClick = value;
    }

    public getTextField(): GTextField | null {
        if (this._titleObject && this._titleObject.isA('GTextField'))
            return this._titleObject as GTextField;
        if (this._titleObject && (this._titleObject.isA('GLabel') || this._titleObject.isA('GButton')))
            return (this._titleObject as unknown as GLabel).getTextField();
        return null;
    }

    public addStateListener(listener: (...args: any[]) => void, thisObj: unknown): void {
        this.addEventListener(StateChangeEvent.CHANGED, listener, thisObj);
    }

    public removeStateListener(listener: (...args: any[]) => void, thisObj: unknown): void {
        this.removeEventListener(StateChangeEvent.CHANGED, listener, thisObj);
    }

    public fireClick(downEffect?: boolean): void {
        if (downEffect && this._mode === ButtonMode.Common) {
            this.setState(GButton.OVER);
            GTimers.inst.add(100, 1, () => this.setState(GButton.DOWN), this);
            GTimers.inst.add(200, 1, () => this.setState(GButton.UP), this);
        }
        this.__click();
    }

    protected setState(val: string): void {
        if (this._buttonController)
            this._buttonController.selectedPage = val;

        if (this._downEffect === 1) {
            const pressed = val === GButton.DOWN || val === GButton.SELECTED_OVER || val === GButton.SELECTED_DISABLED;
            const r = pressed ? Math.round(this._downEffectValue * 255) : 255;
            const color = (r << 16) + (r << 8) + r;
            const cnt = this.numChildren;
            for (let i = 0; i < cnt; i++) {
                const obj = this.getChildAt(i);
                if (!obj.isA('GTextField') && 'color' in obj)
                    (obj as unknown as { color: number }).color = color;
            }
        }
        else if (this._downEffect === 2) {
            const pressed = val === GButton.DOWN || val === GButton.SELECTED_OVER || val === GButton.SELECTED_DISABLED;
            if (pressed && !this._downScaled) {
                this._downScaled = true;
                this.setScale(this.scaleX * this._downEffectValue, this.scaleY * this._downEffectValue);
            }
            else if (!pressed && this._downScaled) {
                this._downScaled = false;
                this.setScale(this.scaleX / this._downEffectValue, this.scaleY / this._downEffectValue);
            }
        }
    }

    public override handleControllerChanged(c: Controller): void {
        super.handleControllerChanged(c);
        if (this.relatedController === c)
            this.selected = this.relatedPageId === c.selectedPageId;
    }

    protected override handleGrayedChanged(): void {
        if (this._buttonController && this._buttonController.hasPage(GButton.DISABLED))
            this.setState(this.grayed
                ? (this._selected && this._buttonController.hasPage(GButton.SELECTED_DISABLED) ? GButton.SELECTED_DISABLED : GButton.DISABLED)
                : (this._selected ? GButton.DOWN : GButton.UP));
        else
            super.handleGrayedChanged();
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
            case ObjectPropID.Selected:
                return this.selected;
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
            case ObjectPropID.Selected:
                this.selected = !!value;
                break;
            default:
                super.setProp(index, value);
                break;
        }
    }

    protected override constructExtension(buffer: ByteBuffer): void {
        buffer.seek(0, 6);

        this._mode = buffer.readByte();
        const s = buffer.readS();
        if (s)
            this._sound = s;
        this._soundVolumeScale = buffer.readFloat();
        this._downEffect = buffer.readByte();
        this._downEffectValue = buffer.readFloat();
        if (this._downEffect === 2)
            this.setPivot(0.5, 0.5, this.pivotAsAnchor);

        this._buttonController = this.getController('button');
        this._titleObject = this.getChild('title');
        this._iconObject = this.getChild('icon');
        if (this._titleObject)
            this._title = this._titleObject.text ?? '';
        if (this._iconObject)
            this._icon = this._iconObject.icon;

        if (this._mode === ButtonMode.Common)
            this.setState(GButton.UP);

        this.addEventListener(UIEvent.TOUCH_BEGIN, this.__mousedown, this);
        this.addEventListener(UIEvent.TOUCH_TAP, this.__clickEvent, this);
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
            this.selectedTitle = str;
        str = buffer.readS();
        if (str != null)
            this.icon = str;
        str = buffer.readS();
        if (str != null)
            this.selectedIcon = str;

        if (buffer.readBool())
            this.titleColor = buffer.readColor();
        const iv = buffer.readInt();
        if (iv !== 0)
            this.titleFontSize = iv;

        const related = buffer.readShort();
        if (related >= 0 && this._parent)
            this.relatedController = this._parent.getControllerAt(related);
        this.relatedPageId = buffer.readS();

        str = buffer.readS();
        if (str != null)
            this._sound = str;
        if (buffer.readBool())
            this._soundVolumeScale = buffer.readFloat();

        this.selected = buffer.readBool();
    }

    private __mousedown(_evt?: unknown): void {
        this._down = true;
        this.displayObject.on('pointerup', this.__mouseup, this);
        this.displayObject.on('pointerupoutside', this.__mouseup, this);

        if (this._mode === ButtonMode.Common) {
            if (this.grayed && this._buttonController && this._buttonController.hasPage(GButton.DISABLED))
                this.setState(GButton.SELECTED_DISABLED);
            else
                this.setState(GButton.DOWN);
        }
    }

    private __mouseup(_evt?: unknown): void {
        this.displayObject.off('pointerup', this.__mouseup, this);
        this.displayObject.off('pointerupoutside', this.__mouseup, this);

        if (!this._down)
            return;
        this._down = false;

        if (this._mode === ButtonMode.Common) {
            if (this.grayed && this._buttonController && this._buttonController.hasPage(GButton.DISABLED))
                this.setState(GButton.DISABLED);
            else if (this._over)
                this.setState(GButton.OVER);
            else
                this.setState(GButton.UP);
        }
    }

    private __clickEvent(_evt?: unknown): void {
        this.__click();
    }

    private __click(): void {
        // 声音：egret 版走 GRoot.playOneShotSound(UIPackage 的 Sound 条目)，音频子系统尚未移植
        if (this._mode === ButtonMode.Check) {
            if (this._changeStateOnClick) {
                this.selected = !this._selected;
                this.dispatchEvent(new StateChangeEvent(StateChangeEvent.CHANGED));
            }
        }
        else if (this._mode === ButtonMode.Radio) {
            if (this._changeStateOnClick && !this._selected) {
                this.selected = true;
                this.dispatchEvent(new StateChangeEvent(StateChangeEvent.CHANGED));
            }
        }
        else if (this.relatedController) {
            this.relatedController.selectedPageId = this.relatedPageId;
        }
    }
}

registerKind('GButton', GButton);
