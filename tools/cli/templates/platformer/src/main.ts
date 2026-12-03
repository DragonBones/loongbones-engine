import { KeyboardInput, VirtualPad } from '@loongbones-engine/input';
import { createAudioModule } from '@loongbones-engine/audio';
import { createGame } from '@loongbones-engine/plugin-sdk';
import { pixiRenderer, type PixiRendererHandle } from '@loongbones-engine/renderer-pixi';
import { createSplash } from '@loongbones-engine/splash';
import { createStorageModule } from '@loongbones-engine/storage';
import {
    PLATFORMER_HUD,
    createPlatformerConfig,
    createPlatformerPlugin,
    type PlatformerHudState,
} from '@loongbones-engine/template-platformer';
import gameConfig from '../game.config.json';

const WIDTH = 960;
const HEIGHT = 540;

const hudEl = document.getElementById('hud')!;

async function main(): Promise<void> {
    // 第一行就起启动画面：后面所有 await 期间页面上都得有东西
    const splash = createSplash({ logoSrc: '/brand/loongbones-mark.png' });

    window.addEventListener('error', (event) => {
        hudEl.textContent = `页面错误：${event.message}`;
        hudEl.style.color = '#ff7b72';
    });
    window.addEventListener('unhandledrejection', (event) => {
        hudEl.textContent = `未捕获 Promise：${String((event.reason as Error)?.message ?? event.reason)}`;
        hudEl.style.color = '#ff7b72';
    });

    const config = createPlatformerConfig(gameConfig);

    let handle: PixiRendererHandle | null = null;
    const input = new KeyboardInput({
        actions: {
            left: ['KeyA', 'ArrowLeft'],
            right: ['KeyD', 'ArrowRight'],
            jump: ['Space', 'KeyW', 'ArrowUp'],
            pause: ['KeyP', 'Escape'],
            restart: ['KeyR'],
            debug: ['F1'],
        },
        axes: {
            move: {
                x: { positive: 'right', negative: 'left' },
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
        // 启动画面进度来自真实资源下载：文件数走完就到 100%，失败按启动失败处理
        preload: async (report) => {
            const files = [
                '/level.json',
                '/assets/sfx/bgm.wav',
                '/assets/sfx/coin.wav',
                '/assets/sfx/hurt.wav',
                '/assets/sfx/jump.wav',
                '/assets/sfx/land.wav',
                '/assets/sfx/pause.wav',
                '/assets/sfx/win.wav',
                '/brand/loongbones-mark.png',
            ];
            let settled = 0;
            await Promise.all(files.map(async (url) => {
                try {
                    const res = await fetch(url);
                    if (!res.ok) throw new Error(`${url} → ${res.status}`);
                    await res.arrayBuffer();
                }
                finally {
                    settled += 1;
                    report(settled / files.length, 'ASSETS');
                }
            }));
        },
        modules: [
            createStorageModule({ namespace: 'platformer' }),
            createAudioModule({ masterVolume: 0.8 }),
        ],
        plugins: [createPlatformerPlugin({ width: WIDTH, height: HEIGHT })],
        engine: { stepMs: 1000 / 60 },
        splash,
    });

    let hud: PlatformerHudState | null = null;

    // 触摸设备自动出现虚拟摇杆；桌面端可用 ?pad=1 强制显示，方便调试
    const pad = new VirtualPad(input, {
        force: new URLSearchParams(location.search).get('pad') === '1',
    });
    window.addEventListener('pagehide', () => pad.destroy());

    const paint = (): void => {
        const coins = hud?.coins ?? 0;
        const lives = hud?.lives ?? 0;
        const best = hud?.best ?? 0;
        const progress = Math.round((hud?.progress ?? 0) * 100);
        const seconds = ((hud?.timeMs ?? 0) / 1000).toFixed(1);
        let extra = '';
        if (hud?.status === 'dead') extra = '\nGAME OVER · R 重开';
        else if (hud?.status === 'cleared') extra = '\n通关！R 重开';
        else if (hud?.status === 'paused') extra = '\n已暂停 · P 继续 · R 重开';

        hudEl.textContent =
            `金币 ${coins} · 生命 ${lives} · 最高 ${best}\n` +
            `进度 ${progress}% · 时间 ${seconds}s${extra}`;
    };

    game.ctx.events.on<PlatformerHudState>(PLATFORMER_HUD, (state) => {
        hud = state;
        paint();
    });
    game.renderer.onFrame(paint);

    await game.start();
    paint();
}

void main().catch((error: unknown) => {
    hudEl.textContent = `启动失败：${(error as Error).message}`;
    hudEl.style.color = '#ff7b72';
});
