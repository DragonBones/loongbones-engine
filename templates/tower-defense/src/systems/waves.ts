import type { SpawnData, WaveData } from '../level.js';

/**
 * 波次调度（原作 `Wave` + `WaveSpawn` + `Level.§_-IA§` 的等价物）。
 *
 * 原作的四条语义，改错任何一条手感就完全不同：
 * 1. **下一波要等上一波刷完**。原作在「没有活跃波」时才累加 `intervalWaveCounter`，
 *    到点才开下一波；所以 `delayMs` 是「上一波最后一支出生之后」的间隔，不是「上一波开始之后」。
 * 2. `delayMs == 0` 的波与上一波**同时**开（原作开波后顺手把后面连续的 0 一起放进 activeWaves）。
 * 3. 每波内部的 spawn 组是**严格串行**的：一组刷完、等 `gapAfterMs`、再开下一组。
 * 4. 交替组（`groupSize` + `auxType`）：先出 `type`，每 `groupSize` 只翻一次面。
 *
 * 第一波默认等玩家点「下一波」（`start()`），这也是原作的行为。
 */

const FRAME_MS = 1000 / 30;

export interface WaveSpawnEvent {
    type: string;
    path: number;
    /** 第几波（0 基） */
    wave: number;
    /** 本波第几支 */
    index: number;
}

export interface WaveDirectorOptions {
    waves: readonly WaveData[];
    onSpawn(event: WaveSpawnEvent): void;
    onWaveStart?(wave: number, parallel: boolean): void;
    onWaveClear?(wave: number): void;
    onAllClear?(): void;
}

interface GroupRuntime {
    spec: SpawnData;
    spawned: number;
    /** 距上一次出生过去了多久 */
    timerMs: number;
    /** 本组是否已经刷完 */
    done: boolean;
}

interface WaveRuntime {
    wave: number;
    groups: GroupRuntime[];
    group: number;
    /** 上一组刷完之后到下一组之间的等待 */
    gapMs: number;
    /** 本波是否刷完 */
    done: boolean;
}

export class WaveDirector {
    readonly waves: readonly WaveData[];

    private readonly onSpawn: (e: WaveSpawnEvent) => void;
    private readonly onWaveStart?: (wave: number, parallel: boolean) => void;
    private readonly onWaveClear?: (wave: number) => void;
    private readonly onAllClear?: () => void;

    /** 下一支要开的波 */
    private cursor = 0;
    private readonly active: WaveRuntime[] = [];
    private idleMs = 0;
    private speed = 1;
    private paused = false;
    private started = false;
    private allClearFired = false;

    constructor(options: WaveDirectorOptions) {
        if (options.waves.length === 0) throw new Error('波次表不能为空');
        this.waves = options.waves;
        this.onSpawn = options.onSpawn;
        this.onWaveStart = options.onWaveStart;
        this.onWaveClear = options.onWaveClear;
        this.onAllClear = options.onAllClear;
    }

    /** 第一波开始（玩家点「下一波」） */
    start(): void {
        if (this.started) return;
        this.started = true;
        this.openWave(0, false);
    }

    get isStarted(): boolean {
        return this.started;
    }

    /** 是否还在等玩家点第一波 */
    get waitingForStart(): boolean {
        return !this.started;
    }

    /** 已开始的波数（含并行波） */
    get wave(): number {
        return this.cursor;
    }

    /** 全场还没出生的敌人数（HUD 与「清场」判定用） */
    get pending(): number {
        let total = 0;
        for (let i = this.cursor; i < this.waves.length; i += 1) {
            for (const s of this.waves[i]!.spawns) total += s.count;
        }
        for (const w of this.active) {
            for (let g = w.group; g < w.groups.length; g += 1) {
                const group = w.groups[g]!;
                total += group.spec.count - group.spawned;
            }
        }
        return total;
    }

    get done(): boolean {
        return this.started && this.cursor >= this.waves.length && this.active.length === 0;
    }

    get activeWaves(): number {
        return this.active.length;
    }

    /** 场上还有正在刷的波（提前叫波 / 判胜负用） */
    get hasActiveWave(): boolean {
        return this.active.length > 0;
    }

    /**
     * 下一波**自动**开战还剩多少毫秒。
     *
     * 返回值只在「已经开过第一波、当前没有活跃波、还有下一波」时非 null：
     * 这就是原作波间的读秒（原作 `delayMs` 从上一波刷完才开始走）。
     * UI 拿它显示倒计时，到了 0 由 `update()` 自动开波，玩家不点也能继续。
     */
    get nextWaveInMs(): number | null {
        if (!this.started || this.active.length > 0 || this.cursor >= this.waves.length) return null;
        const spec = this.waves[this.cursor]!;
        return Math.max(0, spec.delayMs - this.idleMs);
    }

    /** 这一整个倒计时有多长（画进度条用）；不在倒计时为 null */
    get nextWaveDelayMs(): number | null {
        if (!this.started || this.active.length > 0 || this.cursor >= this.waves.length) return null;
        return this.waves[this.cursor]!.delayMs;
    }

    /** 还有几波没开（含正在刷的） */
    get wavesLeft(): number {
        return Math.max(0, this.waves.length - this.cursor) + this.active.length;
    }

    /**
     * 提前开下一波：**不等上一波刷完**，直接并行开。
     *
     * 这是原作「提前叫波」的语义（点一下就并行开下一波、并给奖励金），
     * 和 `next()`（只在没活跃波时生效）分开：两条路在 `Battle` 里对应「正常推进」和「提前叫」。
     */
    callEarly(): boolean {
        if (!this.started) {
            this.start();
            return true;
        }
        if (this.cursor >= this.waves.length) return false;
        this.openWave(this.cursor, true);
        return true;
    }

    /** 提前叫下一波：只在没有活跃波时生效（与原作一致） */
    next(): boolean {
        if (!this.started) {
            this.start();
            return true;
        }
        if (this.active.length > 0 || this.cursor >= this.waves.length) return false;
        this.idleMs = this.waves[this.cursor]!.delayMs;
        return true;
    }

    pause(): void {
        this.paused = true;
    }

    resume(): void {
        this.paused = false;
    }

    /** 加速：整体时间倍率（原作没有，但玩家都想要 2×） */
    setSpeed(scale: number): void {
        if (scale <= 0) throw new Error('setSpeed 的倍率必须为正');
        this.speed = scale;
    }

    get speedScale(): number {
        return this.speed;
    }

    update(dtMs: number): void {
        if (this.paused || dtMs <= 0) return;
        const dt = dtMs * this.speed;

        // 1) 先开波：没有活跃波时按 delayMs 计时；delayMs==0 的波一起开
        if (this.started && this.active.length === 0 && this.cursor < this.waves.length) {
            const spec = this.waves[this.cursor]!;
            // 第一波由 start() 直接开，不走计时；后续波要等 delayMs
            if (this.cursor === 0) {
                this.openWave(0, false);
            } else {
                this.idleMs += dt;
                if (this.idleMs >= spec.delayMs) this.openWave(this.cursor, false);
            }
        }

        // 2) 推进每一支活跃波
        for (let i = this.active.length - 1; i >= 0; i -= 1) {
            const wave = this.active[i]!;
            this.stepWave(wave, dt);
            if (wave.done) {
                this.onWaveClear?.(wave.wave);
                this.active.splice(i, 1);
            }
        }

        // 3) 全都刷完：给一次 onAllClear
        if (!this.allClearFired && this.done) {
            this.allClearFired = true;
            this.onAllClear?.();
        }
    }

    private openWave(index: number, parallel: boolean): void {
        const spec = this.waves[index]!;
        this.cursor = Math.max(this.cursor, index + 1);
        this.idleMs = 0;
        const runtime: WaveRuntime = {
            wave: index,
            groups: spec.spawns.map((s) => ({ spec: s, spawned: 0, timerMs: 0, done: false })),
            group: 0,
            gapMs: 0,
            done: false,
        };
        this.active.push(runtime);
        this.onWaveStart?.(index, parallel);

        // 后面紧跟的 delayMs==0 的波与它同时开（原作 while 循环）
        let nextIndex = index + 1;
        while (nextIndex < this.waves.length && this.waves[nextIndex]!.delayMs === 0) {
            this.openWave(nextIndex, true);
            nextIndex += 1;
        }
    }

    private stepWave(wave: WaveRuntime, dtMs: number): void {
        if (wave.group >= wave.groups.length) {
            wave.done = true;
            return;
        }

        const group = wave.groups[wave.group]!;

        // 上一组刷完到下一组之间的等待
        if (group.done) {
            wave.gapMs += dtMs;
            const gap = group.spec.gapAfterMs ?? 0;
            if (wave.gapMs >= gap) {
                wave.group += 1;
                wave.gapMs = 0;
                if (wave.group >= wave.groups.length) wave.done = true;
            }
            return;
        }

        group.timerMs += dtMs;

        // 组内节拍：第一只按「间隔 − 1 帧」出生（原作 `interval - 1 > counter` 的判定），
        // 之后每只间隔 `everyMs`。每轮重算周期，避免一帧跨过两只时用错值。
        while (!group.done) {
            const period =
                group.spawned === 0
                    ? Math.max(0, group.spec.everyMs - FRAME_MS)
                    : group.spec.everyMs;
            if (group.timerMs < period) break;
            group.timerMs -= period;
            this.spawnOne(wave, group);
            if (group.spawned >= group.spec.count) {
                group.done = true;
                wave.gapMs = 0;
            }
        }
    }

    private spawnOne(wave: WaveRuntime, group: GroupRuntime): void {
        const spec = group.spec;
        let type = spec.type;
        const groupSize = spec.groupSize ?? 0;
        if (spec.auxType && groupSize > 0 && Math.floor(group.spawned / groupSize) % 2 === 1) {
            type = spec.auxType;
        }
        group.spawned += 1;
        this.onSpawn({ type, path: spec.path, wave: wave.wave, index: group.spawned });
    }
}

export function createWaveDirector(options: WaveDirectorOptions): WaveDirector {
    return new WaveDirector(options);
}
