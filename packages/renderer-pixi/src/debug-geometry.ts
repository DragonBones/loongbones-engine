/**
 * 调试绘制的几何小工具，单独放一个文件是为了能脱离 pixi 单测：
 * 这些函数只做数算，不需要 DOM 或 WebGL 上下文。
 */

export interface DashSegment {
    /** 距线段起点的偏移（与 total 同单位） */
    start: number;
    /** 这一段画多长 */
    length: number;
}

/**
 * 把一条长 total 的线段切成 dash/gap 交替的实线段。
 * dash/gap 非法（<=0）或 total<=0 时返回空数组，避免调用方陷入死循环。
 */
export function dashSegments(total: number, dash = 7, gap = 5): DashSegment[] {
    if (!(total > 0) || !(dash > 0) || !(gap >= 0)) return [];
    const out: DashSegment[] = [];
    for (let at = 0; at < total; at += dash + gap) {
        out.push({ start: at, length: Math.min(dash, total - at) });
    }
    return out;
}
