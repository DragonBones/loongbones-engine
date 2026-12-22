import type { SystemLike } from '@loongbones-engine/contracts';
import type {
    FsmAction,
    FsmGuard,
    FsmHandle,
    FsmIssue,
    FsmOptions,
    FsmRejection,
    FsmSpec,
    FsmStateSpec,
    FsmTransitionRecord,
    FsmTransitionSpec,
} from './types.js';
import { validateFsm } from './validate.js';

/** 规格校验失败。和 `config` 包一样带结构化 issues，方便直接打印到控制台或 HUD。 */
export class FsmError extends Error {
    readonly issues: FsmIssue[];

    constructor(issues: FsmIssue[]) {
        const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
        super(`状态机规格校验失败（${issues.length} 处）\n${lines.join('\n')}`);
        this.name = 'FsmError';
        this.issues = issues;
    }
}

interface Node {
    readonly name: string;
    readonly spec: FsmStateSpec;
    readonly parent: Node | null;
    readonly children: Map<string, Node>;
    readonly initialChild: string | null;
}

interface Frame {
    readonly node: Node;
    readonly enteredAt: number;
}

interface Candidate {
    readonly transition: FsmTransitionSpec;
    readonly node: Node;
    readonly depth: number;
    readonly order: number;
}

function buildNode(name: string, spec: FsmStateSpec, parent: Node | null): Node {
    const childSpecs = spec.states ?? {};
    const childNames = Object.keys(childSpecs);
    const initialChild = childNames.length === 0
        ? null
        : spec.initial && childNames.includes(spec.initial) ? spec.initial : childNames[0];

    const node: Node = { name, spec, parent, children: new Map(), initialChild };
    for (const [childName, childSpec] of Object.entries(childSpecs)) {
        node.children.set(childName, buildNode(childName, childSpec, node));
    }
    return node;
}

/**
 * 创建状态机。规格非法会抛 `FsmError`（先修数据，不要写兼容代码）。
 *
 * 转移评估顺序：`priority` 降序 → 深度降序（叶子优先）→ 声明顺序。
 * 想让父状态抢占子状态，就把父状态那条转移的 `priority` 设高。
 */
export function createFsm<C>(spec: FsmSpec, options: FsmOptions<C>): FsmHandle<C> {
    const issues = validateFsm(spec, { actions: options.actions, guards: options.guards });
    if (issues.length > 0) throw new FsmError(issues);
    return new Fsm(spec, options);
}

class Fsm<C> implements FsmHandle<C> {
    private readonly spec: FsmSpec;
    private readonly context: C;
    private readonly actions: Record<string, FsmAction<C>>;
    private readonly guards: Record<string, FsmGuard<C>>;
    private readonly now: () => number;
    private readonly historyLimit: number;
    private readonly root: Node;

    private readonly stack: Frame[] = [];
    private readonly historyRecords: FsmTransitionRecord[] = [];
    private readonly listeners: Array<(record: FsmTransitionRecord) => void> = [];
    private readonly queue: Array<{ event: string; payload: unknown }> = [];

    private rejections: FsmRejection[] = [];
    private timeMs = 0;
    private transitioning = false;
    private pumping = false;
    private disposed = false;
    private readonly api = { send: (event: string, payload?: unknown): boolean => this.send(event, payload) };

    constructor(spec: FsmSpec, options: FsmOptions<C>) {
        this.spec = spec;
        this.context = options.context;
        this.actions = options.actions ?? {};
        this.guards = options.guards ?? {};
        this.now = options.now ?? Date.now;
        this.historyLimit = Math.max(1, options.historyLimit ?? 100);

        this.root = {
            name: '',
            spec: {},
            parent: null,
            children: new Map(),
            initialChild: spec.initial,
        };
        for (const [name, stateSpec] of Object.entries(spec.states)) {
            this.root.children.set(name, buildNode(name, stateSpec, this.root));
        }

        const first = this.root.children.get(spec.initial);
        if (!first) throw new FsmError([{ path: 'initial', code: 'fsm/unknown-initial', message: spec.initial }]);
        this.enterPath(first, undefined);

        // 初始状态的 onEnter 里可能就 send，这里补一次泵，避免第一条事件一直躺在队列里
        if (this.queue.length > 0) this.pump();
    }

    // ---------------------------------------------------------------- 读取态

    get state(): string {
        return this.stack[this.stack.length - 1]?.node.name ?? '';
    }

    get statePath(): readonly string[] {
        return this.stack.map((frame) => frame.node.name);
    }

    get timeInStateMs(): number {
        const leaf = this.stack[this.stack.length - 1];
        return leaf ? this.timeMs - leaf.enteredAt : 0;
    }

    get history(): readonly FsmTransitionRecord[] {
        return this.historyRecords;
    }

    get lastRejections(): readonly FsmRejection[] {
        return this.rejections;
    }

    // ---------------------------------------------------------------- 驱动

    send(event: string, payload?: unknown): boolean {
        if (this.disposed) return false;
        // 转移过程中再投递：排队，避免 onEnter 里的 send 造成递归
        if (this.transitioning || this.pumping) {
            this.queue.push({ event, payload });
            return false;
        }

        const changed = this.attempt(event, payload);
        if (this.queue.length > 0) this.pump();
        return changed;
    }

    update(dtMs: number): void {
        if (this.disposed) return;
        if (Number.isFinite(dtMs) && dtMs > 0) this.timeMs += dtMs;

        const leaf = this.stack[this.stack.length - 1];
        if (!leaf) return;
        this.runAction(leaf.node.spec.onUpdate, undefined);

        if (this.transitioning || this.pumping) return;
        this.attempt(undefined, undefined);
        if (this.queue.length > 0) this.pump();
    }

    reset(): void {
        while (this.stack.length > 0) {
            const frame = this.stack.pop()!;
            this.runAction(frame.node.spec.onExit, undefined);
        }
        this.timeMs = 0;
        this.historyRecords.length = 0;
        this.rejections = [];
        this.queue.length = 0;

        const first = this.root.children.get(this.spec.initial);
        if (first) this.enterPath(first, undefined);
    }

    onTransition(fn: (record: FsmTransitionRecord) => void): () => void {
        this.listeners.push(fn);
        return () => {
            const index = this.listeners.indexOf(fn);
            if (index >= 0) this.listeners.splice(index, 1);
        };
    }

    toSystem(id: string, order = 0): SystemLike {
        return {
            id,
            order,
            update: (_world, dtMs) => this.update(dtMs),
        };
    }

    dispose(): void {
        this.disposed = true;
        this.listeners.length = 0;
        this.queue.length = 0;
        this.rejections = [];
    }

    // ---------------------------------------------------------------- 内部

    private attempt(event: string | undefined, payload: unknown): boolean {
        this.rejections = [];
        const candidates: Candidate[] = [];

        for (let depth = this.stack.length - 1; depth >= 0; depth--) {
            const node = this.stack[depth].node;
            const transitions = node.spec.transitions ?? [];
            transitions.forEach((transition, order) => {
                if (event === undefined) {
                    if (transition.when !== undefined) return;
                } else if (transition.when === undefined) {
                    return;
                } else if (transition.when !== event && transition.when !== '*') {
                    return;
                }
                candidates.push({ transition, node, depth, order });
            });
        }

        if (candidates.length === 0) return false;

        candidates.sort((a, b) => {
            const byPriority = (b.transition.priority ?? 0) - (a.transition.priority ?? 0);
            if (byPriority !== 0) return byPriority;
            if (b.depth !== a.depth) return b.depth - a.depth;
            return a.order - b.order;
        });

        for (const candidate of candidates) {
            const parent = candidate.node.parent;
            if (!parent) continue;

            const target = parent.children.get(candidate.transition.to);
            if (!target) {
                this.reject(candidate, 'unknown-target');
                continue;
            }

            const guardId = candidate.transition.guard;
            if (guardId) {
                const guard = this.guards[guardId];
                if (!guard) {
                    this.reject(candidate, 'unregistered-guard', guardId);
                    continue;
                }
                if (!guard(this.context, payload)) {
                    this.reject(candidate, 'guard', guardId);
                    continue;
                }
            }

            const delayMs = candidate.transition.delayMs;
            const frame = this.stack[candidate.depth];
            if (delayMs !== undefined && frame && this.timeMs - frame.enteredAt < delayMs) {
                this.reject(candidate, 'delay', String(delayMs));
                continue;
            }

            this.transitionTo(target, event, payload);
            return true;
        }

        return false;
    }

    private transitionTo(target: Node, event: string | undefined, payload: unknown): void {
        const fromPath = [...this.statePath];
        const from = fromPath[fromPath.length - 1] ?? '';

        this.transitioning = true;
        try {
            this.enterPath(target, payload);
        } finally {
            this.transitioning = false;
        }

        const record: FsmTransitionRecord = {
            from,
            to: this.state,
            fromPath,
            toPath: this.statePath,
            event,
            at: this.now(),
        };
        this.historyRecords.push(record);
        if (this.historyRecords.length > this.historyLimit) this.historyRecords.shift();
        for (const listener of [...this.listeners]) listener(record);
    }

    private enterPath(target: Node, payload: unknown): void {
        const currentNodes = this.stack.map((frame) => frame.node);
        const targetNodes: Node[] = [];
        for (let node: Node | null = target; node && node.name !== ''; node = node.parent) {
            targetNodes.unshift(node);
        }

        let common = 0;
        while (
            common < currentNodes.length &&
            common < targetNodes.length &&
            currentNodes[common] === targetNodes[common]
        ) {
            common += 1;
        }

        // 自转移：先退出再进入，保证 onExit/onEnter 各跑一次
        if (common === targetNodes.length && currentNodes[currentNodes.length - 1] === target) {
            common -= 1;
        }

        while (this.stack.length > common) {
            const frame = this.stack.pop()!;
            this.runAction(frame.node.spec.onExit, payload);
        }

        for (let index = common; index < targetNodes.length; index++) {
            const node = targetNodes[index];
            this.stack.push({ node, enteredAt: this.timeMs });
            this.runAction(node.spec.onEnter, payload);
        }

        // 进入复合状态后自动落到它的入口子状态（继续下探到叶子）
        let node: Node | null = targetNodes[targetNodes.length - 1] ?? null;
        while (node && node.initialChild) {
            const child = node.children.get(node.initialChild);
            if (!child) break;
            node = child;
            this.stack.push({ node, enteredAt: this.timeMs });
            this.runAction(node.spec.onEnter, payload);
        }
    }

    private pump(): void {
        if (this.pumping) return;
        this.pumping = true;
        let guard = 0;
        try {
            while (this.queue.length > 0) {
                // 转移中继续投递形成的循环，最多跑 8 次就丢弃，避免挂死
                if (++guard > 8) {
                    this.queue.length = 0;
                    break;
                }
                const item = this.queue.shift()!;
                this.attempt(item.event, item.payload);
            }
        } finally {
            this.pumping = false;
        }
    }

    private runAction(id: string | undefined, payload: unknown): void {
        if (!id) return;
        const action = this.actions[id];
        if (!action) return;
        action(this.context, payload, this.api);
    }

    private reject(candidate: Candidate, reason: FsmRejection['reason'], detail?: string): void {
        const declaredBy = this.stack
            .slice(0, candidate.depth + 1)
            .map((frame) => frame.node.name)
            .join('/');
        this.rejections.push({
            from: this.state,
            to: candidate.transition.to,
            declaredBy,
            reason,
            detail,
        });
        if (this.rejections.length > 20) this.rejections.shift();
    }
}
