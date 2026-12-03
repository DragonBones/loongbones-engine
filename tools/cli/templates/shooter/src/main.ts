import { KeyboardInput } from '@loongbones-engine/input';
import { createAudioModule } from '@loongbones-engine/audio';
import { createStorageModule } from '@loongbones-engine/storage';
import { createAabbPhysicsModule } from '@loongbones-engine/physics-aabb';
import { createGame } from '@loongbones-engine/plugin-sdk';
import { pixiRenderer, type PixiRendererHandle } from '@loongbones-engine/renderer-pixi';
import {
    SHOOTER_HUD,
    createShooterConfig,
    createShooterPlugin,
    type ShooterHudState,
} from '@loongbones-engine/template-shoot-em-up';
import { createFairyGuiModule, GComponent, GTextField } from '@loongbones-engine/ui-fairygui';
import type { GamePlugin, UiApi } from '@loongbones-engine/contracts';
import gameConfig from '../game.config.json';

const WIDTH = 480;
const HEIGHT = 720;

/** HUD 用 FairyGUI 画，不依赖 .fui 资源包，全部代码构造 */
function createHudPlugin(): GamePlugin<{ ui: UiApi }> {
    let unsubscribe: (() => void) | null = null;

    return {
        id: 'shooter-hud',
        requires: ['ui'],
        setup(ctx) {
            const layer = ctx.caps.ui.layer('hud').native as GComponent;

            const makeText = (size: number, color: number, x: number, y: number): GTextField => {
                const t = new GTextField();
                t.fontSize = size;
                t.color = color;
                t.x = x;
                t.y = y;
                layer.addChild(t);
                return t;
            };

            const score = makeText(20, 0xffffff, 16, 12);
            score.text = '分数 0';

            const lives = makeText(18, 0xef7a72, 16, 44);
            lives.text = '♥♥♥';

            const wave = makeText(16, 0x9fb0c6, WIDTH - 110, 14);
            wave.text = '波次 1';

            const best = makeText(14, 0xffd166, WIDTH - 110, 40);
            best.text = '最高 0';

            const overtime = makeText(28, 0xffd166, 150, 320);
            overtime.text = 'GAME OVER';
            overtime.visible = false;

            const paused = makeText(24, 0xffd166, 156, 320);
            paused.text = '已暂停';
            paused.visible = false;

            const resume = makeText(15, 0x9fb0c6, 176, 356);
            resume.text = 'P 继续 · R 重开';
            resume.visible = false;

            unsubscribe = ctx.events.on<ShooterHudState>(SHOOTER_HUD, (state) => {
                score.text = `分数 ${state.score}`;
                lives.text = '♥'.repeat(state.lives) || '—';
                wave.text = `波次 ${state.wave} · 弹 ${state.bullets} · 敌 ${state.enemies}`;
                best.text = `最高 ${state.best}`;
                overtime.visible = state.over;
                // 结算时 GAME OVER 已经占了同一行，只补重开提示
                paused.visible = state.paused;
                resume.visible = state.paused || state.over;
                resume.text = state.paused ? 'P 继续 · R 重开' : 'R 重开';
            });
        },
        dispose() {
            unsubscribe?.();
            unsubscribe = null;
        },
    };
}

async function main(): Promise<void> {
    // game.config.json 是这份工程唯一要改的地方；波形、速度、生命都在这里
    const config = createShooterConfig(gameConfig);

    let handle: PixiRendererHandle | null = null;
    const input = new KeyboardInput({
        actions: {
            up: ['KeyW', 'ArrowUp'],
            down: ['KeyS', 'ArrowDown'],
            left: ['KeyA', 'ArrowLeft'],
            right: ['KeyD', 'ArrowRight'],
            pause: ['KeyP', 'Escape'],
            restart: ['KeyR'],
        },
        axes: {
            move: {
                x: { positive: 'right', negative: 'left' },
                y: { positive: 'down', negative: 'up' },
            },
        },
        toDesign: (x, y) => (handle ? handle.toDesignSpace(x, y) : { x, y }),
    });

    const game = await createGame({
        renderer: async (opts) => {
            handle = await pixiRenderer({ ...opts, parent: document.body });
            return handle;
        },
        rendererOptions: {
            designWidth: WIDTH,
            designHeight: HEIGHT,
            fit: 'fit',
            background: '#0b0d12',
        },
        config,
        input,
        modules: [
            createAabbPhysicsModule({ cellSize: 64 }),
            createAudioModule({ masterVolume: 0.6 }),
            createStorageModule({ namespace: 'shooter' }),
            createFairyGuiModule({ width: WIDTH, height: HEIGHT }),
        ],
        plugins: [createShooterPlugin({ width: WIDTH, height: HEIGHT }), createHudPlugin()],
        engine: { stepMs: 1000 / 60 },
    });

    await game.start();
}

void main().catch((error: unknown) => {
    console.error(error);
});
