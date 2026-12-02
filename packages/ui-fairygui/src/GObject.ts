import { Container, Point, Rectangle } from 'pixi.js';
import type { Filter } from 'pixi.js';

import { EventDispatcher } from './event/EventDispatcher.js';
import type { Event } from './event/Event.js';
import { DragEvent } from './event/DragEvent.js';
import { UIEvent } from './event/UIEvent.js';
import { ObjectPropID, RelationType } from './FieldTypes.js';
import { Relations } from './Relations.js';
import { GearBase } from './gears/GearBase.js';
import { ToolSet } from './utils/ToolSet.js';
import { UIConfig } from './UIConfig.js';
import { getKind, isKindOf, registerKind } from './utils/Kind.js';
import { setOwner, getOwner } from './utils/Owner.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

// 以下全部是"下游"类：GObject 只在类型层面引用它们（import type 编译后被擦除），
// 运行时判定与静态访问走 Kind 注册表，从而避免 GObject ↔ GComponent/GGroup/GRoot 的 ESM 硬循环。
import type { GComponent } from './GComponent.js';
import type { GGroup } from './GGroup.js';
import type { GList } from './GList.js';
import type { GRoot } from './GRoot.js';
import type { GTreeNode } from './GTreeNode.js';
import type { PackageItem } from './PackageItem.js';
import type { Controller } from './Controller.js';
import type { GearXY } from './gears/GearXY.js';
import type { GearSize } from './gears/GearSize.js';
import type { GearLook } from './gears/GearLook.js';
import type { GearDisplay } from './gears/GearDisplay.js';
import type { GearDisplay2 } from './gears/GearDisplay2.js';
import type { GButton } from './GButton.js';
import type { GLabel } from './GLabel.js';
import type { GProgressBar } from './GProgressBar.js';
import type { GTextField } from './GTextField.js';
import type { GRichTextField } from './GRichTextField.js';
import type { GTextInput } from './GTextInput.js';
import type { GLoader } from './GLoader.js';
import type { GTree } from './GTree.js';
import type { GGraph } from './GGraph.js';
import type { GSlider } from './GSlider.js';
import type { GComboBox } from './GComboBox.js';
import type { GImage } from './GImage.js';
import type { GMovieClip } from './GMovieClip.js';

let _gInstanceCounter: number = 0;
const sGlobalDragStart = new Point();
const sGlobalRect = new Rectangle();
const sHelperPoint = new Point();
const sDragHelperRect = new Rectangle();
let sUpdateInDragging: boolean = false;

/** 角度 → 弧度。FairyGUI 对外用角度，pixi 内部用弧度。 */
const DEG_TO_RAD = Math.PI / 180;

function rootClass(): typeof GRoot {
    return getKind<typeof GRoot>('GRoot');
}

/**
 * FairyGUI 所有 UI 对象的基类。
 *
 * 与 FairyGUI-egret 的差异（薄适配层，不改上层语义）：
 * 1. 底层节点 `_displayObject` 是 pixi Container，反查用 Owner 表而非 `$owner` 属性。
 * 2. pivot 直接用 pixi 原生 pivot：pixi 的语义是"锚点位于 position"，正好覆盖
 *    FairyGUI 的 pivotAsAnchor=true；非锚点模式下把 position 加上 pivot 即可等价，
 *    因此彻底去掉了原版用 matrix.transformPoint 算的 pivotOffset 补偿。
 * 3. touchable 映射到 pixi 的 eventMode / interactiveChildren。
 * 4. 尺寸不写回 displayObject（pixi 的 width setter 改的是 scale，对空容器会算坏），
 *    由具体子类在 handleSizeChanged 里各自实现。
 * 5. rotation 角度↔弧度转换；blendMode 直接透传 pixi 的字符串枚举。
 */
export class GObject extends EventDispatcher {
    public data: any;
    public packageItem: PackageItem | null = null;
    public static draggingObject: GObject | null = null;

    private _x: number = 0;
    private _y: number = 0;
    private _alpha: number = 1;
    private _rotation: number = 0;
    private _visible: boolean = true;
    private _touchable: boolean = true;
    private _grayed: boolean = false;
    private _draggable: boolean = false;
    private _scaleX: number = 1;
    private _scaleY: number = 1;
    private _skewX: number = 0;
    private _skewY: number = 0;
    private _pivotX: number = 0;
    private _pivotY: number = 0;
    private _pivotAsAnchor: boolean = false;
    private _sortingOrder: number = 0;
    private _internalVisible: boolean = true;
    private _handlingController: boolean = false;
    private _tooltips: string | null = null;
    private _pixelSnapping: boolean = false;
    private _disposed: boolean = false;
    private _dragTesting: boolean = false;
    private _dragStartPos: Point | null = null;

    private _relations: Relations;
    private _group: GGroup | null = null;
    private _gears: (GearBase | null)[];
    private _displayObject!: Container;
    private _dragBounds: Rectangle | null = null;
    /** 每个事件名的 pixi→FairyGUI 转发器，保证 on/off 用同一个函数引用。 */
    private _reDispatchors: Map<string, (evt: any) => void> = new Map();

    public sourceWidth: number = 0;
    public sourceHeight: number = 0;
    public initWidth: number = 0;
    public initHeight: number = 0;
    public minWidth: number = 0;
    public minHeight: number = 0;
    public maxWidth: number = 0;
    public maxHeight: number = 0;

    public _parent: GComponent | null = null;
    public _width: number = 0;
    public _height: number = 0;
    public _rawWidth: number = 0;
    public _rawHeight: number = 0;
    public _id: string;
    public _name: string;
    public _underConstruct: boolean = false;
    public _gearLocked: boolean = false;
    public _sizePercentInGroup: number = 0;
    public _treeNode: GTreeNode | null = null;

    public static readonly XY_CHANGED: string = '__xyChanged';
    public static readonly SIZE_CHANGED: string = '__sizeChanged';
    public static readonly SIZE_DELAY_CHANGE: string = '__sizeDelayChange';
    public static readonly GEAR_STOP: string = 'gearStop';

    public constructor() {
        super();

        this._id = '' + _gInstanceCounter++;
        this._name = '';
        this._gears = new Array<GearBase | null>(10);

        this.createDisplayObject();

        this._relations = new Relations(this);
    }

    public get id(): string {
        return this._id;
    }

    public get name(): string {
        return this._name;
    }

    public set name(value: string) {
        this._name = value;
    }

    public get x(): number {
        return this._x;
    }

    public set x(value: number) {
        this.setXY(value, this._y);
    }

    public get y(): number {
        return this._y;
    }

    public set y(value: number) {
        this.setXY(this._x, value);
    }

    public setXY(xv: number, yv: number): void {
        if (this._x !== xv || this._y !== yv) {
            const dx = xv - this._x;
            const dy = yv - this._y;
            this._x = xv;
            this._y = yv;

            this.handleXYChanged();
            if (this.isA('GGroup'))
                (this as unknown as GGroup).moveChildren(dx, dy);

            this.updateGear(1);

            if (this._parent && !this._parent.isA('GList')) {
                this._parent.setBoundsChangedFlag();
                if (this._group)
                    this._group.setBoundsChangedFlag(true);
                this.dispatchEventWith(GObject.XY_CHANGED);
            }

            if (GObject.draggingObject === this && !sUpdateInDragging)
                this.localToGlobalRect(0, 0, this._width, this._height, sGlobalRect);
        }
    }

    public get xMin(): number {
        return this._pivotAsAnchor ? (this._x - this._width * this._pivotX) : this._x;
    }

    public set xMin(value: number) {
        if (this._pivotAsAnchor)
            this.setXY(value + this._width * this._pivotX, this._y);
        else
            this.setXY(value, this._y);
    }

    public get yMin(): number {
        return this._pivotAsAnchor ? (this._y - this._height * this._pivotY) : this._y;
    }

    public set yMin(value: number) {
        if (this._pivotAsAnchor)
            this.setXY(this._x, value + this._height * this._pivotY);
        else
            this.setXY(this._x, value);
    }

    public get pixelSnapping(): boolean {
        return this._pixelSnapping;
    }

    public set pixelSnapping(value: boolean) {
        if (this._pixelSnapping !== value) {
            this._pixelSnapping = value;
            this.handleXYChanged();
        }
    }

    public center(restraint?: boolean): void {
        const r = this._parent ?? this.root;

        this.setXY((r.width - this._width) / 2, (r.height - this._height) / 2);
        if (restraint) {
            this.addRelation(r, RelationType.Center_Center);
            this.addRelation(r, RelationType.Middle_Middle);
        }
    }

    public get width(): number {
        this.ensureSizeCorrect();
        if (this._relations.sizeDirty)
            this._relations.ensureRelationsSizeCorrect();
        return this._width;
    }

    public set width(value: number) {
        this.setSize(value, this._rawHeight);
    }

    public get height(): number {
        this.ensureSizeCorrect();
        if (this._relations.sizeDirty)
            this._relations.ensureRelationsSizeCorrect();
        return this._height;
    }

    public set height(value: number) {
        this.setSize(this._rawWidth, value);
    }

    public setSize(wv: number, hv: number, ignorePivot?: boolean): void {
        if (this._rawWidth !== wv || this._rawHeight !== hv) {
            this._rawWidth = wv;
            this._rawHeight = hv;
            if (wv < this.minWidth)
                wv = this.minWidth;
            if (hv < this.minHeight)
                hv = this.minHeight;
            if (this.maxWidth > 0 && wv > this.maxWidth)
                wv = this.maxWidth;
            if (this.maxHeight > 0 && hv > this.maxHeight)
                hv = this.maxHeight;
            const dWidth = wv - this._width;
            const dHeight = hv - this._height;
            this._width = wv;
            this._height = hv;

            this.handleSizeChanged();
            if (this._pivotX !== 0 || this._pivotY !== 0) {
                if (!this._pivotAsAnchor) {
                    if (!ignorePivot)
                        this.setXY(this.x - this._pivotX * dWidth, this.y - this._pivotY * dHeight);
                    this.updatePivot();
                }
                else {
                    this.applyPivot();
                }
            }

            if (this.isA('GGroup'))
                (this as unknown as GGroup).resizeChildren(dWidth, dHeight);

            this.updateGear(2);

            if (this._parent) {
                this._relations.onOwnerSizeChanged(dWidth, dHeight, this._pivotAsAnchor || !ignorePivot);
                this._parent.setBoundsChangedFlag();
                if (this._group)
                    this._group.setBoundsChangedFlag();
            }

            this.dispatchEventWith(GObject.SIZE_CHANGED);
        }
    }

    public makeFullScreen(): void {
        this.setSize(rootClass().inst.width, rootClass().inst.height);
    }

    public ensureSizeCorrect(): void {
    }

    public get actualWidth(): number {
        return this.width * Math.abs(this._scaleX);
    }

    public get actualHeight(): number {
        return this.height * Math.abs(this._scaleY);
    }

    public get scaleX(): number {
        return this._scaleX;
    }

    public set scaleX(value: number) {
        this.setScale(value, this._scaleY);
    }

    public get scaleY(): number {
        return this._scaleY;
    }

    public set scaleY(value: number) {
        this.setScale(this._scaleX, value);
    }

    public setScale(sx: number, sy: number): void {
        if (this._scaleX !== sx || this._scaleY !== sy) {
            this._scaleX = sx;
            this._scaleY = sy;
            this.handleScaleChanged();
            this.applyPivot();

            this.updateGear(2);
        }
    }

    public get skewX(): number {
        return this._skewX;
    }

    public set skewX(value: number) {
        this.setSkew(value, this._skewY);
    }

    public get skewY(): number {
        return this._skewY;
    }

    public set skewY(value: number) {
        this.setSkew(this._skewX, value);
    }

    public setSkew(xv: number, yv: number): void {
        if (this._skewX !== xv || this._skewY !== yv) {
            this._skewX = xv;
            this._skewY = yv;
            if (this._displayObject)
                this._displayObject.skew.set(xv, yv);
            this.applyPivot();
        }
    }

    public get pivotX(): number {
        return this._pivotX;
    }

    public set pivotX(value: number) {
        this.setPivot(value, this._pivotY);
    }

    public get pivotY(): number {
        return this._pivotY;
    }

    public set pivotY(value: number) {
        this.setPivot(this._pivotX, value);
    }

    public setPivot(xv: number, yv: number, asAnchor?: boolean): void {
        if (this._pivotX !== xv || this._pivotY !== yv || this._pivotAsAnchor !== !!asAnchor) {
            this._pivotX = xv;
            this._pivotY = yv;
            this._pivotAsAnchor = !!asAnchor;
            this.updatePivot();
            this.handleXYChanged();
        }
    }

    public get pivotAsAnchor(): boolean {
        return this._pivotAsAnchor;
    }

    protected internalSetPivot(xv: number, yv: number, asAnchor: boolean): void {
        this._pivotX = xv;
        this._pivotY = yv;
        this._pivotAsAnchor = asAnchor;
        if (asAnchor)
            this.handleXYChanged();
    }

    /**
     * 把 FairyGUI 的"比例锚点"写入 pixi 的 pivot（局部像素坐标）。
     * pixi 的 pivot 语义天然等于 pivotAsAnchor=true，因此这里只写 pivot，
     * 位置补偿在 handleXYChanged 里一次性完成。
     */
    private updatePivot(): void {
        if (this._displayObject)
            this._displayObject.pivot.set(this._pivotX * this._width, this._pivotY * this._height);
    }

    private applyPivot(): void {
        if (this._pivotX !== 0 || this._pivotY !== 0) {
            this.updatePivot();
            this.handleXYChanged();
        }
    }

    public get touchable(): boolean {
        return this._touchable;
    }

    public set touchable(value: boolean) {
        if (this._touchable !== value) {
            this._touchable = value;
            this.updateGear(3);

            // 原版对 GImage/GMovieClip/GTextField 直接 return（它们不接收触摸）。
            // pixi 里统一用 eventMode 表达：不可触摸时 'none'，并关掉子节点命中。
            this.updateEventMode();
        }
    }

    private updateEventMode(): void {
        if (!this._displayObject)
            return;
        this._displayObject.eventMode = this._touchable ? 'static' : 'none';
        this._displayObject.interactiveChildren = this._touchable;
    }

    public get grayed(): boolean {
        return this._grayed;
    }

    public set grayed(value: boolean) {
        if (this._grayed !== value) {
            this._grayed = value;
            this.handleGrayedChanged();
            this.updateGear(3);
        }
    }

    public get enabled(): boolean {
        return !this._grayed && this._touchable;
    }

    public set enabled(value: boolean) {
        this.grayed = !value;
        this.touchable = value;
    }

    public get rotation(): number {
        return this._rotation;
    }

    public set rotation(value: number) {
        if (this._rotation !== value) {
            this._rotation = value;
            if (this._displayObject)
                this._displayObject.rotation = this.normalizeRotation * DEG_TO_RAD;

            this.applyPivot();

            this.updateGear(3);
        }
    }

    public get normalizeRotation(): number {
        let rot = this._rotation % 360;
        if (rot > 180)
            rot -= 360;
        else if (rot < -180)
            rot += 360;
        return rot;
    }

    public get alpha(): number {
        return this._alpha;
    }

    public set alpha(value: number) {
        if (this._alpha !== value) {
            this._alpha = value;
            this.handleAlphaChanged();
            this.updateGear(3);
        }
    }

    public get visible(): boolean {
        return this._visible;
    }

    public set visible(value: boolean) {
        if (this._visible !== value) {
            this._visible = value;
            this.handleVisibleChanged();
            if (this._parent)
                this._parent.setBoundsChangedFlag();
            if (this._group && this._group.excludeInvisibles)
                this._group.setBoundsChangedFlag();
        }
    }

    public get internalVisible(): boolean {
        return this._internalVisible && (!this._group || this._group.internalVisible);
    }

    public get internalVisible2(): boolean {
        return this._visible && (!this._group || this._group.internalVisible2);
    }

    public get internalVisible3(): boolean {
        return this._visible && this._internalVisible;
    }

    public get sortingOrder(): number {
        return this._sortingOrder;
    }

    public set sortingOrder(value: number) {
        if (value < 0)
            value = 0;
        if (this._sortingOrder !== value) {
            const old = this._sortingOrder;
            this._sortingOrder = value;
            if (this._parent)
                this._parent.childSortingOrderChanged(this, old, this._sortingOrder);
        }
    }

    public get focused(): boolean {
        return this.root.focus === this;
    }

    public requestFocus(): void {
        this.root.focus = this;
    }

    public get tooltips(): string | null {
        return this._tooltips;
    }

    public set tooltips(value: string | null) {
        this._tooltips = value;
    }

    public get blendMode(): string {
        return this._displayObject.blendMode;
    }

    public set blendMode(value: string) {
        this._displayObject.blendMode = value as any;
    }

    public get filters(): readonly Filter[] {
        return this._displayObject.filters;
    }

    public set filters(value: Filter | Filter[] | null) {
        this._displayObject.filters = value;
    }

    public get inContainer(): boolean {
        return this._displayObject != null && this._displayObject.parent != null;
    }

    /**
     * pixi 没有 egret 的 stage 概念：挂在某个 root 下即视为"在舞台上"。
     * 拖拽等逻辑只依赖"已进入显示树"，因此用 parent 是否存在判定。
     */
    public get onStage(): boolean {
        return this._displayObject != null && this._displayObject.parent != null;
    }

    public get resourceURL(): string | null {
        if (this.packageItem)
            return 'ui://' + this.packageItem.owner.id + this.packageItem.id;
        return null;
    }

    public set group(value: GGroup | null) {
        if (this._group !== value) {
            if (this._group)
                this._group.setBoundsChangedFlag();
            this._group = value;
            if (this._group)
                this._group.setBoundsChangedFlag();
        }
    }

    public get group(): GGroup | null {
        return this._group;
    }

    public getGear(index: number): GearBase {
        let gear = this._gears[index];
        if (gear == null)
            this._gears[index] = gear = GearBase.create(this, index);
        return gear;
    }

    protected updateGear(index: number): void {
        if (this._underConstruct || this._gearLocked)
            return;

        const gear = this._gears[index];
        if (gear && gear.controller)
            gear.updateState();
    }

    public checkGearController(index: number, c: Controller): boolean {
        return this._gears[index] != null && this._gears[index]!.controller === c;
    }

    public updateGearFromRelations(index: number, dx: number, dy: number): void {
        if (this._gears[index])
            this._gears[index]!.updateFromRelations(dx, dy);
    }

    public addDisplayLock(): number {
        const gearDisplay = this._gears[0] as GearDisplay | null;
        if (gearDisplay && gearDisplay.controller) {
            const ret = gearDisplay.addLock();
            this.checkGearDisplay();
            return ret;
        }
        return 0;
    }

    public releaseDisplayLock(token: number): void {
        const gearDisplay = this._gears[0] as GearDisplay | null;
        if (gearDisplay && gearDisplay.controller) {
            gearDisplay.releaseLock(token);
            this.checkGearDisplay();
        }
    }

    private checkGearDisplay(): void {
        if (this._handlingController)
            return;

        let connected: boolean = this._gears[0] == null || (this._gears[0] as GearDisplay).connected;
        if (this._gears[8])
            connected = (this._gears[8] as GearDisplay2).evaluate(connected);
        if (connected !== this._internalVisible) {
            this._internalVisible = connected;
            if (this._parent)
                this._parent.childStateChanged(this);
            if (this._group && this._group.excludeInvisibles)
                this._group.setBoundsChangedFlag();
        }
    }

    public get gearXY(): GearXY {
        return this.getGear(1) as GearXY;
    }

    public get gearSize(): GearSize {
        return this.getGear(2) as GearSize;
    }

    public get gearLook(): GearLook {
        return this.getGear(3) as GearLook;
    }

    public get relations(): Relations {
        return this._relations;
    }

    public addRelation(target: GObject, relationType: number, usePercent?: boolean): void {
        this._relations.add(target, relationType, usePercent);
    }

    public removeRelation(target: GObject, relationType?: number): void {
        this._relations.remove(target, relationType || 0);
    }

    public get displayObject(): Container {
        return this._displayObject;
    }

    protected setDisplayObject(value: Container): void {
        if (this._displayObject !== value) {
            if (this._displayObject)
                setOwner(this._displayObject, this);
            this._displayObject = value;
            setOwner(this._displayObject, this);

            // pixi 的默认 eventMode 是 'passive'，不会成为事件目标。
            // 必须显式设成 'static'，否则 addEventListener(TOUCH_TAP) 永远不会回调。
            value.eventMode = this._touchable !== false ? 'static' : 'none';
            value.interactiveChildren = this._touchable !== false;
        }
    }

    public get parent(): GComponent | null {
        return this._parent;
    }

    public set parent(val: GComponent | null) {
        this._parent = val;
    }

    public removeFromParent(): void {
        if (this._parent)
            this._parent.removeChild(this);
    }

    public get root(): GRoot {
        if (this.isA('GRoot'))
            return this as unknown as GRoot;

        let p: GObject | null = this._parent;
        while (p) {
            if (p.isA('GRoot'))
                return p as unknown as GRoot;
            p = p.parent;
        }
        return rootClass().inst;
    }

    /**
     * 替代 egret 时代的 `instanceof GXxx`。
     * 允许传 'GComponent' / 'GGroup' / 'GList' 等注册名，语义等同 instanceof（含继承）。
     */
    public isA(kindName: string): boolean {
        return isKindOf(this, kindName);
    }

    public get asCom(): GComponent { return this as unknown as GComponent; }
    public get asButton(): GButton { return this as unknown as GButton; }
    public get asLabel(): GLabel { return this as unknown as GLabel; }
    public get asProgress(): GProgressBar { return this as unknown as GProgressBar; }
    public get asTextField(): GTextField { return this as unknown as GTextField; }
    public get asRichTextField(): GRichTextField { return this as unknown as GRichTextField; }
    public get asTextInput(): GTextInput { return this as unknown as GTextInput; }
    public get asLoader(): GLoader { return this as unknown as GLoader; }
    public get asList(): GList { return this as unknown as GList; }
    public get asTree(): GTree { return this as unknown as GTree; }
    public get asGraph(): GGraph { return this as unknown as GGraph; }
    public get asGroup(): GGroup { return this as unknown as GGroup; }
    public get asSlider(): GSlider { return this as unknown as GSlider; }
    public get asComboBox(): GComboBox { return this as unknown as GComboBox; }
    public get asImage(): GImage { return this as unknown as GImage; }
    public get asMovieClip(): GMovieClip { return this as unknown as GMovieClip; }

    public static cast(obj: Container): GObject | null {
        return obj ? (getOwner(obj) ?? null) : null;
    }

    public get text(): string | null {
        return null;
    }

    public set text(value: string | null) {
    }

    public get icon(): string | null {
        return null;
    }

    public set icon(value: string | null) {
    }

    public get isDisposed(): boolean {
        return this._disposed;
    }

    public get treeNode(): GTreeNode | null {
        return this._treeNode;
    }

    public dispose(): void {
        if (this._disposed)
            return;

        this._disposed = true;
        this.removeFromParent();
        this._relations.dispose();
        for (let i = 0; i < 10; i++) {
            const gear = this._gears[i];
            if (gear)
                gear.dispose();
        }
        this._displayObject.removeFromParent();
        this._displayObject.destroy();
    }

    public addClickListener(listener: Function, thisObj?: any): void {
        this.addEventListener(UIEvent.TOUCH_TAP, listener, thisObj);
    }

    public removeClickListener(listener: Function, thisObj?: any): void {
        this.removeEventListener(UIEvent.TOUCH_TAP, listener, thisObj);
    }

    public hasClickListener(): boolean {
        return this.hasEventListener(UIEvent.TOUCH_TAP);
    }

    public override addEventListener(type: string, listener: Function, thisObject?: any, useCapture?: boolean, priority?: number): void {
        super.addEventListener(type, listener, thisObject, useCapture, priority);

        if (this._displayObject) {
            const fn = this.getReDispatcher(type);
            const current = this._displayObject.listeners(type as any) as Function[];
            if (current.indexOf(fn) === -1)
                this._displayObject.on(type as any, fn, this);
        }
    }

    public override removeEventListener(type: string, listener: Function, thisObject?: any, useCapture?: boolean): void {
        super.removeEventListener(type, listener, thisObject, useCapture);

        if (this._displayObject && !this.hasEventListener(type)) {
            const fn = this._reDispatchors.get(type);
            if (fn) {
                this._displayObject.off(type as any, fn, this);
                this._reDispatchors.delete(type);
            }
        }
    }

    /**
     * 为每个事件名生成一个把 pixi 事件转成 FairyGUI 事件的转发器。
     *
     * pixi 的事件对象只有坐标、没有 DOM 风格的 `type` 字段（事件名在 emit 时才存在），
     * 而 EventDispatcher.dispatchEvent 是靠 `event.type` 查监听器的。
     * 所以必须一个 type 一个闭包，把类型补回事件对象上。
     */
    private getReDispatcher(type: string): (evt: any) => void {
        let fn = this._reDispatchors.get(type);
        if (!fn) {
            fn = (evt: any): void => {
                if (evt && evt.type !== type) {
                    try {
                        evt.type = type;
                    }
                    catch {
                        // 事件对象是 frozen 的情况下退化成浅拷贝
                        evt = Object.assign(Object.create(Object.getPrototypeOf(evt)), evt, { type });
                    }
                }
                this.dispatchEvent(evt as Event);
            };
            this._reDispatchors.set(type, fn);
        }
        return fn;
    }

    public get draggable(): boolean {
        return this._draggable;
    }

    public set draggable(value: boolean) {
        if (this._draggable !== value) {
            this._draggable = value;
            this.initDrag();
        }
    }

    public get dragBounds(): Rectangle | null {
        return this._dragBounds;
    }

    public set dragBounds(value: Rectangle | null) {
        this._dragBounds = value;
    }

    public startDrag(touchPointID?: number, stageX?: number, stageY?: number): void {
        if (!this.onStage)
            return;

        this.dragBegin(touchPointID, stageX, stageY);
    }

    public stopDrag(): void {
        this.dragEnd();
    }

    public get dragging(): boolean {
        return GObject.draggingObject === this;
    }

    public localToGlobal(ax?: number, ay?: number, result?: Point): Point {
        ax = ax || 0;
        ay = ay || 0;

        if (this._pivotAsAnchor) {
            ax += this._pivotX * this._width;
            ay += this._pivotY * this._height;
        }

        return this._displayObject.toGlobal(new Point(ax, ay), result ?? new Point());
    }

    public globalToLocal(ax?: number, ay?: number, result?: Point): Point {
        ax = ax || 0;
        ay = ay || 0;
        const pt = this._displayObject.toLocal(new Point(ax, ay), undefined, result ?? new Point());
        if (this._pivotAsAnchor) {
            pt.x -= this._pivotX * this._width;
            pt.y -= this._pivotY * this._height;
        }
        return pt;
    }

    public localToRoot(ax?: number, ay?: number, result?: Point): Point {
        ax = ax || 0;
        ay = ay || 0;
        const pt = this._displayObject.toGlobal(new Point(ax, ay), result ?? new Point());
        const f = rootClass().contentScaleFactor;
        pt.x /= f;
        pt.y /= f;
        return pt;
    }

    public rootToLocal(ax?: number, ay?: number, result?: Point): Point {
        ax = ax || 0;
        ay = ay || 0;
        const f = rootClass().contentScaleFactor;
        return this._displayObject.toLocal(new Point(ax * f, ay * f), undefined, result ?? new Point());
    }

    public localToGlobalRect(ax?: number, ay?: number, aw?: number, ah?: number, result?: Rectangle): Rectangle {
        ax = ax || 0;
        ay = ay || 0;
        aw = aw || 0;
        ah = ah || 0;
        result = result ?? new Rectangle();
        let pt = this.localToGlobal(ax, ay);
        result.x = pt.x;
        result.y = pt.y;
        pt = this.localToGlobal(ax + aw, ay + ah);
        result.width = pt.x - result.x;
        result.height = pt.y - result.y;
        return result;
    }

    public globalToLocalRect(ax?: number, ay?: number, aw?: number, ah?: number, result?: Rectangle): Rectangle {
        ax = ax || 0;
        ay = ay || 0;
        aw = aw || 0;
        ah = ah || 0;
        result = result ?? new Rectangle();
        let pt = this.globalToLocal(ax, ay);
        result.x = pt.x;
        result.y = pt.y;
        pt = this.globalToLocal(ax + aw, ay + ah);
        result.width = pt.x - result.x;
        result.height = pt.y - result.y;
        return result;
    }

    public handleControllerChanged(c: Controller): void {
        this._handlingController = true;
        for (let i = 0; i < 10; i++) {
            const gear = this._gears[i];
            if (gear && gear.controller === c)
                gear.apply();
        }
        this._handlingController = false;

        this.checkGearDisplay();
    }

    protected createDisplayObject(): void {
        this.setDisplayObject(new Container());
    }

    protected switchDisplayObject(newObj: Container): void {
        if (newObj === this._displayObject)
            return;

        const old = this._displayObject;
        if (old && old.parent) {
            const i = old.parent.getChildIndex(old);
            old.parent.addChildAt(newObj, i);
            old.parent.removeChild(old);
        }
        this.setDisplayObject(newObj);
        newObj.position.copyFrom(old.position);
        newObj.rotation = old.rotation;
        newObj.alpha = old.alpha;
        newObj.visible = old.visible;
        newObj.eventMode = old.eventMode;
        newObj.scale.copyFrom(old.scale);
        newObj.pivot.copyFrom(old.pivot);
        ToolSet.setColorFilter(newObj, this._grayed);

        newObj.interactiveChildren = this._touchable;
    }

    protected handleXYChanged(): void {
        if (!this._displayObject)
            return;

        let xv = this._x;
        let yv = this._y;
        // 非锚点模式下 pivot 只做旋转中心，位置仍需让左上角落在 (x, y)
        if (!this._pivotAsAnchor) {
            xv += this._pivotX * this._width;
            yv += this._pivotY * this._height;
        }
        if (this._pixelSnapping) {
            xv = Math.round(xv);
            yv = Math.round(yv);
        }
        this._displayObject.position.set(xv, yv);
    }

    /**
     * 基类不改 displayObject 尺寸：pixi 的 width/height setter 改的是 scale，
     * 对没有内容的 Container 会算出 0 或 NaN。具体显示类按自己的绘制方式实现。
     */
    protected handleSizeChanged(): void {
    }

    protected handleScaleChanged(): void {
        if (this._displayObject)
            this._displayObject.scale.set(this._scaleX, this._scaleY);
    }

    protected handleGrayedChanged(): void {
        if (this._displayObject)
            ToolSet.setColorFilter(this._displayObject, this._grayed);
    }

    protected handleAlphaChanged(): void {
        if (this._displayObject)
            this._displayObject.alpha = this._alpha;
    }

    public handleVisibleChanged(): void {
        if (this._displayObject)
            this._displayObject.visible = this.internalVisible2;
        if (this.isA('GGroup'))
            (this as unknown as GGroup).handleVisibleChanged();
    }

    public getProp(index: number): any {
        switch (index) {
            case ObjectPropID.Text:
                return this.text;
            case ObjectPropID.Icon:
                return this.icon;
            case ObjectPropID.Color:
                return NaN;
            case ObjectPropID.OutlineColor:
                return NaN;
            case ObjectPropID.Playing:
                return false;
            case ObjectPropID.Frame:
                return 0;
            case ObjectPropID.DeltaTime:
                return 0;
            case ObjectPropID.TimeScale:
                return 1;
            case ObjectPropID.FontSize:
                return 0;
            case ObjectPropID.Selected:
                return false;
            default:
                return undefined;
        }
    }

    public setProp(index: number, value: any): void {
        switch (index) {
            case ObjectPropID.Text:
                this.text = value;
                break;

            case ObjectPropID.Icon:
                this.icon = value;
                break;
        }
    }

    public constructFromResource(): void {
    }

    public setup_beforeAdd(buffer: ByteBuffer, beginPos: number): void {
        buffer.seek(beginPos, 0);
        buffer.skip(5);

        let f1: number;
        let f2: number;

        this._id = buffer.readS()!;
        this._name = buffer.readS()!;
        f1 = buffer.readInt();
        f2 = buffer.readInt();
        this.setXY(f1, f2);

        if (buffer.readBool()) {
            this.initWidth = buffer.readInt();
            this.initHeight = buffer.readInt();
            this.setSize(this.initWidth, this.initHeight, true);
        }

        if (buffer.readBool()) {
            this.minWidth = buffer.readInt();
            this.maxWidth = buffer.readInt();
            this.minHeight = buffer.readInt();
            this.maxHeight = buffer.readInt();
        }

        if (buffer.readBool()) {
            f1 = buffer.readFloat();
            f2 = buffer.readFloat();
            this.setScale(f1, f2);
        }

        if (buffer.readBool()) {
            f1 = buffer.readFloat();
            f2 = buffer.readFloat();
            this.setSkew(f1, f2);
        }

        if (buffer.readBool()) {
            f1 = buffer.readFloat();
            f2 = buffer.readFloat();
            this.setPivot(f1, f2, buffer.readBool());
        }

        f1 = buffer.readFloat();
        if (f1 !== 1)
            this.alpha = f1;

        f1 = buffer.readFloat();
        if (f1 !== 0)
            this.rotation = f1;

        if (!buffer.readBool())
            this.visible = false;
        if (!buffer.readBool())
            this.touchable = false;
        if (buffer.readBool())
            this.grayed = true;
        const bm = buffer.readByte();
        if (bm === 2)
            this.blendMode = 'add';
        else if (bm === 5)
            this.blendMode = 'erase';

        const filter = buffer.readByte();
        if (filter === 1 && this._displayObject)
            ToolSet.setColorFilter(this._displayObject,
                [buffer.readFloat(), buffer.readFloat(), buffer.readFloat(), buffer.readFloat()]);

        const str = buffer.readS();
        if (str != null)
            this.data = str;
    }

    public setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        buffer.seek(beginPos, 1);

        const str = buffer.readS();
        if (str != null)
            this.tooltips = str;

        const groupId = buffer.readShort();
        if (groupId >= 0)
            this.group = this.parent!.getChildAt(groupId) as unknown as GGroup;

        buffer.seek(beginPos, 2);

        const cnt = buffer.readShort();
        for (let i = 0; i < cnt; i++) {
            let nextPos = buffer.readShort();
            nextPos += buffer.position;

            const gear = this.getGear(buffer.readByte());
            gear.setup(buffer);

            buffer.position = nextPos;
        }
    }

    // drag support
    // -------------------------------------------------------------------

    private initDrag(): void {
        if (this._draggable)
            this.addEventListener(UIEvent.TOUCH_BEGIN, this.__begin, this);
        else
            this.removeEventListener(UIEvent.TOUCH_BEGIN, this.__begin, this);
    }

    private dragBegin(touchPointID?: number, stageX?: number, stageY?: number): void {
        if (GObject.draggingObject) {
            const tmp = GObject.draggingObject;
            tmp.stopDrag();
            GObject.draggingObject = null;

            const dragEvent = new DragEvent(DragEvent.DRAG_END);
            dragEvent.stageX = stageX || rootClass().mouseX;
            dragEvent.stageY = stageY || rootClass().mouseY;
            dragEvent.touchPointID = touchPointID || 0;
            tmp.dispatchEvent(dragEvent);
        }

        sGlobalDragStart.x = stageX || rootClass().mouseX;
        sGlobalDragStart.y = stageY || rootClass().mouseY;

        this.localToGlobalRect(0, 0, this._width, this._height, sGlobalRect);
        this._dragTesting = true;
        GObject.draggingObject = this;

        const stage = rootClass().inst.nativeStage;
        stage.on(UIEvent.TOUCH_MOVE, this.__moving, this);
        stage.on(UIEvent.TOUCH_END, this.__end, this);
    }

    private dragEnd(): void {
        if (GObject.draggingObject === this) {
            this.reset();
            this._dragTesting = false;
            GObject.draggingObject = null;
        }
    }

    private reset(): void {
        const stage = rootClass().inst.nativeStage;
        stage.off(UIEvent.TOUCH_MOVE, this.__moving, this);
        stage.off(UIEvent.TOUCH_END, this.__end, this);
    }

    private __begin(evt: any): void {
        if (this._dragStartPos == null)
            this._dragStartPos = new Point();
        this._dragStartPos.x = evt.global.x;
        this._dragStartPos.y = evt.global.y;
        this._dragTesting = true;

        const stage = rootClass().inst.nativeStage;
        stage.on(UIEvent.TOUCH_MOVE, this.__moving, this);
        stage.on(UIEvent.TOUCH_END, this.__end, this);
    }

    private __moving(evt: any): void {
        if (GObject.draggingObject !== this && this._draggable && this._dragTesting) {
            const sensitivity = UIConfig.touchDragSensitivity;
            if (this._dragStartPos
                && Math.abs(this._dragStartPos.x - evt.global.x) < sensitivity
                && Math.abs(this._dragStartPos.y - evt.global.y) < sensitivity)
                return;

            this._dragTesting = false;

            const dragEvent = new DragEvent(DragEvent.DRAG_START);
            dragEvent.stageX = evt.global.x;
            dragEvent.stageY = evt.global.y;
            dragEvent.touchPointID = evt.pointerId ?? 0;
            this.dispatchEvent(dragEvent);

            if (!dragEvent.isDefaultPrevented())
                this.dragBegin(evt.pointerId ?? 0, evt.global.x, evt.global.y);
        }

        if (GObject.draggingObject === this) {
            let xx = evt.global.x - sGlobalDragStart.x + sGlobalRect.x;
            let yy = evt.global.y - sGlobalDragStart.y + sGlobalRect.y;

            if (this._dragBounds) {
                const rect = rootClass().inst.localToGlobalRect(
                    this._dragBounds.x, this._dragBounds.y,
                    this._dragBounds.width, this._dragBounds.height, sDragHelperRect);
                if (xx < rect.x)
                    xx = rect.x;
                else if (xx + sGlobalRect.width > rect.x + rect.width) {
                    xx = rect.x + rect.width - sGlobalRect.width;
                    if (xx < rect.x)
                        xx = rect.x;
                }

                if (yy < rect.y)
                    yy = rect.y;
                else if (yy + sGlobalRect.height > rect.y + rect.height) {
                    yy = rect.y + rect.height - sGlobalRect.height;
                    if (yy < rect.y)
                        yy = rect.y;
                }
            }

            sUpdateInDragging = true;
            const pt = this.parent!.globalToLocal(xx, yy, sHelperPoint);
            this.setXY(Math.round(pt.x), Math.round(pt.y));
            sUpdateInDragging = false;

            const dragEvent = new DragEvent(DragEvent.DRAG_MOVING);
            dragEvent.stageX = evt.global.x;
            dragEvent.stageY = evt.global.y;
            dragEvent.touchPointID = evt.pointerId ?? 0;
            this.dispatchEvent(dragEvent);
        }
    }

    private __end(evt: any): void {
        if (GObject.draggingObject === this) {
            GObject.draggingObject = null;
            this.reset();

            const dragEvent = new DragEvent(DragEvent.DRAG_END);
            dragEvent.stageX = evt.global.x;
            dragEvent.stageY = evt.global.y;
            dragEvent.touchPointID = evt.pointerId ?? 0;
            this.dispatchEvent(dragEvent);
        }
        else if (this._dragTesting) {
            this._dragTesting = false;
            this.reset();
        }
    }
}

registerKind('GObject', GObject);
