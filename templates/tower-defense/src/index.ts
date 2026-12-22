import { Container, Graphics } from 'pixi.js';
import type {
    AudioApi,
    DisplayNode,
    GamePlugin,
    RenderApi,
    StorageApi,
    UiApi,
} from '@loongbones-engine/contracts';
import { createTowerDefenseConfig, type TowerDefenseConfig } from './config.js';
import { parseBalance, type Balance } from './balance.js';
import { parseLevelDocument, pickLevel, pickMode, pathLength, type LevelData, type SlotData } from './level.js';
import { Battle, type BattleSnapshot, type BattleStatus } from './systems/battle.js';
import type { Enemy } from './systems/enemies.js';
import type { Shot } from './systems/towers.js';
import { UnitSprite, farmerArtKey, soldierArtKey, towerArtKey, type ArtManifest, type UnitArt } from './systems/units.js';
import { DecorLayer, type DecorView } from './systems/decor.js';
import type { Soldier } from './systems/soldiers.js';
import {
    FAMILY_LABELS,
    INFO_POS,
    PANEL_RECT,
    buildToastSpec,
    buildTowerPanelSpec,
    towerStatCells,
} from './ui/tower-panel.js';
import {
    QUICK_ANCHOR_Y,
    buildQuickMenuSpec,
    quickMenuItemAt,
    quickMenuOwns,
    quickMenuPos,
    type QuickMenuAction,
    type QuickMenuButton,
    type QuickMenuState,
} from './ui/tower-quick-menu.js';
import {
    applyHudState,
    buildHudSpec,
    buildHudState,
    type HudNode,
} from './ui/hud.js';
import {
    applyBottomState,
    buildBottomSpec,
    buildBottomState,
    type BottomInput,
    type BottomNode,
    type BottomPowerInput,
    type PowerMode,
    type WaveMode,
} from './ui/bottom-bar.js';
import {
    RING_SIZE,
    buildBuildMenuState,
    buildBuildMenuSpec,
    buildMenuHit,
    type BuildMenuInput,
    type BuildMenuState,
} from './ui/build-menu.js';
import { formatCountdown } from './ui/format.js';
import { buildResultPanelSpec, RESULT_HEIGHT, RESULT_WIDTH, type ResultPanelState } from './ui/result-panel.js';
import { evaluateStars, readRecord, saveRecord, type LevelRecord } from './systems/progress.js';

export {
    createTowerDefenseConfig,
    towerDefenseDefaults,
    towerDefenseSchema,
    type TowerDefenseConfig,
} from './config.js';
export {
    balanceSchema,
    enemyStatSchema,
    parseBalance,
    type Balance,
    type EnemyStat,
    type BalanceTowerFamily,
    type BalanceTowerLevel,
} from './balance.js';
export {
    levelSchema,
    levelDocumentSchema,
    modeSchema,
    parseLevel,
    parseLevelDocument,
    pathLength,
    pathSchema,
    pickLevel,
    pickMode,
    pointSchema,
    slotSchema,
    spawnSchema,
    waveSchema,
    type LevelData,
    type LevelDocument,
    type ModeData,
    type ModeName,
    type PathData,
    type Point,
    type SlotData,
    type SpawnData,
    type WaveData,
} from './level.js';
export { PathWalker, samplePath, type PathWalkerOptions, type WalkerSnapshot } from './systems/path.js';
export {
    WaveDirector,
    createWaveDirector,
    type WaveDirectorOptions,
    type WaveSpawnEvent,
} from './systems/waves.js';
export {
    Battle,
    type BattleOptions,
    type BattleSnapshot,
    type BattleStatus,
    type BuildResult,
    type TowerActionResult,
    type WaveCallResult,
} from './systems/battle.js';
export { Enemy, EnemyManager, type DamageResult, type DamageType } from './systems/enemies.js';
export { Tower, inRangeEllipse, type Shot, type TowerOptions } from './systems/towers.js';
export {
    FAMILY_LABELS,
    INFO_ART,
    INFO_POS,
    PANEL_RECT,
    buildToastSpec,
    buildTowerPanelSpec,
    towerStatCells,
    type TowerPanelState,
} from './ui/tower-panel.js';
export {
    QUICK_ANCHOR_Y,
    QUICK_BOX,
    QUICK_HIT_RADIUS,
    QUICK_ICON,
    QUICK_NODE,
    QUICK_PLATE,
    QUICK_PLATE_AT,
    QUICK_RING,
    QUICK_SLOTS,
    buildQuickMenuSpec,
    quickMenuItemAt,
    quickMenuOwns,
    quickMenuPos,
    type QuickMenuAction,
    type QuickMenuButton,
    type QuickMenuState,
    type QuickMenuTone,
} from './ui/tower-quick-menu.js';
export {
    applyHudState,
    buildHudSpec,
    buildHudState,
    HUD_BUTTON,
    HUD_ORIGIN,
    HUD_SIZE,
    type HudInput,
    type HudNode,
    type HudState,
} from './ui/hud.js';
export {
    BAR_ART,
    POWER_ICON,
    applyBottomState,
    buildBottomSpec,
    buildBottomState,
    type BottomInput,
    type BottomNode,
    type BottomPowerInput,
    type BottomState,
    type PowerMode,
    type WaveMode,
} from './ui/bottom-bar.js';
export {
    ITEM_RADIUS,
    ITEM_SIZE,
    RING_SIZE,
    buildBuildMenuSpec,
    buildBuildMenuState,
    type BuildMenuInput,
    type BuildMenuItem,
    type BuildMenuState,
} from './ui/build-menu.js';
export { formatCountdown, uiColor } from './ui/format.js';
export { Barracks, Powers, type PowerResult, type PowerSpec } from './systems/barracks.js';
export {
    SOLDIER_COUNT,
    SOLDIER_SPEED,
    Soldier,
    rallySlot,
    type SoldierHooks,
    type SoldierStat,
    type SoldierState,
} from './systems/soldiers.js';
export { UnitSprite, enemyArtKey, soldierArtKey, towerArtKey, type ArtManifest, type UnitArt } from './systems/units.js';

/** 每次逻辑步最多广播一次，宿主用来画 HUD / 播音效 */
export const TOWER_DEFENSE_HUD = 'tower-defense:hud';

/**
 * 全局技能位的文案表。
 *
 * 加一个技能只改三处：这里一行文案、`balance.json` 一段数值、`Battle.castPower` 一个分支。
 * 操作栏、瞄准模式、冷却读秒全是按这张表循环出来的，不认具体技能名。
 */
interface PowerUiMeta {
    id: string;
    label: string;
    icon: string;
    /** 原作技能图标目录（`art/ui/<art>/0001.png`） */
    art: string;
    /** 待命时按钮上的小字 */
    readyHint: string;
    /** 进入瞄准模式时的提示条 */
    toast: string;
    missing: string;
    needWave: string;
    cancel: string;
}

const POWER_META: readonly PowerUiMeta[] = [
    {
        id: 'reinforcements',
        label: '召唤援军',
        icon: '援',
        art: 'power-reinforcement',
        readyHint: '点地图放兵',
        toast: '点地图上靠近道路的位置放出援军',
        missing: '本关没有召唤援军',
        needWave: '开波之后才能召唤援军',
        cancel: '取消召唤',
    },
    {
        id: 'fireball',
        label: '落石',
        icon: '火',
        art: 'power-fireball',
        readyHint: '点地图落石',
        toast: '点地图选落石位置（落点不限路边）',
        missing: '本关没有落石',
        needWave: '开波之后才能落石',
        cancel: '取消落石',
    },
];

/** 事件：开火（宿主据此放音效） */
export const TOWER_DEFENSE_SHOT = 'tower-defense:shot';
/** 事件：敌人死亡 */
export const TOWER_DEFENSE_KILL = 'tower-defense:kill';
/** 事件：漏怪 */
export const TOWER_DEFENSE_LEAK = 'tower-defense:leak';
/** 事件：胜负 */
export const TOWER_DEFENSE_STATUS = 'tower-defense:status';
/** 事件：结算面板上的动作（replay / next-level），由宿主决定怎么跳 */
export const TOWER_DEFENSE_ACTION = 'tower-defense:action';

export type TowerDefenseAction = 'replay' | 'next-level';

/** 结算面板发出来的动作事件载荷 */
export interface TowerDefenseActionEvent {
    action: TowerDefenseAction;
    levelId: number;
}

export interface TowerHud {
    slot: string;
    family: string;
    level: number;
}

export interface TowerDefenseHudState extends BattleSnapshot {
    paths: number;
    slots: number;
    /** 当前准备建造的塔系（键盘 1~4 切换） */
    selected: string;
    towerList: TowerHud[];
    /** 正在看面板的塔位（null = 没选中） */
    selectedSlot: string | null;
    /** 时间倍速：1 或 2（X 键切换） */
    speed: number;
    /** 最近一条操作提示（几秒后自动清空） */
    notice: string;
}

export interface TowerDefenseOptions {
    width: number;
    height: number;
    level?: number;
    /** 缺省弓手；可用键盘 1~4 切 */
    startFamily?: string;
}

const PATH_COLORS = [0xff5240, 0x3fa9ff, 0x4ddc7a, 0xffd24a, 0xc07bff, 0xff8ad4];

/**
 * 塔位美术 `slot-holder`（76×39）的纵向锚点：沙土块的中心大致在 62% 处，
 * 牌子（上 1/3）自然冒在塔位上方，塔建好后正好压在沙土上。
 */
const SLOT_ART_ANCHOR_Y = 0.62;
/** 塔位美术的原始尺寸（`TowerHolder` 导出的 76×39）：鼠标命中盒也用它 */
const SLOT_ART_W = 76;
const SLOT_ART_H = 39;
const FAMILIES = ['archers', 'mages', 'engineers', 'soldiers'] as const;

function asContainer(node: unknown): Container {
    return node as unknown as Container;
}

/** `DefineSprite_12263_EnemyGoblin` → `12263` */
function spriteIdOf(sprite: string): string {
    return /^DefineSprite_(\d+)_/.exec(sprite)?.[1] ?? '';
}

/** 把 manifest 与 labels 合起来，得到「目录名 → 序列帧 + 帧标签」 */
function resolveUnitArt(manifest: ArtManifest, labels: Record<string, { labels: UnitArt['labels'] }>): Record<string, UnitArt> {
    const out: Record<string, UnitArt> = {};
    for (const [dir, art] of Object.entries(manifest)) {
        const label = labels[spriteIdOf(art.sprite)];
        out[dir] = { dir, sprite: art.sprite, frames: art.frames, labels: label?.labels ?? [] };
    }
    return out;
}

interface EnemyView {
    sprite: UnitSprite;
    enemy: Enemy;
}

interface Effect {
    node: Graphics;
    lifeMs: number;
    totalMs: number;
    kind: 'arrow' | 'magic';
    tx: number;
    ty: number;
    sx: number;
    sy: number;
}

/** 伤害飘字：一个小小的文字节点往上飘再淡出 */
interface Popup {
    node: Container;
    lifeMs: number;
    totalMs: number;
    /** 起始位置（设计坐标，已含随机抖动） */
    x: number;
    y: number;
    /** 上飘距离（px） */
    rise: number;
}

/** UI 对象的最小结构（不 import ui-fairygui，避免模板强依赖 UI 包） */
interface UiObject {
    /** FairyGUI 的定位入口叫 setXY，没有 setPosition */
    setXY?(x: number, y: number): void;
    addClickListener?(callback: () => void): void;
    getChild?(name: string): UiObject | null;
    /** FairyGUI 的销毁入口是 dispose()，没有 destroy() */
    dispose?(): void;
    destroy?(options?: unknown): void;
    x?: number;
    y?: number;
    alpha?: number;
    visible?: boolean;
}

/** 定位：优先 setXY；没有就退到 x/y 赋值 */
function placeUi(node: UiObject | null | undefined, x: number, y: number): void {
    if (!node) return;
    if (typeof node.setXY === 'function') node.setXY(x, y);
    else {
        node.x = x;
        node.y = y;
    }
}

interface UiAddChild {
    addChild(child: unknown): void;
}

type SetupCtx = Parameters<NonNullable<GamePlugin<TowerDefenseCaps>['setup']>>[0];

/** 塔防插件用到的能力：渲染必须有，UI/音频/存档都是可选的（缺了降级不崩） */
export interface TowerDefenseCaps {
    render: RenderApi;
    ui?: UiApi;
    audio?: AudioApi;
    storage?: StorageApi;
}

/**
 * 塔防插件：把 `Battle` 的规则画出来。
 *
 * 交互（M2）：
 * - 点空塔位 → 用当前塔系建塔；点已有塔 → 选中并弹塔面板（升级/出售）
 * - 鼠标悬停空塔位 → 半透明幽灵塔 + 射程椭圆预览
 * - 1~4 切塔系，Space 开波/叫下一波，X 1×/2× 加速，U 升级，R 出售，Esc 关面板
 *
 * 面板是 FairyGUI 的 JSON UI（`ui.createFromJson`），不是 DOM：与画面同一套设计坐标，
 * 点击命中由 `ui.hitTest` 判定，玩法指针不会穿透。宿主没装 UI 模块时降级为「只记日志 + 快捷键」。
 */
export function createTowerDefensePlugin(options: TowerDefenseOptions): GamePlugin<TowerDefenseCaps> {
    const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
    /** `?dbg=1`：把点击落点/命中的装饰物打到控制台，调美术坐标时用 */
    const paramDbg = params.get('dbg') === '1';
    const levelParam = params.get('level');
    const levelId = levelParam ? Number(levelParam) : (options.level ?? 1);

    let config: TowerDefenseConfig | null = null;
    let level: LevelData | null = null;
    let battle: Battle | null = null;

    let root: Container | null = null;
    let unitLayer: Container | null = null;
    let effectLayer: Container | null = null;
    let slotLayer: Container | null = null;
    /** 塔位上的「问号牌」美术（原作 `TowerHolder`）：塔建好就藏起来 */
    const slotMarkers = new Map<string, DisplayNode & { visible: boolean }>();
    /** 射程椭圆 / 选中圈，画在单位下面 */
    let overlay: Graphics | null = null;
    /** 集结点旗子要压在单位上面（不然被士兵挡住） */
    let overlayLayer: Container | null = null;
    let rallyMarker: Graphics | null = null;
    let draggingRally = false;
    /**
     * 悬停幽灵塔：只有在**建造轮盘开着、指针悬在某个圆钮上**时才出现（原作
     * `checkMenuRollOverAction` 就是这么干的：环亮一圈 + 地图上飘一座半透明的塔
     * 并带上射程）。单纯把鼠标扫过空地**不出**幽灵塔 —— 空地自己的问号牌发光就够了。
     */
    let ghost: UnitSprite | null = null;
    let ghostSlot: string | null = null;
    let ghostFamily = '';
    /** 建造轮盘里当前悬停的塔系（null = 没悬停任何圆钮） */
    let buildHoverFamily: string | null = null;

    let art: Record<string, UnitArt> = {};
    /** 装饰物美术（manifest.decor）：风车/羊 */
    let decorArt: Record<string, UnitArt> = {};
    let decor: DecorLayer | null = null;
    let unitsBase = '';
    let selected: string = options.startFamily ?? 'archers';
    let selectedSlot: string | null = null;
    let hoverSlot: string | null = null;
    /** 上一个 hover 的塔位（只用来决定是否播那声轻轻的 hover 音） */
    let hoverSlotBefore: string | null = null;
    /** 当前 hover 到的装饰物种类（装饰物没有发光，只变手型） */
    let hoverDecor: DecorView | null = null;
    /** 正在发光的那个显示节点（同一帧只亮一个） */
    let glowView: unknown = null;
    /** 拆掉高亮（dispose 里拿不到 ctx，所以把 factory 调用封在这里） */
    let cleanupGlow: (() => void) | null = null;
    /** `drawOverlays()` 之后要重算的东西（hover 发光得跟着塔/塔位的显隐一起变） */
    const afterDraw: Array<() => void> = [];
    let timeScale = 1;
    let notice = '';
    let noticeMs = 0;
    let unsubscribe: (() => void) | null = null;
    let detachPointer: (() => void) | null = null;
    let frame = 0;

    let panelNode: UiObject | null = null;
    let panelSlot: string | null = null;
    let panelToken = 0;
    /** 面板在设计坐标里的矩形：FairyGUI 的 hitTest 只认按钮，点面板空白处也得算 UI */
    let panelRect: { x: number; y: number; w: number; h: number } | null = null;
    /** 塔周围的快捷菜单（原作 TowerMenu 铁环）：选中塔时出现，升级在上、出售在下 */
    let quickMenu: { node: UiObject; state: QuickMenuState } | null = null;
    let quickToken = 0;
    /** 当前环菜单的规格指纹：每约 1 秒重算时，指纹一样就不重建节点 */
    let quickKey = '';
    /** 环菜单上正悬停的钮（原作 `TowerMenuItem.rollOverEvents` → `addGlow()`） */
    let quickHover: QuickMenuAction | null = null;
    /** 正被套光晕的那个图标精灵 + 摘掉它的闭包（dispose 时手里没有 ctx，所以把「怎么摘」记下来） */
    let quickGlowView: unknown = null;
    let quickGlowClear: (() => void) | null = null;
    /** 兵营「放集结点」模式：点了环上的旗子钮之后菜单收起，在地图上点/拖就是搬旗子 */
    let rallyPlacing = false;
    let toastNode: UiObject | null = null;
    let toastToken = 0;
    let toastMs = 0;
    /** 左上 HUD（原版木牌 + 生命/金币/波次） */
    let hudNode: HudNode | null = null;
    /** 底部横条（原版 MenuBottom：技能槽 + 骷髅牌开波） */
    let bottomNode: BottomNode | null = null;
    /** 建造轮盘：点空塔位时开，选完/点空地关 */
    let buildMenu: { node: UiObject; slot: string } | null = null;
    /** 暂停（原版右上角 || 钮）：只是把逻辑步长乘 0，不改状态机 */
    let paused = false;
    /** 静音（原版右上角齿轮钮） */
    let muted = false;
    /** UI 美术根路径，默认 `art/ui/` */
    let uiBase = 'art/ui/';
    /** 通关/失败结算面板 */
    let resultNode: UiObject | null = null;
    /** 音效节流：同名音效 60ms 内只播一次（2× 时几十座塔一起开火会糊成噪音） */
    const sfxAt = new Map<string, number>();

    const enemyViews = new Map<number, EnemyView>();
    const towerViews = new Map<string, UnitSprite>();
    /** 士兵视图：key = Soldier.id（兵营一生只建一次，升级时换美术） */
    const soldierViews = new Map<number, { sprite: UnitSprite; soldier: Soldier }>();
    /** 召唤援军的视图：key = Soldier.id；援军到时间/被打死就把视图摘掉 */
    const reinforcementViews = new Map<number, { sprite: UnitSprite; soldier: Soldier }>();
    /** 落石：正在下落的火球视图，key = meteor.id */
    const meteorViews = new Map<number, UnitSprite>();
    /** 落石落地后的爆炸帧（播 boomMs 再销毁） */
    const meteorFades: { sprite: UnitSprite; lifeMs: number }[] = [];
    /** 技能位是否在「等玩家点地图选落点」的状态（原作点技能图标后的瞄准模式） */
    let powerTargeting = false;
    /** 瞄准模式下的光标位置（画落点圈用） */
    let powerCursor: { x: number; y: number } | null = null;
    /** 等落点的技能 id（'reinforcements' / 'fireball'）；null = 不在瞄准模式 */
    let powerId: string | null = null;
    /** 「集结点要靠近道路」提示的节流时间戳：拖动时每帧都会判，不节流会刷屏 */
    let rallyHintAt = 0;
    const effects: Effect[] = [];
    const popups: Popup[] = [];

    const layer = (parent: Container, label: string): Container => {
        const node = new Container();
        node.label = label;
        parent.addChild(node);
        return node;
    };

    const emitHud = (ctx: SetupCtx): void => {
        if (!battle || !level) return;
        const hud: TowerDefenseHudState = {
            ...battle.snapshot(),
            paths: level.paths.length,
            slots: level.slots.length,
            selected,
            towerList: battle.towers.map((t) => ({ slot: t.slot.id, family: t.family, level: t.level })),
            selectedSlot,
            speed: timeScale,
            notice,
        };
        ctx.engine.events.emit(TOWER_DEFENSE_HUD, hud);
        // 操作栏跟着同一份快照刷新：钱够不够变灰、倒计时换秒数都在这里
        syncUi(ctx);
    };

    /** 提示：写 HUD + 在 UI 顶层飘一条（没有 UI 模块就只留 HUD 文本） */
    const showNotice = (ctx: SetupCtx, text: string): void => {
        notice = text;
        noticeMs = 2600;
        ctx.log.info(`[塔防] ${text}`);
        showToast(ctx, text);
        emitHud(ctx);
    };

    const destroyUi = (node: UiObject | null): void => {
        if (!node) return;
        try {
            // 先走 FairyGUI 的 dispose（会从父节点摘掉），再兜底 removeFromParent
            if (typeof node.dispose === 'function') node.dispose();
            else node.destroy?.({ children: true });
        } catch {
            // 已销毁/参数不对都不影响后续重建
        }
    };

    /**
     * 播一个音效（缺音频能力就静默跳过）。
     *
     * 节流是必需的：2× 加速 + 多座塔时，同一帧可能叠 10 次 `shoot-arrow`，
     * 不节流会糊成一片噪音，还浪费 WebAudio 的 voice。
     */
    const playSfx = (ctx: SetupCtx, name: string, options: { volume?: number; gapMs?: number } = {}): void => {
        const audio = ctx.caps.audio;
        if (!audio) return;
        const now = performance.now();
        const gap = options.gapMs ?? 60;
        const last = sfxAt.get(name) ?? -Infinity;
        if (now - last < gap) return;
        sfxAt.set(name, now);
        const base = config?.audio?.sfxBase ?? 'audio/';
        const volume = (config?.audio?.volume ?? 0.6) * (options.volume ?? 1);
        try {
            audio.play(`${base}${name}.wav`, { volume });
        } catch (error) {
            ctx.log.warn(`音效 ${name} 播放失败：${(error as Error).message}`);
        }
    };

    /** 屏幕顶部飘一条 34px 高的提示条，1.8s 后销毁 */
    const showToast = (ctx: SetupCtx, text: string): void => {
        const ui = ctx.caps.ui;
        if (!ui?.createFromJson) return;
        const layer = ui.layer('top').native as UiAddChild;
        // 提示条和塔面板各用各的令牌：共用一个的话，飘字会把正在建的塔面板判成过期
        const token = ++toastToken;
        void ui
            .createFromJson(buildToastSpec(text))
            .then((built) => {
                if (token !== toastToken) return; // 期间又飘了一条，这条作废
                destroyUi(toastNode);
                const node = built.Toast as unknown as UiObject;
                placeUi(node, (options.width - 260) / 2, 84);
                // 提示条必须压住塔面板：拖集结点被拒时，提示就出现在面板旁边，被盖住就等于没提示
                (node as unknown as { sortingOrder: number }).sortingOrder = 100;
                layer.addChild(node);
                toastNode = node;
                toastMs = 1800;
            })
            .catch((error: unknown) => ctx.log.warn(`提示条创建失败：${(error as Error).message}`));
    };

    /**
     * 结算面板：通关给三星 + 存档，失败给重玩。
     *
     * 面板只发动作（`TOWER_DEFENSE_ACTION`）：模板不知道 URL 长什么样，
     * 「重玩」= 宿主 reload，「下一关」= 宿主改 `?level=N+1`。
     */
    const showResult = (ctx: SetupCtx, won: boolean): void => {
        if (!battle || !level) return;
        const ui = ctx.caps.ui;
        const stars = won ? evaluateStars(battle.lives, battle.maxLives) : 0;
        const previous = readRecord(ctx.caps.storage, level.id);
        const record: LevelRecord = { stars, lives: battle.lives, maxLives: battle.maxLives };
        const newRecord = won ? saveRecord(ctx.caps.storage, level.id, record) : false;
        // 「历史最佳」显示**这局之前**的成绩，否则会和新纪录徽标重复吹一遍
        const best = previous;
        if (won) playSfx(ctx, 'win', { gapMs: 0 });
        else playSfx(ctx, 'lose', { gapMs: 0 });

        const state: ResultPanelState = {
            won,
            levelId: level.id,
            stars,
            bestStars: best?.stars ?? null,
            lives: battle.lives,
            maxLives: battle.maxLives,
            hasNext: won,
            newRecord,
        };
        if (!ui?.createFromJson) {
            showNotice(ctx, won ? `通关！${stars} 星（剩余生命 ${battle.lives}）` : '失败：生命耗尽');
            return;
        }
        const spec = buildResultPanelSpec(state);
        void ui
            .createFromJson(spec)
            .then((built) => {
                destroyUi(resultNode);
                const node = built.Result as unknown as UiObject;
                placeUi(node, (options.width - RESULT_WIDTH) / 2, Math.max(60, (options.height - 57 - RESULT_HEIGHT) / 2));
                (ui.layer('popup').native as UiAddChild).addChild(node);
                resultNode = node;
                const act = (action: TowerDefenseAction): void => {
                    playSfx(ctx, 'click', { gapMs: 0 });
                    ctx.engine.events.emit(TOWER_DEFENSE_ACTION, { action, levelId: level!.id });
                };
                node.getChild?.('replay')?.addClickListener?.(() => act('replay'));
                node.getChild?.('next')?.addClickListener?.(() => act('next-level'));
                node.getChild?.('close')?.addClickListener?.(() => {
                    destroyUi(resultNode);
                    resultNode = null;
                });
                if (won) playSfx(ctx, 'star', { gapMs: 0 });
            })
            .catch((error: unknown) => ctx.log.warn(`结算面板创建失败：${(error as Error).message}`));
    };

    /**
     * 选中一座塔 → 底栏那条**纯信息**横牌（原作 `MenuBottomTowerInfo`：图标 + 名字 +
     * 伤害 / 攻速 / 射程，一个按钮都没有）。升级/出售在塔身上的环状菜单里。
     */
    const syncPanel = (ctx: SetupCtx): void => {
        const ui = ctx.caps.ui;
        const slotId = selectedSlot;
        const tower = slotId && battle ? battle.towerAt(slotId) : null;
        if (!battle || !slotId || !tower) {
            destroyUi(panelNode);
            panelNode = null;
            panelRect = null;
            panelSlot = null;
            return;
        }
        if (!ui?.createFromJson) {
            // 没装 UI 模块：不假装有面板，靠 U / R 快捷键
            if (panelSlot !== slotId) ctx.log.warn('塔面板需要 ui 能力（createFairyGuiModule），当前宿主没装');
            panelSlot = slotId;
            return;
        }
        const label = FAMILY_LABELS[tower.family] ?? tower.family;
        const cells = (() => {
            // 兵营不打弹道：三格换成「士兵伤害 / 复活时间 / 索敌范围」，
            // 和牌上的伤害 / 沙漏 / 靶心三个图标对得上
            const barracks = tower.family === 'soldiers' ? battle.barracksAt(slotId) : null;
            if (barracks) {
                const stat = barracks.soldierStat;
                return {
                    damage: `${Math.round(stat.minDamage)}-${Math.round(stat.maxDamage)}`,
                    rate: `${(stat.respawnMs / 1000).toFixed(1)}s`,
                    range: `${Math.round(stat.range)}`,
                };
            }
            return towerStatCells({
                minDamage: tower.spec.minDamage,
                maxDamage: tower.spec.maxDamage,
                reloadMs: tower.spec.reloadMs,
                range: tower.spec.range,
            });
        })();
        const spec = buildTowerPanelSpec({
            name: `${label} Lv.${tower.level}`,
            ...cells,
            uiBase,
        });

        const token = ++panelToken;
        const previous = panelNode;
        void ui
            .createFromJson(spec)
            .then((built) => {
                if (token !== panelToken) return;
                destroyUi(previous);
                const node = built.Panel as unknown as UiObject;
                // 信息条固定贴在底栏上，不再做「避开塔/旗子」的摆放：它本来就压不到地图中间
                placeUi(node, 0, 0);
                panelRect = { ...PANEL_RECT };
                (ui.layer('popup').native as UiAddChild).addChild(node);
                panelNode = node;
                panelSlot = slotId;
            })
            .catch((error: unknown) => ctx.log.warn(`塔面板创建失败：${(error as Error).message}`));
    };

    /**
     * 选中一座塔 → 塔身上那圈铁环菜单（原作 `TowerMenu`）：升级在上、出售在下，兵营多一个集结点。
     *
     * 圆钮长什么样、能不能点，全照原作 `TowerMenuItem` 的四种态：
     * - 能升：`lv_up` 图标 + 价格牌；
     * - 钱不够：同图标压暗，但**还能点**（点了飘「金币不够」，比直接禁用更好懂）；
     * - 本关没解锁这一级：换成 `locked` 帧的锁图标、藏价格、**不可点**；
     * - 已满级：`lv_up` 图标照旧、藏价格、不可点（原作 `§null §`：只清价格和点击）。
     */
    const syncQuickMenu = (ctx: SetupCtx): void => {
        const ui = ctx.caps.ui;
        const slotId = selectedSlot;
        const tower = slotId && battle ? battle.towerAt(slotId) : null;
        const close = (): void => {
            // 先摘发光再销毁节点：光晕层是插在图标旁边的兄弟节点，节点没了就没法摘了
            clearQuickGlow();
            destroyUi(quickMenu?.node ?? null);
            quickMenu = null;
            quickHover = null;
            quickKey = '';
        };
        // 集结点模式：原作点 rally 会把整个环收起来（`execAction` 里 `action=="rally"` 也走 hide），
        // 让玩家专心在地图上放旗子 —— 这里同样先把菜单收掉
        if (!battle || !tower || !ui?.createFromJson || rallyPlacing) {
            close();
            return;
        }
        const familyLevels = battle.balance.towers[tower.family]?.levels ?? [];
        const next = familyLevels[tower.level];
        const refund = Math.floor(tower.invested * battle.balance.globals.sellPercent);
        const upgrade: QuickMenuButton | null = (() => {
            // 塔族的顶级（原作 `§_-7R§`）：图标还在，价格和点击都没了
            if (tower.level >= familyLevels.length) {
                return { icon: 'upgrade', price: '', tone: 'max', label: '已满级' };
            }
            // 本关只解锁到 `maxTowerLevel`（原作 `isTowerLocked`）：给锁，不给价格
            if (tower.level >= tower.maxLevel || !next) {
                return { icon: 'locked', price: '', tone: 'locked', label: '本关未解锁升级' };
            }
            return {
                icon: 'upgrade',
                price: `${next.cost}`,
                tone: battle.cash >= next.cost ? 'ready' : 'poor',
                label: '升级',
            };
        })();
        const state: QuickMenuState = {
            x: tower.x,
            y: tower.y,
            upgrade,
            sell: { icon: 'sell', price: `+${refund}`, tone: 'ready', label: '出售' },
            // 集结点只有兵营有（原作 `TowerSoldier` 的 `rally`，环上 (40,40)）
            rally:
                tower.family === 'soldiers'
                    ? { icon: 'rally', price: '', tone: 'ready', label: '集结点' }
                    : null,
            uiBase,
        };
        const token = ++quickToken;
        const spec = buildQuickMenuSpec(state);
        // 每约 1 秒会为「金币变了要把灰色变亮」重算一次；状态没变就别重建节点 ——
        // 重建会把悬停光晕一起重建掉，屏幕上还会闪一下
        const key = JSON.stringify(state);
        if (quickMenu && quickKey === key) return;
        quickKey = key;
        const previous = quickMenu?.node ?? null;
        void ui
            .createFromJson(spec)
            .then((built) => {
                if (token !== quickToken) return;
                clearQuickGlow();
                destroyUi(previous);
                const node = built.QuickMenu as unknown as UiObject;
                const pos = quickMenuPos(state);
                placeUi(node, pos.x, pos.y);
                (ui.layer('hud').native as UiAddChild).addChild(node);
                quickMenu = { node, state };
                // 重建后悬停还是那个钮：光晕得重新挂上（旧节点上的光晕已经跟着销毁了）
                applyQuickGlow(quickHover, ctx);
            })
            .catch((error: unknown) => ctx.log.warn(`塔快捷菜单创建失败：${(error as Error).message}`));
    };

    /**
     * 环菜单的悬停高亮 —— 原作 `TowerMenuItem.rollOverEvents` → `addGlow()`，
     * 给**那一个钮的图标**套 `GlowFilter(0xFFFFC4, 0.7, 6, 6, 6, HIGH)`。
     *
     * 这里直接用引擎的 `render.factory.glow`（M6 给 hover 加的那个能力，做的就是这套
     * ColorMatrix 剪影 + BlurFilter），所以：
     * - 形状跟着图标自己走（六边形钮、方形出售钮、小旗钮各有一圈合适的光）；
     * - 参数和原作对齐，不是另调一套观感。
     *
     * 不可点的钮（`locked` / `max`）**不发光**：原作只在可点时才 `addGlow()`。
     */
    function clearQuickGlow(): void {
        quickGlowClear?.();
        quickGlowClear = null;
        quickGlowView = null;
    }
    /** 真正去挂/摘光晕（重建菜单后也要能按当前悬停重新挂一次） */
    function applyQuickGlow(next: QuickMenuAction | null, ctx: SetupCtx): void {
        clearQuickGlow();
        const node = quickMenu?.node;
        if (!next || !node) return;
        // GLoader 的 `content` 是它真正的精灵（贴图/尺寸都在上面），发光得套在它身上
        const icon = node.getChild?.(next)?.getChild?.('icon') as { content?: unknown } | null | undefined;
        const view = icon?.content ?? null;
        const glow = ctx.caps.render?.factory.glow;
        if (!view || !glow) return;
        quickGlowView = view;
        quickGlowClear = () => glow(view, null);
        glow(view, { color: 0xffffc4, alpha: 0.7, blur: 6, strength: 6 });
    }
    function syncQuickHover(action: QuickMenuAction | null, ctx: SetupCtx): void {
        const button = action && quickMenu ? quickMenu.state[action] ?? null : null;
        const next = button && button.tone !== 'locked' && button.tone !== 'max' ? action : null;
        if (quickHover === next) return;
        quickHover = next;
        applyQuickGlow(next, ctx);
    }

    /** 环菜单上某个钮被点了（升级 / 出售 / 集结点） */
    const pressQuickMenu = (action: QuickMenuAction, ctx: SetupCtx): void => {
        if (!quickMenu || !battle || !selectedSlot) return;
        if (action === 'sell') {
            doSell(ctx);
            return;
        }
        if (action === 'upgrade') {
            const button = quickMenu.state.upgrade;
            const tone = button?.tone ?? 'max';
            if (tone === 'locked') {
                showToast(ctx, '这一级本关还没解锁');
                return;
            }
            if (tone === 'max') {
                showToast(ctx, '已经满级了');
                return;
            }
            // 钱不够也让它走一遍 doUpgrade：失败原因由 Battle 给（「金币不够」），比这里另写一份准
            doUpgrade(ctx);
            return;
        }
        // rally：原作点完就把环收起来，旗子变成可拖的 —— 这里进「放集结点」模式
        rallyPlacing = true;
        playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
        showNotice(ctx, '点地面放旗子，或直接拖动旗子');
        syncTowerUi(ctx);
        syncRallyMarker(ctx);
        drawOverlays();
    };

    /** 选中的塔有两块 UI 要同步：底栏信息条 + 塔身上的环菜单 */
    const syncTowerUi = (ctx: SetupCtx): void => {
        syncPanel(ctx);
        syncQuickMenu(ctx);
    };

    /** 当前局面 → 开波按钮该显示哪种状态 */
    const waveModeOf = (snap: BattleSnapshot): WaveMode => {
        if (snap.status === 'won' || snap.status === 'lost') return 'clearing';
        if (snap.waitingForStart) return 'start';
        if (snap.countdownMs !== null) return 'countdown';
        // 还有波没开（含正在出的波）→ 可以提前叫；否则只剩清场
        return snap.wavesLeft > 0 ? 'early' : 'clearing';
    };

    /** 本关有没有这个技能（数值表里配了才有） */
    const powerAvailable = (id: string): boolean => {
        if (!battle) return false;
        return id === 'fireball' ? battle.fireball !== null : battle.reinforcements !== null;
    };

    /** 技能冷却剩余毫秒（0 = 可用） */
    const powerReadyMs = (id: string): number => {
        if (!battle) return 0;
        return id === 'fireball' ? (battle.fireball?.coolDownLeftMs ?? 0) : (battle.reinforcements?.coolDownLeftMs ?? 0);
    };

    /** HUD 状态：生命 / 金币 / 波次 / 倍速，全部来自规则层快照 */
    const hudStateOf = (): ReturnType<typeof buildHudState> | null => {
        if (!battle) return null;
        const snap = battle.snapshot();
        return buildHudState({
            width: options.width,
            uiBase,
            lives: snap.lives,
            cash: snap.cash,
            waveIndex: snap.wave,
            waveTotal: snap.waves,
            speed: timeScale,
            paused,
        });
    };

    /** 底栏输入：技能位 + 开波局面（原作把这两样都放在底部） */
    const bottomInputOf = (): BottomInput | null => {
        if (!battle) return null;
        const snap = battle.snapshot();
        const powers: BottomPowerInput[] = [];
        for (const meta of POWER_META) {
            if (!powerAvailable(meta.id)) continue;
            const cooldownMs = powerReadyMs(meta.id);
            const targeting = powerTargeting && powerId === meta.id && snap.status === 'running';
            const mode: PowerMode = targeting ? 'targeting' : cooldownMs > 0 ? 'cooling' : 'ready';
            powers.push({ id: meta.id, label: meta.label, icon: `${meta.art}/0001.png`, mode, cooldownMs });
        }
        return {
            width: options.width,
            height: options.height,
            uiBase,
            powers,
            waveMode: waveModeOf(snap) as WaveMode,
            countdownMs: snap.countdownMs,
            earlyBonus: config?.rules.earlyWaveBonus ?? 0,
        };
    };

    /**
     * HUD + 底栏：各建一次，之后原地刷新文案。
     *
     * 不重建是因为倒计时每秒都在变，重建会掉点击监听、也会闪。
     * 层序：底栏在 `hud` 层（贴底），HUD 也在 `hud` 层（贴顶），互不重叠。
     */
    const syncUi = (ctx: SetupCtx): void => {
        const hud = hudStateOf();
        const bottomInput = bottomInputOf();
        if (!hud || !bottomInput) return;
        const bottom = buildBottomState(bottomInput);
        const ui = ctx.caps.ui;

        if (hudNode) applyHudState(hudNode, hud);
        else if (ui?.createFromJson) {
            void ui
                .createFromJson(buildHudSpec(hud, uiBase))
                .then((built) => {
                    const node = built.Hud as unknown as UiObject;
                    placeUi(node, 0, 0);
                    (ui.layer('hud').native as UiAddChild).addChild(node);
                    hudNode = node as unknown as HudNode;
                    node.getChild?.('btn-pause')?.addClickListener?.(() => togglePause(ctx));
                    node.getChild?.('btn-speed')?.addClickListener?.(() => toggleSpeed(ctx));
                    node.getChild?.('btn-gear')?.addClickListener?.(() => toggleMute(ctx));
                    node.getChild?.('btn-book')?.addClickListener?.(() => showNotice(ctx, '百科还没做'));
                    applyHudState(hudNode, hud);
                })
                .catch((error: unknown) => ctx.log.warn(`HUD 创建失败：${(error as Error).message}`));
        }

        if (bottomNode) applyBottomState(bottomNode, bottom);
        else if (ui?.createFromJson) {
            void ui
                .createFromJson(buildBottomSpec(bottom, bottomInput))
                .then((built) => {
                    const node = built.BottomBar as unknown as UiObject;
                    placeUi(node, 0, 0);
                    (ui.layer('hud').native as UiAddChild).addChild(node);
                    bottomNode = node as unknown as BottomNode;
                    node.getChild?.('wave')?.addClickListener?.(() => pressWave(ctx));
                    for (const meta of POWER_META) {
                        node.getChild?.(`power-${meta.id}`)?.addClickListener?.(() => pressPower(meta.id, ctx));
                    }
                    applyBottomState(bottomNode, bottom);
                })
                .catch((error: unknown) => ctx.log.warn(`底栏创建失败：${(error as Error).message}`));
        }
    };

    /** 键盘 1~4：仍然保留，按了就「下一次点空塔位直接用这个塔系」，和原作的快捷键一致 */
    const chooseFamily = (family: string, ctx: SetupCtx): void => {
        if (selected === family) return;
        selected = family;
        refreshGhost(ctx);
        syncUi(ctx);
        emitHud(ctx);
    };

    /** 开波按钮（右下骷髅牌）：还没开打就开第一波；打得正欢就提前叫（有奖励）；读秒中就直接开 */
    const pressWave = (ctx: SetupCtx): void => {
        if (!battle) return;
        const result = battle.callWave();
        if (!result.ok) {
            showNotice(ctx, '现在没有可开的波次');
            return;
        }
        playSfx(ctx, result.mode === 'early' ? 'wave-early' : 'wave', { volume: 0.75, gapMs: 200 });
        if (result.mode === 'start') showNotice(ctx, '开波！');
        else if (result.mode === 'next') showNotice(ctx, '直接开下一波（没等倒计时，无奖励）');
        // early 的提示由 onEarlyBonus 回调负责，避免两条 notice 打架
        syncUi(ctx);
        emitHud(ctx);
    };

    const toggleSpeed = (ctx: SetupCtx): void => {
        timeScale = timeScale === 1 ? 2 : 1;
        playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
        showNotice(ctx, timeScale === 2 ? '2× 加速' : '恢复 1×');
        syncUi(ctx);
    };

    /** 暂停：逻辑步长乘 0，状态机不动，所以恢复后接着打（原作右上角 || ） */
    const togglePause = (ctx: SetupCtx): void => {
        paused = !paused;
        playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
        showNotice(ctx, paused ? '已暂停' : '继续');
        syncUi(ctx);
    };

    /** 静音：只关音效总线，不改玩法（原作右上角齿轮） */
    const toggleMute = (ctx: SetupCtx): void => {
        muted = !muted;
        ctx.caps.audio?.setVolume?.(muted ? 0 : (config?.audio?.volume ?? 0.6));
        playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
        showNotice(ctx, muted ? '音效已关闭' : '音效已开启');
    };

    /** 退出瞄准模式（点技能按钮再点一次、按 Esc、成功落地都走这里） */
    const stopPowerTargeting = (ctx: SetupCtx): void => {
        if (!powerTargeting) return;
        powerTargeting = false;
        powerId = null;
        powerCursor = null;
        drawOverlays();
        syncUi(ctx);
    };

    /**
     * 技能位：点一下进入「选落点」模式，再点地图落地。
     *
     * 这个两段式是原作的交互（先点技能图标、指针跟着鼠标、再点地图生效）。
     * 直接点地图就放技能会把「点塔位建塔」抢掉，玩家手感会乱。
     *
     * 两个技能共用这一段：点另一个技能位就**直接换目标**（不用先取消）。
     */
    const pressPower = (id: string, ctx: SetupCtx): void => {
        if (!battle) return;
        const meta = POWER_META.find((m) => m.id === id);
        if (!meta) return;
        if (!powerAvailable(id)) {
            showNotice(ctx, meta.missing);
            return;
        }
        if (battle.status !== 'running') {
            showNotice(ctx, meta.needWave);
            return;
        }
        if (powerTargeting && powerId === id) {
            stopPowerTargeting(ctx);
            showNotice(ctx, meta.cancel);
            return;
        }
        const cooldown = powerReadyMs(id);
        if (cooldown > 0) {
            showNotice(ctx, `${meta.label}冷却中（${Math.ceil(cooldown / 1000)}s）`);
            return;
        }
        powerTargeting = true;
        powerId = id;
        powerCursor = null;
        playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
        showNotice(ctx, meta.toast);
        emitHud(ctx);
    };

    /** 落点：成功就退出瞄准模式，失败保留瞄准（玩家还能换个位置再点） */
    const castPowerAt = (point: { x: number; y: number }, ctx: SetupCtx): void => {
        if (!battle || !powerId) return;
        const result = battle.castPower(powerId, point.x, point.y);
        if (!result.ok) {
            playSfx(ctx, 'click', { volume: 0.35, gapMs: 100 });
            showNotice(ctx, result.reason ?? '技能没放出去');
            return;
        }
        stopPowerTargeting(ctx);
        emitHud(ctx);
    };

    /** 关掉建造轮盘（建完 / 点空地 / Esc / 关面板都走这里） */
    const closeBuildMenu = (): void => {
        if (!buildMenu) return;
        destroyUi(buildMenu.node);
        buildMenu = null;
        buildHoverFamily = null;
    };

    /**
     * 点空塔位 → 冒出原作那个四方向建造轮盘。
     *
     * 这一步替掉了原来「先点底部塔卡、再点塔位」的两段式：手机上不用来回挪手指，
     * 而且和原版一致。轮盘里的价格来自 `balance.json` 一级造价，钱不够的压暗。
     */
    const openBuildMenu = (slot: SlotData, ctx: SetupCtx): void => {
        if (!battle || !level) return;
        const ui = ctx.caps.ui;
        if (!ui?.createFromJson) {
            buildAt(slot, selected, ctx);
            return;
        }
        closeBuildMenu();
        const mode = pickMode(level, 'campaign');
        const input: BuildMenuInput = {
            x: slot.x,
            y: slot.y,
            uiBase,
            unitsBase,
            items: FAMILIES.map((family) => {
                const cost = battle!.balance.towers[family]?.levels[0]?.cost ?? 0;
                return {
                    family,
                    label: FAMILY_LABELS[family] ?? family,
                    cost,
                    unlocked: (mode.unlocks[family] ?? 0) >= 1,
                    affordable: battle!.cash >= cost,
                    icon: towerArtKey(family, 1),
                };
            }),
        };
        const state: BuildMenuState = buildBuildMenuState(input);
        void ui
            .createFromJson(buildBuildMenuSpec(state, input))
            .then((built) => {
                const node = built.BuildMenu as unknown as UiObject;
                placeUi(node, slot.x - RING_SIZE.w / 2, slot.y - RING_SIZE.h / 2);
                (ui.layer('hud').native as UiAddChild).addChild(node);
                buildMenu = { node, slot: slot.id };
                for (const family of FAMILIES) {
                    node.getChild?.(`build-${family}`)?.addClickListener?.(() => {
                        closeBuildMenu();
                        buildAt(slot, family, ctx);
                    });
                }
            })
            .catch((error: unknown) => ctx.log.warn(`建造轮盘创建失败：${(error as Error).message}`));
    };

    /** 在空塔位建指定塔系；有塔则打开面板 */
    const buildAt = (slot: SlotData, family: string, ctx: SetupCtx): void => {
        if (!battle) return;
        closeBuildMenu();
        if (battle.towerAt(slot.id)) {
            // 走同一条选中路径：不然点已有塔（尤其兵营）会漏掉旗子/提示
            selectSlot(slot.id, ctx);
            return;
        }
        const result = battle.build(slot, family);
        if (!result.ok) {
            showNotice(ctx, `不能建 ${FAMILY_LABELS[family] ?? family}：${result.reason ?? '未知原因'}`);
            return;
        }
        selected = family;
        addTowerView(slot.id, family, 1, ctx);
        if (family === 'soldiers') syncSoldierViews(slot.id, 1, ctx);
        playSfx(ctx, 'build', { volume: 0.7, gapMs: 0 });
        showNotice(ctx, `${FAMILY_LABELS[family] ?? family} 建好了`);
        refreshGhost(ctx);
        emitHud(ctx);
    };

    const doUpgrade = (ctx: SetupCtx): void => {
        if (!battle || !selectedSlot) return;
        const result = battle.upgrade(selectedSlot);
        if (!result.ok) {
            showNotice(ctx, result.reason ?? '升级失败');
            syncTowerUi(ctx);
            return;
        }
        const tower = battle.towerAt(selectedSlot);
        if (tower) {
            const old = towerViews.get(selectedSlot);
            old?.destroy();
            towerViews.delete(selectedSlot);
            addTowerView(selectedSlot, tower.family, tower.level, ctx);
            if (tower.family === 'soldiers') syncSoldierViews(selectedSlot, tower.level, ctx);
        }
        playSfx(ctx, 'upgrade', { volume: 0.7, gapMs: 0 });
        showNotice(ctx, `升到 Lv.${result.level}（花 ${result.cost} 金）`);
        syncTowerUi(ctx);
        drawOverlays();
        emitHud(ctx);
    };

    const doSell = (ctx: SetupCtx): void => {
        if (!battle || !selectedSlot) return;
        const slotId = selectedSlot;
        // 士兵要在 battle.sell 之前摘掉：卖完之后 barracks 就查不到了
        destroySoldierViews(slotId);
        const result = battle.sell(slotId);
        if (!result.ok) {
            showNotice(ctx, result.reason ?? '卖不掉');
            return;
        }
        towerViews.get(slotId)?.destroy();
        towerViews.delete(slotId);
        selectedSlot = null;
        playSfx(ctx, 'sell', { volume: 0.7, gapMs: 0 });
        showNotice(ctx, `出售 +${result.refund} 金`);
        syncTowerUi(ctx);
        drawOverlays();
        syncRallyMarker(ctx);
        refreshGhost(ctx);
        emitHud(ctx);
    };

    /** 选中/取消：面板与射程圈都跟着走 */
    const selectSlot = (slotId: string | null, ctx: SetupCtx): void => {
        closeBuildMenu();
        // 重新选一次 = 退出「放集结点」模式（旗子留在原处，环菜单重新出来）
        rallyPlacing = false;
        selectedSlot = slotId;
        syncTowerUi(ctx);
        drawOverlays();
        emitHud(ctx);
        syncRallyMarker(ctx);
    };

    /**
     * 集结点旗子：只在选中兵营时出现，按住拖到别处就搬走三个士兵的站位。
     * 原作里旗子是常驻的；这里为了不遮地形，只在选中时显示。
     */
    const syncRallyMarker = (ctx: SetupCtx): void => {
        if (!battle || !selectedSlot || !overlayLayer) {
            if (rallyMarker) rallyMarker.visible = false;
            draggingRally = false;
            return;
        }
        const tower = battle.towerAt(selectedSlot);
        const barracks = tower?.family === 'soldiers' ? battle.barracksAt(selectedSlot) : null;
        if (!barracks) {
            if (rallyMarker) rallyMarker.visible = false;
            draggingRally = false;
            return;
        }
        if (!rallyMarker) {
            const g = new Graphics();
            // 旗杆 + 三角旗，脚底落在集结点上
            g.moveTo(0, 0).lineTo(0, -30).stroke({ width: 2, color: 0xfff3d0, alpha: 0.95 });
            g.moveTo(0, -30).lineTo(18, -24).lineTo(0, -18).closePath().fill({ color: 0x5fc8ff, alpha: 0.95 });
            g.circle(0, 0, 5).fill({ color: 0x5fc8ff, alpha: 0.95 });
            g.circle(0, 0, 9).stroke({ width: 2, color: 0xffffff, alpha: 0.8 });
            overlayLayer.addChild(g);
            rallyMarker = g;
        }
        rallyMarker.visible = true;
        rallyMarker.position.set(barracks.rally.x, barracks.rally.y);
    };

    /** 射程圈：选中塔画实线圈，悬停空位画虚线圈（都画在单位下面） */
    /** 建了塔的塔位不再显示「问号牌」 */
    const syncSlotMarkers = (): void => {
        if (!battle || slotMarkers.size === 0) return;
        for (const [slotId, marker] of slotMarkers) marker.visible = battle.towerAt(slotId) === null;
    };

    const drawOverlays = (): void => {
        syncSlotMarkers();
        for (const fn of afterDraw) fn();
        if (!overlay || !battle) return;
        overlay.clear();
        const ratio = battle.balance.globals.rangeRatio;
        // 数据里的 `range` 是**直径**（原作 `Ellipse(x - range/2, ..., range, range*ratio)`），
        // Pixi 的 ellipse(x, y, halfWidth, halfHeight) 要半轴——这里统一折半，别再各画各的
        const ellipse = (x: number, y: number, range: number, color: number, alpha: number): void => {
            overlay!.ellipse(x, y - 10, range / 2, (range * ratio) / 2).stroke({ width: 2, color, alpha });
        };
        if (selectedSlot) {
            const tower = battle.towerAt(selectedSlot);
            // 兵营不画「塔的射程」：它自己不开火，画的是集结点范围和士兵的索敌圈
            if (tower && tower.family !== 'soldiers') ellipse(tower.x, tower.y, tower.range, 0x7dffb0, 0.85);
            if (tower?.family === 'soldiers') {
                const barracks = battle.barracksAt(selectedSlot);
                const spec = battle.balance.towers.soldiers?.levels[tower.level - 1];
                if (barracks) {
                    // 塔位 → 集结点 的连线，旗子在那头
                    overlay!.moveTo(tower.x, tower.y)
                        .lineTo(barracks.rally.x, barracks.rally.y)
                        .stroke({ width: 1, color: 0x66d0ff, alpha: 0.5 });
                    // 集结点能放多远（原作 `rangeRally`，椭圆直径）
                    const rangeRally = spec?.rangeRally ?? 230;
                    overlay!.ellipse(tower.x, tower.y - 10, rangeRally / 2, (rangeRally * ratio) / 2)
                        .stroke({ width: 1, color: 0x66d0ff, alpha: 0.45 });
                    // 士兵实际的索敌圈：以集结点为圆心的小椭圆（range 是直径）
                    const range = spec?.range ?? 100;
                    overlay!.ellipse(barracks.rally.x, barracks.rally.y + 10, range / 2, (range * ratio) / 2)
                        .stroke({ width: 2, color: 0xffd24a, alpha: 0.6 });
                }
            }
        }
        // hover 只发光、不预告射程（射程圈是选中塔之后才有的东西），发光见 syncHoverGlow
        // 例外：建造轮盘里悬停某个塔系 → 那座幽灵塔要带射程（原作 checkMenuRollOverAction）
        if (ghost && ghostFamily && ghostSlot) {
            const first = battle.balance.towers[ghostFamily]?.levels[0];
            const at = level?.slots.find((s) => s.id === ghostSlot);
            if (first && at) ellipse(at.x, at.y, first.range, 0xfff9c4, 0.55);
        }
        // 技能的瞄准圈：中心跟着指针
        if (powerTargeting && powerCursor) {
            if (powerId === 'fireball') {
                // 落石没有落点限制，圈画的是「爆炸范围」（原作 range 是直径），永远绿
                const spec = battle.balance.powers.fireball;
                const range = spec?.range ?? 100;
                const ratio = battle.balance.globals.rangeRatio;
                overlay!.ellipse(powerCursor.x, powerCursor.y, range / 2, (range * ratio) / 2)
                    .stroke({ width: 2, color: 0xffa457, alpha: 0.95 });
                overlay!.moveTo(powerCursor.x - 8, powerCursor.y).lineTo(powerCursor.x + 8, powerCursor.y)
                    .moveTo(powerCursor.x, powerCursor.y - 8).lineTo(powerCursor.x, powerCursor.y + 8)
                    .stroke({ width: 1, color: 0xffa457, alpha: 0.8 });
            } else {
                // 召唤援军：半径 = 允许落兵的路边距离（原作 30px），路边绿、草地红
                const castRange = battle.balance.powers.reinforcements?.castRange ?? 30;
                const nearPath = battle.canCastReinforcementAt(powerCursor.x, powerCursor.y);
                const color = nearPath ? 0x8effc0 : 0xff8a8a;
                overlay!.ellipse(powerCursor.x, powerCursor.y, castRange, castRange).stroke({ width: 2, color, alpha: 0.9 });
                overlay!.moveTo(powerCursor.x - 10, powerCursor.y).lineTo(powerCursor.x + 10, powerCursor.y)
                    .moveTo(powerCursor.x, powerCursor.y - 10).lineTo(powerCursor.x, powerCursor.y + 10)
                    .stroke({ width: 1, color, alpha: 0.8 });
            }
        }
    };

    /**
     * 悬停发光：原作的 `TowerHolder.addGlow()` / `Tower.addGlow()`，都是
     * `GlowFilter(0xFFF9C4, 0.9 / 0.7, 4 / 6, 4 / 6, 8 / 6)`——暖白、贴着一圈光。
     *
     * 三处和原作对齐的细节：
     * 1. 亮的是**整个建筑图标**（空塔位亮问号牌，有塔亮塔本体），不是塔位脚下那点地；
     * 2. 正在面板里的那座塔不发光（原作 `if (quickMenu.cTower == this) return`）；
     * 3. 移开就取消，同一时刻只亮一个。
     */
    const syncHoverGlow = (ctx: SetupCtx): void => {
        const factory = ctx.caps.render?.factory;
        if (!factory?.glow) return;
        let target: unknown = null;
        // 建造轮盘开着时只亮那座幽灵塔（选哪个建哪个），别再去点亮周围别的塔位 ——
        // 圆钮本身就压在邻近塔位的包围盒上，会莫名亮起旁边一块地问号牌
        if (buildMenu) {
            target = ghost ?? null;
            if (target === glowView) return;
            if (glowView) factory.glow(glowView, null);
            glowView = target;
            if (glowView) {
                factory.glow(glowView, { color: 0xfff9c4, alpha: 0.9, blur: 4, strength: 8 });
            }
            return;
        }
        if (hoverSlot && hoverSlot !== selectedSlot) {
            const tower = battle?.towerAt(hoverSlot) ?? null;
            if (tower) {
                target = towerViews.get(hoverSlot)?.view ?? null;
            } else if (ghost && ghostSlot === hoverSlot) {
                // 正在预览建造：亮的是那座半透明的「幽灵塔」，也就是玩家眼里的建筑图标
                target = ghost;
            } else {
                const marker = slotMarkers.get(hoverSlot);
                target = marker && marker.visible ? marker : null;
            }
        }
        if (target === glowView) return;
        if (glowView) factory.glow(glowView, null);
        glowView = target;
        if (glowView) {
            factory.glow(glowView, {
                // 原版 `GlowFilter(0xFFF9C4, 0.9, 4, 4, 8)`：暖白、模糊 4、强度 8
                color: 0xfff9c4,
                alpha: 0.9,
                blur: 4,
                strength: 8,
            });
        }
    };

    /**
     * 悬停幽灵塔：半透明预览，鼠标移开就删。
     *
     * 触发条件只有一个 —— 建造轮盘开着、指针悬在某个圆钮上（`buildHoverFamily`）。
     * 把鼠标扫过空地**不建**幽灵塔：空地自己会发光，再叠一座半透明的塔反而看不出点没点中，
     * 原作也是这个分工（`TowerHolder.addGlow()` 负责空地的悬停反馈）。
     */
    const refreshGhost = (ctx: SetupCtx): void => {
        const render = ctx.caps.render;
        const slotId = buildMenu?.slot ?? null;
        const family = buildHoverFamily;
        const slot = slotId && level ? level.slots.find((s) => s.id === slotId) : null;
        const usable = Boolean(slot && family && battle && !battle.towerAt(slot.id) && unitLayer && render);
        if (!usable || !slot || !family) {
            ghost?.destroy();
            ghost = null;
            ghostSlot = null;
            ghostFamily = '';
            drawOverlays();
            return;
        }
        if (ghost && ghostSlot === slot.id && ghostFamily === family) {
            drawOverlays();
            return;
        }
        ghost?.destroy();
        ghost = null;
        const key = towerArtKey(family, 1);
        const view = new UnitSprite({
            factory: render!.factory,
            baseUrl: unitsBase,
            art: art[key],
            fallbackColor: 0xffd24a,
            anchor: { x: 0.5, y: 0.85 },
        });
        view.setPosition(slot.x, slot.y);
        view.setAlpha(0.45);
        const idle = art[key]?.labels.find((l) => l.name === 'idle')?.name;
        view.play(idle ?? 'all');
        unitLayer!.addChild(view.view as unknown as Container);
        ghost = view;
        ghostSlot = slot.id;
        ghostFamily = family;
        drawOverlays();
    };

    const addTowerView = (slotId: string, family: string, towerLevel: number, ctx: SetupCtx): void => {
        const slot = level?.slots.find((s) => s.id === slotId);
        const render = ctx.caps.render;
        if (!slot || !unitLayer || !render) return;
        const factory = render.factory;
        const key = towerArtKey(family, towerLevel);
        const view = new UnitSprite({
            factory,
            baseUrl: unitsBase,
            art: art[key] ?? art[towerArtKey(family, 1)],
            fallbackColor: 0x9ad0ff,
            anchor: { x: 0.5, y: 0.85 },
        });
        view.setPosition(slot.x, slot.y);
        // 塔的待机帧：原作 1 级塔只有 idle 一帧（弓手）或 idle + shoot（法师/工程/兵营）
        const idle = art[key]?.labels.find((l) => l.name === 'idle')?.name;
        view.play(idle ?? 'all');
        unitLayer.addChild(view.view as unknown as Container);
        towerViews.set(slotId, view);
    };

    /**
     * 兵营的 3 个士兵：一个兵营建一次，升级时把美术换成 `soldier-2/3`。
     *
     * 士兵是**独立单位**（会跑、会打、会死），所以不复用 `towerViews`——
     * 塔的位置是固定的塔位，士兵的位置每帧都在变。
     */
    const syncSoldierViews = (slotId: string, level: number, ctx: SetupCtx): void => {
        const barracks = battle?.barracksAt(slotId);
        const render = ctx.caps.render;
        if (!barracks || !unitLayer || !render) return;
        const art2 = art[soldierArtKey(level)] ?? art[soldierArtKey(1)];
        for (const soldier of barracks.soldiers) {
            const existing = soldierViews.get(soldier.id);
            if (existing) {
                // 升级：换一套美术，位置状态不变
                existing.sprite.destroy();
                soldierViews.delete(soldier.id);
            }
            const view = new UnitSprite({
                factory: render.factory,
                baseUrl: unitsBase,
                art: art2,
                fallbackColor: 0x8ea7c4,
                anchor: { x: 0.5, y: 0.9 },
            });
            view.setPosition(soldier.x, soldier.y);
            view.play(soldier.state === 'dead' ? 'dead' : 'idle');
            unitLayer.addChild(view.view as unknown as Container);
            soldierViews.set(soldier.id, { sprite: view, soldier });
        }
    };

    /**
     * 召唤援军落地：每只援军一个独立的 `UnitSprite`（农民兵三选一轮着用）。
     *
     * 不复用 `syncSoldierViews` 的原因：那个函数按「兵营」整批建、按等级换美术；
     * 援军是一只只出现、到时间一只只消失，生命周期完全不同。
     */
    const spawnReinforcementView = (soldier: Soldier, ctx: SetupCtx): void => {
        const render = ctx.caps.render;
        if (!unitLayer || !render) return;
        const key = farmerArtKey(soldier.index);
        const view = new UnitSprite({
            factory: render.factory,
            baseUrl: unitsBase,
            art: art[key],
            fallbackColor: 0xc8b48a,
            anchor: { x: 0.5, y: 0.9 },
        });
        view.setPosition(soldier.x, soldier.y);
        view.play('idle');
        unitLayer.addChild(view.view as unknown as Container);
        reinforcementViews.set(soldier.id, { sprite: view, soldier });
    };

    /** 士兵状态 → 帧标签（原作标签：idle / running / fighting / dead） */
    const soldierLabel = (soldier: Soldier): string => {
        if (soldier.state === 'dead') return 'dead';
        if (soldier.state === 'moving') return 'running';
        if (soldier.state === 'fighting') return 'fighting';
        return 'idle';
    };

    const destroySoldierViews = (slotId: string): void => {
        const barracks = battle?.barracksAt(slotId);
        if (!barracks) return;
        for (const soldier of barracks.soldiers) {
            soldierViews.get(soldier.id)?.sprite.destroy();
            soldierViews.delete(soldier.id);
        }
    };

    const spawnView = (enemy: Enemy, ctx: SetupCtx): void => {
        const render = ctx.caps.render;
        if (!unitLayer || !render) return;
        const factory = render.factory;
        const dir = enemyArtOf(enemy);
        const view = new UnitSprite({
            factory,
            baseUrl: unitsBase,
            art: art[dir],
            fallbackColor: 0xff6b6b,
            anchor: { x: 0.5, y: 0.9 },
        });
        view.setPosition(enemy.x, enemy.y);
        view.play(pickWalkLabel(0, 0));
        unitLayer.addChild(view.view as unknown as Container);
        enemyViews.set(enemy.id, { sprite: view, enemy });
    };

    /**
     * 伤害飘字：`-12` / `闪避` / `+3`。
     *
     * 走 `render.factory.text`（引擎的显示工厂），不直接 new 渲染库的 Text——
     * 模板只认 `DisplayFactoryApi`，换渲染后端时这段不用改。
     */
    const spawnPopup = (ctx: SetupCtx, x: number, y: number, text: string, color: number, size = 14): void => {
        const factory = ctx.caps.render?.factory;
        if (!effectLayer || !factory?.text) return;
        // 同屏飘字太多会拖慢绘制，也看不清；超了就先扔最旧的
        if (popups.length >= 60) popups.shift()?.node.destroy();
        const node = asContainer(
            factory.text(text, {
                fontFamily: '"Microsoft YaHei", system-ui, sans-serif',
                fontSize: size,
                fontWeight: 'bold',
                fill: color,
                stroke: { color: 0x101820, width: 3 },
            }),
        );
        node.label = 'td-popup';
        (node as unknown as { anchor?: { set(x: number, y: number): void } }).anchor?.set(0.5, 1);
        const px = x + (Math.random() - 0.5) * 18;
        node.x = px;
        node.y = y;
        effectLayer.addChild(node);
        popups.push({ node, lifeMs: 640, totalMs: 640, x: px, y, rise: 28 });
    };

    const pushEffect = (shot: Shot): void => {
        if (!effectLayer) return;
        const g = new Graphics();
        g.label = 'td-shot';
        g.moveTo(shot.tower.x, shot.tower.y - 14);
        g.lineTo(shot.target.x, shot.target.y - 10);
        g.stroke({ width: 2, color: shot.kind === 'magic' ? 0x8ad6ff : 0xffe0a0, alpha: 0.9 });
        effectLayer.addChild(g);
        effects.push({
            node: g,
            lifeMs: 120,
            totalMs: 120,
            kind: shot.kind === 'magic' ? 'magic' : 'arrow',
            sx: shot.tower.x,
            sy: shot.tower.y - 14,
            tx: shot.target.x,
            ty: shot.target.y - 10,
        });
    };

    return {
        id: 'tower-defense',
        requires: ['render'],
        async setup(ctx) {
            const cfg = ctx.config.get<TowerDefenseConfig>();
            config = cfg;
            if (cfg.design.width !== options.width || cfg.design.height !== options.height) {
                ctx.log.warn(
                    `tower-defense：配置里的设计分辨率 ${cfg.design.width}×${cfg.design.height} 与宿主 ${options.width}×${options.height} 不一致，按宿主为准`,
                );
            }

            const [levelRes, balanceRes, manifestRes, labelsRes] = await Promise.all([
                fetch(cfg.level.url),
                cfg.balance ? fetch(cfg.balance.url) : Promise.resolve(null),
                fetch('art/manifest.json').catch(() => null),
                fetch('art/labels.json'),
            ]);
            if (!levelRes.ok) throw new Error(`关卡文档加载失败：${cfg.level.url} → ${levelRes.status}`);
            level = pickLevel(parseLevelDocument(await levelRes.json()), levelId);
            if (!balanceRes || !balanceRes.ok) throw new Error('数值表加载失败：balance.url 没配或文件不存在');
            const balance: Balance = parseBalance(await balanceRes.json());

            unitsBase = cfg.art?.units ?? 'art/units/';
            uiBase = cfg.art?.ui ?? 'art/ui/';
            // 美术清单与帧标签都在 art/ 下；缺了只是没动画，不阻塞玩法
            const manifestArt = manifestRes && manifestRes.ok ? ((await manifestRes.json()) as { units?: ArtManifest; decor?: Record<string, UnitArt> }) : { units: {} };
            const labels = labelsRes.ok ? ((await labelsRes.json()) as Record<string, { labels: UnitArt['labels'] }>) : {};
            art = resolveUnitArt(manifestArt.units ?? {}, labels);
            // 装饰物没有 labels.json（帧标签写死在导出脚本里），但**目录名要补上**：
            // manifest 的键就是目录名，`UnitArt.dir` 缺了会拼成 art/deco/undefined/0001.png
            decorArt = Object.fromEntries(
                Object.entries(manifestArt.decor ?? {}).map(([name, entry]) => [name, { ...entry, dir: name }]),
            );

            battle = new Battle({
                level,
                mode: 'campaign',
                balance,
                onShot: (shot) => {
                    pushEffect(shot);
                    const key = towerArtKey(shot.tower.family, shot.tower.level);
                    const view = towerViews.get(shot.tower.slot.id);
                    if (view && art[key]?.labels.some((l) => l.name === 'shoot')) {
                        view.play('shoot', { loop: false, restart: true });
                    }
                    // 三个塔系三种音色：弓"嗖"、法"嗡"、工程"嗒"
                    const family = shot.tower.family;
                    const sfxName =
                        family === 'mages' ? 'shoot-magic' : family === 'engineers' ? 'shoot-engineer' : 'shoot-arrow';
                    playSfx(ctx, sfxName, { volume: 0.55, gapMs: 80 });
                    ctx.engine.events.emit(TOWER_DEFENSE_SHOT, shot);
                },
                onEnemySpawn: (enemy) => {
                    spawnView(enemy, ctx);
                },
                onDamage: (event) => {
                    // 受击闪白：物理白、魔法淡蓝；精灵层的 tint 比"多一套受击帧"便宜太多
                    enemyViews.get(event.enemy.id)?.sprite.flash(event.kind === 'magic' ? 0xbfe9ff : 0xffffff, 90);
                    if (!event.dodged) playSfx(ctx, 'hit', { volume: 0.4, gapMs: 90 });
                    if (event.dodged) {
                        spawnPopup(ctx, event.x, event.y - 20, '闪避', 0xc9d4e0, 13);
                        return;
                    }
                    // 物理米黄、魔法淡蓝；打死的那一下字号大一点，手感上「这一下是补刀」
                    const color = event.kind === 'magic' ? 0x9fe6ff : 0xfff1c1;
                    // 伤害是区间随机出来的浮点数，飘字取整（否则会显示 -4.532490936677592）
                    spawnPopup(ctx, event.x, event.y - 20, `-${Math.round(event.applied)}`, color, event.died ? 17 : 14);
                },
                onEnemyKilled: (enemy, gold) => {
                    spawnPopup(ctx, enemy.x, enemy.y - 36, `+${gold}`, 0xffd24a, 13);
                    playSfx(ctx, 'kill', { volume: 0.5, gapMs: 70 });
                    ctx.engine.events.emit(TOWER_DEFENSE_KILL, { enemy: enemy.id, gold });
                },
                onLeak: (enemy, lives) => {
                    playSfx(ctx, 'leak', { volume: 0.7, gapMs: 300 });
                    ctx.engine.events.emit(TOWER_DEFENSE_LEAK, { enemy: enemy.id, lives });
                },
                onSoldierHit: (soldier, enemy, applied, died) => {
                    // 士兵的伤害数字比塔小一号：三把兵器同时在砍，字号一样会糊成一片
                    spawnPopup(ctx, enemy.x, enemy.y - 16, `-${Math.round(applied)}`, 0xffe2a8, 11);
                    if (died) {
                        spawnPopup(ctx, enemy.x, enemy.y - 30, '击杀', 0x8effc0, 12);
                        playSfx(ctx, 'kill', { volume: 0.4, gapMs: 90 });
                    }
                },
                onSoldierHurt: (soldier, _enemy, applied) => {
                    soldierViews.get(soldier.id)?.sprite.flash(0xff9d9d, 90);
                    spawnPopup(ctx, soldier.x, soldier.y - 34, `-${Math.round(applied)}`, 0xff9a8a, 11);
                },
                onSoldierDeath: (soldier) => {
                    spawnPopup(ctx, soldier.x, soldier.y - 34, '阵亡', 0xff7b7b, 12);
                    playSfx(ctx, 'hit', { volume: 0.5, gapMs: 120 });
                },
                onSoldierRespawn: () => {
                    playSfx(ctx, 'click', { volume: 0.35, gapMs: 120 });
                },
                onStatus: (status: BattleStatus) => {
                    if (status === 'won' || status === 'lost') {
                        ctx.engine.events.emit(TOWER_DEFENSE_STATUS, status);
                        ctx.log.info(status === 'won' ? '通关：全部波次清空' : '失败：生命归零');
                        if (selectedSlot) {
                            selectedSlot = null;
                            syncTowerUi(ctx);
                            drawOverlays();
                        }
                        showResult(ctx, status === 'won');
                    }
                },
                onReinforcementCast: (soldiers) => {
                    for (const soldier of soldiers) spawnReinforcementView(soldier, ctx);
                    playSfx(ctx, 'reinforcement', { volume: 0.8, gapMs: 0 });
                    spawnPopup(ctx, soldiers[0]?.x ?? 0, (soldiers[0]?.y ?? 0) - 40, '援军！', 0x9fe6ff, 14);
                },
                onReinforcementRemoved: (soldier) => {
                    const view = reinforcementViews.get(soldier.id);
                    if (!view) return;
                    // 到时间消失的留一小团烟，被打死的留死亡帧（视图已播完 dead 再销毁）
                    if (soldier.expired) spawnPopup(ctx, soldier.x, soldier.y - 30, '撤', 0xa9c4d8, 12);
                    view.sprite.destroy();
                    reinforcementViews.delete(soldier.id);
                },
                onMeteorSpawn: (meteor) => {
                    if (!unitLayer || !ctx.caps.render) return;
                    const view = new UnitSprite({
                        factory: ctx.caps.render.factory,
                        baseUrl: unitsBase,
                        art: art.fireball,
                        fallbackColor: 0xff7b3a,
                        // 火球是「点在身上」的东西，锚点必须在中心（单位默认是脚底）
                        anchor: { x: 0.5, y: 0.5 },
                    });
                    view.setPosition(meteor.fromX, meteor.fromY);
                    view.play('travel');
                    view.setAlpha(0.95);
                    unitLayer.addChild(view.view as unknown as Container);
                    (view.view as unknown as Container).zIndex = 5000;
                    meteorViews.set(meteor.id, view);
                },
                onMeteorImpact: (meteor, harmed) => {
                    playSfx(ctx, 'fireball', { volume: 0.85, gapMs: 120 });
                    const view = meteorViews.get(meteor.id);
                    if (view) {
                        meteorViews.delete(meteor.id);
                        view.setPosition(meteor.toX, meteor.toY);
                        if (art.fireball?.labels.some((l) => l.name === 'hit')) view.play('hit', { loop: false, restart: true });
                        meteorFades.push({ sprite: view, lifeMs: 420 });
                    }
                    // 每只被打到的敌人各飘一次字（落石是一发多段，画面上一片数字是原作观感）
                    for (const harm of harmed) {
                        if (harm.dodged) {
                            spawnPopup(ctx, harm.enemy.x, harm.enemy.y - 20, '闪避', 0xc9d4e0, 12);
                            continue;
                        }
                        spawnPopup(
                            ctx,
                            harm.enemy.x,
                            harm.enemy.y - 20,
                            `-${Math.round(harm.applied)}`,
                            0xffb066,
                            harm.died ? 17 : 14,
                        );
                    }
                },
                earlyWaveBonus: cfg.rules.earlyWaveBonus,
                onEarlyBonus: (gold) => {
                    showNotice(ctx, `提前开波 +${gold} 金`);
                },
            });

            root = new Container();
            root.label = 'tower-defense';
            (ctx.caps.render.stage as Container).addChild(root);

            const bgUrl = cfg.art?.background?.replaceAll('{level}', String(level.id));
            if (bgUrl) {
                const factory = ctx.caps.render.factory;
                if (factory.loadTexture) {
                    try {
                        const texture = await factory.loadTexture(bgUrl);
                        const sprite = factory.sprite(texture) as Container & DisplayNode;
                        sprite.label = 'td-background';
                        root.addChild(sprite as unknown as Container);
                    } catch (error) {
                        ctx.log.warn(`地形底图加载失败：${bgUrl}（${(error as Error).message}）`);
                    }
                }
            }

            // 可点的装饰物（风车/羊）画在地形之上、塔位之下：原作 `background` 容器也在 entities 之前
            const decorRoot = layer(root, 'td-decor');
            slotLayer = layer(root, 'td-slots');
            unitLayer = layer(root, 'td-units');
            // 按 y 排序：单位互相遮挡时靠后的压住靠前的（原作就是 y 冒泡）
            asContainer(unitLayer).sortableChildren = true;
            effectLayer = layer(root, 'td-effects');
            overlayLayer = layer(root, 'td-overlay');

            if (level.decor.length > 0) {
                decor = new DecorLayer({
                    factory: ctx.caps.render.factory,
                    baseUrl: cfg.art?.decor ?? 'art/deco/',
                    art: decorArt,
                    items: level.decor,
                    onSound: (name) => playSfx(ctx, name, { volume: 0.55, gapMs: 60 }),
                    alphaHit: (view, x, y) => ctx.caps.render?.factory.hitTestAlpha?.(view.sprite.view, x, y, 24) ?? null,
                });
                decor.create((node) => decorRoot.addChild(node as Container));
            }

            // 可建塔的位置用原作那块「沙土 + 木桩 + 问号牌」（`TowerHolder`）标出来；
            // 没导到美术（或宿主没给 loadTexture）时退化成原来的小圆圈，至少还看得见能点哪
            const slotArt = `${uiBase}slot-holder/0001.png`;
            const slotTexture =
                ctx.caps.render.factory.loadTexture !== undefined
                    ? await ctx.caps.render.factory.loadTexture(slotArt).catch(() => null)
                    : null;
            for (const slot of level.slots) {
                if (slotTexture) {
                    const holder = ctx.caps.render.factory.sprite(slotTexture) as Container & DisplayNode;
                    holder.label = `td-slot-${slot.id}`;
                    // 锚点落在沙土中心：牌子往上冒，塔建好之后就压在沙土上
                    if ('anchor' in holder) (holder as unknown as { anchor: { set: (x: number, y: number) => void } }).anchor.set(0.5, SLOT_ART_ANCHOR_Y);
                    holder.position.set(slot.x, slot.y);
                    slotLayer.addChild(holder);
                    slotMarkers.set(slot.id, holder as unknown as DisplayNode & { visible: boolean });
                } else {
                    const ring = new Graphics();
                    ring.label = `td-slot-${slot.id}`;
                    ring.circle(slot.x, slot.y, 10).stroke({ width: 2, color: 0xffd24a, alpha: 0.55 });
                    slotLayer.addChild(ring);
                }
            }
            syncSlotMarkers();

            // 射程圈画在塔位圈之上、单位之下
            overlay = new Graphics();
            overlay.label = 'td-range';
            slotLayer.addChild(overlay);

            // 每次重画叠层都要重算 hover 发光：塔建好/卖掉后「亮的是谁」会变
            afterDraw.length = 0;
            afterDraw.push(() => syncHoverGlow(ctx));
            cleanupGlow = () => {
                if (glowView) ctx.caps.render?.factory.glow?.(glowView, null);
                glowView = null;
            };

            // 底部操作栏：建塔选择 / 开波 / 倍速，全都走 UI（手机没有键盘）
            syncUi(ctx);

            // 悬停幽灵塔放在单位层里，但先不建（等第一次 hover）
            ghost = null;

            if (cfg.debug.paths || cfg.debug.slots || cfg.debug.decor) {
                const debugOverlay = new Graphics();
                debugOverlay.label = 'td-debug';
                root.addChild(debugOverlay);
                if (cfg.debug.paths) {
                    level.paths.forEach((path, i) => {
                        const color = PATH_COLORS[i % PATH_COLORS.length]!;
                        debugOverlay.moveTo(path.points[0]!.x, path.points[0]!.y);
                        for (let k = 1; k < path.points.length; k += 1) {
                            debugOverlay.lineTo(path.points[k]!.x, path.points[k]!.y);
                        }
                        debugOverlay.stroke({ width: 1, color, alpha: 0.45 });
                    });
                }
                if (cfg.debug.slots) {
                    for (const slot of level.slots) {
                        debugOverlay.moveTo(slot.x, slot.y).lineTo(slot.rally.x, slot.rally.y)
                            .stroke({ width: 1, color: 0xffd24a, alpha: 0.25 });
                    }
                }
                if (cfg.debug.decor && decor) {
                    // 装饰物命中盒：美术位置对了盒子才对得上，改 level.json 坐标时先看这个
                    for (const view of decor.views) {
                        const b = decor.boxOf(view);
                        debugOverlay.rect(b.x, b.y, b.w, b.h)
                            .stroke({ width: 1, color: 0x8effff, alpha: 0.9 });
                        debugOverlay.circle(view.data.x, view.data.y, 2)
                            .fill({ color: 0xff4fd8, alpha: 0.9 });
                    }
                }
            }

            ctx.log.info(
                `第 ${level.id} 关：${level.paths.length} 条路径（首条 ${pathLength(level.paths[0]!)}px）、` +
                    `${level.slots.length} 个塔位、${balance.enemies ? Object.keys(balance.enemies).length : 0} 种敌人可用`,
            );

            // 指针：设计坐标 → 最近塔位（14px 内算点中）
            // 同时挂 pointerdown 与 mousedown：浏览器真实鼠标会两个都发（做 250ms 去重），
            // 而自动化点击有时只发 mousedown，只挂 pointerdown 会「点了没反应」。
            const canvas = (ctx.caps.render.native as { canvas?: HTMLCanvasElement }).canvas;
            if (canvas) {
                let lastClickAt = 0;
                const toDesignPoint = (event: PointerEvent | MouseEvent): { x: number; y: number } => {
                    const toDesign = ctx.caps.render?.toDesign;
                    return toDesign ? toDesign(event.clientX, event.clientY) : { x: event.offsetX, y: event.offsetY };
                };
                /**
                 * 塔位/塔的命中盒 = **整张建筑图标的包围盒**（原作是 `hitTestPoint` 打在整个 sprite 上）。
                 *
                 * 以前是「半径 16px 的圆」，问题是塔个子高（≈70×90），点塔顶没反应、点塔脚下的地却算点中。
                 * 现在：空塔位用问号牌美术的尺寸，有塔就用塔精灵实测的宽高（`UnitSprite` 换了帧也跟着变）。
                 */
                const slotHitBox = (slot: SlotData): { x: number; y: number; w: number; h: number } => {
                    const view = towerViews.get(slot.id)?.view as
                        | { width?: number; height?: number }
                        | undefined;
                    const w = view?.width ?? 0;
                    const h = view?.height ?? 0;
                    if (w > 4 && h > 4) {
                        // 塔的锚点是 (0.5, 0.85)：底边在塔位点上、绝大部分在点上方
                        return { x: slot.x - w / 2, y: slot.y - h * 0.85, w, h };
                    }
                    return {
                        x: slot.x - SLOT_ART_W / 2,
                        y: slot.y - SLOT_ART_H * SLOT_ART_ANCHOR_Y,
                        w: SLOT_ART_W,
                        h: SLOT_ART_H,
                    };
                };
                /**
                 * 像素级命中：渲染后端能读贴图的 alpha 就按像素判，读不到（没贴图/没加载/被跨域污染）
                 * 一律当命中，退回包围盒 —— 宁可多给一点命中区，也不要把能点的东西点不到。
                 */
                const pixelHit = (node: unknown, x: number, y: number): boolean => {
                    const api = ctx.caps.render?.factory.hitTestAlpha;
                    if (!api) return true;
                    // 阈值 24：美术有大量半透明描边，原作用的 128 在我们这套图上会点不到边
                    return api(node, x, y, 24) !== false;
                };
                const slotAt = (x: number, y: number, padding = 0): SlotData | null => {
                    if (!level) return null;
                    // 1) 包围盒粗筛：先按中心距排好，像素级判定按这个顺序试，命中最可能的先算
                    const candidates: { slot: SlotData; score: number }[] = [];
                    for (const slot of level.slots) {
                        const box = slotHitBox(slot);
                        const inside =
                            x >= box.x - padding &&
                            x <= box.x + box.w + padding &&
                            y >= box.y - padding &&
                            y <= box.y + box.h + padding;
                        if (!inside) continue;
                        // 多个包围盒重叠时（塔位挨得近）取「离中心最近」的那个，点哪座就是哪座
                        candidates.push({ slot, score: Math.hypot(slot.x - x, (slot.y - box.h * 0.5 - y) * 1.2) });
                    }
                    candidates.sort((a, b) => a.score - b.score);
                    const nearest = candidates[0]?.slot ?? null;
                    // 手指不需要像素级：`padding > 0` 说明是触屏，故意放宽的命中区不该被 alpha 判掉
                    if (padding > 0) return nearest;
                    // 2) 像素级细筛：问号牌/塔都是「中间实、四角空」的图，包围盒四角点上去不该算命中
                    for (const { slot } of candidates) {
                        const node =
                            (towerViews.get(slot.id)?.view as unknown) ?? slotMarkers.get(slot.id) ?? null;
                        if (node && pixelHit(node, x, y)) return slot;
                    }
                    return null;
                };
                const onClick = (event: PointerEvent | MouseEvent): void => {
                    if (!config || !level) return;
                    // 手指比鼠标粗：触屏把塔位的命中半径放大，不然 8 个塔位全是「点不中」
                    const touch = (event as PointerEvent).pointerType === 'touch';
                    const point = toDesignPoint(event);
                    // 环菜单的钮先吃点击：它们是自绘 component（没有 GButton 的点击事件），
                    // 所以这里按图标本体做圆命中 —— 价格牌是探出去的，不该抢点击
                    if (quickMenu) {
                        const action = quickMenuItemAt(quickMenu.state, point.x, point.y, touch ? 8 : 0);
                        if (action) {
                            pressQuickMenu(action, ctx);
                            lastClickAt = performance.now();
                            return;
                        }
                    }
                    // 面板/提示条/操作栏吃掉的点击不再进玩法：否则点「升级」会连带把塔位重新选中
                    const uiHit =
                        (ctx.caps.ui?.hitTest?.(point.x, point.y) ?? false) ||
                        // hitTest 只认可点的按钮/组件；面板的空白区域也算 UI，不然点它会取消选中
                        (panelRect !== null &&
                            point.x >= panelRect.x &&
                            point.x <= panelRect.x + panelRect.w &&
                            point.y >= panelRect.y &&
                            point.y <= panelRect.y + panelRect.h) ||
                        // 塔身上的环菜单：环圈住的那片都算 UI，点空了也不会顺手把塔取消选中
                        (quickMenu !== null && quickMenuOwns(quickMenu.state, point.x, point.y));
                    if (params.get('dbg') === '1' && typeof document !== 'undefined') {
                        document.title = `click ${point.x.toFixed(1)},${point.y.toFixed(1)} hit=${uiHit}`;
                    }
                    if (uiHit) return;
                    // 技能的瞄准模式：这一下点击是「选落点」，不是建塔/选塔
                    if (powerTargeting) {
                        castPowerAt(point, ctx);
                        lastClickAt = performance.now();
                        return;
                    }
                    if (rallyMarker && battle && selectedSlot) {
                        const barracks = battle.barracksAt(selectedSlot);
                        const reach = touch ? 40 : 22;
                        if (
                            barracks &&
                            rallyMarker.visible &&
                            Math.hypot(barracks.rally.x - point.x, barracks.rally.y - point.y) <= reach
                        ) {
                            draggingRally = true;
                            lastClickAt = performance.now();
                            return;
                        }
                    }
                    // 「放集结点」模式：点地面任意位置就搬旗子 —— 手指点不准拖，这条路更好用
                    if (rallyPlacing && battle && selectedSlot) {
                        // 点到塔/塔位 = 想退出这个模式：交给下面的正常逻辑去选中/建塔
                        if (slotAt(point.x, point.y, touch ? 12 : 0)) {
                            rallyPlacing = false;
                            syncTowerUi(ctx);
                        } else if (battle.setRally(selectedSlot, point)) {
                            // 原作落旗后菜单是收着的（`action=="rally"` 就 hide 了）：这里同理，
                            // 宁可让旗子留在可继续点的状态 —— 想恢复菜单就再点一下兵营
                            playSfx(ctx, 'click', { volume: 0.5, gapMs: 0 });
                            syncRallyMarker(ctx);
                            drawOverlays();
                            lastClickAt = performance.now();
                            return;
                        } else {
                            showToast(ctx, '集结点要靠近道路');
                            lastClickAt = performance.now();
                            return;
                        }
                    }
                    const now = performance.now();
                    if (now - lastClickAt < 250) return;
                    lastClickAt = now;
                    // 装饰物（风车/羊）先抢点击：原作它们就压在背景上，点到了先咩一声
                    const prop = decor?.hitTest(point.x, point.y, touch ? 10 : 2);
                    if (paramDbg) {
                        // eslint-disable-next-line no-console
                        console.log(`[td-click] ${point.x.toFixed(1)},${point.y.toFixed(1)} prop=${prop?.data.kind ?? '-'} paused=${prop?.paused ?? '-'}`);
                    }
                    if (prop) {
                        const wasSheep = prop.kind.click === 'sheep';
                        decor!.click(prop);
                        if (wasSheep && prop.dead) {
                            spawnPopup(ctx, prop.data.x, prop.data.y - 20, '羊羊杀手！', 0xffd24a, 15);
                            playSfx(ctx, 'fireball', { volume: 0.4, gapMs: 0 });
                        }
                        return;
                    }
                    const best = slotAt(point.x, point.y, touch ? 12 : 0);
                    if (best) {
                        // 有塔 → 开面板；空塔位 → 原作那圈四方向建造轮盘
                        if (battle?.towerAt(best.id)) selectSlot(best.id, ctx);
                        else openBuildMenu(best, ctx);
                    } else {
                        closeBuildMenu();
                        if (selectedSlot) selectSlot(null, ctx);
                    }
                };
                const onMove = (event: PointerEvent): void => {
                    if (!config || !level) return;
                    // 拖动集结点：鼠标和手指走同一条路（触屏这里必须放开，否则手机上拖不动）
                    if (draggingRally) {
                        if (!battle || !selectedSlot) return;
                        const point = toDesignPoint(event);
                        // 集结点只能落在路边（原作 canPlace）：拖到草地深处就不提交，旗子停在原地
                        const ok = battle.setRally(selectedSlot, point);
                        if (params.get('dbg') === '1' && typeof document !== 'undefined') {
                            const done = battle.barracksAt(selectedSlot);
                            document.title = `rally ${point.x.toFixed(1)},${point.y.toFixed(1)} ok=${ok} at=${done?.rally.x.toFixed(1)},${done?.rally.y.toFixed(1)}`;
                        }
                        if (!ok) {
                            const now = performance.now();
                            if (now - rallyHintAt > 1200) {
                                rallyHintAt = now;
                                showToast(ctx, '集结点要靠近道路');
                                playSfx(ctx, 'click', { volume: 0.5 });
                            }
                        }
                        const barracks = battle.barracksAt(selectedSlot);
                        if (barracks && rallyMarker) rallyMarker.position.set(barracks.rally.x, barracks.rally.y);
                        drawOverlays();
                        return;
                    }
                    // 触屏没有 hover：直接不画幽灵塔，选中框交给射程圈
                    if (event.pointerType === 'touch') {
                        // 但瞄准模式下手指移动/按下也要能看到落点圈，否则手机上不知道自己点了哪
                        if (powerTargeting) {
                            powerCursor = toDesignPoint(event);
                            drawOverlays();
                        }
                        return;
                    }
                    const point = toDesignPoint(event);
                    // 环菜单的悬停高亮：指针压到哪个钮，那个钮发光（原作 addGlow）
                    if (quickMenu) {
                        const action = quickMenuItemAt(quickMenu.state, point.x, point.y, 2);
                        syncQuickHover(action, ctx);
                        if (canvas) canvas.style.cursor = action ? 'pointer' : '';
                    }
                    if (powerTargeting) {
                        powerCursor = point;
                        drawOverlays();
                        return;
                    }
                    const slot = slotAt(point.x, point.y);
                    const next = slot?.id ?? null;
                    const propHit = next === null ? (decor?.hitTest(point.x, point.y, 2) ?? null) : null;
                    // 建造轮盘开着：指针悬在哪个圆钮上 → 地图上飘那座塔的半透明预览
                    const menuSlot =
                        buildMenu && level ? level.slots.find((s) => s.id === buildMenu!.slot) ?? null : null;
                    const menuFamily = menuSlot ? buildMenuHit(menuSlot, FAMILIES, point.x, point.y) : null;
                    if (next === hoverSlot && propHit === hoverDecor && menuFamily === buildHoverFamily) return;
                    const changed = next !== hoverSlot || propHit !== hoverDecor;
                    hoverSlot = next;
                    hoverDecor = propHit;
                    buildHoverFamily = menuFamily;
                    // 原作 hover 会变手型：塔位/塔/装饰物都是能点的
                    if (canvas) canvas.style.cursor = next !== null || propHit ? 'pointer' : '';
                    if (changed && (next !== null || propHit !== null)) playSfx(ctx, 'hover', { volume: 0.25, gapMs: 140 });
                    refreshGhost(ctx);
                    syncHoverGlow(ctx);
                };
                const onUp = (): void => {
                    if (!draggingRally) return;
                    draggingRally = false;                    // 松开时把旗子对齐到夹紧后的集结点
                    const barracks = battle && selectedSlot ? battle.barracksAt(selectedSlot) : null;
                    if (barracks && rallyMarker) rallyMarker.position.set(barracks.rally.x, barracks.rally.y);
                };
                canvas.addEventListener('pointerdown', onClick);
                canvas.addEventListener('mousedown', onClick);
                canvas.addEventListener('pointermove', onMove);
                canvas.addEventListener('pointerup', onUp);
                canvas.addEventListener('pointercancel', onUp);
                if (typeof window !== 'undefined') window.addEventListener('pointerup', onUp);
                detachPointer = () => {
                    canvas.removeEventListener('pointerdown', onClick);
                    canvas.removeEventListener('mousedown', onClick);
                    canvas.removeEventListener('pointermove', onMove);
                    canvas.removeEventListener('pointerup', onUp);
                    canvas.removeEventListener('pointercancel', onUp);
                    if (typeof window !== 'undefined') window.removeEventListener('pointerup', onUp);
                };
            }

            const onKeyDown = (event: KeyboardEvent): void => {
                if (!battle) return;
                const index = Number(event.key) - 1;
                if (index >= 0 && index < FAMILIES.length) {
                    chooseFamily(FAMILIES[index]!, ctx);
                    return;
                }
                switch (event.code) {
                    // 键盘只是操作栏的快捷方式：两条路走同一批函数，行为不会分叉
                    case 'Space':
                        pressWave(ctx);
                        return;
                    case 'KeyX':
                        toggleSpeed(ctx);
                        return;
                    case 'KeyU':
                        doUpgrade(ctx);
                        return;
                    case 'Delete':
                    case 'Backspace':
                        doSell(ctx);
                        return;
                    case 'Escape':
                        if (powerTargeting) stopPowerTargeting(ctx);
                        else if (selectedSlot) selectSlot(null, ctx);
                        return;
                    default:
                        return;
                }
            };
            if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown);
            const detachKey = (): void => {
                if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown);
            };

            // 复用 detachPointer 的位置：dispose 时两件事都要摘
            const detachAll = detachPointer;
            detachPointer = () => {
                detachAll?.();
                detachKey();
            };
        },
        start(ctx) {
            unsubscribe = ctx.engine.onStep((dtMs) => {
                if (!battle) return;
                // 加速：逻辑与动画用同一份缩放后的 dt，2× 时看得到敌人走快、塔打得快
                // 暂停 = 这一步逻辑走 0ms：状态机不动，恢复后从原处继续
                const step = paused ? 0 : dtMs * timeScale;
                battle.update(step);
                if (noticeMs > 0) {
                    noticeMs -= dtMs;
                    // 到点把提示从 HUD 上撤掉，否则最后一条会一直挂着
                    if (noticeMs <= 0) {
                        notice = '';
                        emitHud(ctx);
                    }
                }

                // 装饰物（风车/羊）：纯表现，跟着加速/暂停一起走（原作 pause 也会 stop 它们）
                decor?.update(step);

                // 单位位置/朝向/动画状态
                for (const view of enemyViews.values()) {
                    const { enemy, sprite } = view;
                    sprite.setPosition(enemy.x, enemy.y);
                    if (enemy.state === 'dying') {
                        if (sprite.label !== 'dead') sprite.play('dead', { loop: false });
                        sprite.update(step);
                        continue;
                    }
                    const next = enemy.walker.path.points[Math.min(enemy.walker.index + 1, enemy.walker.path.points.length - 1)]!;
                    const dirLabel = pickWalkLabel(next.x - enemy.x, next.y - enemy.y);
                    if (sprite.label !== dirLabel) sprite.play(dirLabel);
                    sprite.setFlip(next.x < enemy.x);
                    sprite.setVisible(!enemy.walker.hidden);
                    sprite.update(step);
                    // y 排序：脚底越靠下越靠前
                    (sprite.view as unknown as Container).zIndex = Math.round(enemy.y);
                }

                // 士兵：位置/朝向/动作，死亡时先播死亡帧再隐藏（下帧复活会重新出现）
                for (const { sprite, soldier } of soldierViews.values()) {
                    sprite.setPosition(soldier.x, soldier.y);
                    const label = soldierLabel(soldier);
                    if (sprite.label !== label) sprite.play(label, { loop: label !== 'dead' });
                    sprite.setFlip(soldier.facing < 0);
                    sprite.setVisible(soldier.state !== 'dead' || !sprite.finished);
                    sprite.update(step);
                    (sprite.view as unknown as Container).zIndex = Math.round(soldier.y);
                }

                // 召唤援军：和兵营士兵同一套动作标签（idle / running / fighting / dead）
                for (const { sprite, soldier } of reinforcementViews.values()) {
                    sprite.setPosition(soldier.x, soldier.y);
                    const label = soldierLabel(soldier);
                    if (sprite.label !== label) sprite.play(label, { loop: label !== 'dead' });
                    sprite.setFlip(soldier.facing < 0);
                    sprite.update(step);
                    (sprite.view as unknown as Container).zIndex = Math.round(soldier.y);
                }

                // 落石：火球从天上砸下来。位置由规则层的 progress 算，
                // 别在这里自己加速度——暂停/2× 时进度不等人，自己积分会飘
                const falling = battle.fireball?.meteors ?? [];
                for (const meteor of falling) {
                    const sprite = meteorViews.get(meteor.id);
                    if (!sprite) continue;
                    const t = meteor.progress * meteor.progress;
                    sprite.setPosition(
                        meteor.fromX + (meteor.toX - meteor.fromX) * t,
                        meteor.fromY + (meteor.toY - meteor.fromY) * t,
                    );
                    sprite.update(step);
                }
                // 落地后播爆炸帧，播完销毁
                for (let i = meteorFades.length - 1; i >= 0; i -= 1) {
                    const fade = meteorFades[i]!;
                    fade.lifeMs -= dtMs;
                    fade.sprite.update(step);
                    if (fade.lifeMs <= 0) {
                        fade.sprite.destroy();
                        meteorFades.splice(i, 1);
                    }
                }

                // 死亡动画播完的从显示层摘掉
                for (const [id, view] of enemyViews) {
                    if (!battle.enemies.all.some((e) => e.id === id)) {
                        view.sprite.destroy();
                        enemyViews.delete(id);
                    }
                }

                for (const view of towerViews.values()) {
                    // 开火动作播完自动回待机，否则塔会停在最后一帧
                    if (view.label === 'shoot' && view.finished) view.play('idle');
                    view.update(step);
                }
                ghost?.update(step);

                for (let i = effects.length - 1; i >= 0; i -= 1) {
                    const effect = effects[i]!;
                    effect.lifeMs -= dtMs;
                    effect.node.alpha = Math.max(0, effect.lifeMs / effect.totalMs);
                    if (effect.lifeMs <= 0) {
                        effect.node.destroy();
                        effects.splice(i, 1);
                    }
                }

                // 伤害飘字：匀速上飘，最后 45% 时间淡出；用真实 dt，2× 时不至于看不清
                for (let i = popups.length - 1; i >= 0; i -= 1) {
                    const popup = popups[i]!;
                    popup.lifeMs -= dtMs;
                    const progress = 1 - Math.max(0, popup.lifeMs) / popup.totalMs;
                    popup.node.y = popup.y - popup.rise * Math.min(1, progress * 1.15);
                    const fadeFrom = popup.totalMs * 0.45;
                    popup.node.alpha = popup.lifeMs > fadeFrom ? 1 : Math.max(0, popup.lifeMs / fadeFrom);
                    if (popup.lifeMs <= 0) {
                        popup.node.destroy();
                        popups.splice(i, 1);
                    }
                }

                // 提示条到期销毁（淡出交给 FairyGUI 的 alpha）
                if (toastMs > 0) {
                    toastMs -= dtMs;
                    if (toastMs <= 0) {
                        destroyUi(toastNode);
                        toastNode = null;
                    }
                }

                frame += 1;
                if (frame % 6 === 0) emitHud(ctx);
                // 面板每隔约 1 秒对一次钱：金币变了「升级」要从灰变亮
                if (selectedSlot && frame % 60 === 0) syncTowerUi(ctx);
            });
            emitHud(ctx);
        },
        dispose() {
            unsubscribe?.();
            unsubscribe = null;
            detachPointer?.();
            detachPointer = null;
            destroyUi(panelNode);
            destroyUi(toastNode);
            destroyUi(resultNode);
            destroyUi(buildMenu?.node ?? null);
            destroyUi(hudNode as unknown as UiObject | null);
            destroyUi(bottomNode as unknown as UiObject | null);
            panelNode = null;
            toastNode = null;
            resultNode = null;
            buildMenu = null;
            // 光晕层要趁节点还在的时候摘掉
            clearQuickGlow();
            quickMenu = null;
            buildHoverFamily = null;
            hudNode = null;
            bottomNode = null;
            paused = false;
            ghost?.destroy();
            ghost = null;
            ghostSlot = null;
            ghostFamily = '';
            hoverSlot = null;
            hoverSlotBefore = null;
            hoverDecor = null;
            // 发光是插在父容器里的兄弟节点，root 销毁前先摘掉，别留悬挂引用
            cleanupGlow?.();
            afterDraw.length = 0;
            decor = null;
            selectedSlot = null;
            panelSlot = null;
            timeScale = 1;
            notice = '';
            noticeMs = 0;
            enemyViews.clear();
            soldierViews.clear();
            reinforcementViews.clear();
            meteorViews.clear();
            for (const fade of meteorFades) fade.sprite.destroy();
            meteorFades.length = 0;
            powerTargeting = false;
            powerId = null;
            powerCursor = null;
            towerViews.clear();
            effects.length = 0;
            for (const popup of popups) popup.node.destroy();
            popups.length = 0;
            root?.destroy({ children: true });
            root = null;
            unitLayer = null;
            effectLayer = null;
            slotLayer = null;
            overlay = null;
            overlayLayer = null;
            rallyMarker = null;
            draggingRally = false;
            battle = null;
            level = null;
            config = null;
        },
    };
}

/** 走哪一帧动画：向上/向下/平地，原作按位移方向选 walkingUp / walkingDown / walking */
function pickWalkLabel(dx: number, dy: number): string {
    if (dy < -0.35) return 'walkingUp';
    if (dy > 0.35) return 'walkingDown';
    return dx !== 0 ? 'walking' : 'idle';
}

/** 敌人美术目录：`EnemyFatOrc` → `enemy-fat-orc` */
function enemyArtOf(enemy: Enemy): string {
    return enemy.stat.id
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
        .toLowerCase();
}





