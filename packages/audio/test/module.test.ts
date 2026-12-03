import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioApi, ModuleHost } from '@loongbones-engine/contracts';
import { createAudioModule } from '../src/module.js';

interface FakeSource {
    started: boolean;
    stopped: boolean;
    loop: boolean;
    buffer: unknown;
    onended: (() => void) | null;
    connect(node: unknown): void;
    start(): void;
    stop(): void;
}

function fakeContext(): { ctx: AudioContext; gains: { value: number }[]; sources: FakeSource[] } {
    const gains: { value: number }[] = [];
    const sources: FakeSource[] = [];
    const ctx = {
        state: 'running',
        destination: {},
        createGain() {
            const node = { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined };
            gains.push(node.gain);
            return node;
        },
        createBufferSource() {
            const source: FakeSource = {
                started: false,
                stopped: false,
                loop: false,
                buffer: null,
                onended: null,
                connect: () => undefined,
                start() {
                    source.started = true;
                },
                stop() {
                    source.stopped = true;
                    source.onended?.();
                },
            };
            sources.push(source);
            return source;
        },
        decodeAudioData: async () => ({ duration: 1 }),
        resume: async () => undefined,
        close: async () => undefined,
    };
    return { ctx: ctx as unknown as AudioContext, gains, sources };
}

function stubHost(): ModuleHost & { caps: Record<string, unknown> } {
    const caps: Record<string, unknown> = {};
    return {
        caps,
        clock: { frame: 0 } as never,
        events: {} as never,
        world: {} as never,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never,
        rng: (() => 0) as never,
        onStep: () => () => undefined,
        provide(key: string, impl: unknown) {
            caps[key] = impl;
        },
        get: () => undefined,
    } as unknown as ModuleHost & { caps: Record<string, unknown> };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('audio 模块', () => {
    it('play 异步加载并启动一次播放，结果被缓存', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
        vi.stubGlobal('fetch', fetchMock);
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const handle = api.play('/sfx/coin.wav');
        expect(handle.playing).toBe(true);
        await flush();
        expect(sources).toHaveLength(1);
        expect(sources[0]!.started).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        api.play('/sfx/coin.wav');
        await flush();
        expect(sources).toHaveLength(2);
        expect(fetchMock).toHaveBeenCalledTimes(1); // 第二个走缓存，没有重新下载
    });

    it('stop 把 handle 与音源都停掉', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const handle = api.play('/sfx/hit.wav');
        await flush();
        handle.stop();
        expect(handle.playing).toBe(false);
        expect(sources[0]!.stopped).toBe(true);
    });

    it('setVolume 作用在主增益上，且夹在 0~1', () => {
        const { ctx, gains } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        api.setVolume(0.35);
        expect(gains[gains.length - 1]!.value).toBe(0.35);
        api.setVolume(2);
        expect(gains[gains.length - 1]!.value).toBe(1);
    });

    it('加载失败不会抛到调用方，handle 变回 stopped', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(8) })));
        const { ctx } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const handle = api.play('/sfx/missing.wav');
        await flush();
        expect(handle.playing).toBe(false);
    });

    it('stopAll 停掉所有正在播放的声音', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        api.play('/a.wav');
        api.play('/b.wav');
        await flush();
        expect(sources).toHaveLength(2);
        api.stopAll();
        expect(sources.every((s) => s.stopped)).toBe(true);
    });
});
