import { Ticker } from 'pixi.js';
import { isKindOf } from '../utils/Kind.js';
import { GTweener } from './GTweener.js';

const _activeTweens: (GTweener | null)[] = new Array<GTweener | null>(30);
const _tweenerPool: GTweener[] = [];
let _totalActiveTweens: number = 0;
let _lastTime: number = 0;
let _inited: boolean = false;

/**
 * 由 pixi Ticker 驱动的补间管理器。
 *
 * 与原版差异：原版用 `egret.startTick` 的全局时间轴；这里默认挂 `Ticker.shared`，
 * 与 pixi Application 默认主循环同一个 ticker，不需要额外桥接。
 * 若宿主想用自建 ticker，可调用 setDriver 换掉。
 */
export class TweenManager {
    private static _driver: Ticker | null = null;

    /** 运行时替换时间驱动；传 null 恢复 Ticker.shared。不 stop 旧 ticker，避免影响宿主主循环。 */
    public static setDriver(ticker: Ticker | null): void {
        if (_inited) {
            const old = this._driver ?? Ticker.shared;
            old.remove(TweenManager.update);
            _inited = false;
        }
        this._driver = ticker;
        TweenManager.ensureDriver();
    }

    private static ensureDriver(): void {
        if (_inited) return;
        const ticker = TweenManager._driver ?? Ticker.shared;
        ticker.add(TweenManager.update);
        ticker.start();
        _lastTime = performance.now();
        _inited = true;
    }

    public static createTween(): GTweener {
        TweenManager.ensureDriver();

        let tweener: GTweener;
        const cnt = _tweenerPool.length;
        if (cnt > 0)
            tweener = _tweenerPool.pop()!;
        else
            tweener = new GTweener();
        tweener._init();
        _activeTweens[_totalActiveTweens++] = tweener;

        if (_totalActiveTweens === _activeTweens.length)
            _activeTweens.length = _activeTweens.length + Math.ceil(_activeTweens.length * 0.5);

        return tweener;
    }

    public static isTweening(target: any, propType?: any): boolean {
        if (target == null)
            return false;

        const anyType = propType == null;
        for (let i = 0; i < _totalActiveTweens; i++) {
            const tweener = _activeTweens[i];
            if (tweener != null && tweener.target === target && !tweener._killed
                && (anyType || tweener._propType === propType))
                return true;
        }

        return false;
    }

    public static killTweens(target: any, completed?: boolean, propType?: any): boolean {
        if (target == null)
            return false;

        let flag = false;
        const cnt = _totalActiveTweens;
        const anyType = propType == null;
        for (let i = 0; i < cnt; i++) {
            const tweener = _activeTweens[i];
            if (tweener != null && tweener.target === target && !tweener._killed
                && (anyType || tweener._propType === propType)) {
                tweener.kill(completed);
                flag = true;
            }
        }

        return flag;
    }

    public static getTween(target: any, propType?: any): GTweener | null {
        if (target == null)
            return null;

        const cnt = _totalActiveTweens;
        const anyType = propType == null;
        for (let i = 0; i < cnt; i++) {
            const tweener = _activeTweens[i];
            if (tweener != null && tweener.target === target && !tweener._killed
                && (anyType || tweener._propType === propType))
                return tweener;
        }

        return null;
    }

    private static update(): void {
        const now = performance.now();
        const dt = (now - _lastTime) / 1000;
        _lastTime = now;

        const cnt = _totalActiveTweens;
        let freePosStart = -1;
        let freePosCount = 0;
        for (let i = 0; i < cnt; i++) {
            const tweener = _activeTweens[i];
            if (tweener == null) {
                if (freePosStart === -1)
                    freePosStart = i;
                freePosCount++;
            }
            else if (tweener._killed) {
                tweener._reset();
                _tweenerPool.push(tweener);
                _activeTweens[i] = null;

                if (freePosStart === -1)
                    freePosStart = i;
                freePosCount++;
            }
            else {
                // 目标 GObject 已被销毁时自动终止，避免补间长期持有引用
                if (isKindOf(tweener._target, 'GObject') && (tweener._target as any).isDisposed)
                    tweener._killed = true;
                else if (!tweener._paused)
                    tweener._update(dt);

                if (freePosStart !== -1) {
                    _activeTweens[freePosStart] = tweener;
                    _activeTweens[i] = null;
                    freePosStart++;
                }
            }
        }

        if (freePosStart >= 0) {
            if (_totalActiveTweens !== cnt) {
                let j = cnt;
                const added = _totalActiveTweens - cnt;
                for (let i = 0; i < added; i++)
                    _activeTweens[freePosStart++] = _activeTweens[j++];
            }
            _totalActiveTweens = freePosStart;
        }
    }
}
