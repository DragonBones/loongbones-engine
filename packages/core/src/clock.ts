import type { ClockApi } from '@loongbones-engine/contracts';

/**
 * 逻辑时钟。只由 Engine 的固定步长循环推进，不读墙钟时间。
 * 这样可以保证：帧率抖动、浏览器标签页切后台，都不会改变游戏内的时间流逝。
 */
export class Clock implements ClockApi {
    elapsedMs = 0;
    deltaMs = 0;
    frame = 0;

    step(dtMs: number): void {
        this.deltaMs = dtMs;
        this.elapsedMs += dtMs;
        this.frame += 1;
    }

    reset(): void {
        this.elapsedMs = 0;
        this.deltaMs = 0;
        this.frame = 0;
    }
}
