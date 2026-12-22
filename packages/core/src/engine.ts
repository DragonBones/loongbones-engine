import type { ClockApi, EngineHost, EventBus, Logger, Rng } from '@loongbones-engine/contracts';
import { Clock } from './clock.js';
import { Bus } from './events.js';
import { SceneStack } from './scene.js';
import { World } from './world.js';
import { ConsoleLogger, SeededRng } from './support.js';

export type EnginePhase = 'hook' | 'scene' | 'world';

export interface EngineOptions {
    /** 逻辑步长，默认 1000/60 ms */
    stepMs?: number;
    /** 单帧最多补几步，默认 5。超过就丢弃余量，避免"掉帧→追步→更慢"的死亡螺旋 */
    maxCatchUp?: number;
    events?: Bus;
    world?: World;
    scenes?: SceneStack;
    logger?: Logger;
    rng?: Rng;
    /**
     * 逻辑步里抛出的异常。不传时默认行为是记一条日志并停引擎——
     * 否则每帧重复抛同一个错，控制台会被刷爆，而且状态已经不可信。
     * 传了就要自己决定：修复状态后 resume，或者 stop。
     */
    onError?: (error: unknown, phase: EnginePhase) => void;
}

export type StepHook = (dtMs: number) => void;

/**
 * 逻辑引擎。刻意不碰渲染、不碰 DOM、不碰 pixi：
 *
 * - 时间由外部（renderer 的 ticker）通过 advance(dt) 喂进来；
 * - 内部只按固定步长推进 clock / 场景栈 / 世界系统；
 * - 单测里可以手动 advance，不需要真实帧率。
 */
export class Engine implements EngineHost {
    readonly events: EventBus;
    readonly world: World;
    readonly log: Logger;
    readonly rng: Rng;
    readonly scenes: SceneStack;

    readonly stepMs: number;
    readonly maxCatchUp: number;

    private readonly clockImpl = new Clock();
    private readonly preStepHooks = new Set<StepHook>();
    private readonly stepHooks = new Set<StepHook>();
    private readonly onError?: (error: unknown, phase: EnginePhase) => void;
    private errors = 0;
    private accumulator = 0;
    private running = false;
    private paused = false;

    constructor(options: EngineOptions = {}) {
        this.stepMs = options.stepMs ?? 1000 / 60;
        this.maxCatchUp = Math.max(1, options.maxCatchUp ?? 5);
        this.events = options.events ?? new Bus();
        this.world = options.world ?? new World();
        this.scenes = options.scenes ?? new SceneStack();
        this.log = options.logger ?? new ConsoleLogger();
        this.rng = options.rng ?? new SeededRng();
        this.onError = options.onError;
    }

    /** 累计捕获到的逻辑步异常数 */
    get errorCount(): number {
        return this.errors;
    }

    get clock(): ClockApi {
        return this.clockImpl;
    }

    get isRunning(): boolean {
        return this.running;
    }

    get isPaused(): boolean {
        return this.paused;
    }

    /** 暂停后不再推进逻辑，但渲染继续（由 renderer 决定画什么） */
    pause(): void {
        this.paused = true;
    }

    resume(): void {
        this.paused = false;
    }

    start(): void {
        this.running = true;
        this.accumulator = 0;
    }

    stop(): void {
        this.running = false;
    }

    /**
     * 喂入真实经过的毫秒数（来自 renderer 每帧）。
     * 内部换算成整数个固定步长；不足一步的余量留到下一帧。
     */
    advance(realDeltaMs: number): void {
        if (!this.running || this.paused) return;
        if (!Number.isFinite(realDeltaMs) || realDeltaMs <= 0) return;

        const cap = this.stepMs * this.maxCatchUp;
        this.accumulator = Math.min(this.accumulator + realDeltaMs, cap);

        while (this.accumulator >= this.stepMs) {
            this.accumulator -= this.stepMs;
            this.tickOnce();
        }
    }

    /** 每逻辑步触发，在所有系统之前。输入模块挂在这里，保证系统读到的是本步状态。 */
    onStep(hook: StepHook): () => void {
        this.stepHooks.add(hook);
        return () => {
            this.stepHooks.delete(hook);
        };
    }

    /**
     * 每逻辑步、在所有 onStep 之前触发。
     * 物理模块自身挂在 onStep 上，所以「本步积分前必须落地」的动作要挂这里。
     */
    onPreStep(hook: StepHook): () => void {
        this.preStepHooks.add(hook);
        return () => {
            this.preStepHooks.delete(hook);
        };
    }

    private tickOnce(): void {
        this.clockImpl.step(this.stepMs);
        this.runPhase('hook', () => {
            for (const hook of this.preStepHooks) hook(this.stepMs);
            for (const hook of this.stepHooks) hook(this.stepMs);
        });
        this.runPhase('scene', () => this.scenes.update(this.stepMs));
        this.runPhase('world', () => this.world.step(this.stepMs));
    }

    /** 错误边界：一步里某个阶段炸了，不能把整个 ticker 拖死 */
    private runPhase(phase: EnginePhase, fn: () => void): void {
        try {
            fn();
        } catch (error) {
            this.errors += 1;
            this.log.error(`[loongbones] 逻辑步 ${phase} 阶段抛出异常`, error);
            if (this.onError) {
                this.onError(error, phase);
            } else {
                this.stop();
            }
        }
    }

    destroy(): void {
        this.stop();
        this.preStepHooks.clear();
        this.stepHooks.clear();
        this.scenes.clear();
        this.world.clear();
        this.events.clear();
        this.clockImpl.reset();
    }
}
