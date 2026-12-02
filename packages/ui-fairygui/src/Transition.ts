import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GComponent } from './GComponent.js';
import type { GObject } from './GObject.js';

/**
 * 过渡动画的最小骨架。
 *
 * 完整实现（关键帧、ValueType、播放控制、与 ScrollPane 的联动）排在任务 #11 的资源/容器批次。
 * 这里只保留 GComponent / PlayTransitionAction / Relations 会用到的入口，
 * 保证这批代码能编译、且后续填充时不改调用方。
 */
export class Transition {
    public owner: GComponent;

    public constructor(owner: GComponent) {
        this.owner = owner;
    }

    public get playing(): boolean {
        return false;
    }

    public play(_onComplete?: (() => void) | null, _playTimes?: number, _delay?: number,
        _startTime?: number, _endTime?: number, _owner?: GObject): void {
        // TODO(task#11): 接入 GTween 关键帧播放
    }

    public stop(_setToComplete?: boolean, _processCallback?: boolean): void {
        // TODO(task#11)
    }

    public changePlayTimes(_value: number): void {
        // TODO(task#11)
    }

    /** 编辑器改布局后，把过渡里记录的坐标按位移平移。 */
    public updateFromRelations(_transId: string, _dx: number, _dy: number): void {
        // TODO(task#11)
    }

    public setup(_buffer: ByteBuffer): void {
        // TODO(task#11)
    }

    /** GComponent.dispose 会遍历 transitions 释放，本骨架阶段无资源可放。 */
    public dispose(): void {
        // TODO(task#11)
    }
}
