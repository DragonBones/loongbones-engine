import { Container, Graphics } from 'pixi.js';
import type {
    AnimApi,
    AudioApi,
    AudioMusicHandle,
    CameraApi,
    GamePlugin,
    RenderApi,
    StorageApi,
} from '@loongbones-engine/contracts';
import { createDebugDraw, type DebugDraw } from '@loongbones-engine/renderer-pixi';
import { createPlatformerConfig, type PlatformerConfig } from './config.js';
import { SolidGrid, levelBounds, parseLevel, type LevelData, type Solid } from './level.js';
import { createBody, stepBody, type Body, type ControllerConfig, type TerrainSource } from './controller.js';
import { FxLayer } from './fx.js';
import { SkeletonArt } from './skeleton.js';
import { PlayerView, type ArtLayer } from './view.js';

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
export { FxLayer, type BurstOptions } from './fx.js';
export {
    PlayerView,
    GeometryArt,
    choosePose,
    type ArtContext,
    type ArtLayer,
    type PlayerViewOptions,
    type Pose,
    type PoseInput,
} from './view.js';
export {
    SkeletonArt,
    animationForPose,
    DEFAULT_SKELETON_ANIMATIONS,
    type SkeletonAnimations,
    type SkeletonSkin,
} from './skeleton.js';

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
};

const COIN_RADIUS = 7;
const BEST_KEY = 'best';
/** 死亡演出时长：这段时间角色倒地、粒子飞散，然后才扣命 */
const DEATH_MS = 520;

/** 音效清单，文件名与 `assets/sfx/*.wav` 对应 */
type SfxName = 'jump' | 'land' | 'coin' | 'hurt' | 'win' | 'pause';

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

/** 视差背景：星空 + 两层山脊，纯粹是代码画的，不含资源 */
function createBackdrop(level: LevelData, parallax: boolean): Container {
    const layer = new Container();
    layer.label = 'platformer-backdrop';
    if (!parallax) return layer;

    const spanW = 3400;

    const stars = new Graphics();
    for (let i = 0; i < 150; i += 1) {
        const x = Math.random() * spanW;
        const y = Math.random() * 380;
        const r = 0.6 + Math.random() * 1.3;
        stars.circle(x, y, r).fill({ color: 0x92a1c2, alpha: 0.25 + Math.random() * 0.4 });
    }
    layer.addChild(stars);

    // 远山剪影：两排矩形山丘，固定屏幕高度，不跟摄像机上下浮动
    const far = new Graphics();
    for (let i = 0; i < 16; i += 1) {
        const w = 160 + ((i * 97) % 140);
        const h = 70 + ((i * 53) % 90);
        far.rect(i * 220 - 30, 330 - h, w, h).fill({ color: 0x151d2a, alpha: 0.85 });
    }
    layer.addChild(far);

    const near = new Graphics();
    for (let i = 0; i < 20; i += 1) {
        const w = 120 + ((i * 71) % 120);
        const h = 40 + ((i * 37) % 70);
        near.rect(i * 180 - 20, 400 - h, w, h).fill({ color: 0x1b2536, alpha: 0.92 });
    }
    layer.addChild(near);

    // 地平线雾带，压住剪影底部，避免和世界地面之间出现硬切线
    const haze = new Graphics();
    haze.rect(0, 340, spanW, 120).fill({ color: 0x0e1420, alpha: 0.55 });
    layer.addChild(haze);

    void level;
    return layer;
}

/**
 * 横版平台模板。
 *
 * 角色的运动完全由 `controller` 自己积分（重力、加速、扫掠），不交给物理求解器；
 * 地形三样：矩形、单向平台、移动平台。关卡数据是 JSON，换关只改数据。
 * 表现层（角色姿态、粒子、震屏、音效）全部可选，缺 `audio` 能力时静音降级。
 */
export function createPlatformerPlugin(
    options: PlatformerOptions,
): GamePlugin<{ render: RenderApi }> {
    const viewW = options.width;

    let unsubscribe: (() => void) | null = null;
    let camRef: CameraApi | null = null;
    let playerRef: PlayerView | null = null;
    let dbg: DebugDraw | null = null;
    let music: AudioMusicHandle | null = null;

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
            const audio = (ctx.caps as { audio?: AudioApi }).audio;

            const sfx = (name: SfxName): void => {
                if (!cfg.audio.enabled || !audio) return;
                audio.play(`${cfg.audio.baseUrl}${name}.wav`, { volume: cfg.audio.volume });
            };

            // BGM：单曲循环，暂停时挂起、恢复时从原位继续（音量独立于音效）
            music = audio && cfg.audio.enabled && cfg.audio.music
                ? audio.music(`${cfg.audio.baseUrl}bgm.wav`, { volume: cfg.audio.musicVolume })
                : null;

            const stage = ctx.caps.render.stage as Container;
            // 视差背景放屏幕层（不随相机移动）；世界内容放 stage（相机之下）
            const screenLayer = ctx.caps.render.screen as Container;
            const backdrop = createBackdrop(level, cfg.fx.parallax);
            screenLayer.addChild(backdrop);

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
                if (!s.oneWay && s.h <= 40) {
                    // 平台顶面加一条亮边，读起来有厚度
                    solidsG.rect(s.x, s.y, s.w, 3).fill({ color: 0x55688a, alpha: 0.9 });
                }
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
                g.rect(0, 0, m.w, m.h).fill({ color: 0x465a78, alpha: 0.95 });
                g.rect(0, 0, m.w, 3).fill({ color: 0x6a80a6, alpha: 0.95 });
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
                // 尖刺：一排小三角
                const teeth = Math.max(2, Math.floor(hz.w / 14));
                const tw = hz.w / teeth;
                hazardsG.moveTo(hz.x, hz.y + hz.h);
                for (let i = 0; i < teeth; i += 1) {
                    hazardsG.lineTo(hz.x + tw * i + tw / 2, hz.y);
                    hazardsG.lineTo(hz.x + tw * (i + 1), hz.y + hz.h);
                }
                hazardsG.closePath();
                hazardsG.fill({ color: COLORS.hazard, alpha: 0.85 });
            }
            worldLayer.addChild(hazardsG);

            const goalG = new Graphics();
            goalG.rect(level.goal.x, level.goal.y, level.goal.w, level.goal.h).fill({
                color: COLORS.goal,
                alpha: 0.3,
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
                x: number;
                y: number;
                g: Graphics;
                taken: boolean;
            }
            const coinViews: Coin[] = (level.coins ?? []).map((c) => {
                const g = new Graphics();
                g.circle(0, 0, COIN_RADIUS).fill({ color: COLORS.coin, alpha: 0.95 });
                g.circle(-2, -2, 2).fill({ color: 0xfff3c4, alpha: 0.9 });
                g.position.set(c.x, c.y);
                worldLayer.addChild(g);
                return {
                    rect: { x: c.x - COIN_RADIUS, y: c.y - COIN_RADIUS, w: COIN_RADIUS * 2, h: COIN_RADIUS * 2 },
                    x: c.x,
                    y: c.y,
                    g,
                    taken: false,
                };
            });

            // ---- 表现层 ----
            const fx = new FxLayer(cfg.fx.maxParticles);
            worldLayer.addChild(fx.container);

            // 角色美术：配置了 skin 且装了 anim 模块就走龙骨，否则用内置几何体
            let art: ArtLayer | undefined;
            const skin = cfg.player.skin;
            if (skin) {
                const anim = (ctx.caps as { anim?: AnimApi }).anim;
                if (!anim) {
                    ctx.log.warn('[platformer] 配置了 player.skin，但没有装配 anim 模块，角色退回几何体');
                }
                else {
                    const skeleton = new SkeletonArt(anim, skin, pw, ph);
                    try {
                        await skeleton.ready;
                        art = skeleton;
                        ctx.log.info(`[platformer] 角色使用骨架 ${skin.armature}（${skin.skeleton}）`);
                    }
                    catch (error) {
                        skeleton.destroy();
                        ctx.log.warn(
                            `[platformer] 骨架加载失败，角色退回几何体：${(error as Error).message}`,
                        );
                    }
                }
            }

            const player = new PlayerView(pw, ph, { art, uprightOnHurt: art ? false : undefined });
            playerRef = player;
            worldLayer.addChild(player.root);

            // ---- 调试绘制 ----
            // 挂在 worldLayer 上：跟着相机走；创建在最后，渲染顺序压在角色和粒子之上
            dbg = cfg.debug.enabled
                ? createDebugDraw(ctx.caps.render, { parent: worldLayer, hud: cfg.debug.hud })
                : null;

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
            let dyingMs = 0;
            let goalPulse = 0;
            let best = storage?.get<number>(BEST_KEY) ?? 0;
            // 相机就是 render.camera：一套实现，缩放/旋转/死区/前瞻/震屏都在里面
            const camera = ctx.caps.render.camera;
            camRef = camera;
            camera.bounds(bounds);
            // 位置以「视口中心对应的世界点」表示：把出生点抬到画面中心
            camera.set(spawn.x + pw / 2, spawn.y + ph / 2);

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
                player.revive();
            };

            /** 死亡演出开始：先倒地，DEATH_MS 后才真正扣命 */
            const startDeath = (): void => {
                if (status !== 'playing' || dyingMs > 0) return;
                dyingMs = DEATH_MS;
                player.hurt(DEATH_MS);
                fx.burst(body.x + body.w / 2, body.y + body.h / 2, 16, {
                    speed: 220,
                    gravity: 320,
                    size: 2.6,
                    lifeMs: 560,
                    color: 0xffffff,
                });
                camera.kick(0.9);
                sfx('hurt');
            };

            const finishDeath = (): void => {
                dyingMs = 0;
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
                dyingMs = 0;
                goalPulse = 0;
                respawn();
                camera.reset();
                camera.set(spawn.x + pw / 2, spawn.y + ph / 2);
                for (const c of coinViews) {
                    c.taken = false;
                    c.g.visible = true;
                }
                fx.clear();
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
                const facing = player.facing;
                const px = facing < 0 ? body.x + body.w : body.x;
                player.root.position.set(px, body.y);

                // 世界跟着相机走（相机变换直接作用在 world 容器上，这里不再手动平移）
                const left = camera.x - viewW / 2;

                if (cfg.fx.parallax) {
                    backdrop.position.set(-Math.round(Math.max(0, left) * 0.22), 0);
                }

                goalG.alpha = status === 'cleared' ? 0.55 + goalPulse * 0.45 : 1;
            };

            const updateCamera = (): void => {
                camera.follow(
                    { x: body.x + body.w / 2, y: body.y + body.h / 2 },
                    {
                        ease: cfg.camera.lerp,
                        deadzone: { x: cfg.camera.deadzoneX, y: cfg.camera.deadzoneY },
                    },
                );
            };

            const emitEventsFx = (events: {
                jumped: boolean;
                landed: boolean;
                hitWall: boolean;
                hitCeiling: boolean;
            }, fallSpeed: number): void => {
                const feetX = body.x + body.w / 2;
                const feetY = body.y + body.h;
                if (events.jumped) {
                    sfx('jump');
                    player.stretch(0.5);
                    fx.dust(feetX, feetY, 5);
                    camera.kick(cfg.fx.screenShake * 0.14);
                }
                if (events.landed) {
                    const k = clamp(fallSpeed / cfg.player.maxFallSpeed, 0, 1);
                    sfx('land');
                    player.impact(0.35 + k * 0.5);
                    fx.dust(feetX, feetY, 4 + Math.round(k * 5));
                    camera.kick(cfg.fx.screenShake * (0.12 + k * 0.3));
                }
                if (events.hitWall) {
                    fx.dust(body.x + (body.vx >= 0 ? body.w : 0), body.y + body.h * 0.6, 3);
                }
                if (events.hitCeiling) {
                    player.impact(0.3);
                    fx.dust(feetX, body.y - 2, 3);
                }
            };

            const drawDebug = (): void => {
                if (!dbg || !dbg.visible) return;
                dbg.clear();

                for (const s of level.solids) {
                    if (s.oneWay) {
                        dbg.dashedRect(s.x, s.y, s.w, s.h, { color: 0x7dd3fc });
                    } else {
                        dbg.rect(s.x, s.y, s.w, s.h, { color: 0x6ee7a0, fill: 0x6ee7a0, fillAlpha: 0.05 });
                    }
                }
                for (const m of movers) {
                    dbg.rect(m.rect.x, m.rect.y, m.rect.w, m.rect.h, { color: 0x38bdf8, width: 2 });
                    // 往返轨迹：从起点到终点画一条淡线
                    dbg.line(m.baseX, m.baseY, m.baseX + m.dx, m.baseY + m.dy, {
                        color: 0x38bdf8,
                        alpha: 0.25,
                    });
                }
                for (const hz of level.hazards ?? []) {
                    dbg.rect(hz.x, hz.y, hz.w, hz.h, { color: 0xf87171, width: 2 });
                }
                for (const c of coinViews) {
                    if (!c.taken) dbg.circle(c.x, c.y, COIN_RADIUS, { color: 0xfbbf24 });
                }
                dbg.rect(level.goal.x, level.goal.y, level.goal.w, level.goal.h, {
                    color: 0x4ade80,
                    width: 2,
                });

                // 玩家：碰撞盒、脚底探测点、速度矢量（缩放 0.05 免得箭头飞出屏幕）
                dbg.rect(body.x, body.y, body.w, body.h, { color: 0xffd166, width: 2 });
                dbg.cross(body.x + body.w / 2, body.y + body.h, 5, { color: 0xffd166, alpha: 0.6 });
                dbg.arrow(
                    body.x + body.w / 2,
                    body.y + body.h / 2,
                    body.vx * 0.05,
                    body.vy * 0.05,
                    { color: 0xff6b6b, width: 2 },
                );

                // 相机死区：violet 虚线框，跟着相机中心走（世界坐标 = 相机中心 ± 死区半径）
                const dzx = camera.x - cfg.camera.deadzoneX;
                const dzy = camera.y - cfg.camera.deadzoneY;
                dbg.dashedRect(dzx, dzy, cfg.camera.deadzoneX * 2, cfg.camera.deadzoneY * 2, {
                    color: 0xa78bfa,
                    alpha: 0.6,
                });

                dbg.setLines([
                    `pos  ${body.x.toFixed(0)} / ${body.y.toFixed(0)}`,
                    `vel  ${body.vx.toFixed(0)} / ${body.vy.toFixed(0)}`,
                    `on ${body.onGround ? 'T' : 'F'}  coyote ${body.coyoteMs.toFixed(0)}  buf ${body.jumpBufferMs.toFixed(0)}`,
                    `coin ${coins}/${coinViews.length}  life ${lives}  ${status}`,
                ]);
            };

            const step = (dtMs: number): void => {
                if (dbg && ctx.input.justPressed('debug')) dbg.toggle();

                if (ctx.input.justPressed('restart')) reset();

                if (
                    ctx.input.justPressed('pause') &&
                    (status === 'playing' || status === 'paused') &&
                    dyingMs <= 0
                ) {
                    status = status === 'paused' ? 'playing' : 'paused';
                    if (status === 'paused') music?.pause();
                    else music?.resume();
                    sfx('pause');
                    emitHud();
                }

                if (status === 'paused') {
                    worldLayer.alpha = 0.72;
                    syncViews();
                    return;
                }
                worldLayer.alpha = 1;

                if (status === 'playing') {
                    timeMs += dtMs;
                    frame += 1;
                    updateMovers();

                    if (dyingMs > 0) {
                        dyingMs -= dtMs;
                        if (dyingMs <= 0) finishDeath();
                    }
                    else {
                        const axis = ctx.input.axis('move');
                        const fallSpeed = body.vy;
                        const events = stepBody(
                            body,
                            {
                                axisX: Math.abs(axis.x) > 0.2 ? Math.sign(axis.x) : 0,
                                jumpPressed: ctx.input.justPressed('jump'),
                                jumpHeld: ctx.input.isDown('jump'),
                            },
                            dtMs,
                            terrain,
                            ctrl,
                        );
                        emitEventsFx(events, fallSpeed);

                        if (body.y > killY) {
                            startDeath();
                        }
                        else {
                            for (const hz of level.hazards ?? []) {
                                if (overlaps(body.x, body.y, body.w, body.h, hz)) {
                                    startDeath();
                                    break;
                                }
                            }
                        }

                        for (const c of coinViews) {
                            if (!c.taken && overlaps(body.x, body.y, body.w, body.h, c.rect)) {
                                c.taken = true;
                                c.g.visible = false;
                                coins += 1;
                                sfx('coin');
                                fx.burst(c.x, c.y, 9, {
                                    speed: 150,
                                    gravity: 180,
                                    size: 2,
                                    lifeMs: 420,
                                    color: COLORS.coin,
                                });
                            }
                        }

                        if (status === 'playing' && overlaps(body.x, body.y, body.w, body.h, level.goal)) {
                            status = 'cleared';
                            goalPulse = 1;
                            sfx('win');
                            fx.burst(
                                level.goal.x + level.goal.w / 2,
                                level.goal.y + level.goal.h / 2,
                                24,
                                { speed: 260, gravity: 120, size: 2.6, lifeMs: 900, color: COLORS.goal },
                            );
                            if (coins > best) {
                                best = coins;
                                storage?.set(BEST_KEY, best);
                            }
                            emitHud();
                        }
                    }

                    updateCamera();
                }

                // 表现层：所有状态都推进，暂停已提前返回
                if (body.vx < -20) player.setFacing(-1);
                else if (body.vx > 20) player.setFacing(1);
                player.update(dtMs, {
                    onGround: body.onGround,
                    vx: body.vx,
                    vy: body.vy,
                    dying: dyingMs > 0 || status === 'dead',
                    cleared: status === 'cleared',
                });
                fx.update(dtMs);

                // 相机缓动由渲染器 ticker 每帧推进（render.camera 自带 update），这里不再重复调
                if (status === 'cleared') goalPulse = Math.max(0, goalPulse - dtMs / 700);

                syncViews();
                if (frame % 6 === 0) emitHud();
                drawDebug();
            };

            unsubscribe = ctx.engine.onStep(step);
            syncViews();
            emitHud();
        },
        dispose(ctx) {
            unsubscribe?.();
            unsubscribe = null;
            music?.stop();
            music = null;
            dbg?.destroy();
            dbg = null;
            playerRef?.disposeArt();
            playerRef = null;
            const stage = ctx.caps.render.stage as Container;
            const screenLayer = ctx.caps.render.screen as Container;
            // 背景在屏幕层、世界内容在 stage，两个都要清
            for (const host of [stage, screenLayer]) {
                for (const label of ['platformer-world', 'platformer-backdrop']) {
                    for (const child of [...host.children]) {
                        if (child.label === label) {
                            host.removeChild(child);
                            child.destroy({ children: true });
                        }
                    }
                }
            }
            camRef?.reset();
            camRef?.follow(null);
            camRef = null;
        },
    };
}
