import { Ticker } from 'pixi.js';

class TimerItem {
    public delay: number = 0;
    public counter: number = 0;
    public repeat: number = 0;
    public callback: Function | null = null;
    public thisObj: any;
    public param: any;

    public hasParam: boolean = false;
    public end: boolean = false;

    public advance(elapsed: number): boolean {
        this.counter += elapsed;
        if (this.counter >= this.delay) {
            this.counter -= this.delay;
            if (this.counter > this.delay)
                this.counter = this.delay;

            if (this.repeat > 0) {
                this.repeat--;
                if (this.repeat === 0)
                    this.end = true;
            }
            return true;
        }
        return false;
    }

    public reset(): void {
        this.callback = null;
        this.thisObj = null;
        this.param = null;
    }
}

export class GTimers {
    private _items: Array<TimerItem>;
    private _itemPool: Array<TimerItem>;

    private _enumI: number = 0;
    private _enumCount: number = 0;
    private _lastTime: number = 0;
    private _running: boolean = false;

    public static deltaTime: number = 0;
    public static time: number = 0;

    public static readonly inst: GTimers = new GTimers();

    public constructor() {
        this._items = new Array<TimerItem>();
        this._itemPool = new Array<TimerItem>();

        this._lastTime = performance.now();
        GTimers.time = this._lastTime;
    }

    /**
     * 惰性挂到 pixi Ticker。
     *
     * 不在构造函数里直接 Ticker.add/start，是因为本包会被 import 到 Node
     * （单测、打包工具、SSR）等没有 requestAnimationFrame 的环境，
     * 静态单例一构造就启动 ticker 会直接抛 ReferenceError。
     */
    private ensureRunning(): void {
        if (this._running)
            return;
        this._running = true;
        this._lastTime = performance.now();
        GTimers.time = this._lastTime;
        Ticker.shared.add(this._onTick, this);
        Ticker.shared.start();
    }

    private _onTick(ticker: Ticker): void {
        this.__timer(ticker.lastTime);
    }

    private getItem(): TimerItem {
        if (this._itemPool.length)
            return this._itemPool.pop()!;
        return new TimerItem();
    }

    private findItem(callback: Function, thisObj?: any): TimerItem | null {
        const len = this._items.length;
        for (let i = 0; i < len; i++) {
            const item = this._items[i];
            if (item.callback === callback && item.thisObj === thisObj)
                return item;
        }
        return null;
    }

    public add(delayInMiniseconds: number, repeat: number, callback: Function, thisObj?: any, callbackParam?: any): void {
        this.ensureRunning();

        let item = this.findItem(callback, thisObj);
        if (!item) {
            item = this.getItem();
            item.callback = callback;
            item.hasParam = callback.length === 1;
            item.thisObj = thisObj;
            this._items.push(item);
        }
        item.delay = delayInMiniseconds;
        item.counter = 0;
        item.repeat = repeat;
        item.param = callbackParam;
        item.end = false;
    }

    public callLater(callback: Function, thisObj?: any, callbackParam?: any): void {
        this.add(1, 1, callback, thisObj, callbackParam);
    }

    public callDelay(delay: number, callback: Function, thisObj?: any, callbackParam?: any): void {
        this.add(delay, 1, callback, thisObj, callbackParam);
    }

    public exists(callback: Function, thisObj?: any): boolean {
        return this.findItem(callback, thisObj) != null;
    }

    public remove(callback: Function, thisObj?: any): void {
        const item = this.findItem(callback, thisObj);
        if (item) {
            const i = this._items.indexOf(item);
            this._items.splice(i, 1);
            if (i < this._enumI)
                this._enumI--;
            this._enumCount--;

            item.reset();
            this._itemPool.push(item);
        }
    }

    private __timer(timeStamp: number): void {
        GTimers.time = timeStamp;
        GTimers.deltaTime = timeStamp - this._lastTime;
        this._lastTime = timeStamp;

        this._enumI = 0;
        this._enumCount = this._items.length;

        while (this._enumI < this._enumCount) {
            const item = this._items[this._enumI];
            this._enumI++;

            if (item.advance(GTimers.deltaTime)) {
                if (item.end) {
                    this._enumI--;
                    this._enumCount--;
                    this._items.splice(this._enumI, 1);
                }

                if (item.callback) {
                    if (item.hasParam)
                        item.callback.call(item.thisObj, item.param);
                    else
                        item.callback.call(item.thisObj);
                }

                if (item.end) {
                    item.reset();
                    this._itemPool.push(item);
                }
            }
        }
    }
}
