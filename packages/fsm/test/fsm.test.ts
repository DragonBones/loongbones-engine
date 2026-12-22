import { describe, expect, it } from 'vitest';
import { createFsm, FsmError, fsmSpecSchema, validateFsm } from '../src/index';
import type { FsmSpec } from '../src/index';

describe('createFsm 基本转移', () => {
    it('创建后进入初始状态，并执行 onEnter', () => {
        const log: string[] = [];
        const fsm = createFsm(
            {
                initial: 'idle',
                states: {
                    idle: { onEnter: 'enterIdle', transitions: [{ to: 'walk', when: 'go' }] },
                    walk: {},
                },
            },
            { context: null, actions: { enterIdle: () => log.push('enterIdle') } },
        );

        expect(fsm.state).toBe('idle');
        expect(fsm.statePath).toEqual(['idle']);
        expect(log).toEqual(['enterIdle']);
    });

    it('未声明的事件不转移，返回 false', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', when: 'go' }] }, b: {} },
            },
            { context: null },
        );

        expect(fsm.send('nope')).toBe(false);
        expect(fsm.state).toBe('a');
        expect(fsm.history).toHaveLength(0);
    });

    it('转移时先 onExit 再 onEnter，并写入历史', () => {
        const log: string[] = [];
        const fsm = createFsm(
            {
                initial: 'idle',
                states: {
                    idle: { onExit: 'exitIdle', transitions: [{ to: 'walk', when: 'go' }] },
                    walk: { onEnter: 'enterWalk' },
                },
            },
            {
                context: null,
                actions: { exitIdle: () => log.push('exitIdle'), enterWalk: () => log.push('enterWalk') },
            },
        );

        expect(fsm.send('go')).toBe(true);
        expect(log).toEqual(['exitIdle', 'enterWalk']);
        expect(fsm.state).toBe('walk');
        expect(fsm.history).toHaveLength(1);
        expect(fsm.history[0]).toMatchObject({ from: 'idle', to: 'walk', event: 'go' });
    });

    it('自转移会重新跑一遍 onExit / onEnter', () => {
        let enters = 0;
        let exits = 0;
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: {
                        onEnter: 'enter',
                        onExit: 'exit',
                        transitions: [{ to: 'a', when: 'again' }],
                    },
                },
            },
            {
                context: null,
                actions: { enter: () => (enters += 1), exit: () => (exits += 1) },
            },
        );

        expect(fsm.send('again')).toBe(true);
        expect(enters).toBe(2);
        expect(exits).toBe(1);
        expect(fsm.state).toBe('a');
    });
});

describe('守卫与优先级', () => {
    it('守卫为 false 时不转移，并留下拒绝原因', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: { transitions: [{ to: 'b', when: 'go', guard: 'allowed' }] },
                    b: {},
                },
            },
            { context: { ok: false }, guards: { allowed: (ctx: { ok: boolean }) => ctx.ok } },
        );

        expect(fsm.send('go')).toBe(false);
        expect(fsm.state).toBe('a');
        expect(fsm.lastRejections).toHaveLength(1);
        expect(fsm.lastRejections[0]).toMatchObject({ to: 'b', reason: 'guard', detail: 'allowed' });
    });

    it('守卫放行后正常转移', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: { transitions: [{ to: 'b', when: 'go', guard: 'allowed' }] },
                    b: {},
                },
            },
            { context: { ok: true }, guards: { allowed: (ctx: { ok: boolean }) => ctx.ok } },
        );

        expect(fsm.send('go')).toBe(true);
        expect(fsm.state).toBe('b');
    });

    it('同层多条转移按 priority 降序取胜', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: {
                        transitions: [
                            { to: 'b', when: 'go', priority: 1 },
                            { to: 'c', when: 'go', priority: 5 },
                        ],
                    },
                    b: {},
                    c: {},
                },
            },
            { context: null },
        );

        expect(fsm.send('go')).toBe(true);
        expect(fsm.state).toBe('c');
    });

    it('默认叶子优先；给父状态更高 priority 才能抢占', () => {
        const spec: FsmSpec = {
            initial: 'work',
            states: {
                work: {
                    initial: 'busy',
                    states: {
                        busy: { transitions: [{ to: 'rest', when: 'tick' }] },
                        rest: {},
                    },
                    transitions: [{ to: 'eat', when: 'tick' }],
                },
                eat: {},
            },
        };

        const leafFirst = createFsm(spec, { context: null });
        expect(leafFirst.send('tick')).toBe(true);
        expect(leafFirst.state).toBe('rest');

        const parentWins = createFsm(
            {
                ...spec,
                states: {
                    ...spec.states,
                    work: { ...spec.states.work, transitions: [{ to: 'eat', when: 'tick', priority: 20 }] },
                },
            },
            { context: null },
        );
        expect(parentWins.send('tick')).toBe(true);
        expect(parentWins.state).toBe('eat');
    });
});

describe('时间驱动与自动转移', () => {
    it('delayMs 未到不转移，时间累计够了自动转移', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', delayMs: 100 }] }, b: {} },
            },
            { context: null },
        );

        fsm.update(60);
        expect(fsm.state).toBe('a');

        fsm.update(50);
        expect(fsm.state).toBe('b');
    });

    it('自动转移只在 update 里评估，send 不会触发', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', delayMs: 0 }] }, b: {} },
            },
            { context: null },
        );

        expect(fsm.send('anything')).toBe(false);
        expect(fsm.state).toBe('a');

        fsm.update(1);
        expect(fsm.state).toBe('b');
    });

    it('timeInStateMs 随 update 累积，转移后归零', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', when: 'go' }] }, b: {} },
            },
            { context: null },
        );

        fsm.update(30);
        expect(fsm.timeInStateMs).toBe(30);

        fsm.send('go');
        fsm.update(10);
        expect(fsm.timeInStateMs).toBe(10);
    });

    it('update 会执行叶子状态的 onUpdate', () => {
        let ticks = 0;
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { onUpdate: 'tick' } },
            },
            { context: null, actions: { tick: () => (ticks += 1) } },
        );

        fsm.update(16);
        fsm.update(16);
        expect(ticks).toBe(2);
    });
});

describe('子状态', () => {
    const nested: FsmSpec = {
        initial: 'pet',
        states: {
            pet: {
                initial: 'seek',
                onEnter: 'enterPet',
                onExit: 'exitPet',
                states: {
                    seek: { transitions: [{ to: 'move', when: 'found' }] },
                    move: {},
                },
                transitions: [{ to: 'sleep', when: 'sleepNow' }],
            },
            sleep: {},
        },
    };

    it('进入复合状态后自动落到子状态入口', () => {
        const log: string[] = [];
        const fsm = createFsm(nested, {
            context: null,
            actions: { enterPet: () => log.push('enterPet'), exitPet: () => undefined },
        });

        expect(fsm.state).toBe('seek');
        expect(fsm.statePath).toEqual(['pet', 'seek']);
        expect(log).toEqual(['enterPet']);
    });

    it('子状态激活时，父状态的转移仍然生效', () => {
        const fsm = createFsm(nested, { context: null });
        expect(fsm.statePath).toEqual(['pet', 'seek']);

        expect(fsm.send('sleepNow')).toBe(true);
        expect(fsm.statePath).toEqual(['sleep']);
        expect(fsm.state).toBe('sleep');
    });

    it('离开复合状态时，父与子的 onExit 都会执行', () => {
        const log: string[] = [];
        const spec: FsmSpec = {
            initial: 'pet',
            states: {
                pet: {
                    initial: 'seek',
                    onExit: 'exitPet',
                    states: { seek: { onExit: 'exitSeek' } },
                    transitions: [{ to: 'sleep', when: 'sleepNow' }],
                },
                sleep: {},
            },
        };
        const fsm = createFsm(spec, {
            context: null,
            actions: { exitPet: () => log.push('exitPet'), exitSeek: () => log.push('exitSeek') },
        });

        fsm.send('sleepNow');
        expect(log).toEqual(['exitSeek', 'exitPet']);
    });
});

describe('可观测与生命周期', () => {
    it('history 受 historyLimit 限制', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: { transitions: [{ to: 'b', when: 'go' }] },
                    b: { transitions: [{ to: 'a', when: 'back' }] },
                },
            },
            { context: null, historyLimit: 2 },
        );

        fsm.send('go');
        fsm.send('back');
        fsm.send('go');
        expect(fsm.history).toHaveLength(2);
        expect(fsm.history[1]!.to).toBe('b');
    });

    it('onTransition 能订阅与取消', () => {
        const seen: string[] = [];
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', when: 'go' }] }, b: {} },
            },
            { context: null },
        );
        const off = fsm.onTransition((record) => seen.push(`${record.from}->${record.to}`));

        fsm.send('go');
        off();
        fsm.send('go');
        expect(seen).toEqual(['a->b']);
    });

    it('reset 回到初始状态并清空历史', () => {
        const fsm = createFsm(
            {
                initial: 'a',
                states: { a: { transitions: [{ to: 'b', when: 'go' }] }, b: {} },
            },
            { context: null },
        );

        fsm.send('go');
        expect(fsm.state).toBe('b');

        fsm.reset();
        expect(fsm.state).toBe('a');
        expect(fsm.history).toHaveLength(0);
    });

    it('toSystem 可以当 ECS 系统驱动 update', () => {
        let ticks = 0;
        const fsm = createFsm(
            { initial: 'a', states: { a: { onUpdate: 'tick' } } },
            { context: null, actions: { tick: () => (ticks += 1) } },
        );
        const system = fsm.toSystem('pet-ai', 5);

        expect(system.id).toBe('pet-ai');
        expect(system.order).toBe(5);
        system.update({}, 16);
        expect(ticks).toBe(1);
    });

    it('dispose 之后 send / update 都无效', () => {
        const fsm = createFsm(
            { initial: 'a', states: { a: { transitions: [{ to: 'b', when: 'go' }] }, b: {} } },
            { context: null },
        );

        fsm.dispose();
        expect(fsm.send('go')).toBe(false);
        expect(fsm.state).toBe('a');
    });
});

describe('onEnter 里继续 send', () => {
    it('排队执行，不递归爆栈', () => {
        const order: string[] = [];
        createFsm(
            {
                initial: 'a',
                states: {
                    a: { onEnter: 'toB', transitions: [{ to: 'b', when: 'next' }] },
                    b: { onEnter: 'toC', transitions: [{ to: 'c', when: 'next' }] },
                    c: { onEnter: 'done' },
                },
            },
            {
                context: null,
                actions: {
                    toB: (_ctx, _payload, api) => {
                        order.push('a');
                        api.send('next');
                    },
                    toC: (_ctx, _payload, api) => {
                        order.push('b');
                        api.send('next');
                    },
                    done: () => order.push('c'),
                },
            },
        );

        expect(order).toEqual(['a', 'b', 'c']);
    });

    it('转移里的 when 由动作声明的事件命中', () => {
        // 上面的用例靠 '*'? 不：这里显式把 when 写成 next 才能命中
        const fsm = createFsm(
            {
                initial: 'a',
                states: {
                    a: { transitions: [{ to: 'b', when: 'next' }] },
                    b: { transitions: [{ to: 'c', when: 'next' }] },
                    c: {},
                },
            },
            { context: null },
        );

        fsm.send('next');
        fsm.send('next');
        expect(fsm.state).toBe('c');
    });
});

describe('validateFsm', () => {
    it('初始状态不存在', () => {
        const issues = validateFsm({ initial: 'nope', states: { a: {} } });
        expect(issues.map((issue) => issue.code)).toContain('fsm/unknown-initial');
    });

    it('转移目标不在同一作用域', () => {
        const issues = validateFsm({ initial: 'a', states: { a: { transitions: [{ to: 'zzz', when: 'go' }] } } });
        expect(issues.some((issue) => issue.code === 'fsm/unknown-target')).toBe(true);
        expect(issues[0]!.path).toBe('states.a.transitions[0].to');
    });

    it('守卫未注册', () => {
        const spec: FsmSpec = { initial: 'a', states: { a: { transitions: [{ to: 'b', when: 'go', guard: 'nope' }] }, b: {} } };
        const issues = validateFsm(spec, { guards: {} });
        expect(issues.map((issue) => issue.code)).toContain('fsm/unregistered-guard');
    });

    it('动作未注册', () => {
        const spec: FsmSpec = { initial: 'a', states: { a: { onEnter: 'nope' } } };
        const issues = validateFsm(spec, { actions: {} });
        expect(issues.map((issue) => issue.code)).toContain('fsm/unregistered-action');
    });

    it('事件不在白名单', () => {
        const spec: FsmSpec = {
            initial: 'a',
            states: { a: { transitions: [{ to: 'b', when: 'jump' }] }, b: {} },
            events: ['go'],
        };
        const issues = validateFsm(spec);
        expect(issues.map((issue) => issue.code)).toContain('fsm/undeclared-event');
    });

    it('子状态入口不存在', () => {
        const spec: FsmSpec = { initial: 'p', states: { p: { initial: 'nope', states: { a: {} } } } };
        const issues = validateFsm(spec);
        expect(issues.map((issue) => issue.code)).toContain('fsm/unknown-initial-child');
    });

    it('不可达状态会被点名', () => {
        const spec: FsmSpec = { initial: 'a', states: { a: {}, island: {} } };
        const issues = validateFsm(spec);
        const unreachable = issues.filter((issue) => issue.code === 'fsm/unreachable');
        expect(unreachable).toHaveLength(1);
        expect(unreachable[0]!.path).toBe('states.island');
    });

    it('空状态表', () => {
        const issues = validateFsm({ initial: 'a', states: {} });
        expect(issues.map((issue) => issue.code)).toContain('fsm/empty');
    });

    it('非法规格在 createFsm 时直接抛 FsmError', () => {
        expect(() => createFsm({ initial: 'a', states: { a: { transitions: [{ to: 'nope', when: 'go' }] } } }, { context: null }))
            .toThrow(FsmError);
    });
});

describe('fsmSpecSchema', () => {
    it('拒绝多余字段（拼错的字段不会被静默忽略）', () => {
        const parsed = fsmSpecSchema.safeParse({
            initial: 'a',
            states: { a: {} },
            extra: 1,
        });
        expect(parsed.success).toBe(false);
    });

    it('接受合法规格', () => {
        const parsed = fsmSpecSchema.safeParse({
            initial: 'a',
            events: ['go'],
            states: {
                a: {
                    transitions: [{ to: 'b', when: 'go', priority: 2, delayMs: 0, guard: 'ok' }],
                    onEnter: 'enter',
                },
                b: {},
            },
        });
        expect(parsed.success).toBe(true);
    });

    it('拒绝负数 delayMs', () => {
        const parsed = fsmSpecSchema.safeParse({
            initial: 'a',
            states: { a: { transitions: [{ to: 'a', delayMs: -1 }] } },
        });
        expect(parsed.success).toBe(false);
    });
});
