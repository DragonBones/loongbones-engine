import { GComponent } from './GComponent.js';
import { registerKind, isKindOf } from './utils/Kind.js';
import { UIPackage } from './UIPackage.js';
import { AlignType, ListLayoutType, OverflowType, VertAlignType } from './FieldTypes.js';
import type { GObject } from './GObject.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

/**
 * 列表。
 *
 * 已完成：包内 items 反序列化、对象池（getFromPool / addItemFromPool / returnToPool）、
 * 五种布局（单列/单行/横向流/纵向流/分页）、选中态、内容尺寸上报 ScrollPane。
 *
 * 未完成：虚拟列表（setVirtual / itemRenderer / itemProvider）与滚动吸附(snapToItem)。
 * 这两块依赖逐项尺寸缓存与滚动过程中的增量创建，留作下一批。
 */
export class GList extends GComponent {
    public itemRenderer: string | null = null;
    public itemProvider: ((index: number) => GObject) | null = null;

    public scrollItemToViewOnClick: boolean = true;
    public foldInvisibleItems: boolean = false;

    private _layout: number = ListLayoutType.SingleColumn;
    private _selectionMode: number = 0;
    private _align: number = AlignType.Left;
    private _verticalAlign: number = VertAlignType.Top;
    private _lineGap: number = 0;
    private _columnGap: number = 0;
    private _lineCount: number = 0;
    private _columnCount: number = 0;
    private _autoResizeItem: boolean = true;
    private _defaultItem: string | null = null;
    private _selectionController: unknown = null;

    private _itemPool: Record<string, GObject[]> = {};
    private _selectedIndex: number = -1;
    private _layouting: boolean = false;

    public constructor() {
        super();
    }

    // -------------------------------------------------------------------
    // 项管理
    // -------------------------------------------------------------------

    public get numItems(): number {
        return this._children.length;
    }

    public getItemAt(index: number): GObject | null {
        return index >= 0 && index < this._children.length ? this._children[index] : null;
    }

    public getItemPool(url: string): GObject[] {
        let pool = this._itemPool[url];
        if (!pool) {
            pool = [];
            this._itemPool[url] = pool;
        }
        return pool;
    }

    public getFromPool(url?: string): GObject | null {
        const res = url ?? this._defaultItem;
        if (!res)
            return null;

        const pool = this._itemPool[res];
        let obj: GObject | null = pool && pool.length ? pool.pop()! : UIPackage.createObjectFromURL(res);

        if (obj) {
            obj.visible = true;
            this.addChild(obj);
        }
        return obj;
    }

    public returnToPool(obj: GObject): void {
        const pool = this.getItemPool(obj.resourceURL ?? this._defaultItem ?? '');
        pool.push(obj);

        const index = this._children.indexOf(obj);
        if (index !== -1)
            this.removeChildAt(index, false);

        obj.visible = false;
    }

    public addItemFromPool(url?: string): GObject | null {
        const obj = this.getFromPool(url);
        if (obj)
            this.layoutList();
        return obj;
    }

    public removeItemFromPool(obj: GObject, dispose?: boolean): void {
        const index = this._children.indexOf(obj);
        if (index === -1)
            return;

        this.removeChildAt(index, false);
        const url = obj.resourceURL ?? this._defaultItem ?? '';
        this.getItemPool(url).push(obj);
        obj.visible = false;

        if (dispose)
            obj.dispose();

        this.layoutList();
    }

    public get defaultItem(): string | null {
        return this._defaultItem;
    }

    public set defaultItem(value: string | null) {
        this._defaultItem = value;
    }

    public get listLayout(): number {
        return this._layout;
    }

    public set listLayout(value: number) {
        this._layout = value;
        this.layoutNow();
    }

    public get selectionController(): unknown {
        return this._selectionController;
    }

    public set selectionController(value: unknown) {
        this._selectionController = value;
    }

    public get selectedIndex(): number {
        return this._selectedIndex;
    }

    public set selectedIndex(value: number) {
        if (this._selectedIndex === value)
            return;

        const cnt = this._children.length;
        if (value < 0 || value >= cnt) {
            this._selectedIndex = -1;
            return;
        }

        this._selectedIndex = value;
        for (let i = 0; i < cnt; i++) {
            const obj = this._children[i];
            const sel = i === value;
            if (isKindOf(obj, 'GButton'))
                (obj as unknown as { selected: boolean }).selected = sel;
        }
    }

    public clearSelection(): void {
        this.selectedIndex = -1;
    }

    public resizeToFit(itemCount: number = Number.POSITIVE_INFINITY, minSize: number = 0): void {
        const cnt = Math.min(itemCount, this._children.length);
        if (cnt === 0) {
            if (minSize > 0)
                this.setSize(this.width, minSize);
            return;
        }

        let maxW = 0, maxH = 0;
        for (let i = 0; i < cnt; i++) {
            const child = this._children[i];
            if (this._layout === ListLayoutType.SingleColumn) {
                maxH += child.height + this._lineGap;
                maxW = Math.max(maxW, child.width);
            }
            else {
                maxW += child.width + this._columnGap;
                maxH = Math.max(maxH, child.height);
            }
        }

        if (this._layout === ListLayoutType.SingleColumn)
            maxH -= this._lineGap;
        else
            maxW -= this._columnGap;

        this.setSize(Math.max(maxW, minSize), Math.max(maxH, minSize));
        this.layoutNow();
    }

    public scrollToView(index: number, ani?: boolean, setFirst?: boolean): void {
        const obj = this.getItemAt(index);
        if (!obj)
            return;

        const sp = this.scrollPane;
        if (sp)
            sp.scrollToView(obj, ani, setFirst);
    }

    // -------------------------------------------------------------------
    // 布局
    // -------------------------------------------------------------------

    private layoutNow(): void {
        if (this._layouting)
            return;
        this.layoutList();
    }

    private layoutList(): void {
        if (this._layouting)
            return;

        this._layouting = true;

        try {
            const cnt = this._children.length;
            if (cnt === 0) {
                this.setBounds(0, 0, 0, 0);
                return;
            }

            const viewW = this.viewWidth;
            const viewH = this.viewHeight;

            let contentW = 0;
            let contentH = 0;

            switch (this._layout) {
                case ListLayoutType.SingleRow: {
                    let x = 0;
                    for (let i = 0; i < cnt; i++) {
                        const child = this._children[i];
                        if (this._autoResizeItem && this.scrollPane)
                            child.setSize(child.width, viewH);
                        child.setXY(x, this.alignY(child, viewH));
                        x += child.width + this._columnGap;
                    }
                    contentW = x - this._columnGap;
                    contentH = viewH;
                    break;
                }

                case ListLayoutType.FlowHorizontal: {
                    let x = 0, y = 0, rowH = 0;
                    for (let i = 0; i < cnt; i++) {
                        const child = this._children[i];
                        if (this._columnCount > 0 && i % this._columnCount === 0)
                            contentW = Math.max(contentW, x - this._columnGap);
                        if (viewW > 0 && x + child.width > viewW && x > 0) {
                            contentW = Math.max(contentW, x - this._columnGap);
                            x = 0;
                            y += rowH + this._lineGap;
                            rowH = 0;
                        }
                        child.setXY(x, y);
                        x += child.width + this._columnGap;
                        rowH = Math.max(rowH, child.height);
                    }
                    contentW = Math.max(contentW, x - this._columnGap);
                    contentH = y + rowH;
                    break;
                }

                case ListLayoutType.FlowVertical: {
                    let x = 0, y = 0, colW = 0;
                    for (let i = 0; i < cnt; i++) {
                        const child = this._children[i];
                        if (viewH > 0 && y + child.height > viewH && y > 0) {
                            contentH = Math.max(contentH, y - this._lineGap);
                            y = 0;
                            x += colW + this._columnGap;
                            colW = 0;
                        }
                        child.setXY(x, y);
                        y += child.height + this._lineGap;
                        colW = Math.max(colW, child.width);
                    }
                    contentH = Math.max(contentH, y - this._lineGap);
                    contentW = x + colW;
                    break;
                }

                case ListLayoutType.Pagination: {
                    // 简化为横向分页：每页按 viewW 装填，页间距 = 视口宽
                    let pageX = 0, x = 0;
                    for (let i = 0; i < cnt; i++) {
                        const child = this._children[i];
                        if (viewW > 0 && x + child.width > viewW && x > 0) {
                            pageX += viewW;
                            x = 0;
                        }
                        child.setXY(pageX + x, this.alignY(child, viewH));
                        x += child.width + this._columnGap;
                    }
                    contentW = pageX + x;
                    contentH = viewH;
                    break;
                }

                case ListLayoutType.SingleColumn:
                default: {
                    let y = 0;
                    for (let i = 0; i < cnt; i++) {
                        const child = this._children[i];
                        if (this._autoResizeItem && this.scrollPane)
                            child.setSize(viewW, child.height);
                        child.setXY(this.alignX(child, viewW), y);
                        y += child.height + this._lineGap;
                    }
                    contentH = y - this._lineGap;
                    contentW = viewW;
                    break;
                }
            }

            this.setBounds(0, 0, Math.round(contentW), Math.round(contentH));
        }
        finally {
            this._layouting = false;
        }
    }

    private alignX(child: GObject, viewW: number): number {
        if (this._align === AlignType.Center)
            return Math.round((viewW - child.width) / 2);
        if (this._align === AlignType.Right)
            return viewW - child.width;
        return 0;
    }

    private alignY(child: GObject, viewH: number): number {
        if (this._verticalAlign === VertAlignType.Middle)
            return Math.round((viewH - child.height) / 2);
        if (this._verticalAlign === VertAlignType.Bottom)
            return viewH - child.height;
        return 0;
    }

    protected override updateBounds(): void {
        this.layoutList();
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();
        if (!this._layouting)
            this.layoutNow();
    }

    // -------------------------------------------------------------------
    // 反序列化
    // -------------------------------------------------------------------

    public override setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_beforeAdd(buffer, beginPos);

        buffer.seek(beginPos, 5);

        this._layout = buffer.readByte();
        this._selectionMode = buffer.readByte();
        this._align = buffer.readByte();
        this._verticalAlign = buffer.readByte();
        this._lineGap = buffer.readShort();
        this._columnGap = buffer.readShort();
        this._lineCount = buffer.readShort();
        this._columnCount = buffer.readShort();
        this._autoResizeItem = buffer.readBool();
        this._childrenRenderOrder = buffer.readByte();
        this._apexIndex = buffer.readShort();

        if (buffer.readBool()) {
            this._margin.top = buffer.readInt();
            this._margin.bottom = buffer.readInt();
            this._margin.left = buffer.readInt();
            this._margin.right = buffer.readInt();
        }

        const overflow = buffer.readByte();
        if (overflow === OverflowType.Scroll) {
            const savedPos = buffer.position;
            buffer.seek(beginPos, 7);
            this.setupScroll(buffer);
            buffer.position = savedPos;
        }
        else {
            this.setupOverflow(overflow);
        }

        if (buffer.readBool())
            buffer.skip(8);

        if (buffer.version >= 2) {
            this.scrollItemToViewOnClick = buffer.readBool();
            this.foldInvisibleItems = buffer.readBool();
        }

        buffer.seek(beginPos, 8);

        this._defaultItem = buffer.readS();
        this.readItems(buffer);

        this.layoutList();
    }

    protected readItems(buffer: ByteBuffer): void {
        const cnt = buffer.readShort();
        for (let i = 0; i < cnt; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            let url = buffer.readS();
            if (url == null)
                url = this._defaultItem;

            if (!url) {
                buffer.position = nextPos;
                continue;
            }

            const obj = this.getFromPool(url);
            if (obj)
                this.setupItem(buffer, obj);

            buffer.position = nextPos;
        }
    }

    protected setupItem(buffer: ByteBuffer, obj: GObject): void {
        let str = buffer.readS();
        if (str != null)
            obj.text = str;

        str = buffer.readS();
        if (str != null && isKindOf(obj, 'GButton'))
            (obj as unknown as { selectedTitle: string }).selectedTitle = str;

        str = buffer.readS();
        if (str != null)
            obj.icon = str;

        str = buffer.readS();
        if (str != null && isKindOf(obj, 'GButton'))
            (obj as unknown as { selectedIcon: string }).selectedIcon = str;

        str = buffer.readS();
        if (str != null)
            obj.name = str;

        if (isKindOf(obj, 'GComponent')) {
            const comp = obj as unknown as GComponent;

            let cnt = buffer.readShort();
            for (let i = 0; i < cnt; i++) {
                const cc = comp.getController(buffer.readS()!);
                const pageId = buffer.readS();
                if (cc)
                    cc.selectedPageId = pageId;
            }

            if (buffer.version >= 2) {
                cnt = buffer.readShort();
                for (let i = 0; i < cnt; i++) {
                    const target = buffer.readS()!;
                    const propertyId = buffer.readShort();
                    const value = buffer.readS();
                    const child = comp.getChildByPath(target);
                    if (child)
                        child.setProp(propertyId, value);
                }
            }
        }
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        buffer.seek(beginPos, 6);

        const index = buffer.readShort();
        if (index !== -1 && this.parent)
            this._selectionController = this.parent.getControllerAt(index);
    }

    public override dispose(): void {
        for (const key of Object.keys(this._itemPool)) {
            const pool = this._itemPool[key];
            for (const obj of pool)
                obj.dispose();
        }
        this._itemPool = {};
        super.dispose();
    }
}

registerKind('GList', GList);
