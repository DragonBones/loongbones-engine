import { describe, expect, it } from 'vitest';
import { KeyboardInput, stickAxis } from '../src/index.js';

function input() {
    return new KeyboardInput({
        target: new EventTarget(),
        actions: { jump: ['Space'], pause: ['KeyP'] },
        axes: { move: { x: { positive: 'right', negative: 'left' } } },
    });
}

/** node 环境没有 KeyboardEvent，手动补一个带 code 的事件 */
function keyEvent(type: string, code: string): Event {
    const event = new Event(type);
    Object.defineProperty(event, 'code', { value: code });
    return event;
}

describe('stickAxis', () => {
    it('半径内按比例输出', () => {
        expect(stickAxis(28, 0, 56)).toEqual({ x: 0.5, y: 0, active: true });
        expect(stickAxis(0, 56, 56)).toEqual({ x: 0, y: 1, active: true });
    });

    it('超出半径按单位向量钳制，不会超过 1', () => {
        const vector = stickAxis(200, 0, 56);
        expect(vector.x).toBeCloseTo(1, 5);
        expect(vector.y).toBe(0);

        const diagonal = stickAxis(120, 120, 56);
        expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1, 5);
    });

    it('死区内归零', () => {
        expect(stickAxis(5, 5, 56, 0.18)).toEqual({ x: 0, y: 0, active: false });
        expect(stickAxis(11, 0, 56, 0.18).active).toBe(true);
    });

    it('半径为 0 时安全返回零向量', () => {
        expect(stickAxis(10, 10, 0)).toEqual({ x: 0, y: 0, active: false });
    });
});

describe('KeyboardInput 虚拟输入', () => {
    it('虚拟动作会触发 isDown 与 justPressed，松开后走 justReleased', () => {
        const pad = input();
        pad.setVirtualAction('jump', true);
        expect(pad.isDown('jump')).toBe(true);

        pad.update();
        expect(pad.justPressed('jump')).toBe(true);

        pad.setVirtualAction('jump', false);
        expect(pad.isDown('jump')).toBe(false);
        pad.update();
        expect(pad.justReleased('jump')).toBe(true);
        expect(pad.justPressed('jump')).toBe(false);
    });

    it('虚拟轴值供 axis 使用，键盘有值时以键盘为准', () => {
        const pad = input();
        pad.setVirtualAxis('move', 0.6, 0);
        expect(pad.axis('move')).toEqual({ x: 0.6, y: 0 });

        pad.setVirtualAxis('move', 0, 0);
        expect(pad.axis('move')).toEqual({ x: 0, y: 0 });
    });

    it('虚拟轴值被夹在 -1..1', () => {
        const pad = input();
        pad.setVirtualAxis('move', 3, -3);
        expect(pad.axis('move')).toEqual({ x: 1, y: -1 });
    });

    it('同一动作被键盘和虚拟同时按住时，松开虚拟不算 released', () => {
        const target = new EventTarget();
        const keyboard = new KeyboardInput({
            target,
            actions: { jump: ['Space'] },
            axes: { move: { x: { positive: 'right', negative: 'left' } } },
        });

        keyboard.setVirtualAction('jump', true);
        target.dispatchEvent(keyEvent('keydown', 'Space'));
        keyboard.setVirtualAction('jump', false);
        expect(keyboard.isDown('jump')).toBe(true);

        keyboard.update();
        expect(keyboard.justReleased('jump')).toBe(false);

        target.dispatchEvent(keyEvent('keyup', 'Space'));
        keyboard.update();
        expect(keyboard.justReleased('jump')).toBe(true);
        keyboard.destroy();
    });

    it('窗口失焦会松开所有虚拟按键并清空轴', () => {
        const target = new EventTarget();
        const pad = new KeyboardInput({
            target,
            actions: { jump: ['Space'] },
            axes: { move: { x: { positive: 'right', negative: 'left' } } },
        });

        pad.setVirtualAction('jump', true);
        pad.setVirtualAxis('move', -1, 0);
        target.dispatchEvent(new Event('blur'));

        expect(pad.isDown('jump')).toBe(false);
        expect(pad.axis('move')).toEqual({ x: 0, y: 0 });
        pad.update();
        expect(pad.justReleased('jump')).toBe(true);
        pad.destroy();
    });
});
