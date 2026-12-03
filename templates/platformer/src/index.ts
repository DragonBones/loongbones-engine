import { Container, Graphics } from 'pixi.js';
import type { GamePlugin, RenderApi, StorageApi } from '@loongbones-engine/contracts';
import { createPlatformerConfig, type PlatformerConfig } from './config.js';
import { SolidGrid, levelBounds, parseLevel, type LevelData, type Solid } from './level.js';
import { createBody, stepBody, type Body, type ControllerConfig, type TerrainSource } from './controller.js';

export {
    createPlatformerConfig,
    platformerDefaults,
    platformerSchema,
    type PlatformerConfig,
} from './config.js';
export {
    SolidGrid,
    levelBounds,
    parseLevel,
    solidSchema,
    movingSolidSchema,
    levelSchema,
    type LevelData,
    type Solid,
    type MovingSolid,
} from './level.js';
export {
    createBody,
    stepBody,
    type Body,
    type ControllerConfig,
    type ControllerInput,
    type StepEvents,
    type TerrainSource,
} from './controller.js';

/** 每 N 个逻辑步广播一次，宿主用来画 HUD */
export const PLATFORMER_HUD = 'platformer:hud';

export type PlatformerStatus = 'playing' | 'dead' | 'cleared' | 'paused';

export interface PlatformerHudState {
    coins: number;
    lives: number;
    best: number;
    status: PlatformerStatus;
    /** 0–1，出生点到终点 */
    progress: number;
    timeMs: number;
    frame: number;
}

export interface PlatformerOptions {
    /** 设计分辨率 */
    width: number;
    height: number;
    /** 覆盖 config.level.url */
    levelUrl?: string;
}

const COLORS = {
    solid: 0x3b4a63,
    oneWay: 0x2f6b4f,
    hazard: 0xc4453c,
    coin: 0xffd166,
    goal: 0x7ee787,
    player: 0x6cc7ff,
    eye: 0x0b0d12,
};

const COIN_RADIUS = 7;
const BEST_KEY = 'best';

async function loadLevel(url: string): Promise<LevelData> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`读取关卡失败（HTTP ${response.status}）：${url}`);
    return parseLevel(await response.json());
}

const overlaps = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: { x: number; y: number; w: number; h: number },
): boolean => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y;

const clamp = (v: number, min: number, max: number): number =>
    max < min ? min : Math.min(max, Math.max(min, v));

/**
 * 横版平台模板。
 *
 * 角色的运动完全由 `controller` 自己积分（重力、加速、扫掠），不交给物理求解器；
 * 地形三样：矩形、单向平台、移动平台。关卡数据是 JSON，换关只改数据。
 */
export function createPlatformerPlugin(
    options: PlatformerOptions,
): GamePlugin<{ render: RenderApi }> {
    const viewW = options.width;
    const viewH = options.height;

    let unsubscribe: (() => void) | null = null;

    return {
        id: 'platformer',
        requires: ['render'],
        async setup(ctx) {
            const cfg: PlatformerConfig = createPlatformerConfig(ctx.config.raw).get<PlatformerConfig>();
            const level = await loadLevel(options.levelUrl ?? cfg.level.url);
            const ctrl: ControllerConfig = cfg.player;
            const pw = cfg.player.width;
            const ph = cfg.player.height;

            const storage = (ctx.caps as { storage?: StorageApi }).storage;

            const stage = ctx.caps.render.stage as Container;
            const worldLayer = new Container();
            worldLayer.label = 'platformer-world';
            stage.addChild(worldLayer);

            // ---- 静态地形 ----
            const grid = new SolidGrid(level.solids);
            const solidsG = new Graphics();
            for (const s of level.solids) {
                solidsG.rect(s.x, s.y, s.w, s.h).fill(
                    s.oneWay
                        ? { color: COLORS.oneWay, alpha: 0.55 }
                        : { color: COLORS.solid },
                );
            }
            worldLayer.addChild(solidsG);

            // ---- 移动平台 ----
            interface Mover {
                rect: Solid;
                baseX: number;
                baseY: number;
                dx: number;
                dy: number;
                periodMs: number;
                phase: number;
                g: Graphics;
            }
            const movers: Mover[] = (level.moving ?? []).map((m) => {
                const g = new Graphics();
                g.rect(0, 0, m.w, m.h).fill({ color: COLORS.solid, alpha: 0.9 });
                g.position.set(m.x, m.y);
                worldLayer.addChild(g);
                const rect: Solid = { x: m.x, y: m.y, w: m.w, h: m.h, oneWay: m.oneWay };
                return {
                    rect,
                    baseX: m.x,
                    baseY: m.y,
                    dx: m.dx,
                    dy: m.dy,
                    periodMs: m.periodMs,
                    phase: m.phase ?? 0,
                    g,
                };
            });

            const terrain: TerrainSource = {
                queryBox(minX, minY, maxX, maxY) {
                    const list: Solid[] = [...grid.queryBox(minX, minY, maxX, maxY)];
                    for (const m of movers) {
                        const s = m.rect;
                        if (overlaps(minX, minY, maxX - minX, maxY - minY, s)) list.push(s);
                    }
                    return list;
                },
            };

            // ---- 危险区 / 金币 / 终点 ----
            const hazardsG = new Graphics();
            for (const hz of level.hazards ?? []) {
                hazardsG.rect(hz.x, hz.y, hz.w, hz.h).fill({ color: COLORS.hazard, alpha: 0.7 });
            }
            worldLayer.addChild(hazardsG);

            const goalG = new Graphics();
            goalG.rect(level.goal.x, level.goal.y, level.goal.w, level.goal.h).fill({
                color: COLORS.goal,
                alpha: 0.45,
            });
            goalG.rect(
                level.goal.x + level.goal.w / 2 - 1,
                level.goal.y,
                2,
                level.goal.h,
            ).fill({ color: COLORS.goal });
            worldLayer.addChild(goalG);

            interface Coin {
                rect: { x: number; y: number; w: number; h: number };
                g: Graphics;
                taken: boolean;
            }
            const coinsViews: Coin[] = (level.coins ?? []).map((c) => {
                const g = new Graphics();
                g.circle(0, 0, COIN_RADIUS).fill({ color: COLORS.coin });
                g.position.set(c.x, c.y);
                worldLayer.addChild(g);
                return {
                    rect: { x: c.x - COIN_RADIUS, y: c.y - COIN_RADIUS, w: COIN_RADIUS * 2, h: COIN_RADIUS * 2 },
                    g,
                    taken: false,
                };
            });

            // ---- 玩家 ----
            const playerG = new Graphics();
            playerG.rect(0, 0, pw, ph).fill({ color: COLORS.player });
            playerG.rect(pw - 7, 8, 4, 4).fill({ color: COLORS.eye });
            playerG.rect(pw - 7, 22, 4, 4).fill({ color: COLORS.eye });
            worldLayer.addChild(playerG);

            const spawn = { x: level.spawn.x - pw / 2, y: level.spawn.y - ph / 2 };
            const body: Body = createBody(spawn.x, spawn.y, pw, ph);
            const bounds = levelBounds(level);
            const killY = level.killY ?? bounds.y + bounds.h + 120;

            // ---- 状态 ----
            let status: PlatformerStatus = 'playing';
            let lives = 3;
            let coins = 0;
            let timeMs = 0;
            let frame = 0;
            let best = storage?.get<number>(BEST_KEY) ?? 0;
            let camX = clamp(spawn.x - viewW / 2, bounds.x, Math.max(bounds.x, bounds.x + bounds.w - viewW));
            let camY = clamp(spawn.y - viewH / 2, bounds.y, Math.max(bounds.y, bounds.y + bounds.h - viewH));

            const emitHud = (): void => {
                const span = level.goal.x - level.spawn.x;
                ctx.events.emit<PlatformerHudState>(PLATFORMER_HUD, {
                    coins,
                    lives,
                    best,
                    status,
                    progress: span === 0 ? 1 : clamp((body.x + body.w / 2 - level.spawn.x) / span, 0, 1),
                    timeMs,
                    frame,
                });
            };

            const respawn = (): void => {
                body.x = spawn.x;
                body.y = spawn.y;
                body.vx = 0;
                body.vy = 0;
                body.onGround = false;
                body.coyoteMs = 0;
                body.jumpBufferMs = 0;
                body.standingOn = null;
            };

            const die = (): void => {
                if (status !== 'playing') return;
                lives -= 1;
                if (lives <= 0) {
                    status = 'dead';
                }
                else {
                    respawn();
                }
                emitHud();
            };

            const reset = (): void => {
                status = 'playing';
                lives = 3;
                coins = 0;
                timeMs = 0;
                frame = 0;
                respawn();
                for (const c of coinsViews) {
                    c.taken = false;
                    c.g.visible = true;
                }
                emitHud();
            };

            const updateMovers = (): void => {
                for (const m of movers) {
                    const t = ((timeMs + m.phase * m.periodMs) % m.periodMs) / m.periodMs;
                    const k = (1 - Math.cos(t * Math.PI * 2)) / 2;
                    const nx = m.baseX + m.dx * k;
                    const ny = m.baseY + m.dy * k;
                    const ddx = nx - m.rect.x;
                    const ddy = ny - m.rect.y;
                    m.rect.x = nx;
                    m.rect.y = ny;
                    m.g.position.set(nx, ny);
                    // 站在上面就一起走；脚底探测在下一帧会重新确认
                    if (body.standingOn === m.rect) {
                        body.x += ddx;
                        body.y += ddy;
                    }
                }
            };

            const syncViews = (): void => {
                if (body.vx < -20) {
                    playerG.scale.x = -1;
                    playerG.position.set(body.x + body.w, body.y);
                }
                else if (body.vx > 20) {
                    playerG.scale.x = 1;
                    playerG.position.set(body.x, body.y);
                }
                else {
                    playerG.position.set(
                        playerG.scale.x < 0 ? body.x + body.w : body.x,
                        body.y,
                    );
                }
                worldLayer.position.set(-Math.round(camX), -Math.round(camY));
            };

            const updateCamera = (): void => {
                const cx = body.x + body.w / 2;
                let desiredX = camX + viewW / 2;
                const dx = cx - desiredX;
                if (Math.abs(dx) > cfg.camera.deadzoneX) {
                    desiredX = cx - Math.sign(dx) * cfg.camera.deadzoneX;
                }
                const targetX = clamp(
                    desiredX - viewW / 2,
                    bounds.x,
                    Math.max(bounds.x, bounds.x + bounds.w - viewW),
                );
                camX += (targetX - camX) * cfg.camera.lerp;

                const cy = body.y + body.h / 2;
                let desiredY = camY + viewH / 2;
                const dy = cy - desiredY;
                if (Math.abs(dy) > cfg.camera.deadzoneY) {
                    desiredY = cy - Math.sign(dy) * cfg.camera.deadzoneY;
                }
                const targetY = clamp(
                    desiredY - viewH / 2,
                    bounds.y,
                    Math.max(bounds.y, bounds.y + bounds.h - viewH),
                );
                camY += (targetY - camY) * cfg.camera.lerp;
            };

            const step = (dtMs: number): void => {
                if (ctx.input.justPressed('restart')) reset();
                if (ctx.input.justPressed('pause') && status !== 'dead' && status !== 'cleared') {
                    status = status === 'paused' ? 'playing' : 'paused';
                    emitHud();
                }
                if (status !== 'playing') {
                    syncViews();
                    return;
                }

                timeMs += dtMs;
                frame += 1;

                updateMovers();

                const axis = ctx.input.axis('move');
                const input = {
                    axisX: Math.abs(axis.x) > 0.2 ? Math.sign(axis.x) : 0,
                    jumpPressed: ctx.input.justPressed('jump'),
                    jumpHeld: ctx.input.isDown('jump'),
                };
                stepBody(body, input, dtMs, terrain, ctrl);

                if (body.y > killY) {
                    die();
                }
                else {
                    for (const hz of level.hazards ?? []) {
                        if (overlaps(body.x, body.y, body.w, body.h, hz)) {
                            die();
                            break;
                        }
                    }
                }

                for (const c of coinsViews) {
                    if (!c.taken && overlaps(body.x, body.y, body.w, body.h, c.rect)) {
                        c.taken = true;
                        c.g.visible = false;
                        coins += 1;
                    }
                }

                if (status === 'playing' && overlaps(body.x, body.y, body.w, body.h, level.goal)) {
                    status = 'cleared';
                    if (coins > best) {
                        best = coins;
                        storage?.set(BEST_KEY, best);
                    }
                    emitHud();
                }

                updateCamera();
                syncViews();
                if (frame % 6 === 0) emitHud();
            };

            unsubscribe = ctx.engine.onStep(step);
            syncViews();
            emitHud();
        },
        dispose(ctx) {
            unsubscribe?.();
            unsubscribe = null;
            const stage = ctx.caps.render.stage as Container;
            for (const child of stage.children) {
                if (child.label === 'platformer-world') {
                    stage.removeChild(child);
                    child.destroy({ children: true });
                    break;
                }
            }
        },
    };
}
