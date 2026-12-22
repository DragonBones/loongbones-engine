import type { FsmIssue, FsmSpec, FsmStateSpec } from './types.js';

export interface ValidateFsmOptions {
    /** 已注册的动作表；提供时就校验 onEnter/onExit/onUpdate 是否都能找到 */
    actions?: Record<string, unknown>;
    /** 已注册的守卫表；提供时就校验 guard 是否都能找到 */
    guards?: Record<string, unknown>;
}

/**
 * 校验状态机规格，返回「path: message」风格的问题清单（空数组 = 通过）。
 *
 * 覆盖的是**运行时会静默出错的那几类**：目标不存在、守卫没注册、事件拼错、
 * 子状态入口不存在、以及永远进不去的死状态。
 */
export function validateFsm(spec: FsmSpec, options: ValidateFsmOptions = {}): FsmIssue[] {
    const issues: FsmIssue[] = [];
    const specs = new Map<string, FsmStateSpec>();
    const paths = new Map<string, string>();
    const edges = new Map<string, Set<string>>();

    const addEdge = (from: string, to: string): void => {
        let set = edges.get(from);
        if (!set) {
            set = new Set();
            edges.set(from, set);
        }
        set.add(to);
    };

    if (Object.keys(spec.states).length === 0) {
        issues.push({ path: 'states', code: 'fsm/empty', message: '至少要有一个状态' });
    }

    const walk = (states: Record<string, FsmStateSpec>, keyPrefix: string, pathPrefix: string): void => {
        for (const [name, state] of Object.entries(states)) {
            const key = keyPrefix ? `${keyPrefix}.${name}` : name;
            const path = `${pathPrefix}.${name}`;
            specs.set(key, state);
            paths.set(key, path);

            for (const actionField of ['onEnter', 'onExit', 'onUpdate'] as const) {
                const id = state[actionField];
                if (id && options.actions && !(id in options.actions)) {
                    issues.push({
                        path: `${path}.${actionField}`,
                        code: 'fsm/unregistered-action',
                        message: `动作 ${id} 未注册`,
                    });
                }
            }

            const transitions = state.transitions ?? [];
            transitions.forEach((transition, index) => {
                const tPath = `${path}.transitions[${index}]`;
                if (!(transition.to in states)) {
                    issues.push({
                        path: `${tPath}.to`,
                        code: 'fsm/unknown-target',
                        message: `目标 ${transition.to} 不在同一作用域（${keyPrefix || '<root>'}）`,
                    });
                } else {
                    addEdge(key, keyPrefix ? `${keyPrefix}.${transition.to}` : transition.to);
                }
                if (transition.guard && options.guards && !(transition.guard in options.guards)) {
                    issues.push({
                        path: `${tPath}.guard`,
                        code: 'fsm/unregistered-guard',
                        message: `守卫 ${transition.guard} 未注册`,
                    });
                }
                if (
                    transition.when !== undefined &&
                    transition.when !== '*' &&
                    spec.events &&
                    !spec.events.includes(transition.when)
                ) {
                    issues.push({
                        path: `${tPath}.when`,
                        code: 'fsm/undeclared-event',
                        message: `事件 ${transition.when} 不在 events 白名单里`,
                    });
                }
                if (transition.delayMs !== undefined && (!Number.isFinite(transition.delayMs) || transition.delayMs < 0)) {
                    issues.push({
                        path: `${tPath}.delayMs`,
                        code: 'fsm/bad-delay',
                        message: 'delayMs 必须是非负数',
                    });
                }
            });

            const children = state.states;
            if (children && Object.keys(children).length > 0) {
                const names = Object.keys(children);
                if (state.initial !== undefined && !names.includes(state.initial)) {
                    issues.push({
                        path: `${path}.initial`,
                        code: 'fsm/unknown-initial-child',
                        message: `子状态入口 ${state.initial} 不存在`,
                    });
                } else {
                    addEdge(key, `${key}.${state.initial ?? names[0]}`);
                }
                walk(children, key, `${path}.states`);
            }
        }
    };

    walk(spec.states, '', 'states');

    if (!(spec.initial in spec.states)) {
        issues.push({
            path: 'initial',
            code: 'fsm/unknown-initial',
            message: `初始状态 ${spec.initial} 不存在`,
        });
        return issues;
    }

    const seen = new Set<string>();
    const queue = [spec.initial];
    while (queue.length > 0) {
        const key = queue.shift()!;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const next of edges.get(key) ?? []) {
            if (!seen.has(next)) queue.push(next);
        }
    }

    for (const key of specs.keys()) {
        if (!seen.has(key)) {
            issues.push({
                path: paths.get(key) ?? key,
                code: 'fsm/unreachable',
                message: `状态 ${key} 从初始状态不可达`,
            });
        }
    }

    return issues;
}
