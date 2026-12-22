/**
 * 建造轮盘：点空塔位弹出的四方向菜单 —— 原作的 `TowerMenu`。
 *
 * 这是本次 UI 改动里最"原作"的一步：原版**没有**底部那排塔卡，玩家是点塔位、
 * 塔位周围冒出四个圆钮（弓/法/工程/兵营），点哪个建哪个。
 * 轮盘中心那圈铁环就是原作 `TowerMenu` sprite，四个圆钮是我们自绘的（原作那四个
 * 是运行时往里塞塔图标 + 价格的空件，导出来是白图）。
 *
 * 好处不只是"像"：手机上不用先把手指挪到屏幕底部选卡再挪回塔位，点哪儿建哪儿。
 */

/** 轮盘铁环原始尺寸（原作 TowerMenu sprite 116×117） */
export const RING_SIZE = { w: 116, h: 117 };
/** 四个圆钮的直径与分布半径 */
export const ITEM_SIZE = 46;
export const ITEM_RADIUS = 54;

/** 方向：北 / 东 / 南 / 西 —— 顺序与 `items` 一一对应 */
const DIRS: readonly [number, number][] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
];

export interface BuildMenuItem {
    family: string;
    label: string;
    cost: number;
    /** 本关是否解锁 */
    unlocked: boolean;
    /** 钱够不够 */
    affordable: boolean;
    /** 图标：塔首帧（相对 unitsBase） */
    icon: string;
}

export interface BuildMenuInput {
    /** 塔位在设计坐标里的位置 */
    x: number;
    y: number;
    items: readonly BuildMenuItem[];
    uiBase: string;
    unitsBase: string;
}

export interface BuildMenuState {
    x: number;
    y: number;
    items: { family: string; costText: string; alpha: number; enabled: boolean }[];
}

/** 局面 → 轮盘状态（纯函数，单测入口） */
export function buildBuildMenuState(input: BuildMenuInput): BuildMenuState {
    return {
        x: input.x,
        y: input.y,
        items: input.items.map((item) => ({
            family: item.family,
            costText: item.unlocked ? String(item.cost) : '锁',
            alpha: !item.unlocked ? 0.4 : item.affordable ? 1 : 0.55,
            enabled: item.unlocked,
        })),
    };
}

/** 圆钮中心（轮盘节点按「环中心 = 塔位」摆放，所以按钮就在塔位 + 方向 * 半径） */
export function buildMenuButtonCenter(slot: { x: number; y: number }, index: number): { x: number; y: number } {
    const dir = DIRS[index % DIRS.length]!;
    return { x: slot.x + dir[0] * ITEM_RADIUS, y: slot.y + dir[1] * ITEM_RADIUS };
}

/**
 * 指针落在轮盘的哪个圆钮上（`items` 顺序与 `DIRS` 一一对应）。
 *
 * 用途是 hover 预览：原作 `checkMenuRollOverAction` 会在悬停某个塔系时，
 * 在地图那座塔位上飘一座半透明塔 + 射程圈。没落上任何圆钮就返回 null。
 */
export function buildMenuHit(
    slot: { x: number; y: number },
    families: readonly string[],
    x: number,
    y: number,
    padding = 4,
): string | null {
    const reach = ITEM_SIZE / 2 + padding;
    for (let i = 0; i < families.length; i += 1) {
        const c = buildMenuButtonCenter(slot, i);
        if (Math.hypot(c.x - x, c.y - y) <= reach) return families[i]!;
    }
    return null;
}

export function buildBuildMenuSpec(state: BuildMenuState, input: BuildMenuInput): Record<string, unknown> {
    const cx0 = RING_SIZE.w / 2;
    const cy0 = RING_SIZE.h / 2;
    const children: Record<string, unknown>[] = [
        {
            type: 'image',
            name: 'ring',
            url: `${input.uiBase}tower-menu/0001.png`,
            pos: [0, 0],
            size: [RING_SIZE.w, RING_SIZE.h],
        },
    ];

    state.items.forEach((item, index) => {
        const dir = DIRS[index % DIRS.length]!;
        const cx = cx0 + dir[0] * ITEM_RADIUS;
        const cy = cy0 + dir[1] * ITEM_RADIUS;
        const spec = input.items[index]!;
        children.push({
            type: 'button',
            name: `build-${item.family}`,
            pos: [cx - ITEM_SIZE / 2, cy - ITEM_SIZE / 2],
            size: [ITEM_SIZE, ITEM_SIZE],
            corner: ITEM_SIZE / 2,
            fill: '#1c1712',
            title: '',
            alpha: item.alpha,
            children: [
                {
                    // 圆钮的描边：按钮本身只能画纯色块，边框得靠子 graph
                    type: 'graph',
                    name: 'edge',
                    shape: 'ellipse',
                    pos: [0, 0],
                    size: [ITEM_SIZE, ITEM_SIZE],
                    line: 2,
                    lineColor: '#c9b48c',
                    fillAlpha: 0,
                },
                {
                    type: 'image',
                    name: 'ico',
                    url: `${input.unitsBase}${spec.icon}/0001.png`,
                    // 塔的首帧是带底座的高图，塞进圆钮必须等比装进框（fill: fit），
                    // 否则会按原比例溢到圆钮外面
                    pos: [5, 1],
                    size: [ITEM_SIZE - 10, ITEM_SIZE - 15],
                    fill: 'fit',
                },
                {
                    type: 'text',
                    name: 'cost',
                    text: item.costText,
                    pos: [0, ITEM_SIZE - 15],
                    size: [ITEM_SIZE, 13],
                    fontSize: 11,
                    bold: true,
                    align: 'center',
                    color: '#ffd24a',
                },
            ],
        });
    });

    return { components: { BuildMenu: { size: [RING_SIZE.w, RING_SIZE.h], children } } };
}

