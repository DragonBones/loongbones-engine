import { z, type ZodType } from 'zod';
import type { UiComponentSpec, UiNodeSpec, UiPackageSpec } from './types.js';

const pair = z.tuple([z.number(), z.number()]);
const color = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, '颜色必须是 #rgb 或 #rrggbb');
const spacing = z.union([z.number().nonnegative(), z.array(z.number().nonnegative()).min(1).max(4)]);

const layoutShape = {
    pos: pair.optional(),
    size: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
    scale: pair.optional(),
    rotation: z.number().optional(),
    alpha: z.number().min(0).max(1).optional(),
    visible: z.boolean().optional(),
    touchable: z.boolean().optional(),
    name: z.string().min(1).optional(),
};

const nodeSchema: ZodType<UiNodeSpec> = z.lazy(() =>
    z.discriminatedUnion('type', [
        z
            .object({
                type: z.literal('component'),
                ...layoutShape,
                children: z.array(nodeSchema).optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('group'),
                ...layoutShape,
                children: z.array(nodeSchema).optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('button'),
                ...layoutShape,
                title: z.string().optional(),
                fill: color.optional(),
                fillAlpha: z.number().min(0).max(1).optional(),
                corner: z.number().nonnegative().optional(),
                fontSize: z.number().positive().optional(),
                textColor: color.optional(),
                font: z.string().min(1).optional(),
                opaque: z.boolean().optional(),
                children: z.array(nodeSchema).optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('graph'),
                ...layoutShape,
                shape: z.enum(['rect', 'ellipse', 'polygon', 'regular', 'empty']),
                fill: color.optional(),
                fillAlpha: z.number().min(0).max(1).optional(),
                line: z.number().nonnegative().optional(),
                lineColor: color.optional(),
                lineAlpha: z.number().min(0).max(1).optional(),
                corner: z.number().nonnegative().optional(),
                sides: z.number().int().min(3).optional(),
                startAngle: z.number().optional(),
                points: z.array(z.number()).min(6).optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('text'),
                ...layoutShape,
                text: z.string(),
                fontSize: z.number().positive().optional(),
                color: color.optional(),
                bold: z.boolean().optional(),
                italic: z.boolean().optional(),
                font: z.string().min(1).optional(),
                align: z.enum(['left', 'center', 'right']).optional(),
                valign: z.enum(['top', 'middle']).optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('image'),
                ...layoutShape,
                url: z.string().min(1),
                fill: z.enum(['fit', 'cover']).optional(),
                color: color.optional(),
            })
            .strict(),
        z
            .object({
                type: z.literal('list'),
                ...layoutShape,
                layout: z.enum(['row', 'column', 'grid']).optional(),
                gap: spacing.optional(),
                columns: z.number().int().min(1).optional(),
                padding: spacing.optional(),
                itemSize: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
                children: z.array(nodeSchema).optional(),
            })
            .strict(),
    ]),
) as unknown as ZodType<UiNodeSpec>;

const componentSchema: ZodType<UiComponentSpec> = z
    .object({
        type: z.literal('component').optional(),
        ...layoutShape,
        children: z.array(nodeSchema).optional(),
    })
    .strict() as unknown as ZodType<UiComponentSpec>;

/**
 * UI 包规格的 zod schema（`.strict()`：拼错字段直接报错，不被静默忽略）。
 *
 * 只管结构合法性；"同层名字重复""多边形点数不够"这类语义问题在 `validateUiSpec` 里查。
 */
export const uiPackageSchema: ZodType<UiPackageSpec> = z
    .object({
        $schema: z.string().optional(),
        package: z.string().min(1).optional(),
        font: z.string().min(1).optional(),
        components: z.record(z.string().min(1), componentSchema),
    })
    .strict() as unknown as ZodType<UiPackageSpec>;
