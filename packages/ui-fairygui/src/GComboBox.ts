import { GComponent } from './GComponent.js';
import { GLabel } from './GLabel.js';
import { GTextField } from './GTextField.js';
import { GList } from './GList.js';
import { GButton } from './GButton.js';
import { ObjectPropID, PopupDirection, RelationType } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { UIPackage } from './UIPackage.js';
import { UIEvent } from './event/UIEvent.js';
import { StateChangeEvent } from './event/StateChangeEvent.js';
import { registerKind } from './utils/Kind.js';
import { ToolSet } from './utils/ToolSet.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { Controller } from './Controller.js';
import type { GObject } from './GObject.js';

/**
 * 下拉框。
 *
 * 结构：本体是按钮样子的组件（`title`/`icon` 子对象 + `button` 控制器），
 * 下拉面板是包里另一个组件（必须含名为 `list` 的 GList），点击时由 `GRoot.togglePopup` 弹出。
 *
 * 简化点：
 * - 列表项点击直接监听子项的 `pointertap`（egret 版的 ItemEvent.CLICK 未移植）。
 * - 面板关闭后的 over/up 状态回写省略。
 */
export class GComboBox extends GComponent {
    public dropdown: GComponent | null = null;

    protected _titleObject: GObject | null = null;
    protected _iconObject: GObject | null = null;
    protected _list: GList | null = null;

    private _items: string[] = [];
    private _values: string[] = [];
    private _icons: string[] | null = null;

    private _visibleItemCount: number = 0;
    private _itemsUpdated: boolean = true;
    private _selectedIndex: number = -1;
    private _buttonController: Controller | null = null;
    private _popupDirection: PopupDirection = PopupDirection.Auto;
    private _selectionController: Controller | null = null;

    public constructor() {
        super();
        this._visibleItemCount = UIConfig.defaultComboBoxVisibleItemCount;
    }

    public override get text(): string {
        return this._titleObject ? (this._titleObject.text ?? '') : '';
    }

    public override set text(value: string) {
        if (this._titleObject)
            this._titleObject.text = value;
        this.updateGear(6);
    }

    public override get icon(): string | null {
        return this._iconObject ? this._iconObject.icon : null;
    }

    public override set icon(value: string | null) {
        if (this._iconObject)
            this._iconObject.icon = value;
        this.updateGear(7);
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

    public get visibleItemCount(): number {
        return this._visibleItemCount;
    }

    public set visibleItemCount(value: number) {
        this._visibleItemCount = value;
    }

    public get popupDirection(): PopupDirection {
        return this._popupDirection;
    }

    public set popupDirection(value: PopupDirection) {
        this._popupDirection = value;
    }

    public get items(): string[] {
        return this._items;
    }

    public set items(value: string[]) {
        if (!value)
            this._items.length = 0;
        else
            this._items = value.concat();

        if (this._items.length > 0) {
            if (this._selectedIndex >= this._items.length)
                this._selectedIndex = this._items.length - 1;
            else if (this._selectedIndex === -1)
                this._selectedIndex = 0;

            this.text = this._items[this._selectedIndex];
            if (this._icons && this._selectedIndex < this._icons.length)
                this.icon = this._icons[this._selectedIndex];
        }
        else {
            this.text = '';
            if (this._icons)
                this.icon = null;
            this._selectedIndex = -1;
        }
        this._itemsUpdated = true;
    }

    public get icons(): string[] | null {
        return this._icons;
    }

    public set icons(value: string[] | null) {
        this._icons = value;
        if (this._icons && this._selectedIndex !== -1 && this._selectedIndex < this._icons.length)
            this.icon = this._icons[this._selectedIndex];
    }

    public get values(): string[] {
        return this._values;
    }

    public set values(value: string[]) {
        if (!value)
            this._values.length = 0;
        else
            this._values = value.concat();
    }

    public get selectedIndex(): number {
        return this._selectedIndex;
    }

    public set selectedIndex(val: number) {
        if (this._selectedIndex === val)
            return;

        this._selectedIndex = val;
        if (this._selectedIndex >= 0 && this._selectedIndex < this._items.length) {
            this.text = this._items[this._selectedIndex];
            if (this._icons && this._selectedIndex < this._icons.length)
                this.icon = this._icons[this._selectedIndex];
        }
        else {
            this.text = '';
            if (this._icons)
                this.icon = null;
        }

        this.updateSelectionController();
    }

    public get value(): string {
        return this._values[this._selectedIndex] ?? '';
    }

    public set value(val: string) {
        let index = this._values.indexOf(val);
        if (index === -1 && val == null)
            index = this._values.indexOf('');
        this.selectedIndex = index;
    }

    public get selectionController(): Controller | null {
        return this._selectionController;
    }

    public set selectionController(value: Controller | null) {
        this._selectionController = value;
    }

    public getTextField(): GTextField | null {
        if (this._titleObject && this._titleObject.isA('GTextField'))
            return this._titleObject as GTextField;
        if (this._titleObject && (this._titleObject.isA('GLabel') || this._titleObject.isA('GButton')))
            return (this._titleObject as unknown as GLabel).getTextField();
        return null;
    }

    protected setState(val: string): void {
        if (this._buttonController)
            this._buttonController.selectedPage = val;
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

    protected override constructExtension(buffer: ByteBuffer): void {
        this._buttonController = this.getController('button');
        this._titleObject = this.getChild('title');
        this._iconObject = this.getChild('icon');

        const str = buffer.readS();
        if (str) {
            const dropdown = UIPackage.createObjectFromURL(str) as GComponent | null;
            if (!dropdown) {
                console.error('[GComboBox] 下拉面板必须是组件');
                return;
            }
            dropdown.name = 'this.dropdown';
            this.dropdown = dropdown;

            const list = dropdown.getChild('list');
            if (!list || !list.isA('GList')) {
                console.error('[GComboBox] 下拉面板里必须有一个名为 list 的 GList');
                return;
            }
            this._list = list as unknown as GList;
            this._list.addEventListener(UIEvent.TOUCH_TAP, this.__clickItem, this);

            // 面板宽度跟本体一致，高度由列表行数撑开（官方用 Relations 表达，这里直接同构绑定一次）
            this._list.addRelation(dropdown, RelationType.Width);
            this._list.removeRelation(dropdown, RelationType.Height);
            dropdown.addRelation(this._list, RelationType.Height);
            dropdown.removeRelation(this._list, RelationType.Width);
        }

        this.addEventListener(UIEvent.TOUCH_BEGIN, this.__mousedown, this);
    }

    public override handleControllerChanged(c: Controller): void {
        super.handleControllerChanged(c);

        if (this._selectionController === c)
            this.selectedIndex = c.selectedIndex;
    }

    private updateSelectionController(): void {
        const c = this._selectionController;
        if (c && !c.changing && this._selectedIndex < c.pageCount) {
            this._selectionController = null;
            c.selectedIndex = this._selectedIndex;
            this._selectionController = c;
        }
    }

    protected showDropdown(): void {
        if (!this._list || !this.dropdown)
            return;

        if (this._itemsUpdated) {
            this._itemsUpdated = false;

            this._list.removeChildren(0, this._list.numChildren);
            const cnt = this._items.length;
            for (let i = 0; i < cnt; i++) {
                const item = this._list.addItemFromPool();
                if (!item)
                    continue;
                item.name = i < this._values.length ? this._values[i] : '';
                item.text = this._items[i];
                item.icon = (this._icons && i < this._icons.length) ? this._icons[i] : null;
            }
            this._list.resizeToFit(this._visibleItemCount);
        }
        this._list.selectedIndex = -1;
        this.dropdown.width = this.width;
        this._list.ensureBoundsCorrect();

        this.root.togglePopup(this.dropdown, this, this._popupDirection);
        if (this.dropdown.parent)
            this.setState(GButton.DOWN);
    }

    private __clickItem(e: any): void {
        // pixi 事件的 target 是 pixi 显示对象，必须转成 GObject 才能在 UI 树上回溯
        const rawTarget = (e?.target ?? null) as unknown;
        const target = (rawTarget && typeof (rawTarget as { isA?: unknown }).isA === 'function')
            ? rawTarget as GObject
            : ToolSet.displayObjectToGObject(rawTarget as any);
        if (!target || !this._list || !this.dropdown)
            return;

        let item: GObject | null = target;
        while (item && item.parent !== this._list)
            item = item.parent;
        if (!item)
            return;

        const index = this._list.getChildIndex(item);
        if (index === -1)
            return;

        // 延迟 100ms 选中：立即处理会被 popup 的 pointerup 时序吞掉（对齐官方 GTimers.add(100,1,...)）
        setTimeout(() => {
            if (this.dropdown && this.dropdown.parent === this.root)
                this.root.hidePopup(this.dropdown);

            this._selectedIndex = -1;
            this.selectedIndex = index;
            this.dispatchEvent(new StateChangeEvent(StateChangeEvent.CHANGED));
        }, 100);
    }

    private __mousedown(_evt: unknown): void {
        if (this.dropdown)
            this.showDropdown();
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        if (!buffer.seek(beginPos, 6))
            return;
        if (buffer.readByte() !== this.packageItem!.objectType)
            return;

        const itemCount = buffer.readShort();
        for (let i = 0; i < itemCount; i++) {
            let nextPos = buffer.readShort();
            nextPos += buffer.position;

            this._items[i] = buffer.readS() ?? '';
            this._values[i] = buffer.readS() ?? '';
            const icon = buffer.readS();
            if (icon != null) {
                if (this._icons == null)
                    this._icons = [];
                this._icons[i] = icon;
            }

            buffer.position = nextPos;
        }

        let str = buffer.readS();
        if (str != null) {
            this.text = str;
            this._selectedIndex = this._items.indexOf(str);
        }
        else if (this._items.length > 0) {
            this._selectedIndex = 0;
            this.text = this._items[0];
        }
        else {
            this._selectedIndex = -1;
        }

        str = buffer.readS();
        if (str != null)
            this.icon = str;

        if (buffer.readBool())
            this.titleColor = buffer.readColor();
        const iv = buffer.readInt();
        if (iv > 0)
            this._visibleItemCount = iv;
        this._popupDirection = buffer.readByte();

        const ctrlIndex = buffer.readShort();
        if (ctrlIndex >= 0 && this._parent)
            this._selectionController = this._parent.getControllerAt(ctrlIndex);
    }

    public override dispose(): void {
        if (this.dropdown) {
            this.dropdown.dispose();
            this.dropdown = null;
        }
        this._list = null;
        super.dispose();
    }
}

registerKind('GComboBox', GComboBox);
