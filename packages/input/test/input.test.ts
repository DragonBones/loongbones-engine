import { describe, expect, it } from 'vitest';
import { KeyboardInput } from '../src/index.js';

/** 假的 window：收集监听器，测试里手动派发事件 */
function makeTarget(): {
    target: EventTarget;
    fire: (type: string, event: unknown) => void;
} {
    const listeners: Record<string, Set<(event: unknown) => void>> = {};
    const target = {
        addEventListener: (type: string, fn: (event: unknown) => void) => {
            (listeners[type] ??= new Set()).add(fn);
        },
        removeEventListener: (type: string, fn: (event: unknown) => void) => {
            listeners[type]?.delete(fn);
        },
    };
    return {
        target: target as unknown as EventTarget,
        fire: (type, event) => {
            for (const fn of listeners[type] ?? []) fn(event);
        },
    };
    }

const keyEvent = (code: string): unknown => ({ code, preventDefault: () => {} });

function setup(): {
    input: KeyboardInput;
    fire: (type: string, event: unknown) => void;
} {
    const { target, fire } = makeTarget();
    const input = new KeyboardInput({
        actions: { pause: ['KeyP', 'Escape'], up: ['KeyW', 'ArrowUp'] },
        target,
    });
    input.update();
    return { input, fire };
}

describe('KeyboardInput', () => {
    it('按下的那一步 justPressed 为真，下一步自动回落', () => {
        const { input, fire } = setup();

        fire('keydown', keyEvent('KeyP'));
        input.update();
        expect(input.justPressed('pause')).toBe(true);
        expect(input.isDown('pause')).toBe(true);

        input.update();
        expect(input.justPressed('pause')).toBe(false);
        expect(input.isDown('pause')).toBe(true);
    });

    it('按住时的重复 keydown 不重复触发', () => {
        const { input, fire } = setup();

        fire('keydown', keyEvent('KeyP'));
        input.update();
        expect(input.justPressed('pause')).toBe(true);
        input.update();

        fire('keydown', keyEvent('KeyP'));
        input.update();
        expect(input.justPressed('pause')).toBe(false);
    });

    it('同一 action 绑两个键，任一键按下都算一次', () => {
        const { input, fire } = setup();

        fire('keydown', keyEvent('Escape'));
        input.update();
        expect(input.justPressed('pause')).toBe(true);

        fire('keyup', keyEvent('Escape'));
        input.update();
        expect(input.justReleased('pause')).toBe(true);
    });

    it('松开后才进 justReleased，isDown 归零', () => {
        const { input, fire } = setup();

        fire('keydown', keyEvent('KeyW'));
        input.update();
        expect(input.isDown('up')).toBe(true);
        expect(input.justReleased('up')).toBe(false);

        fire('keyup', keyEvent('KeyW'));
        input.update();
        expect(input.isDown('up')).toBe(false);
        expect(input.justReleased('up')).toBe(true);
    });

    it('窗口失焦清空按住状态，避免角色一直跑', () => {
        const { input, fire } = setup();

        fire('keydown', keyEvent('KeyW'));
        input.update();
        expect(input.isDown('up')).toBe(true);

        fire('blur', {});
        expect(input.isDown('up')).toBe(false);
    });
});
