import { Graphics } from 'pixi.js';

import type { GComponent } from './GComponent.js';
import type { Controller } from './Controller.js';
import type { GObject } from './GObject.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import { Margin } from './Margin.js';
import { ScrollBarDisplayType, ScrollType } from './FieldTypes.js';
import { UIConfig } from './UIConfig.js';
import { UIEvent } from './event/UIEvent.js';
import { GTimers } from './utils/GTimers.js';

/**
 * 滚动容器。
 *
 * pixi 侧的实现要点：
 * - 裁剪靠一个挂在 `_rootContainer` 上的 `Graphics` 遮罩（和 GComponent 的 Hidden 溢出同一套思路），
 *   内容位移则直接改 `_owner._container.position`，不再像 egret 那样套一层 `_maskContainer`。
 * - 触摸拖动在 owner 自己的 displayObject 上监听 `pointermove/pointerup`：pixi 只把
 *   move 派发给被命中的对象再冒泡到祖先，所以监听点必须落在控件自身；指针移出控件后
 *   由 `pointerupoutside` 收尾。不沿父链找 stage —— pixi 的 stage 上游还有一层
 *   `_Container`，`globalpointermove` 也不由它发出，挂错了就完全收不到事件。
 * - 滚动条视觉尚未接入（`GScrollBar` 未移植），`setup()` 只读参数、不创建滚动条实例。
 */
export class ScrollPane {
    private _owner: GComponent;

    private _scrollType: number = ScrollType.Vertical;
    private _scrollBarDisplay: number = ScrollBarDisplayType.Default;
    private _scrollBarMargin: Margin = new Margin();
    private _displayOnLeft: boolean = false;
    private _snapToItem: boolean = false;
    private _displayInDemand: boolean = true;
    private _pageMode: boolean = false;
    private _touchEffect: boolean = true;
    private _bouncebackEffect: boolean = true;
    private _inertiaDisabled: boolean = false;
    private _floating: boolean = false;
    private _dontClipMargin: boolean = false;

    private _viewWidth: number = 0;
    private _viewHeight: number = 0;
    private _contentWidth: number = 0;
    private _contentHeight: number = 0;
    private _overlapSizeX: number = 0;
    private _overlapSizeY: number = 0;

    private _xPos: number = 0;
    private _yPos: number = 0;

    private _pageController: Controller | null = null;

    private _mask: Graphics | null = null;

    private _dragStage: any = null;
    private _touchStartX: number = 0;
    private _touchStartY: number = 0;
    private _touchLastX: number = 0;
    private _touchLastY: number = 0;
    private _dragging: boolean = false;
    private _velocity: number = 0;
    private _inertiaTicking: boolean = false;

    public constructor(owner: GComponent) {
        this._owner = owner;
        this._viewWidth = owner.width;
        this._viewHeight = owner.height;
    }

    public get owner(): GComponent {
        return this._owner;
    }

    public get pageController(): Controller | null {
        return this._pageController;
    }

    public set pageController(value: Controller | null) {
        this._pageController = value;
    }

    // -------------------------------------------------------------------
    // 布局参数
    // -------------------------------------------------------------------

    public get viewWidth(): number {
        return this._viewWidth;
    }

    public set viewWidth(value: number) {
        if (this._viewWidth !== value) {
            this._viewWidth = value;
            this.updateAfterSizeChanged();
        }
    }

    public get viewHeight(): number {
        return this._viewHeight;
    }

    public set viewHeight(value: number) {
        if (this._viewHeight !== value) {
            this._viewHeight = value;
            this.updateAfterSizeChanged();
        }
    }

    public get contentWidth(): number {
        return this._contentWidth;
    }

    public get contentHeight(): number {
        return this._contentHeight;
    }

    public setContentSize(cx: number, cy: number): void {
        if (this._contentWidth === cx && this._contentHeight === cy)
            return;

        this._contentWidth = cx;
        this._contentHeight = cy;
        this.updateAfterSizeChanged();
    }

    public onOwnerSizeChanged(): void {
        this._viewWidth = this._owner.width;
        this._viewHeight = this._owner.height;
        this.updateAfterSizeChanged();
    }

    private updateAfterSizeChanged(): void {
        const oldOverlapX = this._overlapSizeX;
        const oldOverlapY = this._overlapSizeY;

        this._overlapSizeX = Math.max(0, this._contentWidth - this._viewWidth);
        this._overlapSizeY = Math.max(0, this._contentHeight - this._viewHeight);

        if (this._overlapSizeX !== oldOverlapX)
            this._xPos = Math.min(this._xPos, this._overlapSizeX);
        if (this._overlapSizeY !== oldOverlapY)
            this._yPos = Math.min(this._yPos, this._overlapSizeY);

        this.updateMask();
        this.handlePositionChanged();
    }

    private updateMask(): void {
        if (this._viewWidth <= 0 || this._viewHeight <= 0)
            return;

        if (!this._mask) {
            this._mask = new Graphics();
            // 遮罩同时挂在显示列表里，若不置 none 会被命中测试当成目标，
            // 把容器内所有控件的点击全吞掉（Graphics 覆盖整个可视区）。
            this._mask.eventMode = 'none';
            this._mask.interactiveChildren = false;
            this._mask.label = 'sp-mask';
            this._owner._rootContainer.addChild(this._mask);
        }

        this._mask.clear()
            .rect(0, 0, this._viewWidth, this._viewHeight)
            .fill(0xffffff);

        this._owner._rootContainer.mask = this._mask;
    }

    // -------------------------------------------------------------------
    // 位置
    // -------------------------------------------------------------------

    public get posX(): number {
        return this._xPos;
    }

    public set posX(value: number) {
        this.setPos(value, this._yPos);
    }

    public get posY(): number {
        return this._yPos;
    }

    public set posY(value: number) {
        this.setPos(this._xPos, value);
    }

    public get percX(): number {
        return this._overlapSizeX !== 0 ? this._xPos / this._overlapSizeX : 0;
    }

    public set percX(value: number) {
        this.setPos(value * this._overlapSizeX, this._yPos);
    }

    public get percY(): number {
        return this._overlapSizeY !== 0 ? this._yPos / this._overlapSizeY : 0;
    }

    public set percY(value: number) {
        this.setPos(this._xPos, value * this._overlapSizeY);
    }

    public setPos(xv: number, yv: number, ani: boolean = false): void {
        this.stopInertia();

        let xv2 = xv;
        let yv2 = yv;

        if (this._scrollType === ScrollType.Horizontal) {
            xv2 = Math.min(Math.max(0, xv2), this._overlapSizeX);
            yv2 = 0;
        }
        else if (this._scrollType === ScrollType.Vertical) {
            xv2 = 0;
            yv2 = Math.min(Math.max(0, yv2), this._overlapSizeY);
        }
        else {
            xv2 = Math.min(Math.max(0, xv2), this._overlapSizeX);
            yv2 = Math.min(Math.max(0, yv2), this._overlapSizeY);
        }

        if (ani) {
            // 简化：不做补间，直接定位；动画版留给滚动条批次
            this._xPos = xv2;
            this._yPos = yv2;
            this.handlePositionChanged();
            return;
        }

        if (this._xPos !== xv2 || this._yPos !== yv2) {
            this._xPos = xv2;
            this._yPos = yv2;
            this.handlePositionChanged();
        }
    }

    private handlePositionChanged(): void {
        const margin = this._owner.margin;
        this._owner._container.position.set(
            -this._xPos + margin.left + this._owner._alignOffset.x,
            -this._yPos + margin.top + this._owner._alignOffset.y,
        );
    }

    // -------------------------------------------------------------------
    // 滚动指令
    // -------------------------------------------------------------------

    public scrollTop(ani?: boolean): void {
        this.setPos(this._xPos, 0, ani);
    }

    public scrollBottom(ani?: boolean): void {
        this.setPos(this._xPos, this._overlapSizeY, ani);
    }

    public scrollUp(speed?: number, ani?: boolean): void {
        this.setPos(this._xPos, this._yPos - (speed ?? UIConfig.defaultScrollStep), ani);
    }

    public scrollDown(speed?: number, ani?: boolean): void {
        this.setPos(this._xPos, this._yPos + (speed ?? UIConfig.defaultScrollStep), ani);
    }

    public scrollLeft(speed?: number, ani?: boolean): void {
        this.setPos(this._xPos - (speed ?? UIConfig.defaultScrollStep), this._yPos, ani);
    }

    public scrollRight(speed?: number, ani?: boolean): void {
        this.setPos(this._xPos + (speed ?? UIConfig.defaultScrollStep), this._yPos, ani);
    }

    public get isBottomMost(): boolean {
        return this._yPos >= this._overlapSizeY;
    }

    public get isRightMost(): boolean {
        return this._xPos >= this._overlapSizeX;
    }

    public scrollToView(target: GObject, ani?: boolean, setFirst?: boolean, snapToEdge?: boolean): void {
        void snapToEdge;

        let xv = this._xPos;
        let yv = this._yPos;

        if (this._scrollType === ScrollType.Horizontal || this._scrollType === ScrollType.Both) {
            if (setFirst)
                xv = target.x;
            else if (target.x < this._xPos)
                xv = target.x;
            else if (target.x + target.width > this._xPos + this._viewWidth)
                xv = target.x + target.width - this._viewWidth;
        }

        if (this._scrollType === ScrollType.Vertical || this._scrollType === ScrollType.Both) {
            if (setFirst)
                yv = target.y;
            else if (target.y < this._yPos)
                yv = target.y;
            else if (target.y + target.height > this._yPos + this._viewHeight)
                yv = target.y + target.height - this._viewHeight;
        }

        this.setPos(xv, yv, ani);
    }

    public isChildInView(child: GObject): boolean {
        if (this._scrollType === ScrollType.Horizontal || this._scrollType === ScrollType.Both) {
            if (child.x + child.width < this._xPos || child.x > this._xPos + this._viewWidth)
                return false;
        }
        if (this._scrollType === ScrollType.Vertical || this._scrollType === ScrollType.Both) {
            if (child.y + child.height < this._yPos || child.y > this._yPos + this._viewHeight)
                return false;
        }
        return true;
    }

    // -------------------------------------------------------------------
    // 输入
    // -------------------------------------------------------------------

    public setup(buffer: ByteBuffer): void {
        this._scrollType = buffer.readByte();
        this._scrollBarDisplay = buffer.readByte();
        const flags = buffer.readInt();

        if (buffer.readBool()) {
            this._scrollBarMargin.top = buffer.readInt();
            this._scrollBarMargin.bottom = buffer.readInt();
            this._scrollBarMargin.left = buffer.readInt();
            this._scrollBarMargin.right = buffer.readInt();
        }

        // 滚动条资源名，先读掉；GScrollBar 未移植，暂不创建实例
        buffer.readS(); // vtScrollBarRes
        buffer.readS(); // hzScrollBarRes
        buffer.readS(); // headerRes
        buffer.readS(); // footerRes

        if ((flags & 1) !== 0) this._displayOnLeft = true;
        if ((flags & 2) !== 0) this._snapToItem = true;
        if ((flags & 4) !== 0) this._displayInDemand = true;
        if ((flags & 8) !== 0) this._pageMode = true;
        if (flags & 16)
            this._touchEffect = true;
        else if (flags & 32)
            this._touchEffect = false;
        else
            this._touchEffect = UIConfig.defaultScrollTouchEffect;

        if (flags & 64)
            this._bouncebackEffect = true;
        else if (flags & 128)
            this._bouncebackEffect = false;
        else
            this._bouncebackEffect = UIConfig.defaultScrollBounceEffect;

        if ((flags & 256) !== 0) this._inertiaDisabled = true;
        if ((flags & 1024) !== 0) this._floating = true;
        if ((flags & 2048) !== 0) this._dontClipMargin = true;

        this._viewWidth = this._owner.width;
        this._viewHeight = this._owner.height;

        this.updateMask();
        this.handlePositionChanged();

        if (this._touchEffect)
            this._owner.addEventListener(UIEvent.TOUCH_BEGIN, this.__touchBegin, this);

        this._owner.displayObject.on('wheel', this.__mouseWheel, this);
    }

    private __touchBegin(e: any): void {
        if (this._dragging)
            return;

        this._touchStartX = e.global.x;
        this._touchStartY = e.global.y;
        this._touchLastX = e.global.x;
        this._touchLastY = e.global.y;
        this._dragging = true;
        this._velocity = 0;
        this.stopInertia();

        // 直接在 owner 的 displayObject 上追踪：pixi 会把 pointermove 派发给命中的对象并冒泡到祖先，
        // 指针移出控件后 move 会中断，靠 pointerupoutside 收尾（与 egret 版的 stage 监听等价）。
        const top = this._owner.displayObject;
        this._dragStage = top;
        top.on('pointermove', this.__touchMove, this);
        top.on('pointerup', this.__touchEnd, this);
        top.on('pointerupoutside', this.__touchEnd, this);
    }

    private __touchMove(e: any): void {
        if (!this._dragging)
            return;

        const dx = e.global.x - this._touchLastX;
        const dy = e.global.y - this._touchLastY;

        this._touchLastX = e.global.x;
        this._touchLastY = e.global.y;
        this._velocity = this._scrollType === ScrollType.Horizontal ? dx : dy;

        this.setPos(this._xPos - dx, this._yPos - dy);
    }

    private __touchEnd(_e: any): void {
        this._dragging = false;

        if (this._dragStage) {
            this._dragStage.off('pointermove', this.__touchMove, this);
            this._dragStage.off('pointerup', this.__touchEnd, this);
            this._dragStage.off('pointerupoutside', this.__touchEnd, this);
            this._dragStage = null;
        }

        if (!this._inertiaDisabled && Math.abs(this._velocity) > 2)
            this.startInertia();
    }

    private startInertia(): void {
        if (this._inertiaTicking)
            return;

        this._inertiaTicking = true;
        GTimers.inst.add(16, 0, this.__inertiaTick, this);
    }

    private stopInertia(): void {
        if (this._inertiaTicking) {
            this._inertiaTicking = false;
            GTimers.inst.remove(this.__inertiaTick, this);
        }
        this._velocity = 0;
    }

    private __inertiaTick(): void {
        this._velocity *= UIConfig.defaultScrollDecelerationRate;

        if (Math.abs(this._velocity) < 1.5) {
            this.stopInertia();
            return;
        }

        if (this._scrollType === ScrollType.Horizontal)
            this.setPos(this._xPos - this._velocity, this._yPos);
        else
            this.setPos(this._xPos, this._yPos - this._velocity);
    }

    private __mouseWheel(e: any): void {
        if (this._scrollType === ScrollType.Horizontal)
            this.setPos(this._xPos + (e.deltaY > 0 ? UIConfig.defaultScrollStep : -UIConfig.defaultScrollStep), this._yPos);
        else
            this.setPos(this._xPos, this._yPos + (e.deltaY > 0 ? UIConfig.defaultScrollStep : -UIConfig.defaultScrollStep));
    }

    public handleControllerChanged(_c: Controller): void {
        // 页面控制器切换时按页重定位，等滚动条/分页批次一起补
    }

    public dispose(): void {
        this.stopInertia();
        this._owner.removeEventListener(UIEvent.TOUCH_BEGIN, this.__touchBegin, this);
        this._owner.displayObject.off('wheel', this.__mouseWheel, this);

        if (this._dragStage) {
            this._dragStage.off('pointermove', this.__touchMove, this);
            this._dragStage.off('pointerup', this.__touchEnd, this);
            this._dragStage.off('pointerupoutside', this.__touchEnd, this);
            this._dragStage = null;
        }

        if (this._mask) {
            this._owner._rootContainer.mask = null;
            this._mask.destroy();
            this._mask = null;
        }
    }
}
