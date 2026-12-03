import type { AudioApi, AudioHandle, AudioMusicHandle, Module } from '@loongbones-engine/contracts';

export interface AudioModuleOptions {
    /** 主音量（0~1），默认 1 */
    masterVolume?: number;
    /** 覆盖音频上下文，测试或宿主已创建 AudioContext 时使用 */
    context?: AudioContext;
}

interface PlayOptions {
    loop?: boolean;
    volume?: number;
}

interface ActiveVoice {
    stop(): void;
}

interface MusicState {
    url: string;
    loop: boolean;
    volume: number;
    buffer: AudioBuffer | null;
    node: AudioBufferSourceNode | null;
    gain: GainNode | null;
    startedAt: number;
    offset: number;
    paused: boolean;
    stopped: boolean;
    handle: AudioMusicHandle | null;
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * 音频模块：`play(url)` 即发即用，加载与解码自动缓存。
 *
 * - 同一个 URL 只解码一次，重复播放复用 AudioBuffer。
 * - 浏览器要求用户手势后才能出声，`play` 里发现上下文 suspended 会尝试 resume，
 *   首次点击/按键触发的音效因此能正常响。
 * - `play` 是同步返回 handle 的：网络还在加载时 `playing` 先当 true，
 *   加载失败或 stop 之后变 false，调用方不必 await。
 */
export function createAudioModule(options: AudioModuleOptions = {}): Module<'audio'> {
    const buffers = new Map<string, Promise<AudioBuffer>>();
    const voices = new Set<ActiveVoice>();

    let context: AudioContext | null = options.context ?? null;
    let master: GainNode | null = null;
    let volume = options.masterVolume ?? 1;
    let music: MusicState | null = null;
    let disposed = false;
    const ownsContext = !options.context;

    const attachMaster = (ctx: AudioContext): GainNode => {
        if (!master) {
            master = ctx.createGain();
            master.gain.value = volume;
            master.connect(ctx.destination);
        }
        return master;
    };

    const ensureContext = (): AudioContext => {
        if (!context) context = new AudioContext();
        attachMaster(context);
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
        return context;
    };

    /**
     * 浏览器只在「用户手势」的同一个任务里允许 resume。
     * 玩法里播音效都是在 ticker 里（不算手势），所以要在第一次点击/按键时把它解锁。
     */
    const unlock = (): void => {
        if (!context || disposed) return;
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
    };

    const load = (url: string): Promise<AudioBuffer> => {
        const cached = buffers.get(url);
        if (cached) return cached;
        const task = (async () => {
            const ctx = ensureContext();
            const response = await fetch(url);
            if (!response.ok) throw new Error(`音频加载失败 ${response.status}: ${url}`);
            const data = await response.arrayBuffer();
            return await ctx.decodeAudioData(data);
        })();
        buffers.set(url, task);
        task.catch(() => buffers.delete(url));
        return task;
    };

    const api: AudioApi = {
        play(url: string, playOptions: PlayOptions = {}): AudioHandle {
            let source: AudioBufferSourceNode | null = null;
            let stopped = false;
            let playing = true;

            const voice: ActiveVoice = {
                stop(): void {
                    stopped = true;
                    playing = false;
                    voices.delete(voice);
                    try {
                        source?.stop();
                    } catch {
                        /* 还没 start 或已停止 */
                    }
                    source = null;
                },
            };

            const handle: AudioHandle = {
                get playing(): boolean {
                    return playing;
                },
                stop(): void {
                    voice.stop();
                },
            };

            load(url)
                .then((buffer) => {
                    if (stopped || disposed) return;
                    const ctx = ensureContext();
                    const node = ctx.createBufferSource();
                    node.buffer = buffer;
                    node.loop = playOptions.loop ?? false;
                    const gain = ctx.createGain();
                    gain.gain.value = playOptions.volume ?? 1;
                    node.connect(gain);
                    gain.connect(master!);
                    node.onended = () => {
                        playing = false;
                        voices.delete(voice);
                    };
                    source = node;
                    node.start();
                    voices.add(voice);
                })
                .catch((error: unknown) => {
                    playing = false;
                    voices.delete(voice);
                    console.warn(`[audio] ${String((error as Error)?.message ?? error)}`);
                });

            return handle;
        },
        setVolume(value: number): void {
            volume = Math.max(0, Math.min(1, value));
            if (master) master.gain.value = volume;
            else if (context) attachMaster(context).gain.value = volume;
        },
        stopAll(): void {
            for (const voice of [...voices]) voice.stop();
            voices.clear();
            music?.handle?.stop();
        },
        music(url: string, musicOptions: { loop?: boolean; volume?: number } = {}): AudioMusicHandle {
            if (music && music.url === url && !music.stopped) return music.handle as AudioMusicHandle;
            music?.handle?.stop();

            const state: MusicState = {
                url,
                loop: musicOptions.loop ?? true,
                volume: clamp01(musicOptions.volume ?? 1),
                buffer: null,
                node: null,
                gain: null,
                startedAt: 0,
                offset: 0,
                paused: false,
                stopped: false,
                handle: null,
            };

            const startNode = (offset: number): void => {
                if (!state.buffer || state.stopped || state.paused) return;
                const ctx = ensureContext();
                if (!state.gain) {
                    state.gain = ctx.createGain();
                    state.gain.gain.value = state.volume;
                    state.gain.connect(master as GainNode);
                }
                const node = ctx.createBufferSource();
                node.buffer = state.buffer;
                node.loop = state.loop;
                node.connect(state.gain);
                node.onended = () => {
                    if (state.node === node) state.node = null;
                };
                state.node = node;
                state.startedAt = ctx.currentTime;
                const duration = state.buffer.duration;
                // 循环曲目暂停很久后再恢复，偏移要绕回曲内，否则 start 会直接抛
                const from = duration > 0 ? offset % duration : 0;
                node.start(0, from);
            };

            const handle: AudioMusicHandle = {
                get playing(): boolean {
                    return state.node !== null && !state.paused && !state.stopped;
                },
                get paused(): boolean {
                    return state.paused;
                },
                setVolume(value: number): void {
                    state.volume = clamp01(value);
                    if (state.gain) state.gain.gain.value = state.volume;
                },
                pause(): void {
                    if (state.stopped || state.paused) return;
                    if (state.node && context) state.offset += context.currentTime - state.startedAt;
                    state.paused = true;
                    if (state.node) {
                        try {
                            state.node.stop();
                        }
                        catch {
                            /* 还没 start */
                        }
                        state.node = null;
                    }
                },
                resume(): void {
                    if (state.stopped || !state.paused) return;
                    state.paused = false;
                    if (state.buffer) startNode(state.offset);
                },
                stop(): void {
                    if (state.stopped) return;
                    state.stopped = true;
                    state.paused = false;
                    if (state.node) {
                        try {
                            state.node.stop();
                        }
                        catch {
                            /* 还没 start */
                        }
                        state.node = null;
                    }
                    state.gain?.disconnect();
                    state.gain = null;
                    if (music === state) music = null;
                },
            };

            state.handle = handle;
            music = state;

            load(url)
                .then((buffer) => {
                    if (state.stopped) return;
                    state.buffer = buffer;
                    if (!state.paused) startNode(0);
                })
                .catch((error: unknown) => {
                    state.stopped = true;
                    console.warn(`[audio] BGM 加载失败 ${url}: ${String((error as Error)?.message ?? error)}`);
                });

            return handle;
        },
    };

    return {
        id: 'audio',
        provides: ['audio'],
        setup(host) {
            host.provide('audio', api);
            if (typeof document !== 'undefined') {
                document.addEventListener('pointerdown', unlock, { once: true });
                document.addEventListener('keydown', unlock, { once: true });
            }
        },
        dispose() {
            disposed = true;
            if (typeof document !== 'undefined') {
                document.removeEventListener('pointerdown', unlock);
                document.removeEventListener('keydown', unlock);
            }
            api.stopAll();
            buffers.clear();
            master?.disconnect();
            master = null;
            if (ownsContext && context) {
                void context.close().catch(() => undefined);
                context = null;
            }
        },
    };
}
