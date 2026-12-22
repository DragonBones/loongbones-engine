import { describe, expect, it, vi } from 'vitest';
import { Battle } from '../src/systems/battle';
import { Tower } from '../src/systems/towers';
import { parseBalance } from '../src/balance';
import { parseLevel } from '../src/level';
import { buildToastSpec, buildTowerPanelSpec, towerStatCells } from '../src/ui/tower-panel';
import {
    QUICK_ANCHOR_Y,
    QUICK_HIT_RADIUS,
    QUICK_NODE,
    QUICK_SLOTS,
    buildQuickMenuSpec,
    quickMenuItemAt,
    quickMenuOwns,
    quickMenuPos,
    type QuickMenuState,
} from '../src/ui/tower-quick-menu';

const path = {
    points: Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 20, y: 200 })),
    activeFrom: 2,
    hideAtRemain: 3,
    leakAtRemain: 2,
};

const slot = { id: 's0', x: 200, y: 200, rally: { x: 230, y: 200 } };

const lv1 = { cost: 70, range: 220, minDamage: 4, maxDamage: 6, reloadMs: 800 };
const lv2 = { cost: 90, range: 240, minDamage: 7, maxDamage: 11, reloadMs: 700 };

const balance = parseBalance({
    globals: { rangeRatio: 0.7, sellPercent: 0.6 },
    towers: { archers: { levels: [lv1, lv2] } },
    enemies: {},
});

const makeLevel = (maxTowerLevel: number, cash = 300) =>
    parseLevel({
        id: 1,
        slots: [slot],
        paths: [path],
        modes: {
            campaign: {
                lives: 20,
                cash,
                maxTowerLevel,
                unlocks: { archers: 1, mages: 0, engineers: 0, soldiers: 0 },
                waves: [
                    { delayMs: 0, spawns: [{ type: 'EnemyGoblin', count: 1, everyMs: 0 }] },
                    { delayMs: 4000, spawns: [{ type: 'EnemyGoblin', count: 1, everyMs: 0 }] },
                ],
            },
        },
    });

describe('塔升级', () => {
    it('升级扣钱、等级 +1、数值换成下一阶、卖价按累计投入算', () => {
        const battle = new Battle({ level: makeLevel(2), mode: 'campaign', balance });
        battle.build(slot, 'archers');
        expect(battle.cash).toBe(230);

        expect(battle.upgrade('s0')).toEqual({ ok: true, cost: 90, level: 2 });
        expect(battle.cash).toBe(140);
        const tower = battle.towerAt('s0')!;
        expect(tower.spec.range).toBe(240);
        expect(tower.invested).toBe(160);
        expect(tower.sellValue(0.6)).toBe(96);
    });

    it('到本关最高等级 / 钱不够 / 没有塔都给可展示的原因', () => {
        const battle = new Battle({ level: makeLevel(1), mode: 'campaign', balance });
        battle.build(slot, 'archers');
        expect(battle.upgrade('s0')).toEqual({ ok: false, reason: '已到本关最高等级' });
        expect(battle.upgrade('nope')).toEqual({ ok: false, reason: '这里没有塔' });

        const poor = new Battle({ level: makeLevel(2, 70), mode: 'campaign', balance });
        poor.build(slot, 'archers');
        expect(poor.cash).toBe(0);
        expect(poor.upgrade('s0')).toEqual({ ok: false, reason: '金币不够（需要 90）' });
        expect(poor.towerAt('s0')!.level).toBe(1);
    });

    it('出售返还按累计投入 × sellPercent，塔位重新可建', () => {
        const battle = new Battle({ level: makeLevel(2), mode: 'campaign', balance });
        battle.build(slot, 'archers');
        battle.upgrade('s0');
        const before = battle.cash;
        const result = battle.sell('s0');
        expect(result.ok).toBe(true);
        expect(result.refund).toBe(96);
        expect(battle.cash).toBe(before + 96);
        expect(battle.towerAt('s0')).toBeNull();
        expect(battle.build(slot, 'archers').ok).toBe(true);
    });
});

describe('提前叫波奖励', () => {
    it('上一波已经出完再叫下一波 → 不算提前，不發奖励', () => {
        const onEarlyBonus = vi.fn();
        const battle = new Battle({ level: makeLevel(1), mode: 'campaign', balance, earlyWaveBonus: 5, onEarlyBonus });
        battle.startWave();
        battle.update(160); // 1 只敌人已出生
        battle.update(16); // 再走一步，波次才会被标成刷完
        expect(battle.waves.hasActiveWave).toBe(false);
        expect(battle.callNextWave()).toBe(true);
        expect(onEarlyBonus).not.toHaveBeenCalled();
    });

    it('还有活跃波就叫下一波 → 并行开波并给钱，回调一次', () => {
        const onEarlyBonus = vi.fn();
        const level = parseLevel({
            id: 1,
            slots: [slot],
            paths: [path],
            modes: {
                campaign: {
                    lives: 20,
                    cash: 100,
                    maxTowerLevel: 1,
                    unlocks: { archers: 1, mages: 0, engineers: 0, soldiers: 0 },
                    waves: [
                        { delayMs: 0, spawns: [{ type: 'EnemyGoblin', count: 5, everyMs: 400 }] },
                        { delayMs: 2000, spawns: [{ type: 'EnemyGoblin', count: 1, everyMs: 0 }] },
                    ],
                },
            },
        });
        const battle = new Battle({ level, mode: 'campaign', balance, earlyWaveBonus: 5, onEarlyBonus });
        battle.startWave();
        battle.update(16);
        expect(battle.waves.hasActiveWave).toBe(true);
        const cash = battle.cash;
        expect(battle.callNextWave()).toBe(true);
        expect(battle.cash).toBe(cash + 5);
        expect(onEarlyBonus).toHaveBeenCalledWith(5);
        expect(battle.waves.activeWaves).toBe(2); // 两波并行
    });
});

describe('命中反馈回调', () => {
    it('每次开火都回调 onDamage：报实际伤害、命中位置，闪避时 applied=0', () => {
        const strong = parseBalance({
            globals: {},
            towers: { archers: { levels: [{ ...lv1, minDamage: 500, maxDamage: 500 }] } },
            enemies: {
                EnemyGoblin: {
                    id: 'EnemyGoblin',
                    health: 20,
                    armor: 0,
                    magicArmor: 0,
                    dodge: 0,
                    speed: 36,
                    gold: 3,
                    cost: 1,
                    isFlying: false,
                    minDamage: 1,
                    maxDamage: 4,
                    attackReloadTimeMs: 1000,
                },
            },
        });
        const onDamage = vi.fn();
        const battle = new Battle({ level: makeLevel(1), mode: 'campaign', balance: strong, onDamage });
        battle.build(slot, 'archers');
        battle.startWave();
        for (let i = 0; i < 80; i += 1) battle.update(50);

        expect(onDamage).toHaveBeenCalled();
        const first = onDamage.mock.calls[0]![0] as { applied: number; died: boolean; x: number; y: number };
        expect(first.applied).toBe(20); // 血量 20，一次打死
        expect(first.died).toBe(true);
        expect(first.x).toBeGreaterThan(100); // 带命中位置
        expect(first.y).toBe(200);
    });
});

describe('塔信息条规格', () => {
    it('底栏信息条只有名字 + 三格数值，升级/出售不在条上（那属于环菜单）', () => {
        const spec = buildTowerPanelSpec({
            name: '弓手塔 Lv.1',
            ...towerStatCells(lv1),
            uiBase: 'art/ui/',
        });
        const panel = (spec as { components: { Panel: { size: number[]; children: { name: string; title?: string; fill?: string; text?: string }[] } } })
            .components.Panel;
        expect(panel.size).toEqual([700, 600]);
        const names = panel.children.map((c) => c.name);
        expect(names).toEqual(['strip', 'maskDamage', 'maskRate', 'maskRange', 'name', 'damage', 'rate', 'range']);
        const byName = (name: string) => panel.children.find((c) => c.name === name)!;
        expect(byName('name').text).toBe('弓手塔 Lv.1');
        expect(byName('damage').text).toBe('4-6');
        expect(byName('rate').text).toBe('0.8s');
        expect(byName('range').text).toBe('220');
    });

    it('环菜单：升级在上、出售在下，兵营再多一个集结点，位置照原作 §_-Aj§', () => {
        const state: QuickMenuState = {
            x: 300,
            y: 400,
            upgrade: { icon: 'upgrade', price: '90', tone: 'ready', label: '升级' },
            sell: { icon: 'sell', price: '+42', tone: 'ready', label: '出售' },
            uiBase: 'art/ui/',
        };
        const spec = buildQuickMenuSpec(state) as {
            components: {
                QuickMenu: { size: number[]; children: { name: string; pos: number[]; children?: { name: string }[] }[] };
            };
        };
        const menu = spec.components.QuickMenu;
        expect(menu.size).toEqual([QUICK_NODE.w, QUICK_NODE.h]);
        expect(menu.children.map((c) => c.name)).toEqual(['ring', 'upgrade', 'sell']);
        const at = (name: string) => menu.children.find((c) => c.name === name)!;
        const cx = QUICK_NODE.w / 2;
        const cy = QUICK_NODE.h / 2;
        // 钮的 pos 是左上角，所以「图标中心」= pos + 图标半宽/半高
        expect(at('upgrade').pos[0] + 23).toBeCloseTo(cx + QUICK_SLOTS.upgrade[0]);
        expect(at('upgrade').pos[1] + 22).toBeCloseTo(cy + QUICK_SLOTS.upgrade[1]);
        expect(at('sell').pos[1] + 22).toBeCloseTo(cy + QUICK_SLOTS.sell[1]);
        // 图标 + 价格牌（悬停光晕是运行时套在图标精灵上的引擎 glow，不进 JSON）
        expect(at('upgrade').children?.map((c) => c.name)).toEqual(['icon', 'plate', 'price']);

        const barracks = buildQuickMenuSpec({
            ...state,
            rally: { icon: 'rally', price: '', tone: 'ready', label: '集结点' },
        }) as { components: { QuickMenu: { children: { name: string; pos: number[] }[] } } };
        expect(barracks.components.QuickMenu.children.map((c) => c.name)).toEqual([
            'ring',
            'upgrade',
            'sell',
            'rally',
        ]);
        const rally = barracks.components.QuickMenu.children.find((c) => c.name === 'rally')!;
        expect(rally.pos[0] + 23).toBeCloseTo(cx + QUICK_SLOTS.rally[0]);
        expect(rally.pos[1] + 22).toBeCloseTo(cy + QUICK_SLOTS.rally[1]);
    });

    it('锁定态换成原作锁图标、且不挂价格牌；满级也不挂价格', () => {
        const base: QuickMenuState = {
            x: 300,
            y: 400,
            upgrade: { icon: 'locked', price: '', tone: 'locked', label: '本关未解锁升级' },
            sell: { icon: 'sell', price: '+42', tone: 'ready', label: '出售' },
            uiBase: 'art/ui/',
        };
        const locked = buildQuickMenuSpec(base) as {
            components: { QuickMenu: { children: { name: string; children?: { name: string; url?: string; color?: string }[] }[] } };
        };
        const up = locked.components.QuickMenu.children.find((c) => c.name === 'upgrade')!;
        expect(up.children!.map((c) => c.name)).toEqual(['icon']);
        expect(up.children![0]!.url).toContain('tower-menu-item/locked.png');
        // 不可用态压暗（乘法染色）
        expect(up.children![0]!.color).toBeDefined();

        const maxed = buildQuickMenuSpec({
            ...base,
            upgrade: { icon: 'upgrade', price: '', tone: 'max', label: '已满级' },
        }) as { components: { QuickMenu: { children: { name: string; children?: { name: string }[] }[] } } };
        const upMax = maxed.components.QuickMenu.children.find((c) => c.name === 'upgrade')!;
        expect(upMax.children!.map((c) => c.name)).toEqual(['icon']);
    });

    it('环菜单落在塔身 (x, y-25)，环圈吃掉指针、圈外不吃', () => {
        const state = { x: 300, y: 400 };
        const pos = quickMenuPos(state);
        expect(pos.x).toBeCloseTo(300 - QUICK_NODE.w / 2);
        expect(pos.y).toBeCloseTo(400 + QUICK_ANCHOR_Y - QUICK_NODE.h / 2);
        expect(quickMenuOwns(state, 300, 375)).toBe(true);
        expect(quickMenuOwns(state, 300, 375 + QUICK_HIT_RADIUS + 10)).toBe(false);
        // 出售钮探到环下沿以外，也得算菜单自己的地盘（不然点它等于点空地，塔被取消选中）
        expect(quickMenuOwns(state, 300, 400 + QUICK_ANCHOR_Y + QUICK_SLOTS.sell[1] + 20)).toBe(true);
    });

    it('按图标本体判哪个钮被点，价格牌那块不抢点击', () => {
        const state: QuickMenuState = {
            x: 300,
            y: 400,
            upgrade: { icon: 'upgrade', price: '90', tone: 'ready', label: '升级' },
            sell: { icon: 'sell', price: '+42', tone: 'ready', label: '出售' },
            rally: { icon: 'rally', price: '', tone: 'ready', label: '集结点' },
            uiBase: 'art/ui/',
        };
        const cx = 300;
        const cy = 400 + QUICK_ANCHOR_Y;
        expect(quickMenuItemAt(state, cx + QUICK_SLOTS.upgrade[0], cy + QUICK_SLOTS.upgrade[1])).toBe('upgrade');
        expect(quickMenuItemAt(state, cx + QUICK_SLOTS.sell[0], cy + QUICK_SLOTS.sell[1])).toBe('sell');
        expect(quickMenuItemAt(state, cx + QUICK_SLOTS.rally[0], cy + QUICK_SLOTS.rally[1])).toBe('rally');
        // 价格牌在图标下方 12~32px，那里不算图标本体
        expect(quickMenuItemAt(state, cx, cy + QUICK_SLOTS.sell[1] + 26)).toBeNull();
        expect(quickMenuItemAt(state, cx - 60, cy)).toBeNull();
    });

    it('提示行只在传了 hint 时才出现（平时用飘字，避免两处重复）', () => {
        const spec = buildTowerPanelSpec({
            name: '弓手塔 Lv.1',
            ...towerStatCells(lv1),
            hint: '金币不够',
        }) as { components: { Panel: { children: { name: string; text?: string }[] } } };
        expect(spec.components.Panel.children.find((c) => c.name === 'hint')!.text).toBe('金币不够');
    });

    it('三格数值取整，攻速按秒一位小数', () => {
        expect(towerStatCells(lv1)).toEqual({ damage: '4-6', rate: '0.8s', range: '220' });
        expect(towerStatCells({ minDamage: 12.4, maxDamage: 18.6, reloadMs: 1250, range: 239.6 })).toEqual({
            damage: '12-19',
            rate: '1.3s',
            range: '240',
        });
    });

    it('提示条是一个居中的 34px 组件', () => {
        const spec = buildToastSpec('不能建弓手塔：金币不够（需要 70）') as {
            components: { Toast: { size: number[]; children: { name: string; text?: string; align?: string }[] } };
        };
        expect(spec.components.Toast.size).toEqual([260, 34]);
        expect(spec.components.Toast.children[1]!.align).toBe('center');
        expect(spec.components.Toast.children[1]!.text).toContain('金币不够');
    });
});

describe('升级后的塔对象', () => {
    it('applyUpgrade 换数值并清冷却，invested 累加', () => {
        const tower = new Tower({ family: 'archers', level: 1, slot, stage: lv1, rangeRatio: 0.7, maxLevel: 2 });
        expect(tower.canUpgrade).toBe(true);
        tower.cooldownMs = 500;
        tower.applyUpgrade(lv2);
        expect(tower.level).toBe(2);
        expect(tower.range).toBe(240);
        expect(tower.cooldownMs).toBe(0);
        expect(tower.invested).toBe(160);
        expect(tower.canUpgrade).toBe(false);
    });
});
