import type { Container, FederatedPointerEvent } from 'pixi.js';
import { Point } from 'pixi.js';

import { GComponent } from './GComponent.js';
import { GGraph } from './GGraph.js';
import { GObject } from './GObject.js';
import { Window } from './Window.js';
import { UIConfig } from './UIConfig.js';
import { UIPackage } from './UIPackage.js';
import { PopupDirection, RelationType } from './FieldTypes.js';
import { registerKind, isKindOf } from './utils/Kind.js';
import { ToolSet } from './utils/ToolSet.js';

/** 舞台能力的最小描述，避免直接绑 Renderer 类型。 */
export interface GRootStageHost {
    stage: Container;
    /** 逻辑分辨率（CSS 像素）。 */
    screen?: { width: number; height: number };
    /** 取屏幕点下最上层显示对象；pixi 里是 renderer.events.rootBoundary.hitTest。 */
    hitTest?: (x: number, y: number) => Container | null;
    /**
     * 渲染画布。GTextInput 需要在它上面叠一个透明 DOM input 才能接 IME/键盘，
     * 不传则输入框退化为只读显示。
     */
    view?: HTMLCanvasElement;
}

/**
 * UI 根节点。
 *
 * 与 egret 版差异：
 * - 没有 ADDED_TO_STAGE，改为显式 attach(stage)，由宿主在 Application.init 之后调用；
 * - 舞台级鼠标坐标走 pixi 的 globalpointermove（无需命中任何对象也会触发）；
 * - nativeStage 就是 pixi 的根 Container，不存在 egret.Stage。
 */
export class GRoot extends GComponent {
    /** 渲染画布，供 DOM 输入框定位/挂载用；由 attach() 注入。 */
    public static view: HTMLCanvasElement | null = null;

    public static contentScaleLevel: number = 0;
    /** 屏幕像素 → UI 逻辑坐标的换算系数。pixi 的 global 已是逻辑像素，默认 1。 */
    public static contentScaleFactor: number = 1;
    public static touchScreen: boolean = false;
    public static touchDown: boolean = false;
    public static ctrlKeyDown: boolean = false;
    public static shiftKeyDown: boolean = false;
    public static mouseX: number = 0;
    public static mouseY: number = 0;

    private static _inst: GRoot | null = null;

    public static get inst(): GRoot {
        if (GRoot._inst == null)
            new GRoot();
        return GRoot._inst!;
    }

    private _nativeStage: Container | null = null;
    private _hitTest: ((x: number, y: number) => Container | null) | null = null;
    /** 本实例绑定的画布，release 时只在静态兜底仍指向它的时候才清空 */
    private _view: HTMLCanvasElement | null = null;
    private _modalLayer: GGraph;
    private _popupStack: Array<GObject> = [];
    private _justClosedPopups: Array<GObject> = [];
    /** 本次 pointerdown 里是否有弹窗被打开（pixi 没有捕获阶段，GRoot 的监听冒泡到末端，
     *  会晚于 GComboBox 的 __mousedown，不加这个标记就会把刚弹出的面板立刻关掉）。 */
    private _popupOpenedThisDown: boolean = false;
    private _modalWaitPane: GObject | null = null;
    private _tooltipWin: GObject | null = null;
    private _defaultTooltipWin: GObject | null = null;
    private _volumeScale: number = 1;
    private _focus: GObject | null = null;

    public constructor() {
        super();

        if (GRoot._inst == null)
            GRoot._inst = this;

        this.opaque = false;
        this._modalLayer = new GGraph();

        this.displayObject.on('added', this.__addedToStage, this);
    }

    /**
     * 接到 pixi 舞台上，Application.init() 之后调用一次。
     * 例：GRoot.inst.attach({ stage: app.stage, screen: app.screen, hitTest })
     */
    public attach(host: GRootStageHost): void {
        this._hitTest = host.hitTest ?? null;
        if (host.view) {
            GRoot.view = host.view;
            this._view = host.view;
        }

        if (host.screen)
            this.setSize(host.screen.width, host.screen.height);

        host.stage.addChild(this.displayObject);

        // pixi v8 的 addChild 只对父容器 emit 'childAdded'，子对象收不到 'added'，
        // 所以不能等事件，attach 之后直接用传入的 stage 绑定（它才是事件 rootTarget）。
        this.__addedToStage(host.stage);
    }

    public get nativeStage(): Container {
        return this._nativeStage ?? this.displayObject;
    }

    /** 是否已经 attach 到舞台；模块用它判断静态 `inst` 是空的还是已被别的 Game 占了 */
    public get attached(): boolean {
        return this._nativeStage !== null;
    }

    /**
     * 由模块 dispose 调用：先摘掉静态兜底，再从舞台移除并销毁子树。
     *
     * 同页跑两个 Game 时每个 Game 各自 `new GRoot()`，第二个不会抢静态 `inst`，
     * 所以第一个 Game 卸载后必须把 `_inst` 清空，否则后面拿到的是已销毁的实例。
     */
    public release(): void {
        if (GRoot._inst === this)
            GRoot._inst = null;
        if (this._view !== null && GRoot.view === this._view)
            GRoot.view = null;
        this._view = null;
        this.removeFromParent();
        this.dispose();
    }

    public syncScreenSize(width: number, height: number): void {
        this.setSize(width, height);
    }

    private __addedToStage(fallback?: Container): void {
        this.displayObject.off('added', this.__addedToStage, this);

        const stage = fallback ?? this.displayObject.parent;
        if (!stage)
            return;

        if (this._nativeStage === stage)
            return;

        this._nativeStage = stage;
        if (stage.eventMode === 'none')
            stage.eventMode = 'static';

        // 注意：pixi v8 里 app.stage 是 rootTarget，但实测挂在它上面收不到 pointerdown，
        // 而 GRoot 自己的 displayObject 一定在命中链上（全屏、eventMode=static），
        // 所以舞台级监听统一挂在这里：UI 内点击由冒泡送达，UI 外（黑边）不处理。
        const bus = this.displayObject;
        bus.on('pointermove', this.__stageMouseMoveCapture, this);
        bus.on('pointerdown', this.__stageMouseDownCapture, this);
        bus.on('pointerup', this.__stageMouseUpCapture, this);

        this._modalLayer.setSize(this.width, this.height);
        this._modalLayer.drawRect(0, 0, 0, UIConfig.modalLayerColor, UIConfig.modalLayerAlpha);
        this._modalLayer.addRelation(this, RelationType.Size);
    }

    private __stageMouseDownCapture(evt: FederatedPointerEvent): void {
        GRoot.mouseX = evt.global.x;
        GRoot.mouseY = evt.global.y;
        GRoot.touchDown = true;

        if (this._tooltipWin)
            this.hideTooltips();

        this._justClosedPopups.length = 0;

        // 这次按下刚刚打开了弹窗（例如点下拉框），说明点击就是弹窗的触发者，不能立刻关掉它。
        if (this._popupOpenedThisDown) {
            this._popupOpenedThisDown = false;
            return;
        }

        if (this._popupStack.length > 0) {
            let mc: Container | null = evt.target as Container | null;
            while (mc && mc !== this._nativeStage) {
                const owner = ToolSet.displayObjectToGObject(mc);
                if (owner) {
                    const pindex = this._popupStack.indexOf(owner);
                    if (pindex !== -1) {
                        for (let i = this._popupStack.length - 1; i > pindex; i--) {
                            const popup = this._popupStack.pop()!;
                            this.closePopup(popup);
                            this._justClosedPopups.push(popup);
                        }
                        return;
                    }
                }
                mc = mc.parent;
            }

            for (let i = this._popupStack.length - 1; i >= 0; i--) {
                const popup = this._popupStack[i];
                this.closePopup(popup);
                this._justClosedPopups.push(popup);
            }
            this._popupStack.length = 0;
        }
    }

    private __stageMouseMoveCapture(evt: FederatedPointerEvent): void {
        GRoot.mouseX = evt.global.x;
        GRoot.mouseY = evt.global.y;
    }

    private __stageMouseUpCapture(_evt: FederatedPointerEvent): void {
        GRoot.touchDown = false;
    }

    public showWindow(win: Window): void {
        this.addChild(win);
        win.requestFocus();

        if (win.x > this.width)
            win.x = this.width - win.width;
        else if (win.x + win.width < 0)
            win.x = 0;

        if (win.y > this.height)
            win.y = this.height - win.height;
        else if (win.y + win.height < 0)
            win.y = 0;

        this.adjustModalLayer();
    }

    public hideWindow(win: Window): void {
        win.hide();
    }

    public hideWindowImmediately(win: Window): void {
        if (win.parent === this)
            this.removeChild(win);
        this.adjustModalLayer();
    }

    public bringToFront(win: Window): void {
        const cnt = this.numChildren;
        let i: number;

        if (this._modalLayer.parent != null && !win.modal)
            i = this.getChildIndex(this._modalLayer) - 1;
        else
            i = cnt - 1;

        for (; i >= 0; i--) {
            const g = this.getChildAt(i);
            if (g === win)
                return;
            if (isKindOf(g, 'Window'))
                break;
        }

        if (i >= 0)
            this.setChildIndex(win, i);
    }

    public showModalWait(msg?: string): void {
        if (!UIConfig.globalModalWaiting)
            return;

        if (!this._modalWaitPane)
            this._modalWaitPane = UIPackage.createObjectFromURL(UIConfig.globalModalWaiting) as unknown as GObject | null;

        if (!this._modalWaitPane)
            return;

        this._modalWaitPane.setSize(this.width, this.height);
        this._modalWaitPane.addRelation(this, RelationType.Size);

        this.addChild(this._modalWaitPane);
        this._modalWaitPane.text = msg ?? null;
    }

    public closeModalWait(): void {
        if (this._modalWaitPane && this._modalWaitPane.parent)
            this.removeChild(this._modalWaitPane);
    }

    public closeAllExceptModals(): void {
        const arr = this._children.slice();
        for (const g of arr) {
            if (isKindOf(g, 'Window') && !(g as Window).modal)
                (g as Window).hide();
        }
    }

    public closeAllWindows(): void {
        const arr = this._children.slice();
        for (const g of arr) {
            if (isKindOf(g, 'Window'))
                (g as Window).hide();
        }
    }

    public getTopWindow(): Window | null {
        for (let i = this.numChildren - 1; i >= 0; i--) {
            const g = this.getChildAt(i);
            if (isKindOf(g, 'Window'))
                return g as Window;
        }
        return null;
    }

    public get modalLayer(): GGraph {
        return this._modalLayer;
    }

    public get hasModalWindow(): boolean {
        return this._modalLayer.parent != null;
    }

    public get modalWaiting(): boolean {
        return !!this._modalWaitPane && this._modalWaitPane.inContainer;
    }

    public showPopup(popup: GObject, target?: GObject | null, dir?: PopupDirection | boolean): void {
        this._popupOpenedThisDown = true;

        if (this._popupStack.length > 0) {
            const k = this._popupStack.indexOf(popup);
            if (k !== -1) {
                for (let i = this._popupStack.length - 1; i >= k; i--)
                    this.removeChild(this._popupStack.pop()!);
            }
        }
        this._popupStack.push(popup);

        if (target) {
            let p: GObject | null = target;
            while (p) {
                if (p.parent === this) {
                    if (popup.sortingOrder < p.sortingOrder)
                        popup.sortingOrder = p.sortingOrder;
                    break;
                }
                p = p.parent;
            }
        }

        this.addChild(popup);
        this.adjustModalLayer();

        let pos: Point;
        let sizeW = 0, sizeH = 0;
        if (target) {
            pos = target.localToRoot();
            sizeW = target.width;
            sizeH = target.height;
        }
        else {
            pos = this.globalToLocal(GRoot.mouseX, GRoot.mouseY);
        }

        let xx = pos.x;
        if (xx + popup.width > this.width)
            xx = xx + sizeW - popup.width;

        let yy = pos.y + sizeH;
        if (((dir === undefined || dir === PopupDirection.Auto) && pos.y + popup.height > this.height)
            || dir === false || dir === PopupDirection.Up) {
            yy = pos.y - popup.height - 1;
            if (yy < 0) {
                yy = 0;
                xx += sizeW / 2;
            }
        }

        popup.x = xx;
        popup.y = yy;
    }

    public togglePopup(popup: GObject, target?: GObject | null, dir?: PopupDirection | boolean): void {
        if (this._justClosedPopups.indexOf(popup) !== -1)
            return;
        this.showPopup(popup, target, dir);
    }

    public hidePopup(popup?: GObject): void {
        if (popup) {
            const k = this._popupStack.indexOf(popup);
            if (k !== -1) {
                for (let i = this._popupStack.length - 1; i >= k; i--)
                    this.closePopup(this._popupStack.pop()!);
            }
        }
        else {
            for (let i = this._popupStack.length - 1; i >= 0; i--)
                this.closePopup(this._popupStack[i]);
            this._popupStack.length = 0;
        }
    }

    public get hasAnyPopup(): boolean {
        return this._popupStack.length !== 0;
    }

    private closePopup(target: GObject): void {
        if (target.parent) {
            if (isKindOf(target, 'Window'))
                (target as Window).hide();
            else
                this.removeChild(target);
        }
    }

    public showTooltips(msg: string): void {
        if (!this._defaultTooltipWin) {
            const resourceURL = UIConfig.tooltipsWin;
            if (!resourceURL) {
                console.warn('UIConfig.tooltipsWin not defined');
                return;
            }
            this._defaultTooltipWin = UIPackage.createObjectFromURL(resourceURL) as unknown as GObject | null;
        }

        if (!this._defaultTooltipWin)
            return;

        this._defaultTooltipWin.text = msg;
        this.showTooltipsWin(this._defaultTooltipWin);
    }

    public showTooltipsWin(tooltipWin: GObject, position?: Point): void {
        this.hideTooltips();
        this._tooltipWin = tooltipWin;

        let xx: number, yy: number;
        if (!position) {
            xx = GRoot.mouseX + 10;
            yy = GRoot.mouseY + 20;
        }
        else {
            xx = position.x;
            yy = position.y;
        }

        const pt = this.globalToLocal(xx, yy);
        xx = pt.x;
        yy = pt.y;

        if (xx + this._tooltipWin.width > this.width) {
            xx = xx - this._tooltipWin.width - 1;
            if (xx < 0)
                xx = 10;
        }
        if (yy + this._tooltipWin.height > this.height) {
            yy = yy - this._tooltipWin.height - 1;
            if (xx - this._tooltipWin.width - 1 > 0)
                xx = xx - this._tooltipWin.width - 1;
            if (yy < 0)
                yy = 10;
        }

        this._tooltipWin.x = xx;
        this._tooltipWin.y = yy;
        this.addChild(this._tooltipWin);
    }

    public hideTooltips(): void {
        if (this._tooltipWin) {
            if (this._tooltipWin.parent)
                this.removeChild(this._tooltipWin);
            this._tooltipWin = null;
        }
    }

    public getObjectUnderPoint(globalX: number, globalY: number): GObject | null {
        if (!this._hitTest)
            return null;

        const ret = this._hitTest(globalX, globalY);
        return ret ? ToolSet.displayObjectToGObject(ret) : null;
    }

    public get focus(): GObject | null {
        return this._focus;
    }

    public set focus(value: GObject | null) {
        this._focus = value;
    }

    public get volumeScale(): number {
        return this._volumeScale;
    }

    public set volumeScale(value: number) {
        this._volumeScale = value;
    }

    private adjustModalLayer(): void {
        const cnt = this.numChildren;

        if (this._modalWaitPane && this._modalWaitPane.parent)
            this.setChildIndex(this._modalWaitPane, cnt - 1);

        for (let i = cnt - 1; i >= 0; i--) {
            const g = this.getChildAt(i);
            if (isKindOf(g, 'Window') && (g as Window).modal) {
                if (this._modalLayer.parent == null)
                    this.addChildAt(this._modalLayer, i);
                else
                    this.setChildIndexBefore(this._modalLayer, i);
                return;
            }
        }

        if (this._modalLayer.parent)
            this.removeChild(this._modalLayer);
    }
}

registerKind('GRoot', GRoot);
