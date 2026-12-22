import { describe, expect, it } from 'vitest';
import type { SpawnData, WaveData } from '../src/level.js';
import { createWaveDirector, type WaveSpawnEvent } from '../src/systems/waves.js';

const STEP = 1000 / 60;

/** 造一支 spawn 组：只写关心的字段，其余按 schema 默认补齐 */
function spawn(type: string, count: number, everyMs: number, extra: Partial<SpawnData> = {}): SpawnData {
    return { type, count, everyMs, gapAfterMs: 0, groupSize: 0, path: 0, ...extra };
}

function wave(spawns: SpawnData[], delayMs = 0, notify?: string): WaveData {
    return { delayMs, spawns, notify };
}

describe('WaveDirector', () => {
    it('第一波等玩家点「下一波」', () => {
        const waves = [wave([spawn('goblin', 1, 0)])];
        const cold = createWaveDirector({ waves, onSpawn: () => undefined });
        for (let i = 0; i < 120; i += 1) cold.update(STEP);
        expect(cold.pending).toBe(1);
        expect(cold.waitingForStart).toBe(true);

        const starts: number[] = [];
        const hot = createWaveDirector({ waves, onSpawn: () => undefined, onWaveStart: (w) => starts.push(w) });
        hot.start();
        for (let i = 0; i < 10; i += 1) hot.update(STEP);
        expect(starts).toEqual([0]);
        expect(hot.pending).toBe(0);
    });

    it('同一波内多组严格串行，组间等 gapAfterMs', () => {
        const waves = [wave([spawn('a', 2, 100, { gapAfterMs: 500 }), spawn('b', 1, 100)])];
        const spawns: WaveSpawnEvent[] = [];
        const d = createWaveDirector({ waves, onSpawn: (e) => spawns.push(e) });
        d.start();
        for (let i = 0; i < 200; i += 1) d.update(STEP); // ~3.3s
        expect(spawns.map((s) => s.type)).toEqual(['a', 'a', 'b']);
        // b 必须晚于 a 的最后一只 500ms 以上
        expect(spawns[2]!.index).toBe(1);
    });

    it('交替组：先 type，每 groupSize 只翻一次面', () => {
        const waves = [wave([spawn('goblin', 6, 50, { auxType: 'orc', groupSize: 2 })])];
        const spawns: WaveSpawnEvent[] = [];
        const d = createWaveDirector({ waves, onSpawn: (e) => spawns.push(e) });
        d.start();
        for (let i = 0; i < 120; i += 1) d.update(STEP);
        expect(spawns.map((s) => s.type)).toEqual(['goblin', 'goblin', 'orc', 'orc', 'goblin', 'goblin']);
    });

    it('delayMs == 0 的波与上一波同时开（并行）', () => {
        const waves = [wave([spawn('a', 1, 0)]), wave([spawn('b', 1, 0)], 0)];
        const spawns: WaveSpawnEvent[] = [];
        const d = createWaveDirector({ waves, onSpawn: (e) => spawns.push(e) });
        d.start();
        for (let i = 0; i < 10; i += 1) d.update(STEP);
        expect(spawns.map((s) => s.type).sort()).toEqual(['a', 'b']);
        expect(d.wave).toBe(2);
    });

    it('delayMs 从上一波刷完之后开始计', () => {
        const waves = [
            wave([spawn('a', 1, 0)]),
            wave([spawn('b', 1, 500)], 1000),
        ];
        const d = createWaveDirector({ waves, onSpawn: () => undefined });
        d.start();
        // 上一波第一帧就出完，之后要等 1000ms 才开第二波
        for (let i = 0; i < 40; i += 1) d.update(STEP); // ~667ms
        expect(d.wave).toBe(1);
        for (let i = 0; i < 30; i += 1) d.update(STEP); // ~1167ms
        expect(d.wave).toBe(2);
        expect(d.pending).toBe(1); // 开波了但第一只还没到
        for (let i = 0; i < 40; i += 1) d.update(STEP); // ~1833ms
        expect(d.pending).toBe(0);
    });

    it('pending 与 done 反映全场存量', () => {
        const waves = [wave([spawn('a', 3, 100)])];
        const d = createWaveDirector({ waves, onSpawn: () => undefined });
        expect(d.pending).toBe(3);
        expect(d.done).toBe(false);
        d.start();
        for (let i = 0; i < 60; i += 1) d.update(STEP);
        expect(d.pending).toBe(0);
        expect(d.done).toBe(true);
    });

    it('setSpeed 缩放整体时间', () => {
        const waves = [wave([spawn('a', 3, 300)])];
        const spawns: WaveSpawnEvent[] = [];
        const d = createWaveDirector({ waves, onSpawn: (e) => spawns.push(e) });
        d.start();
        d.setSpeed(4);
        for (let i = 0; i < 12; i += 1) d.update(STEP); // 200ms 真实 = 800ms 逻辑
        expect(spawns.length).toBe(2);
        for (let i = 0; i < 6; i += 1) d.update(STEP); // 300ms 真实 = 1200ms 逻辑
        expect(spawns.length).toBe(3);
    });

    it('pause 期间不推进，resume 后继续', () => {
        const waves = [wave([spawn('a', 2, 500)])];
        const spawns: WaveSpawnEvent[] = [];
        const d = createWaveDirector({ waves, onSpawn: (e) => spawns.push(e) });
        d.start();
        for (let i = 0; i < 36; i += 1) d.update(STEP); // ~600ms：第一只已出
        expect(spawns).toHaveLength(1);
        d.pause();
        for (let i = 0; i < 120; i += 1) d.update(STEP);
        expect(spawns).toHaveLength(1);
        d.resume();
        for (let i = 0; i < 40; i += 1) d.update(STEP);
        expect(spawns).toHaveLength(2);
    });

    it('提前叫下一波只在没有活跃波时生效', () => {
        const waves = [wave([spawn('a', 4, 1000)]), wave([spawn('b', 1, 0)], 5000)];
        const d = createWaveDirector({ waves, onSpawn: () => undefined });
        d.start();
        expect(d.next()).toBe(false); // 第一波还在刷
        for (let i = 0; i < 300; i += 1) d.update(STEP); // 刷完
        expect(d.next()).toBe(true);
        for (let i = 0; i < 10; i += 1) d.update(STEP);
        expect(d.wave).toBe(2);
    });
});
