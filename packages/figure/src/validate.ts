import type { FigureIssue, FigurePartSpec, FigureSpec } from './types.js';

/**
 * 规格校验：把"能编译但拼不出角色"的问题提前抓出来。
 *
 * 手写而不上 zod：这份规格结构浅（两层数组 + 可选数字），手写能给出更具体的中文提示，
 * 也避免为一个包再引依赖。返回空数组 = 通过。
 */
export function validateFigureSpec(spec: FigureSpec): FigureIssue[] {
    const issues: FigureIssue[] = [];
    const push = (path: string, code: string, message: string): void => {
        issues.push({ path, code: `figure/${code}`, message });
    };

    if (!Array.isArray(spec.slots) || spec.slots.length === 0) {
        push('slots', 'empty', '至少要有一个槽');
        return issues;
    }

    const seenSlots = new Map<string, number>();
    spec.slots.forEach((slot, slotIndex) => {
        const base = `slots[${slotIndex}]`;
        if (!slot.id) push(`${base}.id`, 'missing-id', '槽缺少 id');
        if (seenSlots.has(slot.id)) {
            push(`${base}.id`, 'duplicate-slot', `槽 id 重复：${slot.id}（另一个在第 ${seenSlots.get(slot.id)} 个）`);
        } else {
            seenSlots.set(slot.id, slotIndex);
        }
        if (!Number.isFinite(slot.z)) push(`${base}.z`, 'bad-z', 'z 必须是数字');

        const variants = Object.keys(slot.variants ?? {});
        if (variants.length === 0) {
            push(`${base}.variants`, 'empty-variants', `槽 ${slot.id} 没有任何变体`);
            return;
        }
        if (!variants.includes(slot.initial)) {
            push(`${base}.initial`, 'unknown-initial', `初始变体 ${slot.initial} 不在 variants 里（有 ${variants.join('/')}）`);
        }

        for (const [variantId, parts] of Object.entries(slot.variants)) {
            const vPath = `${base}.variants.${variantId}`;
            if (!Array.isArray(parts) || parts.length === 0) {
                push(vPath, 'empty-variant', `变体 ${variantId} 没有部件`);
                continue;
            }
            const seenParts = new Set<string>();
            parts.forEach((part, partIndex) => {
                const pPath = `${vPath}[${partIndex}]`;
                if (!part.id) push(`${pPath}.id`, 'missing-id', '部件缺少 id');
                if (seenParts.has(part.id)) {
                    push(`${pPath}.id`, 'duplicate-part', `变体 ${variantId} 里部件 id 重复：${part.id}`);
                } else {
                    seenParts.add(part.id);
                }
                if (!part.asset || !Array.isArray(part.asset.shapes) || part.asset.shapes.length === 0) {
                    push(`${pPath}.asset`, 'empty-asset', '部件没有几何（asset.shapes 为空）');
                }
                if (part.scale !== undefined && !(part.scale > 0)) {
                    push(`${pPath}.scale`, 'bad-scale', 'scale 必须为正数');
                }
            });
        }
    });

    // 给了初始调色板时，部件引用的键必须在里面：否则一上来就有槽是烘焙色，肉眼很难查
    if (spec.palette) {
        const palette = spec.palette;
        spec.slots.forEach((slot, slotIndex) => {
            const variants: Record<string, readonly FigurePartSpec[]> = slot.variants ?? {};
            for (const [variantId, parts] of Object.entries(variants)) {
                parts.forEach((part, partIndex) => {
                    for (const key of Object.values(part.colors ?? {})) {
                        if (!(key in palette)) {
                            push(
                                `slots[${slotIndex}].variants.${variantId}[${partIndex}].colors`,
                                'palette-missing',
                                `调色板里没有 ${key} 这个键`,
                            );
                        }
                    }
                });
            }
        });
    }

    return issues;
}
