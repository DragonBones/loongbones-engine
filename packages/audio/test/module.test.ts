import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioApi, ModuleHost } from '@loongbones-engine/contracts';
import { createAudioModule } from '../src/module.js';

interface FakeSource {
    started: boolean;
    stopped: boolean;
    loop: boolean;
    buffer: unknown;
    /** 假宿主照样给 playbackRate，用来验证按力度变调（real ctx 里是 AudioParam） */
    playbackRate: { value: number };
    startOffset: number;
    onended: (() => void) | null;
    connect(node: unknown): void;
    start(when?: number, offset?: number): void;
    stop(): void;
}

function fakeContext(): { ctx: AudioContext; gains: { value: number }[]; sources: FakeSource[] } {
    const gains: { value: number }[] = [];
    const sources: FakeSource[] = [];
    const ctx = {
        state: 'running',
        currentTime: 0,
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
                playbackRate: { value: 1 },
                startOffset: 0,
                onended: null,
                connect: () => undefined,
                start(_when?: number, offset?: number) {
                    source.started = true;
                    source.startOffset = offset ?? 0;
                },
                stop() {
                    source.stopped = true;
                    source.onended?.();
                },
            };
            sources.push(source);
            return source;
        },
        decodeAudioData: async () => ({ duration: 8 }),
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

    it('rate 在起播前与起播后都能改（同一个音效按力度变调）', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const handle = api.play('/sfx/jump.wav', { rate: 1.3 });
        expect(handle.playing).toBe(true);
        await flush();
        expect(sources[0]!.playbackRate.value).toBeCloseTo(1.3);

        handle.setRate(0.8);
        expect(sources[0]!.playbackRate.value).toBeCloseTo(0.8);
    });

    it('setVolume 作用在主增益上，且夹在 0~1', () => {
        const { ctx, gains } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        api.setVolume(0.35);
        // 总线是 master(0) → sfx(1) / music(2)：主音量落在第一个增益上
        expect(gains[0]!.value).toBe(0.35);
        api.setVolume(2);
        expect(gains[0]!.value).toBe(1);
    });

    it('音效与音乐走不同总线，音量互不影响', () => {
        const { ctx, gains } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        api.setSfxVolume(0.2);
        api.setMusicVolume(0.8);
        expect(gains[0]!.value).toBe(1); // 主
        expect(gains[1]!.value).toBe(0.2); // 音效
        expect(gains[2]!.value).toBe(0.8); // 音乐
    });

    it('静音把三条总线都压到 0，取消静音恢复各自设定', () => {
        const { ctx, gains } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        api.setSfxVolume(0.5);
        api.setMusicVolume(0.5);
        api.setMuted(true);
        expect(api.muted).toBe(true);
        expect(gains.every((g) => g.value === 0)).toBe(true);

        api.setMuted(false);
        expect(gains[0]!.value).toBe(1);
        expect(gains[1]!.value).toBe(0.5);
        expect(gains[2]!.value).toBe(0.5);
    });

    it('ended 在 stop 之后 resolve', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
        const { ctx } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const handle = api.play('/sfx/a.wav');
        await flush();
        let done = false;
        void handle.ended.then(() => {
            done = true;
        });
        handle.stop();
        await flush();
        expect(done).toBe(true);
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

describe('BGM 通道', () => {
    const okFetch = () =>
        vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));

    it('加载后开始循环播放，同一 URL 复用同一个 handle', async () => {
        vi.stubGlobal('fetch', okFetch());
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const track = api.music('/bgm.wav', { volume: 0.4 });
        await flush();
        expect(sources).toHaveLength(1);
        expect(sources[0]!.loop).toBe(true);
        expect(sources[0]!.startOffset).toBe(0);
        expect(track.playing).toBe(true);

        expect(api.music('/bgm.wav')).toBe(track);
        expect(sources).toHaveLength(1);
    });

    it('暂停记录已播进度，恢复从偏移处继续', async () => {
        vi.stubGlobal('fetch', okFetch());
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;
        const clock = ctx as unknown as { currentTime: number };

        const track = api.music('/bgm.wav');
        await flush();
        clock.currentTime = 3;
        track.pause();
        expect(track.paused).toBe(true);
        expect(track.playing).toBe(false);
        expect(sources[0]!.stopped).toBe(true);

        clock.currentTime = 5;
        track.resume();
        expect(track.paused).toBe(false);
        expect(sources).toHaveLength(2);
        expect(sources[1]!.startOffset).toBeCloseTo(3, 5);
        expect(track.playing).toBe(true);
    });

    it('换曲目会停掉旧的一首', async () => {
        vi.stubGlobal('fetch', okFetch());
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const first = api.music('/a.wav');
        await flush();
        const second = api.music('/b.wav');
        expect(first.playing).toBe(false);
        expect(sources[0]!.stopped).toBe(true);

        await flush();
        expect(second.playing).toBe(true);
        expect(sources).toHaveLength(2);
    });

    it('音量夹在 0~1，并且走音乐自己的增益', async () => {
        vi.stubGlobal('fetch', okFetch());
        const { ctx, gains } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const track = api.music('/bgm.wav', { volume: 2 });
        await flush();
        const musicGain = gains[gains.length - 1]!;
        expect(musicGain.value).toBe(1);

        track.setVolume(-0.5);
        expect(musicGain.value).toBe(0);
    });

    it('加载中暂停不会启动，加载失败也不抛', async () => {
        vi.stubGlobal('fetch', okFetch());
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        const track = api.music('/bgm.wav');
        track.pause();
        await flush();
        expect(sources).toHaveLength(0);
        track.resume();
        expect(sources).toHaveLength(1);
        expect(sources[0]!.startOffset).toBe(0);

        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(8) })));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const broken = api.music('/missing.wav');
        await flush();
        expect(broken.playing).toBe(false);
        warn.mockRestore();
    });

    it('queueMusic 等这一圈播完才切歌', async () => {
        vi.useFakeTimers();
        try {
            vi.stubGlobal('fetch', okFetch());
            const { ctx, sources } = fakeContext();
            const host = stubHost();
            createAudioModule({ context: ctx }).setup(host);
            const api = host.caps.audio as AudioApi;

            const first = api.music('/one.wav');
            await vi.advanceTimersByTimeAsync(20);
            expect(sources).toHaveLength(1);
            const seen: string[] = [];
            first.onEnded(() => seen.push(first.time.toFixed(2)));

            api.queueMusic('/two.wav');
            await vi.advanceTimersByTimeAsync(1000); // 曲长 8s，还不到切换点
            expect(sources).toHaveLength(1);

            await vi.advanceTimersByTimeAsync(8000);
            expect(seen).toHaveLength(1); // 一圈播完回调了一次
            expect(sources[0]!.stopped).toBe(true);
            expect(sources).toHaveLength(2);
            expect(sources[1]!.loop).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('preload 先把曲目解码好，之后播放不再下载', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
        vi.stubGlobal('fetch', fetchMock);
        const { ctx, sources } = fakeContext();
        const host = stubHost();
        createAudioModule({ context: ctx }).setup(host);
        const api = host.caps.audio as AudioApi;

        await api.preload(['/a.wav', '/b.wav']);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        api.music('/a.wav');
        await flush();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(sources).toHaveLength(1);
    });
});
