import type { Game } from '@loongbones-engine/contracts';

export interface RuntimeSnapshot {
    /** 世界里的实体数 */
    entities: number;
    /** 对象池里未归还的对象数 */
    poolLive: number;
    /** 设计坐标系根节点的子对象数（显示对象残留会体现在这里） */
    stageChildren: number;
}

/**
 * 取一份运行时快照。用法：start 之前取一次、destroy 之后取一次，
 * 两者的差就是没回收干净的东西。
 */
export function snapshotRuntime(game: Game): RuntimeSnapshot {
    const stage = game.renderer.render.stage as { children?: unknown[] } | null | undefined;
    const children = stage && Array.isArray(stage.children) ? stage.children.length : 0;
    return {
        entities: game.ctx.world.size,
        poolLive: game.ctx.pool.liveCount,
        stageChildren: children,
    };
}

/**
 * 返回给人看的差异说明；干净时返回 null。
 *
 * 只把"比基线更多"当成泄漏：销毁后数量比基线少是正常的清理，
 * 基线通常是 start 之后取的（此时玩家、UI 根节点已经在场上）。
 */
export function diffRuntime(before: RuntimeSnapshot, after: RuntimeSnapshot): string | null {
    const lines: string[] = [];
    if (after.entities > before.entities) {
        lines.push(`实体残留 ${after.entities - before.entities}`);
    }
    if (after.poolLive > before.poolLive) {
        lines.push(`池未归还 ${after.poolLive - before.poolLive}`);
    }
    if (after.stageChildren > before.stageChildren) {
        lines.push(`显示对象残留 ${after.stageChildren - before.stageChildren}`);
    }
    return lines.length > 0 ? lines.join('；') : null;
}
