import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { Controller } from '../Controller.js';
import { getKind } from '../utils/Kind.js';

/**
 * 控制器页面切换时触发的动作。
 * 子类由 createAction 按二进制里的 type 懒解析，避免 ControllerAction ↔ 子类的 extends 循环。
 */
export class ControllerAction {
    public fromPage: string[] | null = null;
    public toPage: string[] | null = null;

    public static createAction(type: number): ControllerAction | null {
        switch (type) {
            case 0:
                return new (getKind<new () => ControllerAction>('PlayTransitionAction'))();
            case 1:
                return new (getKind<new () => ControllerAction>('ChangePageAction'))();
        }
        return null;
    }

    public run(controller: Controller, prevPage: string | null, curPage: string | null): void {
        if ((this.fromPage == null || this.fromPage.length === 0 || this.fromPage.indexOf(prevPage!) !== -1)
            && (this.toPage == null || this.toPage.length === 0 || this.toPage.indexOf(curPage!) !== -1))
            this.enter(controller);
        else
            this.leave(controller);
    }

    protected enter(_controller: Controller): void {
    }

    protected leave(_controller: Controller): void {
    }

    public setup(buffer: ByteBuffer): void {
        let cnt = buffer.readShort();
        this.fromPage = [];
        for (let i = 0; i < cnt; i++)
            this.fromPage[i] = buffer.readS()!;

        cnt = buffer.readShort();
        this.toPage = [];
        for (let i = 0; i < cnt; i++)
            this.toPage[i] = buffer.readS()!;
    }
}
