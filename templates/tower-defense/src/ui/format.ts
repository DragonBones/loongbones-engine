/**
 * UI 小工具：倒计时文案与颜色解析。
 *
 * 这些原来住在 `action-bar.ts` 里；UI 换成原作布局后，HUD / 底栏 / 建造轮盘都要用，
 * 所以拆成独立模块，谁也别 import 谁。
 */

/** 毫秒 → `26s` / `1:05`；不足 1 秒按 1 秒算（别在最后一下显示 0s 骗人） */
export function formatCountdown(ms: number): string {
    const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const HEX_CACHE = new Map<string, number>();

/** `#rrggbb` → 0xrrggbb（GTextField.color 要数字） */
export function uiColor(value: string): number {
    const cached = HEX_CACHE.get(value);
    if (cached !== undefined) return cached;
    const parsed = Number.parseInt(value.slice(1), 16);
    HEX_CACHE.set(value, parsed);
    return parsed;
}

/** 原作 HUD 的字色：上面一行奶白、下面一行灰米色 */
export const HUD_COLORS = {
    cream: '#f3eccf',
    sand: '#c8ba9d',
    dim: '#8d8271',
};
