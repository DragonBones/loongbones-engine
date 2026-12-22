/**
 * 选中塔时的信息条 —— 原作底栏那块 `MenuBottomTowerInfo`。
 *
 * 为什么是一片横条：原作根本没有「塔旁边弹一个面板」这种东西。点中塔之后，
 * 信息和**升级/出售**是分开的：
 * - 升级/出售在塔周围的**铁环菜单**里（见 `tower-quick-menu.ts`，原作 `TowerMenu`）；
 * - 底栏这条横牌只显示「图标 + 名字 + 伤害 / 攻速 / 射程」，纯信息，不带按钮。
 *
 * 原作那张牌上的数值是导出时烤死的（`0` / `Very Slow` / `Extreme`），
 * 所以这里用三块与牌面同色的矩形盖掉，再把我们自己的数字画在同一位置。
 */

export const INFO_ART = { w: 412, h: 36 };
/** 信息条的位置：贴着底栏上沿飘一条（底栏 57 高，从 543 起） */
export const INFO_POS = { x: 8, y: 503 };
/** 整块信息区的命中矩形：落在里面一律当 UI 吃掉，不要再传给玩法 */
export const PANEL_RECT = { x: INFO_POS.x, y: INFO_POS.y, w: INFO_ART.w, h: INFO_ART.h };

/** 牌面暗色（盖住烤死数值用） */
const PLATE_INK = '#0b0a09';

/** 三处烤死数值的遮罩：位置是从 4 倍放大的原图上量的 */
const NUM_SLOTS: Array<{ name: string; x: number; w: number }> = [
    { name: 'maskDamage', x: 186, w: 68 },
    { name: 'maskRate', x: 268, w: 52 },
    { name: 'maskRange', x: 350, w: 46 },
];

export interface TowerPanelState {
    /** 名字行：`弓手塔 Lv.1` */
    name: string;
    /** 三格数值：伤害区间 / 攻击间隔 / 射程 */
    damage: string;
    rate: string;
    range: string;
    /** 底栏上方的提示行（上一次操作的结果），没有就空串 */
    hint?: string;
    /** 美术根，默认 `art/ui/` */
    uiBase?: string;
}

const COLORS = {
    name: '#f3eccf',
    value: '#e8dcbb',
    hint: '#ffb4a2',
    btn: '#241d17',
    btnLine: '#5a4a3a',
    btnOff: '#1b1a18',
    btnText: '#f3eccf',
    btnTextOff: '#7d7364',
};

export function buildTowerPanelSpec(state: TowerPanelState): Record<string, unknown> {
    const uiBase = state.uiBase ?? 'art/ui/';
    const [x, y] = [INFO_POS.x, INFO_POS.y];

    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'strip',
            url: `${uiBase}info-tower/0001.png`,
            pos: [x, y],
            size: [INFO_ART.w, INFO_ART.h],
        },
        // 盖掉烤死的「0 / Very Slow / Extreme」
        ...NUM_SLOTS.map((slot) => ({
            type: 'graph',
            name: slot.name,
            shape: 'rect' as const,
            pos: [x + slot.x, y + 7],
            size: [slot.w, 21],
            fill: PLATE_INK,
        })),
        // 名字写在左边那块黑底上（原作这里是塔名 + 等级）
        {
            type: 'text',
            name: 'name',
            text: state.name,
            pos: [x + 40, y + 9],
            size: [110, 18],
            fontSize: 13,
            bold: true,
            color: COLORS.name,
        },
        {
            type: 'text',
            name: 'damage',
            text: state.damage,
            pos: [x + 188, y + 10],
            size: [64, 16],
            fontSize: 12,
            color: COLORS.value,
        },
        {
            type: 'text',
            name: 'rate',
            text: state.rate,
            pos: [x + 270, y + 10],
            size: [48, 16],
            fontSize: 12,
            color: COLORS.value,
        },
        {
            type: 'text',
            name: 'range',
            text: state.range,
            pos: [x + 352, y + 10],
            size: [44, 16],
            fontSize: 12,
            color: COLORS.value,
        },
    ];

    if (state.hint) {
        children.push({
            type: 'text',
            name: 'hint',
            text: state.hint,
            pos: [x + 4, y - 17],
            size: [INFO_ART.w - 8, 16],
            fontSize: 12,
            bold: true,
            color: COLORS.hint,
        });
    }

    return { components: { Panel: { size: [700, 600], children } } };
}

/** 飘一条提示（建造失败、金币不够这类），视图层播完就销毁 */
export function buildToastSpec(text: string, width = 260): Record<string, unknown> {
    return {
        components: {
            Toast: {
                size: [width, 34],
                children: [
                    {
                        type: 'graph',
                        name: 'bg',
                        shape: 'rect',
                        pos: [0, 0],
                        size: [width, 34],
                        corner: 10,
                        fill: '#1a2433',
                        fillAlpha: 0.92,
                        line: 1,
                        lineColor: '#4a6382',
                    },
                    {
                        type: 'text',
                        name: 'label',
                        text,
                        pos: [12, 8],
                        size: [width - 24, 20],
                        fontSize: 13,
                        color: '#e6f0ff',
                        align: 'center',
                    },
                ],
            },
        },
    };
}

/** 塔系 → 面板标题里的名字（和原作一致） */
export const FAMILY_LABELS: Record<string, string> = {
    archers: '弓手塔',
    mages: '法师塔',
    engineers: '工程塔',
    soldiers: '兵营',
};

/** 数值 → 信息条三格（伤害区间 / 攻击间隔 / 射程） */
export function towerStatCells(spec: {
    minDamage: number;
    maxDamage: number;
    reloadMs: number;
    range: number;
}): { damage: string; rate: string; range: string } {
    return {
        damage: `${Math.round(spec.minDamage)}-${Math.round(spec.maxDamage)}`,
        rate: `${(spec.reloadMs / 1000).toFixed(1)}s`,
        range: `${Math.round(spec.range)}`,
    };
}
