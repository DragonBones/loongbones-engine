/**
 * 塔的快捷菜单 —— 原作 `TowerMenu`（不是底栏那条信息牌）。
 *
 * 原作点中一座塔，塔身上浮出一圈**铁环**，环上挂圆钮；圆钮的图标是 `TowerMenuItem`
 * 里按帧切的 shape（`tw_sell` / `tw_rally` / `lv_up` / `locked` …），图标下面挂一块
 * `MenuItemPrice` 价格牌。位置全照 `TowerMenu.as` 的 `§_-Aj§` 表：
 *
 * | action | position | 环上偏移 |
 * | --- | --- | --- |
 * | 升级（`lv_up`） | 7 | `(0,-45)` |
 * | 出售（`tw_sell`） | 8 | `(0,60)` |
 * | 集结点（`tw_rally`，只有兵营有） | 9 | `(40,40)` |
 *
 * 菜单节点落在 `(塔x, 塔y-25)`：调用方传 `y-10`，`load()` 里再 `-15`。
 *
 * 三种「看着不能点」的态，原作用的不是同一个办法，这里照抄：
 * - 钱不够 → 图标压暗（一条把颜色压绿压黑的 ColorMatrix），价格还在，点了提示金币不够；
 * - 本关没解锁升级 → 图标换成 `locked` 帧（那把锁）+ 价格藏起来 + 不可点；
 * - 已满级 → 还是 `lv_up`，但价格藏起来、不可点（原作 `§null §`）。
 */

/** 圆钮图标本体（原作 item 各帧里的 shape，46×44） */
export const QUICK_ICON = { w: 46, h: 44 };
/** 价格牌（原作 `MenuItemPrice` 的盘面，30×20；数字由文本画在上面） */
export const QUICK_PLATE = { w: 30, h: 20 };
/** 一个圆钮的占位：图标 + 探出下沿的价格牌（牌顶在图标中心 +12，见原作 translate(-14,12)） */
export const QUICK_BOX = { w: QUICK_ICON.w, h: QUICK_ICON.h + 10 };
/** 价格牌相对图标左上角的偏移 */
export const QUICK_PLATE_AT = { x: (QUICK_ICON.w - QUICK_PLATE.w) / 2, y: QUICK_ICON.h / 2 + 12 };

/** 环的原始尺寸（原作 TowerMenu sprite） */
export const QUICK_RING = { w: 116, h: 117 };
/** 菜单节点高度：把上下两个钮完整包住（环居中放） */
export const QUICK_NODE = { w: QUICK_RING.w, h: 170 };
/** 菜单中心相对塔位的画面偏移（原作 load 里 y-10，再 -15） */
export const QUICK_ANCHOR_Y = -25;
/** 吃掉指针的半径：最远的钮（出售）下沿到中心的距离 */
export const QUICK_HIT_RADIUS = 60 + QUICK_BOX.h / 2 + 2;

export type QuickMenuAction = 'upgrade' | 'sell' | 'rally';

/** 环上三个位置的偏移（原作 `§_-Aj§`：position 7 / 8 / 9） */
export const QUICK_SLOTS: Record<QuickMenuAction, readonly [number, number]> = {
    upgrade: [0, -45],
    sell: [0, 60],
    rally: [40, 40],
};

/**
 * 圆钮的状态。原作没有文字标签，语义全在图标 + 价格 + 亮暗上：
 * - `ready`：能点，图标原色；
 * - `poor`：钱不够，压暗但仍能点（点了给提示，比禁用更好懂）；
 * - `locked`：本关没解锁这一级，换锁图标、不可点；
 * - `max`：已满级，图标照旧、价格藏起来、不可点。
 */export type QuickMenuTone = 'ready' | 'poor' | 'locked' | 'max';

export interface QuickMenuButton {
    /** 图标文件名（`art/ui/tower-menu-item/<icon>.png`） */
    icon: string;
    /** 价格牌上的字；空串 = 不挂价格牌（原作 locked / 满级都藏价格） */
    price: string;
    tone: QuickMenuTone;
    /** 中文标签：不上屏（原作只给图标），给单测、无障碍和日志用 */
    label: string;
}

export interface QuickMenuState {
    /** 菜单中心（设计坐标） */
    x: number;
    y: number;
    /** 满级/没有下一级时没有升级钮（原作靠 `items` 长度控制，这里用 null 表达） */
    upgrade: QuickMenuButton | null;
    sell: QuickMenuButton;
    /** 只有兵营有集结点钮（原作 `TowerSoldier` 才往菜单里塞 `rally`） */
    rally?: QuickMenuButton | null;
    uiBase: string;
}

/** 压暗用的 tint：原作那条 ColorMatrix 是把颜色压绿压黑，GImage 只能乘色，取个折中值 */
const TINT_OFF = '#8b8f76';

/** 某个圆钮此刻应该出现吗（三个位置里，upgrade / rally 可能没有） */
function actionsOf(state: QuickMenuState): { action: QuickMenuAction; button: QuickMenuButton }[] {
    const out: { action: QuickMenuAction; button: QuickMenuButton }[] = [];
    if (state.upgrade) out.push({ action: 'upgrade', button: state.upgrade });
    out.push({ action: 'sell', button: state.sell });
    if (state.rally) out.push({ action: 'rally', button: state.rally });
    return out;
}

function button(name: QuickMenuAction, cx: number, cy: number, state: QuickMenuButton, uiBase: string): Record<string, unknown> {
    const dim = state.tone === 'poor' || state.tone === 'locked';
    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'icon',
            url: `${uiBase}tower-menu-item/${state.icon}.png`,
            pos: [0, 0],
            size: [QUICK_ICON.w, QUICK_ICON.h],
            ...(dim ? { color: TINT_OFF } : {}),
        },
    ];
    if (state.price !== '') {
        children.push({
            type: 'image',
            name: 'plate',
            url: `${uiBase}tower-menu-item/plate.png`,
            pos: [QUICK_PLATE_AT.x, QUICK_PLATE_AT.y],
            size: [QUICK_PLATE.w, QUICK_PLATE.h],
        });
        children.push({
            type: 'text',
            name: 'price',
            text: state.price,
            pos: [QUICK_PLATE_AT.x, QUICK_PLATE_AT.y],
            size: [QUICK_PLATE.w, QUICK_PLATE.h],
            fontSize: 13,
            bold: true,
            align: 'center',
            valign: 'middle',
            color: dim ? '#9a9068' : '#ffd24a',
        });
    }
    return {
        type: 'component',
        name,
        pos: [cx + QUICK_SLOTS[name][0] - QUICK_BOX.w / 2, cy + QUICK_SLOTS[name][1] - QUICK_ICON.h / 2],
        size: [QUICK_BOX.w, QUICK_BOX.h],
        children,
    };
}

export function buildQuickMenuSpec(state: QuickMenuState): Record<string, unknown> {
    const cx = QUICK_NODE.w / 2;
    const cy = QUICK_NODE.h / 2;
    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'ring',
            url: `${state.uiBase}tower-menu/0001.png`,
            pos: [cx - QUICK_RING.w / 2, cy - QUICK_RING.h / 2],
            size: [QUICK_RING.w, QUICK_RING.h],
        },
    ];
    for (const { action, button: spec } of actionsOf(state)) {
        children.push(button(action, cx, cy, spec, state.uiBase));
    }
    return { components: { QuickMenu: { size: [QUICK_NODE.w, QUICK_NODE.h], children } } };
}

/** 菜单节点左上角应该摆在哪（`state.x/y` 是菜单中心） */
export function quickMenuPos(state: { x: number; y: number }): { x: number; y: number } {
    return { x: state.x - QUICK_NODE.w / 2, y: state.y + QUICK_ANCHOR_Y - QUICK_NODE.h / 2 };
}

/**
 * 某个点是不是落在菜单的环上（落在里面就吃掉指针，别漏给玩法去选塔）。
 *
 * 半径按「最远的钮（出售）下沿」算：环本身只有 58，出售钮探到 +82，取 88 才包得住。
 */
export function quickMenuOwns(state: { x: number; y: number }, x: number, y: number): boolean {
    const dx = x - state.x;
    const dy = y - (state.y + QUICK_ANCHOR_Y);
    return dx * dx + dy * dy <= QUICK_HIT_RADIUS * QUICK_HIT_RADIUS;
}

/**
 * 指针落在哪个圆钮上（按图标本体判，不按整块包围盒：价格牌是探出去的，不该抢点击）。
 *
 * 返回 null = 没落上任何钮。`padding` 给手指留余量（触屏调用方传 6~8）。
 */
export function quickMenuItemAt(
    state: QuickMenuState,
    x: number,
    y: number,
    padding = 0,
): QuickMenuAction | null {
    const cx = state.x;
    const cy = state.y + QUICK_ANCHOR_Y;
    let best: { action: QuickMenuAction; d: number } | null = null;
    for (const { action } of actionsOf(state)) {
        const [dx, dy] = QUICK_SLOTS[action];
        const d = Math.hypot(cx + dx - x, cy + dy - y);
        if (d <= QUICK_ICON.w / 2 + padding && (!best || d < best.d)) best = { action, d };
    }
    return best?.action ?? null;
}
