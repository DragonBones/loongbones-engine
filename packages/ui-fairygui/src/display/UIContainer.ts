import { Container, Point } from 'pixi.js';

/**
 * 替代 egret 版 UIContainer。
 * - 自定义 hitArea（PixelHitTest 实现了 IHitArea.contains）走 pixi 原生路径。
 * - 纯 Container 基类没有 containsPoint，这里按 EventBoundary 的鸭子类型约定
 *   定义同名方法，命中时会被调用（见 EventBoundary.hitTestFn）。
 */
export class UIContainer extends Container {
    private _opaque: boolean = false;

    public get opaque(): boolean {
        return this._opaque;
    }

    public set opaque(value: boolean) {
        this._opaque = value;
    }

    public containsPoint(point: Point): boolean {
        const children = this.children;
        for (let i = children.length - 1; i >= 0; i--) {
            const child = children[i] as Container;
            if (!child.visible || child.eventMode === 'none')
                continue;

            const p = child.worldTransform.applyInverse(point);
            const cp = (child as unknown as { containsPoint?: (pt: Point) => boolean }).containsPoint;
            if (cp && cp.call(child, p))
                return true;
        }

        if (this._opaque)
            return this.getLocalBounds().containsPoint(point.x, point.y);

        return false;
    }
}
