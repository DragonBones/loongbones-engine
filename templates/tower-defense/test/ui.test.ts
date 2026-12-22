/**
 * 原作风 UI 的纯函数与 JSON 规格。
 *
 * 这里只测能算的部分：状态映射（数字/文案/压暗规则）、规格里的坐标与结构。
 * 「像不像原作」只能靠截图，单测管的是别把手算的坐标写歪。
 */

import { describe, expect, it } from 'vitest';

import { formatCountdown, uiColor } from '../src/ui/format';
import {
    applyHudState,
    buildHudSpec,
    buildHudState,
    HUD_BUTTON,
    HUD_ORIGIN,
    HUD_SIZE,
    type HudInput,
} from '../src/ui/hud';
import {
    applyBottomState,
    BAR_ART,
    buildBottomSpec,
    buildBottomState,
    POWER_ICON,
    type BottomInput,
    type BottomPowerInput,
} from '../src/ui/bottom-bar';
import { buildBuildMenuSpec, buildBuildMenuState, ITEM_RADIUS, ITEM_SIZE, RING_SIZE } from '../src/ui/build-menu';

const UI = 'art/ui/';

const hudInput = (patch: Partial<HudInput> = {}): HudInput => ({
    width: 700,
    uiBase: UI,
    lives: 20,
    cash: 265,
    waveIndex: 3,
    waveTotal: 7,
    speed: 1,
    paused: false,
    ...patch,
});

const power = (patch: Partial<BottomPowerInput> = {}): BottomPowerInput => ({
    id: 'reinforcements',
    label: '召唤',
    icon: 'power-reinforcement/0001.png',
    mode: 'ready',
    cooldownMs: 0,
    ...patch,
});

const bottomInput = (patch: Partial<BottomInput> = {}): BottomInput => ({
    width: 700,
    height: 600,
    uiBase: UI,
    powers: [power()],
    waveMode: 'start',
    countdownMs: null,
    earlyBonus: 5,
    ...patch,
});

type Node = Record<string, unknown> & { getChild?: (name: string) => Node | null };

/** 假组件：够 applyXxxState 走完一遍，顺便记录写到哪个子节点 */
const fakeNode = (children: Record<string, Node>): Node => ({
    getChild: (name: string) => children[name] ?? null,
});

describe('formatCountdown', () => {
    it('不足一分钟报秒，最后一下不显示 0s', () => {
        expect(formatCountdown(26667)).toBe('27s');
        expect(formatCountdown(4000)).toBe('4s');
        expect(formatCountdown(200)).toBe('1s');
    });

    it('超过一分钟报 m:ss', () => {
        expect(formatCountdown(65000)).toBe('1:05');
        expect(formatCountdown(80000)).toBe('1:20');
    });
});

describe('uiColor', () => {
    it('#rrggbb → 0xrrggbb', () => {
        expect(uiColor('#f3eccf')).toBe(0xf3eccf);
        expect(uiColor('#000000')).toBe(0);
    });
});

describe('HUD 状态', () => {
    it('波次夹在 0..总波数之间，负数血量报 0', () => {
        expect(buildHudState(hudInput()).waveText).toBe('3/7');
        expect(buildHudState(hudInput({ waveIndex: 0 })).waveText).toBe('0/7');
        expect(buildHudState(hudInput({ waveIndex: 99 })).waveText).toBe('7/7');
        expect(buildHudState(hudInput({ lives: -3 })).livesText).toBe('0');
    });

    it('文字都是整数，速度带 ×', () => {
        const state = buildHudState(hudInput({ cash: 265.4, speed: 2 }));
        expect(state.goldText).toBe('265');
        expect(state.speedText).toBe('2×');
    });
});

describe('HUD 规格', () => {
    const spec = buildHudSpec(buildHudState(hudInput()), UI) as {
        components: { Hud: { size: [number, number]; children: { name?: string; url?: string; pos?: [number, number]; size?: [number, number] }[] } };
    };
    const children = spec.components.Hud.children;
    const byName = (name: string) => children.find((child) => child.name === name)!;

    it('木牌贴左上角、用原图', () => {
        const plate = byName('plate');
        expect(plate.url).toBe(`${UI}hud/0001.png`);
        expect(plate.pos).toEqual([HUD_ORIGIN.x, HUD_ORIGIN.y]);
        expect(plate.size).toEqual([HUD_SIZE.w, HUD_SIZE.h]);
    });

    it('三块遮罩都落在牌面内（盖住烤死数字的前提）', () => {
        for (const name of ['maskLives', 'maskGold', 'maskWave']) {
            const mask = byName(name);
            const [x, y] = mask.pos!;
            const [w, h] = mask.size!;
            expect(x).toBeGreaterThanOrEqual(HUD_ORIGIN.x);
            expect(y).toBeGreaterThanOrEqual(HUD_ORIGIN.y);
            expect(x + w).toBeLessThanOrEqual(HUD_ORIGIN.x + HUD_SIZE.w);
            expect(y + h).toBeLessThanOrEqual(HUD_ORIGIN.y + HUD_SIZE.h);
        }
    });

    it('右上四钮不越界也不互相压住', () => {
        const buttons = ['btn-book', 'btn-pause', 'btn-gear', 'btn-speed'].map(byName);
        buttons.forEach((button, index) => {
            const [x] = button.pos!;
            expect(x + HUD_BUTTON.size).toBeLessThanOrEqual(700);
            if (index > 0) expect(x).toBeGreaterThan(buttons[index - 1]!.pos![0] + HUD_BUTTON.size - 0.001);
        });
    });
});

describe('HUD 原地刷新', () => {
    it('数字写到对应子节点', () => {
        const lives = {};
        const gold = {};
        const wave = {};
        const speedLabel = {};
        const node = fakeNode({
            txtLives: lives as Node,
            txtGold: gold as Node,
            txtWave: wave as Node,
            'btn-speed': fakeNode({ speedLabel: speedLabel as Node }),
        });
        applyHudState(node, buildHudState(hudInput({ lives: 7, cash: 88, waveIndex: 2, speed: 2 })));
        expect((lives as { text?: string }).text).toBe('7');
        expect((gold as { text?: string }).text).toBe('88');
        expect((wave as { text?: string }).text).toBe('2/7');
        expect((speedLabel as { text?: string }).text).toBe('2×');
    });

    it('节点缺失不炸', () => {
        expect(() => applyHudState(null, buildHudState(hudInput()))).not.toThrow();
        expect(() => applyHudState({}, buildHudState(hudInput()))).not.toThrow();
    });
});

describe('底栏状态', () => {
    it('开波按钮四种文案', () => {
        expect(buildBottomState(bottomInput({ waveMode: 'start' })).wave).toEqual({ hint: '开波', alpha: 1, enabled: true });
        expect(buildBottomState(bottomInput({ waveMode: 'early' })).wave.hint).toBe('提前叫波 +5');
        expect(buildBottomState(bottomInput({ waveMode: 'countdown', countdownMs: 9000 })).wave.hint).toBe('下一波 9s');
        expect(buildBottomState(bottomInput({ waveMode: 'clearing' })).wave).toEqual({ hint: '', alpha: 0.6, enabled: false });
    });

    it('冷却压暗并冒秒数，目标选中加高亮，off 直接不显示', () => {
        const state = buildBottomState(
            bottomInput({
                powers: [
                    power(),
                    power({ id: 'fireball', mode: 'cooling', cooldownMs: 79000 }),
                    power({ id: 'lightning', mode: 'targeting' }),
                    power({ id: 'none', mode: 'off' }),
                ],
            }),
        );
        const [ready, cooling, targeting, off] = state.powers;
        expect(ready).toMatchObject({ alpha: 1, cooldownText: '', visible: true, targeting: false });
        expect(cooling).toMatchObject({ alpha: 0.55, cooldownText: '1:19', visible: true });
        expect(targeting).toMatchObject({ alpha: 1, targeting: true });
        expect(off).toMatchObject({ visible: false });
    });
});

describe('底栏规格', () => {
    const input = bottomInput({
        powers: [power(), power({ id: 'fireball', icon: 'power-fireball/0001.png' })],
    });
    const state = buildBottomState(input);
    const spec = buildBottomSpec(state, input) as {
        components: { BottomBar: { size: [number, number]; children: { name?: string; url?: string; pos?: [number, number]; size?: [number, number] }[] } };
    };
    const children = spec.components.BottomBar.children;
    const byName = (name: string) => children.find((child) => child.name === name)!;

    it('横条铺满底边', () => {
        const bar = byName('bar');
        expect(bar.url).toBe(`${UI}menu-bottom/0001.png`);
        expect(bar.size).toEqual([700, BAR_ART.h]);
        expect(bar.pos).toEqual([0, 600 - BAR_ART.h]);
    });

    it('技能图标在横条里，且左右不打架', () => {
        const first = byName('power-reinforcements');
        const second = byName('power-fireball');
        expect(first.size).toEqual([POWER_ICON.w, POWER_ICON.h]);
        expect(first.pos![1] + POWER_ICON.h).toBeLessThanOrEqual(600);
        expect(second.pos![0]).toBeGreaterThanOrEqual(first.pos![0] + POWER_ICON.w);
    });

    it('开波按钮贴在右下角内', () => {
        const wave = byName('wave');
        const [x, y] = wave.pos!;
        const [w, h] = wave.size!;
        expect(x + w).toBeLessThanOrEqual(700);
        expect(y).toBeGreaterThanOrEqual(600 - BAR_ART.h);
        expect(y + h).toBeLessThanOrEqual(600);
    });
});

describe('底栏原地刷新', () => {
    it('写回冷却与可见性', () => {
        const cd = {};
        const hl = {};
        const powerNode = { ...fakeNode({ cd: cd as Node, hl: hl as Node }), alpha: 1, visible: true };
        const hint = {};
        const node = fakeNode({ 'power-fireball': powerNode as Node, wave: fakeNode({ hint: hint as Node }) });
        applyBottomState(
            node,
            buildBottomState(
                bottomInput({
                    powers: [power({ id: 'fireball', mode: 'cooling', cooldownMs: 42000 })],
                    waveMode: 'countdown',
                    countdownMs: 3000,
                }),
            ),
        );
        expect((cd as { text?: string }).text).toBe('42s');
        expect(powerNode.alpha).toBe(0.55);
        expect((hint as { text?: string }).text).toBe('下一波 3s');
    });
});

describe('建造轮盘', () => {
    const items = [
        { family: 'archers', label: '弓箭', cost: 70, unlocked: true, affordable: true, icon: 'archers-1' },
        { family: 'mages', label: '法师', cost: 100, unlocked: true, affordable: false, icon: 'mages-1' },
        { family: 'engineers', label: '工程', cost: 125, unlocked: false, affordable: true, icon: 'engineers-1' },
        { family: 'soldiers', label: '兵营', cost: 70, unlocked: true, affordable: true, icon: 'soldiers-1' },
    ];
    const input = { x: 241, y: 200, items, uiBase: UI, unitsBase: 'art/units/' };

    it('锁定显示「锁」并置灰，买不起只压暗', () => {
        const state = buildBuildMenuState(input);
        expect(state.items.map((item) => item.costText)).toEqual(['70', '100', '锁', '70']);
        expect(state.items[2]).toMatchObject({ alpha: 0.4, enabled: false });
        expect(state.items[1]).toMatchObject({ alpha: 0.55, enabled: true });
        expect(state.items[0]).toMatchObject({ alpha: 1, enabled: true });
    });

    it('四个钮按北东南西摆，都不出铁环范围', () => {
        const spec = buildBuildMenuSpec(buildBuildMenuState(input), input) as {
            components: { BuildMenu: { size: [number, number]; children: { name?: string; pos?: [number, number]; size?: [number, number] }[] } };
        };
        const children = spec.components.BuildMenu.children;
        expect(children[0]).toMatchObject({ name: 'ring', url: `${UI}tower-menu/0001.png` });
        const buttons = ['archers', 'mages', 'engineers', 'soldiers'].map(
            (family) => children.find((child) => child.name === `build-${family}`)!,
        );
        const center = (pos: [number, number]) => [pos[0] + ITEM_SIZE / 2, pos[1] + ITEM_SIZE / 2] as [number, number];
        const [north, east, south, west] = buttons.map((button) => center(button.pos!));
        expect(north![1]).toBeLessThan(south![1]);
        expect(east![0]).toBeGreaterThan(west![0]);
        // 圆心与铁环中心重合，四个钮到圆心等距
        const ringCenter: [number, number] = [RING_SIZE.w / 2, RING_SIZE.h / 2];
        for (const point of [north!, east!, south!, west!]) {
            const dx = point[0] - ringCenter[0];
            const dy = point[1] - ringCenter[1];
            expect(Math.hypot(dx, dy)).toBeCloseTo(ITEM_RADIUS, 5);
        }
    });
});
