import type { ZodIssue } from 'zod';
import type { UiIssue, UiNodeSpec, UiPackageSpec } from './types.js';
import { uiPackageSchema } from './schema.js';

/**
 * 语义校验（结构之外的那些"能编译但画不出来"的问题）。
 *
 * 返回空数组 = 通过。与 `fsm` 的校验同风格：`path: message`，可直接打印。
 */
export function validateUiSpec(spec: unknown): UiIssue[] {
    const parsed = uiPackageSchema.safeParse(spec);
    if (!parsed.success) {
        return parsed.error.issues.map((issue: ZodIssue) => ({
            path: issue.path.length > 0 ? issue.path.join('.') : '<root>',
            code: `ui/${issue.code}`,
            message: issue.message,
        }));
    }

    const issues: UiIssue[] = [];
    const data = parsed.data as UiPackageSpec;
    const names = Object.keys(data.components);
    if (names.length === 0) {
        issues.push({ path: 'components', code: 'ui/empty', message: '至少要有一个组件' });
    }

    const walkChildren = (children: readonly UiNodeSpec[] | undefined, path: string): void => {
        if (!children) return;
        const seen = new Set<string>();
        children.forEach((child, index) => {
            const childPath = `${path}.children[${index}]`;
            if (child.name) {
                if (seen.has(child.name)) {
                    issues.push({
                        path: `${childPath}.name`,
                        code: 'ui/duplicate-name',
                        message: `同层名字重复：${child.name}`,
                    });
                }
                seen.add(child.name);
            }
            if (child.type === 'graph') {
                if (child.shape === 'polygon') {
                    if (!child.points) {
                        issues.push({ path: `${childPath}.points`, code: 'ui/missing-points', message: '多边形必须给 points' });
                    } else if (child.points.length % 2 !== 0) {
                        issues.push({ path: `${childPath}.points`, code: 'ui/bad-points', message: 'points 必须是偶数长度' });
                    }
                }
                if (child.shape === 'regular' && child.sides === undefined) {
                    issues.push({ path: `${childPath}.sides`, code: 'ui/missing-sides', message: '正多边形必须给 sides' });
                }
                if (child.corner !== undefined && child.shape !== 'rect') {
                    issues.push({ path: `${childPath}.corner`, code: 'ui/corner-only-rect', message: '圆角只对矩形有效' });
                }
            }
            if (child.type === 'component' || child.type === 'group' || child.type === 'button' || child.type === 'list') {
                if (child.type === 'list' && child.layout === 'grid' && child.columns === undefined && child.size === undefined) {
                    issues.push({
                        path: `${childPath}.size`,
                        code: 'ui/grid-needs-width',
                        message: 'grid 不给 columns 时必须有 size，否则无法自动换行',
                    });
                }
                walkChildren(child.children, childPath);
            }
        });
    };

    for (const [name, component] of Object.entries(data.components)) {
        walkChildren(component.children, `components.${name}`);
    }

    return issues;
}
