import { createAudioModule } from '@loongbones-engine/audio';
import { KeyboardInput } from '@loongbones-engine/input';
import { createGame } from '@loongbones-engine/plugin-sdk';
import { pixiRenderer } from '@loongbones-engine/renderer-pixi';
import { createSplash } from '@loongbones-engine/splash';
import { createStorageModule } from '@loongbones-engine/storage';
import {
    TOWER_DEFENSE_HUD,
    createTowerDefenseConfig,
    createTowerDefensePlugin,
    type TowerDefenseHudState,
} from '@loongbones-engine/template-tower-defense';
import gameConfig from '../game.config.json';

const WIDTH = 700;
const HEIGHT = 600;

const hudEl = document.getElementById('hud')!;
const levelId = Math.max(1, Number(new URLSearchParams(location.search).get('level') ?? 1) || 1);

async function main(): Promise<void> {
    const splash = createSplash({ logoSrc: null, title: 'TOWER', subtitle: 'DEFENSE' });

    window.addEventListener('error', (event) => {
        hudEl.style.color = '#ff7b72';
        hudEl.textContent = `页面错误：${event.message}`;
    });

    const input = new KeyboardInput({
        actions: { pause: ['KeyP', 'Escape'], restart: ['KeyR'], debug: ['F1'] },
    });

    const game = await createGame({
        renderer: async (opts) => pixiRenderer({ ...opts, parent: document.body }),
        rendererOptions: { designWidth: WIDTH, designHeight: HEIGHT, fit: 'fit', background: '#0b0d12' },
        config: createTowerDefenseConfig(gameConfig),
        input,
        preload: async (report) => {
            const files = ['/level.json', '/balance.json'];
            let settled = 0;
            await Promise.all(
                files.map(async (url) => {
                    try {
                        const res = await fetch(url);
                        if (!res.ok) throw new Error(`${url} → ${res.status}`);
                        await res.arrayBuffer();
                    } finally {
                        settled += 1;
                        report(settled / files.length, 'ASSETS');
                    }
                }),
            );
        },
        modules: [
            createStorageModule({ namespace: 'tower-defense' }),
            createAudioModule({ masterVolume: 0.8 }),
        ],
        plugins: [createTowerDefensePlugin({ width: WIDTH, height: HEIGHT, level: levelId })],
        engine: { stepMs: 1000 / 60 },
        splash,
    });

    let state: TowerDefenseHudState | null = null;
    const paint = (): void => {
        if (!state) return;
        hudEl.textContent =
            `第 ${state.levelId} 关 · 生命 ${state.lives} · 金币 ${state.cash} · ${state.waves} 波\n` +
            `路径 ${state.paths} 条 · 塔位 ${state.slots} 个`;
    };

    game.ctx.events.on<TowerDefenseHudState>(TOWER_DEFENSE_HUD, (next) => {
        state = next;
        paint();
    });
    game.renderer.onFrame(paint);

    await game.start();
    paint();
}

void main().catch((error: unknown) => {
    hudEl.style.color = '#ff7b72';
    hudEl.textContent = `启动失败：${(error as Error).message}`;
});
