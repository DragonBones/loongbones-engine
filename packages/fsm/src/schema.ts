import { z, type ZodType } from 'zod';
import type { FsmSpec, FsmStateSpec } from './types.js';

const transitionSchema = z
    .object({
        to: z.string().min(1),
        when: z.string().min(1).optional(),
        guard: z.string().min(1).optional(),
        priority: z.number().int().optional(),
        delayMs: z.number().nonnegative().optional(),
    })
    .strict();

const stateSpecSchema: ZodType<FsmStateSpec> = z.lazy(() =>
    z
        .object({
            onEnter: z.string().min(1).optional(),
            onExit: z.string().min(1).optional(),
            onUpdate: z.string().min(1).optional(),
            transitions: z.array(transitionSchema).optional(),
            initial: z.string().min(1).optional(),
            states: z.record(z.string(), stateSpecSchema).optional(),
        })
        .strict(),
) as unknown as ZodType<FsmStateSpec>;

/**
 * 状态机规格的 JSON Schema（zod 版）。
 *
 * 用 `.strict()`：多写一个拼错的字段就直接报错，而不是被静默忽略——
 * 这是 AI 生成配置时最容易犯的错。
 */
export const fsmSpecSchema: ZodType<FsmSpec> = z
    .object({
        initial: z.string().min(1),
        states: z.record(z.string(), stateSpecSchema),
        events: z.array(z.string().min(1)).optional(),
    })
    .strict() as unknown as ZodType<FsmSpec>;
