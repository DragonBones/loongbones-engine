import { Container, Graphics, Point, Rectangle } from 'pixi.js';

import { GObject } from './GObject.js';
import { Controller } from './Controller.js';
import { Margin } from './Margin.js';
import { Transition } from './Transition.js';
import { ScrollPane } from './ScrollPane.js';
import { UIObjectFactory } from './UIObjectFactory.js';
import { UIPackage } from './UIPackage.js';
import type { PackageItem } from './PackageItem.js';
import type { GGroup } from './GGroup.js';
import { GTimers } from './utils/GTimers.js';
import { UIContainer } from './display/UIContainer.js';
import { ChildrenRenderOrder, ObjectType, OverflowType } from './FieldTypes.js';
import { ToolSet } from './utils/ToolSet.js';
import { registerKind, isKindOf } from './utils/Kind.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';

export class GComponent extends GObject {
    private _sortingChildCount: number = 0;
    private _applyingController: Controller | null = null;

    protected _margin: Margin = new Margin();
    protected _trackBounds: boolean = false;
    protected _boundsChanged: boolean = false;
    protected _childrenRenderOrder: ChildrenRenderOrder = ChildrenRenderOrder.Ascent;
    protected _apexIndex: number = 0;

    public _buildingDisplayList: boolean = false;
    public _children: GObject[] = [];
    public _controllers: Controller[] = [];
    public _transitions: Transition[] = [];
    /**
     * 这两个字段在 createDisplayObject() 里赋值（GObject 构造期间就会调用），
     * 必须用 declare：否则 useDefineForClassFields 会在 super() 之后把它们重置为
     * undefined，把已建好的容器抹掉（实测因此炸过一次）。
     */
    public declare _rootContainer: UIContainer;
    public declare _container: Container;
    public _scrollPane: ScrollPane | null = null;
    public _alignOffset: Point = new Point();

    public reversedMask: boolean = false;

    private _scrollRectMask: Graphics | null = null;
    private _scrollRect: { x: number; y: number; width: number; height: number } | null = null;
    /** opaque 自动生成的矩形命中区；区别于 UI 包里自带的命中区（像素级/子对象级） */
    private _ownHitArea: Rectangle | null = null;

    public constructor() {
        super();
    }

    protected override createDisplayObject(): void {
        this._rootContainer = new UIContainer();
        this.setDisplayObject(this._rootContainer);
        this._container = this._rootContainer;
    }

    public override dispose(): void {
        for (const trans of this._transitions)
            trans.dispose();
        for (const cc of this._controllers)
            cc.dispose();

        if (this._scrollPane)
            this._scrollPane.dispose();

        for (let i = this._children.length - 1; i >= 0; --i) {
            const obj = this._children[i];
            obj.parent = null; // 避免 removeFromParent 再走一遍
            obj.dispose();
        }

        this._boundsChanged = false;
        super.dispose();
    }

    public get displayListContainer(): Container {
        return this._container;
    }

    public addChild(child: GObject): GObject {
        this.addChildAt(child, this._children.length);
        return child;
    }

    public addChildAt(child: GObject, index: number = 0): GObject {
        if (!child)
            throw new Error('child is null');

        const numChildren = this._children.length;

        if (index >= 0 && index <= numChildren) {
            if (child.parent === this) {
                this.setChildIndex(child, index);
            }
            else {
                child.removeFromParent();
                child.parent = this;

                const cnt = this._children.length;
                if (child.sortingOrder !== 0) {
                    this._sortingChildCount++;
                    index = this.getInsertPosForSortingChild(child);
                }
                else if (this._sortingChildCount > 0) {
                    if (index > (cnt - this._sortingChildCount))
                        index = cnt - this._sortingChildCount;
                }

                if (index === cnt)
                    this._children.push(child);
                else
                    this._children.splice(index, 0, child);

                this.childStateChanged(child);
                this.setBoundsChangedFlag();
            }

            return child;
        }

        throw new Error('Invalid child index');
    }

    private getInsertPosForSortingChild(target: GObject): number {
        const cnt = this._children.length;
        let i = 0;
        for (; i < cnt; i++) {
            const child = this._children[i];
            if (child === target)
                continue;

            if (target.sortingOrder < child.sortingOrder)
                break;
        }
        return i;
    }

    public removeChild(child: GObject, dispose?: boolean): GObject {
        const childIndex = this._children.indexOf(child);
        if (childIndex !== -1)
            this.removeChildAt(childIndex, dispose);
        return child;
    }

    public removeChildAt(index: number, dispose?: boolean): GObject {
        if (index >= 0 && index < this.numChildren) {
            const child = this._children[index];
            child.parent = null;

            if (child.sortingOrder !== 0)
                this._sortingChildCount--;

            this._children.splice(index, 1);
            child.group = null;
            if (child.inContainer) {
                this._container.removeChild(child.displayObject);
                if (this._childrenRenderOrder === ChildrenRenderOrder.Arch)
                    GTimers.inst.callLater(this.buildNativeDisplayList, this);
            }

            if (dispose)
                child.dispose();

            this.setBoundsChangedFlag();

            return child;
        }

        throw new Error('Invalid child index');
    }

    public removeChildren(beginIndex?: number, endIndex?: number, dispose?: boolean): void {
        if (beginIndex === undefined) beginIndex = 0;
        if (endIndex === undefined) endIndex = -1;

        if (endIndex < 0 || endIndex >= this.numChildren)
            endIndex = this.numChildren - 1;

        for (let i = beginIndex; i <= endIndex; ++i)
            this.removeChildAt(beginIndex, dispose);
    }

    public getChildAt(index: number): GObject {
        if (index >= 0 && index < this.numChildren)
            return this._children[index];
        throw new Error('Invalid child index');
    }

    public getChild(name: string): GObject | null {
        const cnt = this._children.length;
        for (let i = 0; i < cnt; ++i) {
            if (this._children[i].name === name)
                return this._children[i];
        }
        return null;
    }

    public getChildByPath(path: string): GObject | null {
        if (!path)
            return null;

        const arr = path.split('.');
        const cnt = arr.length;
        let gcom: GComponent = this;
        let obj: GObject | null = null;
        for (let i = 0; i < cnt; ++i) {
            obj = gcom.getChild(arr[i]);
            if (!obj)
                break;

            if (i !== cnt - 1) {
                if (!isKindOf(obj, 'GComponent')) {
                    obj = null;
                    break;
                }
                gcom = obj as unknown as GComponent;
            }
        }
        return obj;
    }

    public getVisibleChild(name: string): GObject | null {
        const cnt = this._children.length;
        for (let i = 0; i < cnt; ++i) {
            const child = this._children[i];
            if (child.internalVisible && child.name === name)
                return child;
        }
        return null;
    }

    public getChildInGroup(name: string, group: GGroup): GObject | null {
        const cnt = this._children.length;
        for (let i = 0; i < cnt; ++i) {
            const child = this._children[i];
            if (child.group === group && child.name === name)
                return child;
        }
        return null;
    }

    public getChildById(id: string): GObject | null {
        const cnt = this._children.length;
        for (let i = 0; i < cnt; ++i) {
            if (this._children[i]._id === id)
                return this._children[i];
        }
        return null;
    }

    public getChildIndex(child: GObject): number {
        return this._children.indexOf(child);
    }

    public setChildIndex(child: GObject, index: number): void {
        const oldIndex = this._children.indexOf(child);
        if (oldIndex === -1)
            throw new Error('Not a child of this container');

        if (child.sortingOrder !== 0) // no effect
            return;

        const cnt = this._children.length;
        if (this._sortingChildCount > 0) {
            if (index > (cnt - this._sortingChildCount - 1))
                index = cnt - this._sortingChildCount - 1;
        }

        this._setChildIndex(child, oldIndex, index);
    }

    public setChildIndexBefore(child: GObject, index: number): number {
        const oldIndex = this._children.indexOf(child);
        if (oldIndex === -1)
            throw new Error('Not a child of this container');

        if (child.sortingOrder !== 0) // no effect
            return oldIndex;

        const cnt = this._children.length;
        if (this._sortingChildCount > 0) {
            if (index > (cnt - this._sortingChildCount - 1))
                index = cnt - this._sortingChildCount - 1;
        }

        if (oldIndex < index)
            return this._setChildIndex(child, oldIndex, index - 1);
        return this._setChildIndex(child, oldIndex, index);
    }

    private _setChildIndex(child: GObject, oldIndex: number, index: number): number {
        const cnt = this._children.length;
        if (index > cnt)
            index = cnt;

        if (oldIndex === index)
            return oldIndex;

        this._children.splice(oldIndex, 1);
        this._children.splice(index, 0, child);

        if (child.inContainer) {
            let displayIndex = 0;
            let g: GObject;
            let i: number;

            if (this._childrenRenderOrder === ChildrenRenderOrder.Ascent) {
                for (i = 0; i < index; i++) {
                    g = this._children[i];
                    if (g.inContainer)
                        displayIndex++;
                }
                if (displayIndex === this._container.children.length)
                    displayIndex--;
                this._container.setChildIndex(child.displayObject, displayIndex);
            }
            else if (this._childrenRenderOrder === ChildrenRenderOrder.Descent) {
                for (i = cnt - 1; i > index; i--) {
                    g = this._children[i];
                    if (g.inContainer)
                        displayIndex++;
                }
                if (displayIndex === this._container.children.length)
                    displayIndex--;
                this._container.setChildIndex(child.displayObject, displayIndex);
            }
            else {
                GTimers.inst.callLater(this.buildNativeDisplayList, this);
            }

            this.setBoundsChangedFlag();
        }

        return index;
    }

    public swapChildren(child1: GObject, child2: GObject): void {
        const index1 = this._children.indexOf(child1);
        const index2 = this._children.indexOf(child2);
        if (index1 === -1 || index2 === -1)
            throw new Error('Not a child of this container');
        this.swapChildrenAt(index1, index2);
    }

    public swapChildrenAt(index1: number, index2: number): void {
        const child1 = this._children[index1];
        const child2 = this._children[index2];

        this.setChildIndex(child1, index2);
        this.setChildIndex(child2, index1);
    }

    public get numChildren(): number {
        return this._children.length;
    }

    public isAncestorOf(child: GObject | null): boolean {
        if (!child)
            return false;

        let p: GComponent | null = child.parent;
        while (p) {
            if (p === this)
                return true;
            p = p.parent;
        }
        return false;
    }

    public addController(controller: Controller): void {
        this._controllers.push(controller);
        controller.parent = this;
        this.applyController(controller);
    }

    public getControllerAt(index: number): Controller {
        return this._controllers[index];
    }

    public getController(name: string): Controller | null {
        const cnt = this._controllers.length;
        for (let i = 0; i < cnt; ++i) {
            if (this._controllers[i].name === name)
                return this._controllers[i];
        }
        return null;
    }

    public removeController(c: Controller): void {
        const index = this._controllers.indexOf(c);
        if (index === -1)
            throw new Error('controller not exists');

        c.parent = null;
        this._controllers.splice(index, 1);

        for (const child of this._children)
            child.handleControllerChanged(c);
    }

    public get controllers(): Controller[] {
        return this._controllers;
    }

    public childStateChanged(child: GObject): void {
        if (this._buildingDisplayList)
            return;

        const cnt = this._children.length;

        if (isKindOf(child, 'GGroup')) {
            for (let i = 0; i < cnt; i++) {
                const g = this._children[i];
                if (g.group === child)
                    this.childStateChanged(g);
            }
            return;
        }

        if (!child.displayObject)
            return;

        if (child.internalVisible) {
            if (!child.displayObject.parent) {
                let index = 0;
                if (this._childrenRenderOrder === ChildrenRenderOrder.Ascent) {
                    for (let i = 0; i < cnt; i++) {
                        const g = this._children[i];
                        if (g === child) break;
                        if (g.displayObject && g.displayObject.parent)
                            index++;
                    }
                    this._container.addChildAt(child.displayObject, index);
                }
                else if (this._childrenRenderOrder === ChildrenRenderOrder.Descent) {
                    for (let i = cnt - 1; i >= 0; i--) {
                        const g = this._children[i];
                        if (g === child) break;
                        if (g.displayObject && g.displayObject.parent)
                            index++;
                    }
                    this._container.addChildAt(child.displayObject, index);
                }
                else {
                    this._container.addChild(child.displayObject);
                    GTimers.inst.callLater(this.buildNativeDisplayList, this);
                }
            }
        }
        else {
            if (child.displayObject.parent)
                this._container.removeChild(child.displayObject);
        }
    }

    private buildNativeDisplayList(): void {
        const cnt = this._children.length;
        if (cnt === 0)
            return;

        switch (this._childrenRenderOrder) {
            case ChildrenRenderOrder.Ascent: {
                for (let i = 0; i < cnt; i++) {
                    const child = this._children[i];
                    if (child.displayObject && child.internalVisible)
                        this._container.addChild(child.displayObject);
                }
                break;
            }
            case ChildrenRenderOrder.Descent: {
                for (let i = cnt - 1; i >= 0; i--) {
                    const child = this._children[i];
                    if (child.displayObject && child.internalVisible)
                        this._container.addChild(child.displayObject);
                }
                break;
            }
            case ChildrenRenderOrder.Arch: {
                const apex = ToolSet.clamp(this._apexIndex, 0, cnt);
                for (let i = 0; i < apex; i++) {
                    const child = this._children[i];
                    if (child.displayObject && child.internalVisible)
                        this._container.addChild(child.displayObject);
                }
                for (let i = cnt - 1; i >= apex; i--) {
                    const child = this._children[i];
                    if (child.displayObject && child.internalVisible)
                        this._container.addChild(child.displayObject);
                }
                break;
            }
        }
    }

    public applyController(c: Controller): void {
        this._applyingController = c;
        for (const child of this._children)
            child.handleControllerChanged(c);
        this._applyingController = null;

        c.runActions();
    }

    public applyAllControllers(): void {
        for (const cc of this._controllers)
            this.applyController(cc);
    }

    public adjustRadioGroupDepth(obj: GObject, c: Controller): void {
        const cnt = this._children.length;
        let myIndex = -1, maxIndex = -1;
        for (let i = 0; i < cnt; i++) {
            const child = this._children[i];
            if (child === obj) {
                myIndex = i;
            }
            else if (isKindOf(child, 'GButton') && (child as unknown as { relatedController: Controller | null }).relatedController === c) {
                if (i > maxIndex)
                    maxIndex = i;
            }
        }
        if (myIndex < maxIndex) {
            if (this._applyingController)
                this._children[maxIndex].handleControllerChanged(this._applyingController);
            this.swapChildrenAt(myIndex, maxIndex);
        }
    }

    public getTransitionAt(index: number): Transition {
        return this._transitions[index];
    }

    public getTransition(transName: string): Transition | null {
        const cnt = this._transitions.length;
        for (let i = 0; i < cnt; ++i) {
            const trans = this._transitions[i];
            if ((trans as unknown as { name: string }).name === transName)
                return trans;
        }
        return null;
    }

    public isChildInView(child: GObject): boolean {
        if (this._scrollRect) {
            return child.x + child.width >= 0 && child.x <= this._scrollRect.width
                && child.y + child.height >= 0 && child.y <= this._scrollRect.height;
        }
        else if (this._scrollPane) {
            return this._scrollPane.isChildInView(child);
        }
        return true;
    }

    public getFirstChildInView(): number {
        const cnt = this._children.length;
        for (let i = 0; i < cnt; ++i) {
            if (this.isChildInView(this._children[i]))
                return i;
        }
        return -1;
    }

    public get scrollPane(): ScrollPane | null {
        return this._scrollPane;
    }

    public get opaque(): boolean {
        return this._rootContainer.opaque;
    }

    public set opaque(value: boolean) {
        this._rootContainer.opaque = value;
        this.__syncHitArea();
    }

    public get margin(): Margin {
        return this._margin;
    }

    public set margin(value: Margin) {
        this._margin.copy(value);
        if (this._scrollRect) {
            this._container.position.set(this._margin.left + this._alignOffset.x, this._margin.top + this._alignOffset.y);
        }
        this.handleSizeChanged();
    }

    /**
     * 让 opaque 真正参与命中：pixi 的 Container 默认没有 hitArea，子树里只有 text/graphics，
     * 而这两类显示对象都把 eventMode 压成了 none，于是「有背景的按钮」整块点不到。
     * opaque 的语义本来就是「整块矩形算我的」，这里把它同步成 hitArea。
     */
    private __syncHitArea(): void {
        if (this._rootContainer.opaque) {
            if (!this._ownHitArea) this._ownHitArea = new Rectangle(0, 0, 1, 1);
            this._ownHitArea.width = Math.max(0, this._width);
            this._ownHitArea.height = Math.max(0, this._height);
            if (this._rootContainer.hitArea !== this._ownHitArea) this._rootContainer.hitArea = this._ownHitArea;
        }
        else if (this._rootContainer.hitArea === this._ownHitArea) {
            this._rootContainer.hitArea = null;
        }
    }

    public get childrenRenderOrder(): ChildrenRenderOrder {
        return this._childrenRenderOrder;
    }

    public set childrenRenderOrder(value: ChildrenRenderOrder) {
        if (this._childrenRenderOrder !== value) {
            this._childrenRenderOrder = value;
            this.buildNativeDisplayList();
        }
    }

    public get apexIndex(): number {
        return this._apexIndex;
    }

    public set apexIndex(value: number) {
        if (this._apexIndex !== value) {
            this._apexIndex = value;
            if (this._childrenRenderOrder === ChildrenRenderOrder.Arch)
                this.buildNativeDisplayList();
        }
    }

    public get mask(): Container | null {
        return this._rootContainer.mask as Container | null;
    }

    public set mask(value: Container | null) {
        this._rootContainer.mask = value;
        if (this.reversedMask && value) {
            // pixi v8 的 erase blend 需要 render group，这里退化为"不做反向遮罩"，
            // 完整实现排在任务 #11（ScrollPane/遮罩批次）。
            value.blendMode = 'erase';
            this._rootContainer.mask = null;
        }
    }

    public get baseUserData(): string | null {
        const buffer = this.packageItem?.rawData;
        if (!buffer) return null;
        buffer.seek(0, 4);
        return buffer.readS();
    }

    protected updateScrollRect(): void {
        const w = this.width - this._margin.right;
        const h = this.height - this._margin.bottom;

        if (!this._scrollRectMask) {
            this._scrollRectMask = new Graphics();
            // 同 ScrollPane：遮罩不能参与命中，否则会吞掉容器内所有点击。
            this._scrollRectMask.eventMode = 'none';
            this._scrollRectMask.interactiveChildren = false;
            this._scrollRectMask.label = 'gcomp-mask';
            this._scrollRectMask.rect(0, 0, 1, 1).fill(0xffffff);
        }
        this._scrollRectMask.clear().rect(0, 0, Math.max(0, w), Math.max(0, h)).fill(0xffffff);
        this._rootContainer.mask = this._scrollRectMask;
        this._scrollRect = { x: 0, y: 0, width: w, height: h };
    }

    protected setupScroll(buffer: ByteBuffer): void {
        if (this._rootContainer === this._container) {
            this._container = new Container();
            this._rootContainer.addChild(this._container);
        }

        this._scrollPane = new ScrollPane(this);
        this._scrollPane.setup(buffer);

        this.setBoundsChangedFlag();
    }

    protected setupOverflow(overflow: OverflowType): void {
        if (overflow === OverflowType.Hidden) {
            if (this._rootContainer === this._container) {
                this._container = new Container();
                this._rootContainer.addChild(this._container);
            }
            this.updateScrollRect();
            this._container.position.set(this._margin.left, this._margin.top);
        }
        else if (this._margin.left !== 0 || this._margin.top !== 0) {
            if (this._rootContainer === this._container) {
                this._container = new Container();
                this._rootContainer.addChild(this._container);
            }
            this._container.position.set(this._margin.left, this._margin.top);
        }

        this.setBoundsChangedFlag();
    }

    protected override handleSizeChanged(): void {
        super.handleSizeChanged();

        if (this._scrollPane)
            this._scrollPane.onOwnerSizeChanged();
        else if (this._scrollRect)
            this.updateScrollRect();

        const hitArea = this._rootContainer.hitArea as unknown as { scaleX: number; scaleY: number } | null;
        if (hitArea && typeof hitArea.scaleX === 'number') {
            if (this.sourceWidth !== 0)
                hitArea.scaleX = this._width / this.sourceWidth;
            if (this.sourceHeight !== 0)
                hitArea.scaleY = this._height / this.sourceHeight;
        }
        this.__syncHitArea();
    }

    protected override handleGrayedChanged(): void {
        const c = this.getController('grayed');
        if (c) {
            c.selectedIndex = this.grayed ? 1 : 0;
            return;
        }

        const v = this.grayed;
        for (const child of this._children)
            child.grayed = v;
    }

    public override handleControllerChanged(c: Controller): void {
        super.handleControllerChanged(c);

        if (this._scrollPane)
            this._scrollPane.handleControllerChanged(c);
    }

    public setBoundsChangedFlag(): void {
        if (!this._scrollPane && !this._trackBounds)
            return;

        if (!this._boundsChanged) {
            this._boundsChanged = true;
            GTimers.inst.callLater(this.__render, this);
        }
    }

    private __render(): void {
        if (this._boundsChanged) {
            const len = this._children.length;
            for (let i = 0; i < len; i++)
                this._children[i].ensureSizeCorrect();

            this.updateBounds();
        }
    }

    public ensureBoundsCorrect(): void {
        const len = this._children.length;
        for (let i = 0; i < len; i++)
            this._children[i].ensureSizeCorrect();

        if (this._boundsChanged)
            this.updateBounds();
    }

    protected updateBounds(): void {
        let ax = 0, ay = 0, aw = 0, ah = 0;
        const len = this._children.length;
        if (len > 0) {
            ax = Number.POSITIVE_INFINITY;
            ay = Number.POSITIVE_INFINITY;
            let ar = Number.NEGATIVE_INFINITY, ab = Number.NEGATIVE_INFINITY;

            for (let i = 0; i < len; i++) {
                const child = this._children[i];
                if (child.x < ax) ax = child.x;
                if (child.y < ay) ay = child.y;
                if (child.x + child.actualWidth > ar) ar = child.x + child.actualWidth;
                if (child.y + child.actualHeight > ab) ab = child.y + child.actualHeight;
            }
            aw = ar - ax;
            ah = ab - ay;
        }

        this.setBounds(ax, ay, aw, ah);
    }

    public setBounds(ax: number, ay: number, aw: number, ah: number = 0): void {
        this._boundsChanged = false;

        if (this._scrollPane)
            this._scrollPane.setContentSize(Math.round(ax + aw), Math.round(ay + ah));
    }

    public get viewWidth(): number {
        if (this._scrollPane)
            return this._scrollPane.viewWidth;
        return this.width - this._margin.left - this._margin.right;
    }

    public set viewWidth(value: number) {
        if (this._scrollPane)
            this._scrollPane.viewWidth = value;
        else
            this.width = value + this._margin.left + this._margin.right;
    }

    public get viewHeight(): number {
        if (this._scrollPane)
            return this._scrollPane.viewHeight;
        return this.height - this._margin.top - this._margin.bottom;
    }

    public set viewHeight(value: number) {
        if (this._scrollPane)
            this._scrollPane.viewHeight = value;
        else
            this.height = value + this._margin.top + this._margin.bottom;
    }

    public getSnappingPosition(xValue: number, yValue: number, resultPoint?: Point): Point {
        const result = resultPoint ?? new Point();

        const cnt = this._children.length;
        if (cnt === 0) {
            result.x = 0;
            result.y = 0;
            return result;
        }

        this.ensureBoundsCorrect();

        let obj: GObject | null = null;
        let prev: GObject | null = null;
        let i = 0;
        if (yValue !== 0) {
            for (; i < cnt; i++) {
                obj = this._children[i];
                if (yValue < obj.y) {
                    if (i === 0) {
                        yValue = 0;
                        break;
                    }
                    prev = this._children[i - 1];
                    if (yValue < prev.y + prev.actualHeight / 2)
                        yValue = prev.y;
                    else
                        yValue = obj.y;
                    break;
                }
            }

            if (i === cnt)
                yValue = obj!.y;
        }

        if (xValue !== 0) {
            if (i > 0)
                i--;
            for (; i < cnt; i++) {
                obj = this._children[i];
                if (xValue < obj.x) {
                    if (i === 0) {
                        xValue = 0;
                        break;
                    }
                    prev = this._children[i - 1];
                    if (xValue < prev.x + prev.actualWidth / 2)
                        xValue = prev.x;
                    else
                        xValue = obj.x;
                    break;
                }
            }

            if (i === cnt)
                xValue = obj!.x;
        }

        result.x = xValue;
        result.y = yValue;
        return result;
    }

    public childSortingOrderChanged(child: GObject, oldValue: number, newValue: number = 0): void {
        if (newValue === 0) {
            this._sortingChildCount--;
            this.setChildIndex(child, this._children.length);
        }
        else {
            if (oldValue === 0)
                this._sortingChildCount++;

            const oldIndex = this._children.indexOf(child);
            const index = this.getInsertPosForSortingChild(child);
            if (oldIndex < index)
                this._setChildIndex(child, oldIndex, index - 1);
            else
                this._setChildIndex(child, oldIndex, index);
        }
    }

    public override constructFromResource(): void {
        this.constructFromResource2(null, 0);
    }

    /**
     * 从包描述反序列化整个组件树。
     *
     * 结构完全沿用 egret 版（block 0 头部 / 1 控制器 / 2 子对象 / 3 关联 / 4 附加属性 /
     * 5 过渡 / 7 滚动设置），差别只在显示对象的挂载与命区：
     * pixi 侧的子对象由 `buildNativeDisplayList` 统一挂到 `_container`，
     * 像素级命中区（PixelHitTest）暂不进 hitArea。
     */
    public constructFromResource2(objectPool: GObject[] | null, poolIndex: number): void {
        const contentItem = this.packageItem!.getBranch();
        contentItem.decoded = true;

        const buffer = contentItem.rawData!;
        buffer.seek(0, 0);

        this._underConstruct = true;

        this.sourceWidth = buffer.readInt();
        this.sourceHeight = buffer.readInt();
        this.initWidth = this.sourceWidth;
        this.initHeight = this.sourceHeight;

        this.setSize(this.sourceWidth, this.sourceHeight);

        if (buffer.readBool()) {
            this.minWidth = buffer.readInt();
            this.maxWidth = buffer.readInt();
            this.minHeight = buffer.readInt();
            this.maxHeight = buffer.readInt();
        }

        if (buffer.readBool()) {
            this.internalSetPivot(buffer.readFloat(), buffer.readFloat(), buffer.readBool());
        }

        if (buffer.readBool()) {
            this._margin.top = buffer.readInt();
            this._margin.bottom = buffer.readInt();
            this._margin.left = buffer.readInt();
            this._margin.right = buffer.readInt();
        }

        const overflow = buffer.readByte();
        if (overflow === OverflowType.Scroll) {
            const savedPos = buffer.position;
            buffer.seek(0, 7);
            this.setupScroll(buffer);
            buffer.position = savedPos;
        }
        else {
            this.setupOverflow(overflow);
        }

        if (buffer.readBool())
            buffer.skip(8); // 内容内边距（暂无对应概念）

        this._buildingDisplayList = true;

        // ---- 控制器 ----
        buffer.seek(0, 1);
        const controllerCount = buffer.readShort();
        for (let i = 0; i < controllerCount; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            const controller = new Controller();
            this._controllers.push(controller);
            controller.parent = this;
            controller.setup(buffer);

            buffer.position = nextPos;
        }

        // ---- 子对象 ----
        buffer.seek(0, 2);
        const childCount = buffer.readShort();
        for (let i = 0; i < childCount; i++) {
            const dataLen = buffer.readShort();
            const curPos = buffer.position;

            let child: GObject;
            if (objectPool)
                child = objectPool[poolIndex + i];
            else {
                buffer.seek(curPos, 0);

                const type = buffer.readByte() as ObjectType;
                const src = buffer.readS();
                const pkgId = buffer.readS();

                let pi: PackageItem | null = null;
                if (src != null) {
                    const pkg = pkgId != null ? UIPackage.getById(pkgId) : contentItem.owner;
                    pi = pkg ? pkg.getItemById(src) : null;
                }

                if (pi) {
                    child = UIObjectFactory.newObject(pi)!;
                    child.constructFromResource();
                }
                else
                    child = UIObjectFactory.newObject(type)!;
            }

            child._underConstruct = true;
            child.setup_beforeAdd(buffer, curPos);
            child.parent = this;
            this._children.push(child);

            buffer.position = curPos + dataLen;
        }

        // ---- 关联（父 → 子）----
        buffer.seek(0, 3);
        this.relations.setup(buffer, true);

        buffer.seek(0, 2);
        buffer.skip(2);
        for (let i = 0; i < childCount; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            buffer.seek(buffer.position, 3);
            this._children[i].relations.setup(buffer, false);

            buffer.position = nextPos;
        }

        // ---- 子对象附加属性 ----
        buffer.seek(0, 2);
        buffer.skip(2);
        for (let i = 0; i < childCount; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            const child = this._children[i];
            child.setup_afterAdd(buffer, buffer.position);
            child._underConstruct = false;

            buffer.position = nextPos;
        }

        // ---- 容器附加属性 ----
        buffer.seek(0, 4);
        buffer.skip(2); // customData
        this.opaque = buffer.readBool();

        const maskId = buffer.readShort();
        if (maskId !== -1) {
            this.reversedMask = buffer.readBool();
            this.mask = this.getChildAt(maskId).displayObject;
        }

        const hitTestId = buffer.readS();
        const hitTestX = buffer.readInt();
        const hitTestY = buffer.readInt();
        if (hitTestId != null) {
            // TODO: 像素级命中（PixelHitTest）需要把位图转成 pixi 的 IHitArea，排在后续批次
            void contentItem.owner.getItemById(hitTestId);
        }
        else if (hitTestX !== 0 && hitTestY !== -1) {
            // TODO: 指定某个子对象作为点击区（pixi 的 IHitArea 需要 contains(x, y) 全局坐标判定），
            //       当前先用容器默认包围盒判定，交互可用但点击区大于编辑器设定。
            void this.getChildAt(hitTestY);
        }

        // ---- 过渡 ----
        buffer.seek(0, 5);
        const transitionCount = buffer.readShort();
        for (let i = 0; i < transitionCount; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            const trans = new Transition(this);
            trans.setup(buffer);
            this._transitions.push(trans);

            buffer.position = nextPos;
        }

        this.applyAllControllers();

        this._buildingDisplayList = false;
        this._underConstruct = false;

        this.buildNativeDisplayList();
        this.setBoundsChangedFlag();

        if (contentItem.objectType !== ObjectType.Component)
            this.constructExtension(buffer);

        this.onConstruct();
    }

    protected onConstruct(): void {
    }

    protected constructExtension(_buffer: ByteBuffer): void {
    }

    protected constructFromXML(_xml: unknown): void {
    }

    public override setup_afterAdd(buffer: ByteBuffer, beginPos: number): void {
        super.setup_afterAdd(buffer, beginPos);

        // 注意：这里刻意没有沿用 egret 版"block4 开头读 pageController + cnt"的写法。
        // 实测 Cooldown/Bag/MainMenu 三个 .fui 的组件 block4 都是 15 字节，且与
        // constructFromResource2 的消费顺序完全对齐：
        //   [customData s][opaque b][maskId h][hitTestId s][hitX i][hitY i]
        // 老代码会把 customData(-2) 当成 pageController、把 opaque+maskId 当成 cnt，
        // 在 egret 里靠越界读 0 侥幸不报错，在严格 ByteBuffer 上则必然崩。
        // 分页控制器绑定待确认新格式中的位置，暂不处理。
        buffer.seek(beginPos, 4);
    }

    /** 供 Relations 通知"过渡里记录的坐标"随布局平移，避免 RelationItem 直接依赖 Transition 细节。 */
    public notifyTransitionsRelations(transId: string, dx: number, dy: number): void {
        const len = this._transitions.length;
        if (len === 0)
            return;
        for (let i = 0; i < len; ++i)
            this._transitions[i].updateFromRelations(transId, dx, dy);
    }
}

registerKind('GComponent', GComponent);
