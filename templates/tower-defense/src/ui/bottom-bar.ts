/**
 * 底部横条：原作那块「左边木箱（技能槽）+ 右边骷髅牌（开波）」的 `MenuBottom`。
 *
 * 美术就是原作者导出的 `MenuBottom` sprite（700×57，正好等于设计宽度），
 * 木箱里空着的位置留给技能图标，右侧骷髅牌就是「开下一波」的按钮——
 * 这是原作的位置，玩家不用重新学。
 *
 * 技能图标也是原作的 `PowerFireball` / `PowerReinforcement` 首帧（55×63，比横条高，
 * 会从木箱上方冒出来一点，和原作一样）。冷却只压暗 + 冒一行秒数，不画扇形遮罩：
 * 我们的 JSON UI 还没有圆形遮罩，硬画会糊。
 */

import { formatCountdown } from './format.js';

export const BAR_ART = { w: 700, h: 57 };
/** 技能图标原尺寸 */
export const POWER_ICON = { w: 55, h: 63 };
/** 技能图标在木箱里的落点（相对左侧） */
const POWER_SLOT = { x: 26, gap: 62, bottom: 2 };

export type PowerMode = 'ready' | 'cooling' | 'targeting' | 'off';
export type WaveMode = 'start' | 'countdown' | 'early' | 'clearing';

export interface BottomPowerInput {
    id: string;
    label: string;
    /** 图标文件（在 uiBase 下的相对路径） */
    icon: string;
    mode: PowerMode;
    cooldownMs: number;
}

export interface BottomInput {
    width: number;
    height: number;
    uiBase: string;
    powers: readonly BottomPowerInput[];
    waveMode: WaveMode;
    countdownMs?: number | null;
    earlyBonus?: number;
}

export interface BottomState {
    width: number;
    height: number;
    powers: { id: string; cooldownText: string; alpha: number; targeting: boolean; visible: boolean }[];
    wave: { hint: string; alpha: number; enabled: boolean };
}

/** 局面 → 底栏状态（纯函数，单测入口） */
export function buildBottomState(input: BottomInput): BottomState {
    const bonus = Math.max(0, input.earlyBonus ?? 0);
    const wave = (() => {
        switch (input.waveMode) {
            case 'start':
                return { hint: '开波', alpha: 1, enabled: true };
            case 'early':
                return { hint: bonus > 0 ? `提前叫波 +${bonus}` : '提前叫波', alpha: 1, enabled: true };
            case 'countdown':
                return { hint: `下一波 ${formatCountdown(input.countdownMs ?? 0)}`, alpha: 1, enabled: true };
            case 'clearing':
            default:
                return { hint: '', alpha: 0.6, enabled: false };
        }
    })();

    return {
        width: input.width,
        height: input.height,
        powers: input.powers.map((power) => ({
            id: power.id,
            cooldownText: power.mode === 'cooling' ? formatCountdown(power.cooldownMs) : '',
            alpha: power.mode === 'off' ? 0.35 : power.mode === 'cooling' ? 0.55 : 1,
            targeting: power.mode === 'targeting',
            visible: power.mode !== 'off',
        })),
        wave,
    };
}

export function buildBottomSpec(state: BottomState, input: BottomInput): Record<string, unknown> {
    const top = state.height - BAR_ART.h;
    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'bar',
            url: `${input.uiBase}menu-bottom/0001.png`,
            pos: [0, top],
            size: [state.width, BAR_ART.h],
        },
    ];

    state.powers.forEach((power, index) => {
        const spec = input.powers[index]!;
        const x = POWER_SLOT.x + index * POWER_SLOT.gap;
        const y = state.height - POWER_SLOT.bottom - POWER_ICON.h;
        children.push({
            type: 'button',
            name: `power-${power.id}`,
            pos: [x, y],
            size: [POWER_ICON.w, POWER_ICON.h],
            fill: '#000000',
            fillAlpha: 0,
            title: '',
            alpha: power.alpha,
            visible: power.visible,
            children: [
                {
                    type: 'image',
                    name: 'ico',
                    url: `${input.uiBase}${spec.icon}`,
                    pos: [0, 0],
                    size: [POWER_ICON.w, POWER_ICON.h],
                },
                {
                    type: 'graph',
                    name: 'hl',
                    shape: 'rect',
                    pos: [-3, -3],
                    size: [POWER_ICON.w + 6, POWER_ICON.h + 6],
                    corner: 6,
                    line: 2,
                    lineColor: '#ffd24a',
                    fill: '#000000',
                    fillAlpha: 0,
                    visible: power.targeting,
                },
                {
                    type: 'text',
                    name: 'cd',
                    text: power.cooldownText,
                    pos: [0, 40],
                    size: [POWER_ICON.w, 16],
                    fontSize: 12,
                    bold: true,
                    align: 'center',
                    color: '#ffe9a8',
                },
            ],
        });
    });

    // 右下骷髅牌：美术里就有牌子，这里只叠一个透明命中区 + 一行提示
    const plate = { w: 96, h: 52, right: 8 };
    children.push({
        type: 'button',
        name: 'wave',
        pos: [state.width - plate.right - plate.w, top + 4],
        size: [plate.w, plate.h],
        fill: '#000000',
        fillAlpha: 0,
        title: '',
        children: [
            {
                // 提示文字往左让开，贴着骷髅牌中央偏左 —— 骷髅牌只有 96 宽，
                // 「提前叫波 +5」这种长文案居中就会顶到屏幕右边缘被切掉
                type: 'text',
                name: 'hint',
                text: state.wave.hint,
                pos: [-46, -14],
                size: [180, 16],
                fontSize: 12,
                bold: true,
                align: 'center',
                color: '#f3eccf',
            },
        ],
    });

    return { components: { BottomBar: { size: [state.width, state.height], children } } };
}

export interface BottomNode {
    getChild?(name: string): BottomNode | null;
    text?: string;
    alpha?: number;
    visible?: boolean;
}

export function applyBottomState(node: BottomNode | null | undefined, state: BottomState): void {
    if (!node?.getChild) return;
    for (const power of state.powers) {
        const powerNode = node.getChild(`power-${power.id}`);
        if (!powerNode) continue;
        powerNode.alpha = power.alpha;
        powerNode.visible = power.visible;
        const cd = powerNode.getChild?.('cd');
        if (cd) cd.text = power.cooldownText;
        const hl = powerNode.getChild?.('hl');
        if (hl) hl.visible = power.targeting;
    }
    const wave = node.getChild('wave');
    if (!wave) return;
    wave.alpha = state.wave.alpha;
    const hint = wave.getChild?.('hint');
    if (hint) hint.text = state.wave.hint;
}
