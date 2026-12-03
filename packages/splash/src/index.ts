/**
 * 启动画面（boot splash）。
 *
 * 为什么是 DOM 而不是画在 canvas 里：
 *
 * - 它必须早于 WebGL 上下文建立、早于首帧解码就可见，否则"白屏两秒"照样存在；
 * - WebGL 初始化失败时它还得能用（此时 canvas 根本不存在）；
 * - 淡出后整层移除，不进渲染管线、不占 draw call。
 *
 * 所以这个包零依赖、不碰 pixi，任何游戏（甚至非本引擎的页面）都能直接用。
 * Logo 与配色全部走参数，引擎只是提供一套默认的品牌卡。
 */

export interface SplashOptions {
    /** Logo 地址；传 null 只显示字标。默认 '/brand/loongbones-mark.png'，加载失败自动降级为纯字标 */
    logoSrc?: string | null;
    /** 主字标，默认 LOONGBONES */
    title?: string;
    /** 副字标，默认 ENGINE */
    subtitle?: string;
    /** 右下角版本号，例如 'v0.1.0'；不传则不显示 */
    version?: string;
    /** 进度条下方文字前缀，默认 LOADING */
    loadingText?: string;
    /** 背景，接受任意 CSS background 值 */
    background?: string;
    /** 品牌色：进度条与副标题 */
    accent?: string;
    /** 最短展示时长（毫秒），避免加载太快闪一下，默认 900 */
    minDurationMs?: number;
    /** 淡出时长（毫秒），默认 420 */
    fadeOutMs?: number;
    /** 挂载容器，默认 document.body */
    container?: HTMLElement;
}

export interface Splash {
    /** 覆盖层根节点；无 DOM 环境（SSR / 单测）为 null */
    readonly element: HTMLElement | null;
    /** 当前进度 0..1 */
    readonly progress: number;
    /** 设置进度；只前进不回退，第二次传更小的值会被忽略 */
    setProgress(ratio: number, label?: string): void;
    /** 标记加载完成：补足最短时长后淡出，resolve 时已从 DOM 移除。可重复调用 */
    done(): Promise<void>;
    /** 失败态：停在画面上显示错误文案（由调用方决定是否重试或刷新） */
    fail(message: string): void;
    /** 立即移除，不播淡出 */
    destroy(): void;
}

const STYLE_ID = 'loongbones-splash-style';

const CSS = `
.lb-splash {
  position: fixed; inset: 0; z-index: 2147483000;
  display: flex; align-items: center; justify-content: center;
  background: var(--lb-bg, #05090c);
  opacity: 1; transition: opacity var(--lb-fade, 420ms) ease;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.lb-splash.lb-out { opacity: 0; pointer-events: none; }
.lb-splash.lb-fail { pointer-events: auto; }
.lb-stage { position: relative; display: flex; flex-direction: column; align-items: center; transform: translateY(-1.5vmin); }
.lb-stage::before {
  content: ''; position: absolute; left: 50%; top: 0;
  width: 64vmin; height: 64vmin; transform: translate(-50%, -36%);
  border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle, rgba(168, 230, 61, .07) 0%, rgba(168, 230, 61, .03) 40%, transparent 64%);
}
.lb-mark {
  width: clamp(92px, 24vmin, 196px); height: auto; display: block;
  filter: drop-shadow(0 0 30px rgba(168, 230, 61, 0.32));
  animation: lb-breathe 2.6s ease-in-out infinite;
  transition: transform 520ms cubic-bezier(.2, .8, .2, 1), opacity 520ms ease;
}
.lb-splash.lb-out .lb-mark { transform: scale(1.1); opacity: .8; }
.lb-title {
  margin-top: 24px; font-size: 13px; font-weight: 600; line-height: 1;
  letter-spacing: .44em; text-indent: .44em; color: rgba(240, 252, 230, .96);
}
.lb-sub {
  margin-top: 9px; font-size: 9px; line-height: 1; font-weight: 500;
  letter-spacing: .64em; text-indent: .64em; color: rgba(168, 230, 61, .58);
}
.lb-bar {
  margin-top: 28px; width: clamp(158px, 21vmin, 236px); height: 2px;
  border-radius: 2px; background: rgba(255, 255, 255, .08); overflow: hidden;
}
.lb-fill {
  display: block; height: 100%; width: 100%; transform: scaleX(0); transform-origin: left center;
  background: linear-gradient(90deg, rgba(168, 230, 61, .35), var(--lb-accent, #a8e63d));
  transition: transform 190ms linear;
}
.lb-label {
  margin-top: 13px; font-size: 9px; line-height: 1;
  letter-spacing: .3em; text-indent: .3em;
  color: rgba(233, 248, 219, .4); font-variant-numeric: tabular-nums;
  max-width: 78vmin; text-align: center;
}
.lb-version {
  position: absolute; right: 16px; bottom: 14px;
  font-size: 9px; letter-spacing: .16em; color: rgba(233, 248, 219, .22);
}
.lb-fail .lb-label {
  margin-top: 18px; font-size: 12px; line-height: 1.7;
  letter-spacing: .04em; text-indent: 0; color: #ffb4a8;
}
@keyframes lb-breathe {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.045); }
}
@media (prefers-reduced-motion: reduce) {
  .lb-mark { animation: none; }
  .lb-fill { transition: none; }
}
`;

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return value < 0 ? 0 : value > 1 ? 1 : value;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

/**
 * 进度时间线：只前进、记录第一次"请求结束"的时刻。
 * 抽出来是因为这部分逻辑值得单测，而 DOM 部分不值得为了它引 jsdom。
 */
export class SplashTimeline {
    private value = 0;
    private finishAt: number | null = null;
    private readonly startedAt: number;

    constructor(
        private readonly now: () => number = () => (typeof performance === 'undefined' ? Date.now() : performance.now()),
        private readonly minDurationMs = 900,
    ) {
        this.startedAt = this.now();
    }

    get progress(): number {
        return this.value;
    }

    /** 单调前进；返回钳制后的当前值 */
    setProgress(ratio: number): number {
        const next = clamp01(ratio);
        if (next > this.value) this.value = next;
        return this.value;
    }

    /** 请求结束，返回还需等待的毫秒数（补足最短展示时长） */
    requestFinish(): number {
        if (this.finishAt === null) this.finishAt = this.now();
        return Math.max(0, this.minDurationMs - (this.finishAt - this.startedAt));
    }

    get finishing(): boolean {
        return this.finishAt !== null;
    }
}

function createNoopSplash(): Splash {
    return {
        element: null,
        progress: 0,
        setProgress: () => undefined,
        done: async () => undefined,
        fail: () => undefined,
        destroy: () => undefined,
    };
}

function ensureStyle(doc: Document): void {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export function createSplash(options: SplashOptions = {}): Splash {
    if (typeof document === 'undefined' || !document.body) return createNoopSplash();

    const doc = document;
    ensureStyle(doc);

    const fadeOutMs = options.fadeOutMs ?? 420;
    const accent = options.accent ?? '#a8e63d';
    const loadingText = options.loadingText ?? 'LOADING';
    const timeline = new SplashTimeline(undefined, options.minDurationMs ?? 900);

    const el = doc.createElement('div');
    el.className = 'lb-splash';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.setProperty(
        '--lb-bg',
        options.background ?? 'radial-gradient(120% 92% at 50% 38%, #13301e 0%, #0a1710 44%, #04080b 100%)',
    );
    el.style.setProperty('--lb-accent', accent);
    el.style.setProperty('--lb-fade', `${fadeOutMs}ms`);

    const stage = doc.createElement('div');
    stage.className = 'lb-stage';

    if (options.logoSrc !== null) {
        const img = doc.createElement('img');
        img.className = 'lb-mark';
        img.src = options.logoSrc ?? '/brand/loongbones-mark.png';
        img.alt = options.title ?? 'LOONGBONES';
        img.decoding = 'async';
        img.draggable = false;
        // 图挂了不能让品牌卡变成"碎图图标"，直接撤掉只留字标
        img.addEventListener('error', () => img.remove());
        stage.appendChild(img);
    }

    const title = doc.createElement('div');
    title.className = 'lb-title';
    title.textContent = options.title ?? 'LOONGBONES';
    stage.appendChild(title);

    const subtitle = doc.createElement('div');
    subtitle.className = 'lb-sub';
    subtitle.textContent = options.subtitle ?? 'ENGINE';
    stage.appendChild(subtitle);

    const bar = doc.createElement('div');
    bar.className = 'lb-bar';
    const fill = doc.createElement('i');
    fill.className = 'lb-fill';
    bar.appendChild(fill);
    stage.appendChild(bar);

    const label = doc.createElement('div');
    label.className = 'lb-label';
    label.textContent = `${loadingText} 0%`;
    stage.appendChild(label);

    el.appendChild(stage);

    // 版本号挂在外层：挂 stage 会被它的 transform 变成新的包含块，跑偏到进度条旁边
    if (options.version) {
        const version = doc.createElement('div');
        version.className = 'lb-version';
        version.textContent = options.version;
        el.appendChild(version);
    }

    (options.container ?? doc.body).appendChild(el);

    let destroyed = false;
    let failed = false;
    let donePromise: Promise<void> | null = null;

    const applyProgress = (ratio: number, text?: string): void => {
        const value = timeline.setProgress(ratio);
        fill.style.transform = `scaleX(${value})`;
        label.textContent = text ?? `${loadingText} ${Math.round(value * 100)}%`;
    };

    const destroy = (): void => {
        if (destroyed) return;
        destroyed = true;
        el.remove();
    };

    const done = (): Promise<void> => {
        if (donePromise) return donePromise;
        donePromise = (async () => {
            if (destroyed || failed) return;
            applyProgress(1);
            const remaining = timeline.requestFinish();
            if (remaining > 0) await sleep(remaining);
            if (destroyed || failed) return;
            el.classList.add('lb-out');
            await sleep(fadeOutMs + 40);
            destroy();
        })();
        return donePromise;
    };

    const fail = (message: string): void => {
        if (destroyed) return;
        failed = true;
        el.classList.add('lb-fail');
        el.classList.remove('lb-out');
        label.textContent = message;
        label.style.color = '#ff8a7a';
        label.style.letterSpacing = '.08em';
        fill.style.background = '#ff6b5a';
        fill.style.transform = 'scaleX(1)';
    };

    return {
        element: el,
        get progress() {
            return timeline.progress;
        },
        setProgress: applyProgress,
        done,
        fail,
        destroy,
    };
}
