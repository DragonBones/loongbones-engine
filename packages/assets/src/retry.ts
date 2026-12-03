/**
 * 带指数退避的重试。
 *
 * 资源加载失败大多是瞬时问题（弱网、CDN 抖动、并发限制），一次就放弃太脆；
 * 但也不能无限重试，所以给次数上限，并把延迟翻倍封顶。
 *
 * 全部依赖注入（run / sleep），可以脱离网络单测。
 */

export interface RetryOptions {
    /** 总尝试次数（含首次），默认 3 */
    attempts?: number;
    /** 第一次重试前的等待，默认 300ms */
    delayMs?: number;
    /** 单次等待上限，默认 2000ms */
    maxDelayMs?: number;
    /** 返回 false 表示这类错误不值得重试（例如 404） */
    retryIf?: (error: unknown, attempt: number) => boolean;
    /** 等待实现，测试可注入 */
    sleep?: (ms: number) => Promise<void>;
    /** 每次准备重试时回调，用于打日志或更新 HUD */
    onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

export async function withRetry<T>(run: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
    const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
    const baseDelay = Math.max(0, options.delayMs ?? 300);
    const maxDelay = Math.max(baseDelay, options.maxDelayMs ?? 2000);
    const sleep = options.sleep ?? defaultSleep;

    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            return await run();
        }
        catch (error) {
            lastError = error;
            if (attempt >= attempts) break;
            if (options.retryIf && !options.retryIf(error, attempt)) break;

            const delay = Math.min(maxDelay, baseDelay * 2 ** (attempt - 1));
            options.onRetry?.(error, attempt, delay);
            if (delay > 0) await sleep(delay);
        }
    }

    if (lastError instanceof Error) throw lastError;
    throw new Error('withRetry: 全部尝试失败', { cause: lastError });
}
