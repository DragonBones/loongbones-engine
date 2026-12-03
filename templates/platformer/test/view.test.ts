import { describe, expect, it } from 'vitest';
import { choosePose } from '../src/view.js';

const base = { onGround: true, vx: 0, vy: 0, dying: false, cleared: false };

describe('choosePose', () => {
    it('地面静止用 idle', () => {
        expect(choosePose({ ...base })).toBe('idle');
    });

    it('地面有小速度（低于阈值）仍是 idle', () => {
        expect(choosePose({ ...base, vx: 30 })).toBe('idle');
    });

    it('地面跑动用 run，左右都对', () => {
        expect(choosePose({ ...base, vx: 260 })).toBe('run');
        expect(choosePose({ ...base, vx: -260 })).toBe('run');
    });

    it('空中上升用 jump，下落用 fall', () => {
        expect(choosePose({ ...base, onGround: false, vy: -420 })).toBe('jump');
        expect(choosePose({ ...base, onGround: false, vy: 300 })).toBe('fall');
    });

    it('刚离地、速度接近 0 时算 fall（不会闪一下 jump）', () => {
        expect(choosePose({ ...base, onGround: false, vy: 0 })).toBe('fall');
    });

    it('dying 优先于一切', () => {
        expect(choosePose({ ...base, dying: true, cleared: true, vx: 260 })).toBe('hurt');
    });

    it('通关时站直（idle），即使还在空中', () => {
        expect(choosePose({ ...base, onGround: false, vy: -100, cleared: true })).toBe('idle');
    });
});
