import type { AudioApi, AudioHandle, AudioMusicHandle, AudioMusicOptions, Module } from '@loongbones-engine/contracts';

export interface AudioModuleOptions {
    /** 主音量（0~1），默认 1；音效与音乐都在它之下 */
    masterVolume?: number;
    /** 音效总线音量，默认 1 */
    sfxVolume?: number;
    /** 音乐总线音量，默认 1 */
    musicVolume?: number;
    /** 覆盖音频上下文，测试或宿主已创建 AudioContext 时使用 */
    context?: AudioContext;
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * 把增益过渡到目标值。`AudioParam` 的调度接口在真实浏览器里一定有，
 * 但测试/无头环境可能只给了个 `.value`，所以缺接口时退化成直接赋值。
 */
const rampGain = (param: AudioParam, to: number, seconds: number, ctx: AudioContext): void => {
    if (typeof param.setValueAtTime !== 'function' || typeof param.linearRampToValueAtTime !== 'function') {
        param.value = to;
        return;
    }
    const from = param.value;
    param.cancelScheduledValues?.(ctx.currentTime);
    param.setValueAtTime(from, ctx.currentTime);
    param.linearRampToValueAtTime(to, ctx.currentTime + Math.max(0, seconds));
};

interface MusicState {
    url: string;
    loop: boolean;
    volume: number;
    buffer: AudioBuffer | null;
    node: AudioBufferSourceNode | null;
    gain: GainNode | null;
    /** 本轮（当前这一圈）的启动时间；切歌或重新循环时刷新 */
    startedAt: number;
    /** 本轮起播时在曲内的偏移（暂停恢复用），参与「这一圈还剩多久」的计算 */
    offset: number;
    /** 跨暂停累计的已播时长（秒） */
    elapsed: number;
    paused: boolean;
    stopped: boolean;
    /** 到曲末要切的下一首（原作 Sequencer 的 playSequence(next, 0, false)） */
    queue: { url: string; opts: AudioMusicOptions } | null;
    timer: ReturnType<typeof setTimeout> | null;
    listeners: Set<() => void>;
    handle: AudioMusicHandle | null;
    /** 正在做音量过渡，setVolume 不要硬改 gain */
    fading: boolean;
}

/**
 * 音频模块：`play(url)` 即发即用，加载与解码自动缓存。
 *
 * 通道结构是 `master → (sfx / music)` 两条总线，两路音量各自可调：
 * 音效随时插播、音乐单独淡入淡出，不用互相迁就。
 *
 * - 同一个 URL 只解码一次，重复播放复用 AudioBuffer；`preload` 提前解码。
 * - 浏览器要求用户手势后才能出声：`play` 里发现上下文 suspended 会尝试 resume，
 *   并且每次点击/按键都会再试一次（标签页切回来也会处在 suspended）。
 * - `play` 同步返回 handle：加载中 `playing` 先当 true，播完/stop 后转 false，
 *   `ended` 在两种情况下都会 resolve，连播不需要轮询。
 * - 音乐有「这一圈播完再切」的排队能力（`queueMusic`）与淡入淡出（`fade` / `fadeTo`）。
 */
export function createAudioModule(options: AudioModuleOptions = {}): Module<'audio'> {
    const buffers = new Map<string, Promise<AudioBuffer>>();
    const voices = new Set<{ stop(): void }>();

    let context: AudioContext | null = options.context ?? null;
    let master: GainNode | null = null;
    let sfxBus: GainNode | null = null;
    let musicBus: GainNode | null = null;
    let volume = clamp01(options.masterVolume ?? 1);
    let sfxVolume = clamp01(options.sfxVolume ?? 1);
    let musicVolume = clamp01(options.musicVolume ?? 1);
    let muted = false;
    let music: MusicState | null = null;
    let disposed = false;
    const ownsContext = !options.context;

    /** 三个音量合成后的实际增益：静音时统一为 0，但各总线记住自己的设定值 */
    const gainOf = (value: number): number => (muted ? 0 : clamp01(value));

    const attachBuses = (ctx: AudioContext): void => {
        if (master) return;
        master = ctx.createGain();
        master.gain.value = gainOf(volume);
        master.connect(ctx.destination);
        sfxBus = ctx.createGain();
        sfxBus.gain.value = gainOf(sfxVolume);
        sfxBus.connect(master);
        musicBus = ctx.createGain();
        musicBus.gain.value = gainOf(musicVolume);
        musicBus.connect(master);
    };

    const ensureContext = (): AudioContext => {
        if (!context) context = new AudioContext();
        attachBuses(context);
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
        return context;
    };

    /**
     * 浏览器只在「用户手势」的同一个任务里允许 resume。
     * 玩法里播音效都是在 ticker 里（不算手势），所以每次点击/按键都要把上下文拉起来。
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

    // ————————————————————————————— 音乐 —————————————————————————————

    const clearTimer = (state: MusicState): void => {
        if (state.timer !== null) clearTimeout(state.timer);
        state.timer = null;
    };

    /** 曲末（或这一圈末）的定时：loop 时重排下一圈，非 loop 时置为结束 */
    const scheduleTick = (state: MusicState): void => {
        clearTimer(state);
        if (state.stopped || state.paused || !state.node || !state.buffer || !context) return;
        const ctx = context;
        const duration = state.buffer.duration;
        if (!(duration > 0)) return;
        const now = ctx.currentTime;
        const current = (now - state.startedAt + state.offset) % duration;
        const remain = Math.max(0.01, duration - current);
        state.timer = setTimeout(() => {
            state.timer = null;
            if (state.stopped || state.paused) return;
            state.elapsed = state.loop ? state.elapsed : duration;
            for (const fn of [...state.listeners]) fn();
            if (state.queue) {
                const next = state.queue;
                state.queue = null;
                switchMusic(next.url, next.opts);
                return;
            }
            if (!state.loop) {
                state.node = null;
                return;
            }
            // 下一圈：刷新起点再排一次
            state.startedAt = ctx.currentTime;
            state.offset = 0;
            scheduleTick(state);
        }, remain * 1000);
    };

    const stopMusicState = (state: MusicState): void => {
        if (state.stopped) return;
        state.stopped = true;
        state.queue = null;
        clearTimer(state);
        if (state.node) {
            try {
                state.node.stop();
            } catch {
                /* 还没 start 或已停止 */
            }
            state.node = null;
        }
        state.gain?.disconnect();
        state.gain = null;
        state.listeners.clear();
        if (music === state) music = null;
    };

    const startNode = (state: MusicState, fadeSeconds = 0): void => {
        if (!state.buffer || state.stopped || state.paused) return;
        const ctx = ensureContext();
        if (!state.gain) {
            state.gain = ctx.createGain();
            state.gain.connect(musicBus as GainNode);
        }
        const target = clamp01(state.volume);
        const fade = Math.max(0, fadeSeconds);
        if (fade > 0) {
            state.gain.gain.value = 0;
            rampGain(state.gain.gain, target, fade, ctx);
            state.fading = true;
        } else {
            if (typeof state.gain.gain.cancelScheduledValues === 'function') state.gain.gain.cancelScheduledValues(ctx.currentTime);
            state.gain.gain.value = target;
            state.fading = false;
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
        const from = duration > 0 ? state.elapsed % duration : 0;
        state.offset = state.loop ? 0 : from;
        node.start(0, from);
        scheduleTick(state);
    };

    const beginMusic = (url: string, opts: AudioMusicOptions = {}): AudioMusicHandle => {
        const state: MusicState = {
            url,
            loop: opts.loop ?? true,
            volume: clamp01(opts.volume ?? 1),
            buffer: null,
            node: null,
            gain: null,
            startedAt: 0,
            offset: 0,
            elapsed: 0,
            paused: false,
            stopped: false,
            queue: null,
            timer: null,
            listeners: new Set(),
            handle: null,
            fading: false,
        };

        const handle: AudioMusicHandle = {
            get playing(): boolean {
                return state.node !== null && !state.paused && !state.stopped;
            },
            get paused(): boolean {
                return state.paused;
            },
            get time(): number {
                if (state.paused || state.stopped || !context) return state.elapsed;
                return state.elapsed + (context.currentTime - state.startedAt);
            },
            setVolume(value: number): void {
                state.volume = clamp01(value);
                if (state.gain && !state.fading && context) state.gain.gain.value = state.volume;
            },
            fadeTo(value: number, seconds: number): void {
                state.volume = clamp01(value);
                if (!state.gain || !context) return;
                const fade = Math.max(0, seconds);
                if (fade === 0) {
                    if (typeof state.gain.gain.cancelScheduledValues === 'function') state.gain.gain.cancelScheduledValues(context.currentTime);
                    state.gain.gain.value = state.volume;
                    state.fading = false;
                    return;
                }
                state.fading = true;
                rampGain(state.gain.gain, state.volume, fade, context);
                setTimeout(() => {
                    state.fading = false;
                }, fade * 1000 + 50);
            },
            onEnded(fn: () => void): () => void {
                state.listeners.add(fn);
                return () => state.listeners.delete(fn);
            },
            pause(): void {
                if (state.stopped || state.paused) return;
                if (state.node && context) state.elapsed += context.currentTime - state.startedAt;
                state.paused = true;
                clearTimer(state);
                if (state.node) {
                    try {
                        state.node.stop();
                    } catch {
                        /* 还没 start */
                    }
                    state.node = null;
                }
            },
            resume(): void {
                if (state.stopped || !state.paused) return;
                state.paused = false;
                if (state.buffer) startNode(state);
            },
            stop(): void {
                stopMusicState(state);
            },
        };

        state.handle = handle;
        music = state;

        load(url)
            .then((buffer) => {
                if (state.stopped) return;
                state.buffer = buffer;
                if (!state.paused) startNode(state, opts.fade ?? 0);
            })
            .catch((error: unknown) => {
                state.stopped = true;
                console.warn(`[audio] BGM 加载失败 ${url}: ${String((error as Error)?.message ?? error)}`);
            });

        return handle;
    };

    /** 换曲：旧曲直接停（fade 只做新曲淡入，避免交叉时的两份鼓点叠在一起） */
    const switchMusic = (url: string, opts: AudioMusicOptions = {}): AudioMusicHandle => {
        music?.handle?.stop();
        return beginMusic(url, opts);
    };

    // ————————————————————————————— API —————————————————————————————

    const api: AudioApi = {
        play(url: string, playOptions: { loop?: boolean; volume?: number; rate?: number } = {}): AudioHandle {
            let source: AudioBufferSourceNode | null = null;
            let gain: GainNode | null = null;
            let stopped = false;
            let playing = true;
            let rate = playOptions.rate ?? 1;
            let settle: () => void = () => undefined;
            const ended = new Promise<void>((resolve) => {
                settle = resolve;
            });

            /** 宿主不实现 playbackRate（测试/极简环境）时静默忽略，别让异常把播放打断 */
            const applyRate = (node: AudioBufferSourceNode | null): void => {
                if (!node) return;
                const param = (node as { playbackRate?: { value: number } }).playbackRate;
                if (param) param.value = rate;
            };

            const voice = {
                stop(): void {
                    if (stopped) return;
                    stopped = true;
                    playing = false;
                    voices.delete(voice);
                    try {
                        source?.stop();
                    } catch {
                        /* 还没 start 或已停止 */
                    }
                    source = null;
                    settle();
                },
            };

            const handle: AudioHandle = {
                get playing(): boolean {
                    return playing;
                },
                setVolume(value: number): void {
                    if (gain) gain.gain.value = clamp01(value);
                },
                setRate(value: number): void {
                    rate = value;
                    applyRate(source);
                },
                ended,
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
                    gain = ctx.createGain();
                    gain.gain.value = clamp01(playOptions.volume ?? 1);
                    node.connect(gain);
                    gain.connect(sfxBus!);
                    node.onended = () => {
                        playing = false;
                        if (source === node) source = null;
                        voices.delete(voice);
                        settle();
                    };
                    source = node;
                    applyRate(node);
                    node.start();
                    voices.add(voice);
                })
                .catch((error: unknown) => {
                    playing = false;
                    voices.delete(voice);
                    settle();
                    console.warn(`[audio] ${String((error as Error)?.message ?? error)}`);
                });

            return handle;
        },
        setVolume(value: number): void {
            volume = clamp01(value);
            if (master) master.gain.value = gainOf(volume);
            else if (context) attachBuses(context);
        },
        setSfxVolume(value: number): void {
            sfxVolume = clamp01(value);
            if (sfxBus) sfxBus.gain.value = gainOf(sfxVolume);
            else if (context) attachBuses(context);
        },
        setMusicVolume(value: number): void {
            musicVolume = clamp01(value);
            if (musicBus) musicBus.gain.value = gainOf(musicVolume);
            else if (context) attachBuses(context);
        },
        setMuted(value: boolean): void {
            muted = value;
            if (master) master.gain.value = gainOf(volume);
            if (sfxBus) sfxBus.gain.value = gainOf(sfxVolume);
            if (musicBus) musicBus.gain.value = gainOf(musicVolume);
        },
        get muted(): boolean {
            return muted;
        },
        stopAll(): void {
            for (const voice of [...voices]) voice.stop();
            voices.clear();
            music?.handle?.stop();
        },
        music(url: string, musicOptions: AudioMusicOptions = {}): AudioMusicHandle {
            if (music && music.url === url && !music.stopped && !music.queue) return music.handle as AudioMusicHandle;
            return switchMusic(url, musicOptions);
        },
        queueMusic(url: string, musicOptions: AudioMusicOptions = {}): void {
            if (music && music.url === url && !music.stopped) return;
            if (!music || music.stopped) {
                switchMusic(url, musicOptions);
                return;
            }
            music.queue = { url, opts: musicOptions };
        },
        async preload(urls: readonly string[]): Promise<void> {
            await Promise.all(urls.map((url) => load(url).catch(() => undefined)));
        },
    };

    return {
        id: 'audio',
        provides: ['audio'],
        setup(host) {
            host.provide('audio', api);
            if (typeof document !== 'undefined') {
                // 不 once：上下文可能被系统挂起（切标签、手机锁屏），每次手势都再拉一次
                document.addEventListener('pointerdown', unlock);
                document.addEventListener('keydown', unlock);
                document.addEventListener('touchstart', unlock, { passive: true });
            }
        },
        dispose() {
            disposed = true;
            if (typeof document !== 'undefined') {
                document.removeEventListener('pointerdown', unlock);
                document.removeEventListener('keydown', unlock);
                document.removeEventListener('touchstart', unlock);
            }
            api.stopAll();
            if (music) stopMusicState(music);
            buffers.clear();
            master?.disconnect();
            sfxBus?.disconnect();
            musicBus?.disconnect();
            master = null;
            sfxBus = null;
            musicBus = null;
            if (ownsContext && context) {
                void context.close().catch(() => undefined);
                context = null;
            }
        },
    };
}
