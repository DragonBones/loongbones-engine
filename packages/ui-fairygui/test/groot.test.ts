import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { GRoot } from '../src/GRoot';

describe('GRoot 同页多实例', () => {
    it('第二个 GRoot 不抢静态 inst，两个 root 各挂各的舞台', () => {
        const stageA = new Container();
        const stageB = new Container();

        const first = GRoot.inst;
        first.attach({ stage: stageA, screen: { width: 320, height: 480 } });

        // 第一个已经 attach，模块会另起一个实例
        const second = first.attached ? new GRoot() : first;
        second.attach({ stage: stageB, screen: { width: 320, height: 480 } });

        expect(second).not.toBe(first);
        expect(GRoot.inst).toBe(first);
        expect(stageA.children).toContain(first.displayObject);
        expect(stageB.children).toContain(second.displayObject);
        expect(stageA.children).not.toContain(second.displayObject);
    });

    it('release 清掉静态兜底并从舞台移除，下一次 GRoot.inst 是新实例', () => {
        const stage = new Container();
        const root = GRoot.inst;
        root.attach({ stage, screen: { width: 240, height: 320 } });

        root.release();

        expect(stage.children).not.toContain(root.displayObject);
        expect(GRoot.inst).not.toBe(root);
        expect(GRoot.inst.attached).toBe(false);
    });

    it('release 只清自己绑定的画布，不误伤别的 root 的静态 inst', () => {
        const canvasA = { id: 'a' } as unknown as HTMLCanvasElement;
        const canvasB = { id: 'b' } as unknown as HTMLCanvasElement;
        const stageA = new Container();
        const stageB = new Container();

        const first = GRoot.inst;
        first.attach({ stage: stageA, view: canvasA, screen: { width: 100, height: 100 } });
        const second = new GRoot();
        second.attach({ stage: stageB, view: canvasB, screen: { width: 100, height: 100 } });
        expect(GRoot.view).toBe(canvasB);

        second.release();

        // 静态 view 已指向被释放的 canvas，清空才不会把输入框定位到已销毁的画布
        expect(GRoot.view).toBeNull();
        expect(GRoot.inst).toBe(first);
        expect(GRoot.inst.attached).toBe(true);
    });
});
