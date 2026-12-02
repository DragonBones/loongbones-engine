import { Texture } from 'pixi.js';
import { GTimers } from '../utils/GTimers.js';
import { Image } from './Image.js';

export interface Frame {
    addDelay?: number;
    texture?: Texture;
}

export class MovieClip extends Image {
    public interval: number = 0;
    public swing: boolean = false;
    public repeatDelay: number = 0;
    public timeScale: number = 1;

    private _playing: boolean = true;
    private _frameCount: number = 0;
    private _frames: Array<Frame> = [];
    private _frame: number = 0;
    private _start: number = 0;
    private _end: number = 0;
    private _times: number = 0;
    private _endAt: number = 0;
    private _status: number = 0; // 0-none, 1-next loop, 2-ending, 3-ended
    private _callback?: Function;
    private _callbackObj?: any;
    private _smoothing: boolean = false;

    private _frameElapsed: number = 0;
    private _reversed: boolean = false;
    private _repeatedCount: number = 0;

    public constructor() {
        super();

        this.eventMode = 'none';
        this.setPlaySettings();

        this.on('added', this.checkTimer, this);
        this.on('removed', this.checkTimer, this);
    }

    public get frames(): Array<Frame> {
        return this._frames;
    }

    public set frames(value: Array<Frame>) {
        this._frames = value;

        if (this._frames)
            this._frameCount = this._frames.length;
        else
            this._frameCount = 0;

        if (this._end === -1 || this._end > this._frameCount - 1)
            this._end = this._frameCount - 1;
        if (this._endAt === -1 || this._endAt > this._frameCount - 1)
            this._endAt = this._frameCount - 1;

        if (this._frame < 0 || this._frame > this._frameCount - 1)
            this._frame = this._frameCount - 1;

        this.drawFrame();

        this._frameElapsed = 0;
        this._repeatedCount = 0;
        this._reversed = false;

        this.checkTimer();
    }

    public get frameCount(): number {
        return this._frameCount;
    }

    public get frame(): number {
        return this._frame;
    }

    public set frame(value: number) {
        if (this._frame !== value) {
            if (this._frames && value >= this._frameCount)
                value = this._frameCount - 1;

            this._frame = value;
            this._frameElapsed = 0;
            this.drawFrame();
        }
    }

    public get playing(): boolean {
        return this._playing;
    }

    public set playing(value: boolean) {
        if (this._playing !== value) {
            this._playing = value;
            this.checkTimer();
        }
    }

    public get smoothing(): boolean {
        return this._smoothing;
    }

    public set smoothing(value: boolean) {
        this._smoothing = value;
    }

    public rewind(): void {
        this._frame = 0;
        this._frameElapsed = 0;
        this._reversed = false;
        this._repeatedCount = 0;
        this.drawFrame();
    }

    public syncStatus(anotherMc: MovieClip): void {
        this._frame = anotherMc._frame;
        this._frameElapsed = anotherMc._frameElapsed;
        this._reversed = anotherMc._reversed;
        this._repeatedCount = anotherMc._repeatedCount;
        this.drawFrame();
    }

    public advance(timeInMiniseconds: number): void {
        const beginFrame = this._frame;
        const beginReversed = this._reversed;
        const backupTime = timeInMiniseconds;

        while (true) {
            let tt = this.interval + (this._frames[this._frame].addDelay ?? 0);
            if (this._frame === 0 && this._repeatedCount > 0)
                tt += this.repeatDelay;
            if (timeInMiniseconds < tt) {
                this._frameElapsed = 0;
                break;
            }

            timeInMiniseconds -= tt;

            if (this.swing) {
                if (this._reversed) {
                    this._frame--;
                    if (this._frame <= 0) {
                        this._frame = 0;
                        this._repeatedCount++;
                        this._reversed = !this._reversed;
                    }
                } else {
                    this._frame++;
                    if (this._frame > this._frameCount - 1) {
                        this._frame = Math.max(0, this._frameCount - 2);
                        this._repeatedCount++;
                        this._reversed = !this._reversed;
                    }
                }
            } else {
                this._frame++;
                if (this._frame > this._frameCount - 1) {
                    this._frame = 0;
                    this._repeatedCount++;
                }
            }

            if (this._frame === beginFrame && this._reversed === beginReversed) {
                const roundTime = backupTime - timeInMiniseconds;
                timeInMiniseconds -= Math.floor(timeInMiniseconds / roundTime) * roundTime;
            }
        }

        this.drawFrame();
    }

    public setPlaySettings(start?: number, end?: number, times?: number, endAt?: number, endCallback?: Function, callbackObj?: any): void {
        if (start === undefined) start = 0;
        if (end === undefined) end = -1;
        if (times === undefined) times = 0;
        if (endAt === undefined) endAt = -1;

        this._start = start;
        this._end = end;
        if (this._end === -1 || this._end > this._frameCount - 1)
            this._end = this._frameCount - 1;
        this._times = times;
        this._endAt = endAt;
        if (this._endAt === -1)
            this._endAt = this._end;
        this._status = 0;
        this._callback = endCallback;
        this._callbackObj = callbackObj;

        this.frame = start;
    }

    private update(): void {
        if (!this._playing || this._frameCount === 0 || this._status === 3)
            return;

        let dt = GTimers.deltaTime;
        if (this.timeScale !== 1)
            dt *= this.timeScale;

        this._frameElapsed += dt;
        let tt = this.interval + (this._frames[this._frame].addDelay ?? 0);
        if (this._frame === 0 && this._repeatedCount > 0)
            tt += this.repeatDelay;
        if (this._frameElapsed < tt)
            return;

        this._frameElapsed -= tt;
        if (this._frameElapsed > this.interval)
            this._frameElapsed = this.interval;

        if (this.swing) {
            if (this._reversed) {
                this._frame--;
                if (this._frame <= 0) {
                    this._frame = 0;
                    this._repeatedCount++;
                    this._reversed = !this._reversed;
                }
            } else {
                this._frame++;
                if (this._frame > this._frameCount - 1) {
                    this._frame = Math.max(0, this._frameCount - 2);
                    this._repeatedCount++;
                    this._reversed = !this._reversed;
                }
            }
        } else {
            this._frame++;
            if (this._frame > this._frameCount - 1) {
                this._frame = 0;
                this._repeatedCount++;
            }
        }

        if (this._status === 1) {
            this._frame = this._start;
            this._frameElapsed = 0;
            this._status = 0;
        } else if (this._status === 2) {
            this._frame = this._endAt;
            this._frameElapsed = 0;
            this._status = 3;

            if (this._callback != null) {
                const callback = this._callback;
                const caller = this._callbackObj;
                this._callback = undefined;
                this._callbackObj = undefined;
                callback.call(caller);
            }
        } else {
            if (this._frame === this._end) {
                if (this._times > 0) {
                    this._times--;
                    if (this._times === 0)
                        this._status = 2;
                    else
                        this._status = 1;
                } else if (this._start !== 0)
                    this._status = 1;
            }
        }

        this.drawFrame();
    }

    private drawFrame(): void {
        if (this._frameCount > 0 && this._frame < this._frames.length) {
            const frame = this._frames[this._frame];
            this.texture = frame.texture ?? Texture.EMPTY;
        } else
            this.texture = Texture.EMPTY;
    }

    private checkTimer(): void {
        if (this._playing && this._frameCount > 0 && this.parent !== null)
            GTimers.inst.add(1, 0, this.update, this);
        else
            GTimers.inst.remove(this.update, this);
    }
}
