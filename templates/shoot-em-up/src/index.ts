import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import type {
    AudioApi,
    EntityId,
    GamePlugin,
    PhysicsApi,
    PhysicsBody,
    RenderApi,
    StorageApi,
    SystemLike,
    WorldApi,
} from '@loongbones-engine/contracts';
import { BODY } from '@loongbones-engine/contracts';
import type { ShooterConfig } from './config.js';

export {
    createShooterConfig,
    shooterDefaults,
    shooterSchema,
    type ShooterConfig,
} from './config.js';

export const SHOOTER_TAGS = {
    player: 'player',
    bullet: 'bullet',
    enemy: 'enemy',
} as const;

/** 插件每 N 个逻辑步广播一次，宿主用来画 HUD */
export const SHOOTER_HUD = 'shooter:hud';

export interface ShooterHudState {
    score: number;
    best: number;
    lives: number;
    bullets: number;
    enemies: number;
    wave: number;
    over: boolean;
    /** 逻辑已冻结，宿主应显示暂停提示 */
    paused: boolean;
    frame: number;
}

export interface ShooterOptions {
    /** 设计分辨率（竖版） */
    width: number;
    height: number;
}

type Kind = 'player' | 'bullet' | 'enemy';

interface View {
    /** 每个实体的显示容器：里面有贴图或几何图形，位置由 sync 系统统一写 */
    g: Container;
    kind: Kind;
}

interface EnemyState {
    hp: number;
    speed: number;
}

const ENEMY_COMPONENT = 'enemy';

/**
 * 竖版打飞机模板。玩法全部走契约：实体用 world，碰撞用 physics，画面用 render.factory。
 * 它不 import 任何物理实现，所以 aabb / box2d 可以随时换。
 */
export function createShooterPlugin(
    options: ShooterOptions,
): GamePlugin<{ render: RenderApi; physics: PhysicsApi }> {
    let teardown: (() => void) | null = null;

    return {
        id: 'shoot-em-up',
        requires: ['render', 'physics'],
        async setup(ctx) {
            const render = ctx.caps.render;
            const physics = ctx.caps.physics;
            const world = ctx.world;
            const cfg = ctx.config.get<ShooterConfig>();
            const pool = ctx.pool;
            const input = ctx.input;
            const events = ctx.events;
            const rng = ctx.rng;

            // audio / storage 是可选能力：宿主没装就静音、最高分只存在内存里
            const audio = (ctx.caps as { audio?: AudioApi }).audio;
            const storage = (ctx.caps as { storage?: StorageApi }).storage;
            const sound = cfg.audio;
            const bestKey = cfg.storage?.bestKey ?? 'shooter:best';
            let best = storage?.get<number>(bestKey) ?? 0;

            const playSound = (name: 'shoot' | 'hit' | 'boom'): void => {
                const url = sound?.[name];
                if (!audio || !url) return;
                try {
                    audio.play(url, { volume: sound?.volume });
                } catch {
                    // 音效出问题不能拦住玩法
                }
            };

            const width = options.width;
            const height = options.height;

            const root = render.factory.container() as Container;
            (render.stage as Container).addChild(root);

            // ---------------------------------------------------------- 贴图加载
            // 配了 sprites 就先用图；没配或加载失败一律退回几何图形，保证能开局
            const textures: Partial<Record<Kind, Texture>> = {};
            const sprites = cfg.sprites;
            const loadTexture = render.factory.loadTexture;

            let background: TilingSprite | null = null;
            let backgroundSpeed = 0;

            if (sprites && loadTexture) {
                const wanted = (['player', 'enemy', 'bullet'] as const).filter((kind) => sprites[kind]);
                await Promise.all(
                    wanted.map(async (kind) => {
                        try {
                            textures[kind] = (await loadTexture(sprites[kind]!)) as Texture;
                        } catch (error) {
                            console.warn(`[shoot-em-up] ${kind} 贴图加载失败，退回几何图形`, error);
                        }
                    }),
                );

                if (sprites.background) {
                    try {
                        const texture = (await loadTexture(sprites.background.src)) as Texture;
                        background = render.factory.tilingSprite(
                            texture,
                            width,
                            height,
                        ) as TilingSprite;
                        background.position.set(0, 0);
                        // 加在最底层，后面的实体视图都叠在它上面
                        root.addChildAt(background, 0);
                        backgroundSpeed = sprites.background.speed;
                    } catch (error) {
                        console.warn('[shoot-em-up] 背景图加载失败', error);
                    }
                }
            }

            const bulletSpeedForStep = cfg.stress.enabled
                ? cfg.stress.bulletSpeed
                : cfg.player.bulletSpeed;

            const views = new Map<EntityId, View>();
            let score = 0;
            let lives = cfg.player.lives;
            let over = false;
            let paused = false;
            let waveIndex = 0;
            let waveSpawned = 0;
            let spawnAcc = 0;
            let fireAcc = 0;
            let frame = 0;

            /** 爆炸碎屑：不进 world，直接在视图层管，省掉几百个实体 */
            interface Spark {
                node: Graphics;
                vx: number;
                vy: number;
                life: number;
                maxLife: number;
            }
            const sparks: Spark[] = [];

            let playerId: EntityId = 0 as EntityId;
            /** 玩家受击闪白强度，0~1，按时间衰减 */
            let flashAlpha = 0;

            const flashNode = new Graphics()
                .circle(0, 0, cfg.player.radius + 9)
                .fill({ color: 0xffffff, alpha: 0.85 });
            flashNode.visible = false;
            flashNode.alpha = 0;
            root.addChild(flashNode);

            // ---------------------------------------------------------- 视图池

            const drawShape = (kind: Kind): Graphics => {
                const g = new Graphics();
                if (kind === 'player') {
                    g.moveTo(0, -18).lineTo(13, 14).lineTo(0, 8).lineTo(-13, 14).closePath().fill(0x4fc3f7);
                } else if (kind === 'bullet') {
                    g.roundRect(-2, -8, 4, 14, 2).fill(0xffd166);
                } else {
                    g.moveTo(0, 16).lineTo(13, -12).lineTo(-13, -12).closePath().fill(0xef7a72);
                }
                return g;
            };

            /**
             * 有贴图就建精灵（锚点居中，和碰撞圆同心），否则退回几何图形。
             * 两种都是 Container 的子类，直接当视图根用，不再多包一层。
             */
            const buildArt = (kind: Kind): Container => {
                const texture = textures[kind];
                if (texture) {
                    const sprite = new Sprite(texture);
                    sprite.anchor.set(0.5);
                    return sprite;
                }
                return drawShape(kind);
            };

            const acquireView = (kind: Kind): Container => {
                const box = pool.acquire<Container>(
                    `view:${kind}`,
                    () => buildArt(kind),
                    (item) => {
                        item.visible = false;
                        item.position.set(0, 0);
                    },
                );
                box.visible = true;
                root.addChild(box);
                return box;
            };

            const releaseView = (id: EntityId): void => {
                const view = views.get(id);
                if (!view) return;
                root.removeChild(view.g);
                view.g.visible = false;
                pool.release(`view:${view.kind}`, view.g);
                views.delete(id);
            };

            const despawn = (id: EntityId): void => {
                releaseView(id);
                world.destroy(id);
            };

            // ---------------------------------------------------------- 生成器

            const spawnBullet = (x: number, y: number): void => {
                // 压力模式每秒几百发，不播音效，免得音频开销干扰帧率验收
                if (!cfg.stress.enabled) playSound('shoot');
                const id = world.create([SHOOTER_TAGS.bullet]);
                world.set(id, BODY, { x, y, r: cfg.player.bulletRadius } satisfies PhysicsBody);
                views.set(id, { g: acquireView('bullet'), kind: 'bullet' });
            };

            const spawnEnemy = (x: number, y: number, speed: number, hp: number): void => {
                const id = world.create([SHOOTER_TAGS.enemy]);
                world.set(id, BODY, { x, y, r: cfg.enemy.radius } satisfies PhysicsBody);
                world.set(id, ENEMY_COMPONENT, { hp, speed } satisfies EnemyState);
                views.set(id, { g: acquireView('enemy'), kind: 'enemy' });
            };

            const spawnSparks = (x: number, y: number): void => {
                for (let i = 0; i < cfg.enemy.sparks; i += 1) {
                    const node = pool.acquire<Graphics>(
                        'fx:spark',
                        () => new Graphics().circle(0, 0, 3).fill(0xffd166),
                        (item) => {
                            item.visible = true;
                            item.alpha = 1;
                            item.position.set(0, 0);
                        },
                    );
                    node.position.set(x, y);
                    root.addChild(node);
                    sparks.push({
                        node,
                        vx: rng.int(-110, 110),
                        vy: rng.int(-110, 110),
                        life: cfg.enemy.sparkLifeMs,
                        maxLife: cfg.enemy.sparkLifeMs,
                    });
                }
            };

            const spawnPlayer = (): void => {
                playerId = world.create([SHOOTER_TAGS.player]);
                world.set(playerId, BODY, {
                    x: width / 2,
                    y: height * 0.82,
                    r: cfg.player.radius,
                } satisfies PhysicsBody);
                views.set(playerId, { g: acquireView('player'), kind: 'player' });
                flashAlpha = 0;
            };

            spawnPlayer();

            // ------------------------------------------------------------ 系统

            const moveSystem: SystemLike = {
                id: 'shooter:move',
                order: 10,
                update(w: WorldApi, dtMs: number): void {
                    const step = dtMs / 1000;

                    for (const id of w.query(SHOOTER_TAGS.bullet)) {
                        const body = w.get<PhysicsBody>(id, BODY);
                        if (!body) continue;
                        body.y -= bulletSpeedForStep * step;
                        if (body.y < -24) despawn(id);
                    }

                    for (const id of w.query(SHOOTER_TAGS.enemy)) {
                        const body = w.get<PhysicsBody>(id, BODY);
                        if (!body) continue;
                        const state = w.get<EnemyState>(id, ENEMY_COMPONENT);
                        body.y += (state?.speed ?? cfg.enemy.baseSpeed) * step;
                        if (body.y > height + 24) despawn(id);
                    }
                },
            };

            const overlaps = (a: PhysicsBody, b: PhysicsBody): boolean => {
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const rr = a.r + b.r;
                return dx * dx + dy * dy <= rr * rr;
            };

            const collisionSystem: SystemLike = {
                id: 'shooter:collision',
                order: 20,
                update(w: WorldApi): void {
                    if (over) return;

                    for (const bulletId of w.query(SHOOTER_TAGS.bullet)) {
                        const bullet = w.get<PhysicsBody>(bulletId, BODY);
                        if (!bullet) continue;

                        const candidates = physics.queryCircle(bullet.x, bullet.y, bullet.r, {
                            tag: SHOOTER_TAGS.enemy,
                        });
                        let hit = false;

                        for (const enemyId of candidates) {
                            if (!w.alive(enemyId)) continue;
                            const enemy = w.get<PhysicsBody>(enemyId, BODY);
                            if (!enemy || !overlaps(bullet, enemy)) continue;

                            hit = true;
                            const state = w.get<EnemyState>(enemyId, ENEMY_COMPONENT);
                            if (state && !cfg.stress.enabled) {
                                state.hp -= 1;
                                if (state.hp <= 0) {
                                    score += cfg.enemy.score;
                                    // 压力模式不爆碎屑：几百个粒子会把压力场景变成特效压测
                                    if (!cfg.stress.enabled) {
                                        spawnSparks(enemy.x, enemy.y);
                                        playSound('boom');
                                    }
                                    despawn(enemyId);
                                }
                            }
                            break;
                        }

                        // 压力模式下子弹是穿透弹：不销毁，才能稳定堆到目标数量
                        if (hit && !cfg.stress.enabled) despawn(bulletId);
                    }

                    // 压力模式是性能验收场景，玩家无敌，免得几十个敌机几秒内撞死
                    if (cfg.stress.enabled) return;

                    const player = w.get<PhysicsBody>(playerId, BODY);
                    if (!player) return;

                    for (const enemyId of physics.queryCircle(player.x, player.y, player.r, {
                        tag: SHOOTER_TAGS.enemy,
                    })) {
                        if (!w.alive(enemyId)) continue;
                        const enemy = w.get<PhysicsBody>(enemyId, BODY);
                        if (!enemy || !overlaps(player, enemy)) continue;

                        despawn(enemyId);
                        spawnSparks(player.x, player.y);
                        flashAlpha = 1;
                        playSound('hit');
                        lives -= 1;
                        events.emit('shooter:hit', { lives });
                        if (lives <= 0) {
                            lives = 0;
                            over = true;
                            if (score > best) {
                                best = score;
                                storage?.set(bestKey, best);
                            }
                            break;
                        }
                    }
                },
            };

            const syncSystem: SystemLike = {
                id: 'shooter:sync',
                order: 30,
                update(w: WorldApi): void {
                    for (const [id, view] of views) {
                        const body = w.get<PhysicsBody>(id, BODY);
                        if (!body) continue;
                        view.g.x = body.x;
                        view.g.y = body.y;
                    }
                },
            };

            world.addSystem(moveSystem);
            world.addSystem(collisionSystem);
            world.addSystem(syncSystem);

            // ---------------------------------------------- 输入 / 射击 / 波次

            const emitHud = (): void => {
                events.emit<ShooterHudState>(SHOOTER_HUD, {
                    score,
                    best,
                    lives,
                    bullets: world.query(SHOOTER_TAGS.bullet).length,
                    enemies: world.query(SHOOTER_TAGS.enemy).length,
                    wave: waveIndex + 1,
                    over,
                    paused,
                    frame,
                });
            };

            const clearSparks = (): void => {
                for (const spark of sparks) {
                    root.removeChild(spark.node);
                    pool.release('fx:spark', spark.node);
                }
                sparks.length = 0;
            };

            /** 结算或暂停时按 R 重开：清掉全部实体、视图、碎屑，重建玩家 */
            const restart = (): void => {
                for (const id of [...views.keys()]) {
                    releaseView(id);
                    world.destroy(id);
                }
                clearSparks();
                score = 0;
                lives = cfg.player.lives;
                over = false;
                paused = false;
                waveIndex = 0;
                waveSpawned = 0;
                spawnAcc = 0;
                fireAcc = 0;
                spawnPlayer();
                emitHud();
            };

            const updateEffects = (dtMs: number, step: number): void => {
                for (let i = sparks.length - 1; i >= 0; i -= 1) {
                    const spark = sparks[i]!;
                    spark.life -= dtMs;
                    if (spark.life <= 0) {
                        root.removeChild(spark.node);
                        pool.release('fx:spark', spark.node);
                        sparks.splice(i, 1);
                        continue;
                    }
                    spark.node.x += spark.vx * step;
                    spark.node.y += spark.vy * step;
                    spark.node.alpha = Math.max(0, spark.life / spark.maxLife);
                }

                flashAlpha = Math.max(0, flashAlpha - dtMs / 220);
                if (flashAlpha > 0) {
                    const player = world.get<PhysicsBody>(playerId, BODY);
                    if (player) {
                        flashNode.visible = true;
                        flashNode.position.set(player.x, player.y);
                        flashNode.alpha = flashAlpha;
                    }
                } else if (flashNode.visible) {
                    flashNode.visible = false;
                }
            };

            const smoothTo = (from: number, to: number, maxStep: number): number => {
                const delta = to - from;
                if (Math.abs(delta) <= maxStep) return to;
                return from + Math.sign(delta) * maxStep;
            };

            const unsubscribe = ctx.engine.onStep((dtMs) => {
                frame += 1;
                const step = dtMs / 1000;

                // 暂停/继续与重开都走 action，宿主只要在 keymap 里绑定即可
                if (!over && input.justPressed('pause')) {
                    paused = !paused;
                    emitHud();
                }
                if ((over || paused) && input.justPressed('restart')) {
                    restart();
                }

                if (background && backgroundSpeed > 0 && !paused) {
                    background.tilePosition.y += backgroundSpeed * step;
                }

                updateEffects(dtMs, step);

                if (paused) {
                    if (frame % 12 === 0) emitHud();
                    return;
                }

                const player = world.get<PhysicsBody>(playerId, BODY);
                if (player && !over) {
                    if (input.pointer.down) {
                        // 手指在飞机下方向上时不会挡住视野
                        const maxStep = cfg.player.speed * 2 * step;
                        player.x = smoothTo(player.x, input.pointer.x, maxStep);
                        player.y = smoothTo(player.y, input.pointer.y - 44, maxStep);
                    } else {
                        const axis = input.axis('move');
                        const maxStep = cfg.player.speed * step;
                        player.x += axis.x * maxStep;
                        player.y += axis.y * maxStep;
                    }
                    const r = cfg.player.radius;
                    player.x = Math.min(width - r, Math.max(r, player.x));
                    player.y = Math.min(height - r, Math.max(r, player.y));
                }

                if (over) {
                    if (frame % 6 === 0) emitHud();
                    return;
                }

                if (cfg.stress.enabled) {
                    // 维持固定数量：被销毁/出界的立刻补回，数量稳定即压力稳定
                    const bulletDeficit = cfg.stress.bullets - world.query(SHOOTER_TAGS.bullet).length;
                    const enemyDeficit = cfg.stress.enemies - world.query(SHOOTER_TAGS.enemy).length;
                    const refill = Math.min(6, Math.max(0, bulletDeficit));
                    for (let i = 0; i < refill; i += 1) {
                        spawnBullet(
                            rng.int(24, width - 24),
                            rng.int(Math.round(height * 0.4), height - 24),
                        );
                    }
                    const enemyRefill = Math.min(4, Math.max(0, enemyDeficit));
                    for (let i = 0; i < enemyRefill; i += 1) {
                        spawnEnemy(rng.int(24, width - 24), rng.int(-120, -20), cfg.enemy.baseSpeed, 999);
                    }
                } else {
                    fireAcc += dtMs;
                    while (fireAcc >= cfg.player.fireIntervalMs) {
                        fireAcc -= cfg.player.fireIntervalMs;
                        if (player) spawnBullet(player.x, player.y - cfg.player.radius - 10);
                    }

                    const wave = cfg.waves[waveIndex % cfg.waves.length]!;
                    spawnAcc += dtMs;
                    while (spawnAcc >= wave.spawnEveryMs && waveSpawned < wave.count) {
                        spawnAcc -= wave.spawnEveryMs;
                        waveSpawned += 1;
                        spawnEnemy(rng.int(30, width - 30), -30, wave.speed, wave.hp);
                    }
                    if (waveSpawned >= wave.count) {
                        waveIndex += 1;
                        waveSpawned = 0;
                        spawnAcc = 0;
                    }
                }

                if (frame % 12 === 0) emitHud();
            });

            teardown = () => {
                unsubscribe();
                world.removeSystem(moveSystem.id);
                world.removeSystem(collisionSystem.id);
                world.removeSystem(syncSystem.id);
                for (const id of [...views.keys()]) {
                    releaseView(id);
                    world.destroy(id);
                }
                clearSparks();
                flashNode.visible = false;
                root.destroy({ children: true });
            };
        },
        dispose() {
            teardown?.();
            teardown = null;
        },
    };
}
