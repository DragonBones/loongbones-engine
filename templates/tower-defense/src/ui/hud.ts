/**
 * 左上 HUD + 右上圆钮 —— 按原版《Kingdom Rush》的排布重做。
 *
 * 为什么不用原来的「顶部一行文字」：
 * 原作的 HUD 是一块带铁艺边角的木牌，生命/金币在上面一行、波次在下面一行，
 * 右上角永远是「书 / 暂停 / 设置」三个八边形钮。玩家一眼就认得出这是 KR。
 *
 * 做法是**贴原版美术**：`art/ui/hud/0001.png` 是原作 Hud sprite 的光栅化，
 * 里面的数字是导出时烤进图里的（50 / 100 / WAVE 99/99），所以这里用三块与牌面同色的
 * 矩形把数字盖掉，再把自己的数字右对齐画在同样的位置——字位是从原作 SVG 的
 * `text0/text1/text2` 的 transform 抄的，不是估的。
 */

import { HUD_COLORS } from './format.js';

/** HUD 牌子的原始尺寸（原作 sprite 光栅化后 162×60） */
export const HUD_SIZE = { w: 162, h: 60 };
/** 牌子在屏幕上的落点：原版就是贴左上角 */
export const HUD_ORIGIN = { x: 6, y: 4 };
/** 右上圆钮的边长与间距 */
export const HUD_BUTTON = { size: 34, gap: 5, top: 6, right: 8 };

/** 牌面内部色（盖住烤死的数字用，取自原图暗部） */
const PLATE_INK = '#1b1512';

export interface HudInput {
    width: number;
    /** 美术根，默认 `art/ui/` */
    uiBase: string;
    lives: number;
    cash: number;
    /** 当前第几波（从 1 开始；0 = 还没开打） */
    waveIndex: number;
    waveTotal: number;
    speed: number;
    paused: boolean;
}

export interface HudState {
    width: number;
    livesText: string;
    goldText: string;
    waveText: string;
    speedText: string;
    paused: boolean;
}

/** 局面 → HUD 文本（纯函数，单测入口） */
export function buildHudState(input: HudInput): HudState {
    const waveIndex = Math.max(0, Math.min(input.waveIndex, input.waveTotal));
    return {
        width: input.width,
        livesText: String(Math.max(0, Math.round(input.lives))),
        goldText: String(Math.max(0, Math.round(input.cash))),
        waveText: `${waveIndex}/${input.waveTotal}`,
        speedText: `${input.speed}×`,
        paused: input.paused,
    };
}

const text = (
    name: string,
    value: string,
    pos: [number, number],
    size: [number, number],
    fontSize: number,
    color: string,
    extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
    type: 'text',
    name,
    text: value,
    pos,
    size,
    fontSize,
    bold: true,
    align: 'right',
    valign: 'middle',
    color,
    ...extra,
});

/** 一个透明按钮 + 一张原作图标：命中区是整块矩形，图标只是装饰 */
const iconButton = (
    name: string,
    url: string,
    x: number,
    y: number,
    size: number,
    children: Record<string, unknown>[] = [],
): Record<string, unknown> => ({
    type: 'button',
    name,
    pos: [x, y],
    size: [size, size],
    fill: '#000000',
    fillAlpha: 0,
    title: '',
    children: [
        { type: 'image', name: 'ico', url, pos: [0, 0], size: [size, size], fill: 'fit' },
        ...children,
    ],
});

/** HUD 的 JSON 规格（结构固定，数字靠 applyHudState 原地改） */
export function buildHudSpec(state: HudState, uiBase: string): Record<string, unknown> {
    const btn = HUD_BUTTON;
    const buttons = ['book', 'pause', 'gear', 'speed'] as const;
    const firstX = state.width - btn.right - buttons.length * btn.size - (buttons.length - 1) * btn.gap;

    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'plate',
            url: `${uiBase}hud/0001.png`,
            pos: [HUD_ORIGIN.x, HUD_ORIGIN.y],
            size: [HUD_SIZE.w, HUD_SIZE.h],
        },
        // 盖掉烤死在图里的样例数字（位置对着原图量出来的）
        {
            type: 'graph',
            name: 'maskLives',
            shape: 'rect',
            pos: [HUD_ORIGIN.x + 43, HUD_ORIGIN.y + 9],
            size: [26, 18],
            fill: PLATE_INK,
        },
        {
            type: 'graph',
            name: 'maskGold',
            shape: 'rect',
            pos: [HUD_ORIGIN.x + 94, HUD_ORIGIN.y + 9],
            size: [40, 18],
            fill: PLATE_INK,
        },
        {
            type: 'graph',
            name: 'maskWave',
            shape: 'rect',
            pos: [HUD_ORIGIN.x + 93, HUD_ORIGIN.y + 31],
            size: [48, 18],
            fill: PLATE_INK,
        },
        // 生命：心形图标右边，右对齐到 68
        text('txtLives', state.livesText, [HUD_ORIGIN.x + 34, HUD_ORIGIN.y + 10], [34, 16], 14, HUD_COLORS.cream),
        // 金币：金币图标右边
        text('txtGold', state.goldText, [HUD_ORIGIN.x + 94, HUD_ORIGIN.y + 10], [40, 16], 14, HUD_COLORS.cream),
        // 波次：保留图里的「WAVE」字样，只盖掉后面的 99/99
        text('txtWave', state.waveText, [HUD_ORIGIN.x + 93, HUD_ORIGIN.y + 32], [48, 16], 13, HUD_COLORS.sand),
    ];

    const icons: Record<(typeof buttons)[number], string> = {
        book: 'button-encyclopedia/0001.png',
        pause: 'button-pause/0001.png',
        gear: 'button-settings/0001.png',
        speed: '',
    };

    buttons.forEach((id, index) => {
        const x = firstX + index * (btn.size + btn.gap);
        if (id === 'speed') {
            children.push({
                type: 'button',
                name: 'btn-speed',
                pos: [x, btn.top],
                size: [btn.size, btn.size],
                title: '',
                children: [
                    // 原作三个钮都是八边形；速度钮没有美术可用，就照形状画一个
                    {
                        type: 'graph',
                        name: 'oct',
                        shape: 'regular',
                        sides: 8,
                        startAngle: Math.PI / 8,
                        pos: [0, 0],
                        size: [btn.size, btn.size],
                        fill: '#241d17',
                        line: 2,
                        lineColor: '#5a4a3a',
                    },
                    {
                        type: 'text',
                        name: 'speedLabel',
                        text: state.speedText,
                        pos: [0, 8],
                        size: [btn.size, 18],
                        fontSize: 14,
                        bold: true,
                        align: 'center',
                        color: HUD_COLORS.cream,
                    },
                ],
            });
            return;
        }
        children.push(iconButton(`btn-${id}`, `${uiBase}${icons[id]}`, x, btn.top, btn.size));
    });

    return { components: { Hud: { size: [state.width, HUD_SIZE.h + HUD_ORIGIN.y * 2], children } } };
}

/** HUD 需要原地刷新的最小节点能力（不 import UI 包） */
export interface HudNode {
    getChild?(name: string): HudNode | null;
    text?: string;
    alpha?: number;
}

export function applyHudState(node: HudNode | null | undefined, state: HudState): void {
    if (!node?.getChild) return;
    const lives = node.getChild('txtLives');
    if (lives) lives.text = state.livesText;
    const gold = node.getChild('txtGold');
    if (gold) gold.text = state.goldText;
    const wave = node.getChild('txtWave');
    if (wave) wave.text = state.waveText;
    const speed = node.getChild('btn-speed')?.getChild?.('speedLabel');
    if (speed) speed.text = state.speedText;
    const pause = node.getChild('btn-pause');
    if (pause) pause.alpha = state.paused ? 1 : 0.85;
}
