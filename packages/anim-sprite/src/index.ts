import { AnimatedSprite, type Texture } from 'pixi.js';
import type { Atlas } from '@loongbones-engine/contracts';

export interface SpriteClipOptions {
    /** 每秒帧数（Flash 素材通常是 24/30，按原素材对齐） */
    fps?: number;
    loop?: boolean;
    /** 创建后自动播放，默认 true */
    playing?: boolean;
}

export interface SpriteClip {
    /** 显示对象，挂到场景用 */
    readonly view: AnimatedSprite;
    readonly frame: number;
    readonly total: number;
    readonly finished: boolean;
    readonly playing: boolean;
    play(start?: number): void;
    stop(): void;
    gotoFrame(index: number): void;
    /** 由调用方在固定步长里驱动（不用 pixi 的共享 ticker，避免与引擎步长脱节） */
    update(dtMs: number): void;
    dispose(): void;
}

/**
 * 序列帧播放器。
 *
 * 为什么不直接用 pixi 的 AnimatedSprite.update：它按真实帧间隔走，而引擎是固定步长，
 * 两者混用会让"慢放/暂停/单步"失效。这里只借它的显示与纹理切换，时间由我们自己算。
 */
export function createSpriteClip(frames: readonly Texture[], options: SpriteClipOptions = {}): SpriteClip {
    if (frames.length === 0) throw new Error('createSpriteClip: frames 不能为空');

    const fps = options.fps && options.fps > 0 ? options.fps : 24;
    const loop = options.loop ?? true;
    let playing = options.playing ?? true;

    const view = new AnimatedSprite(frames as Texture[]);
    view.autoUpdate = false;
    view.loop = loop;
    view.animationSpeed = 0;

    let index = 0;
    let acc = 0;
    let finished = false;

    const show = (): void => {
        view.gotoAndStop(index);
    };
    show();

    const clip: SpriteClip = {
        view,
        get frame() {
            return index;
        },
        get total() {
            return frames.length;
        },
        get finished() {
            return finished;
        },
        get playing() {
            return playing;
        },
        play(start?: number): void {
            if (start !== undefined) {
                index = Math.max(0, Math.min(frames.length - 1, Math.floor(start)));
                show();
            }
            acc = 0;
            finished = false;
            playing = true;
        },
        stop(): void {
            playing = false;
        },
        gotoFrame(next: number): void {
            index = Math.max(0, Math.min(frames.length - 1, Math.floor(next)));
            show();
        },
        update(dtMs: number): void {
            if (!playing || dtMs <= 0) return;
            acc += (dtMs / 1000) * fps;
            if (acc < 1) return;
            const steps = Math.floor(acc);
            acc -= steps;
            index += steps;

            if (index >= frames.length) {
                if (loop) index = frames.length === 1 ? 0 : index % frames.length;
                else {
                    index = frames.length - 1;
                    playing = false;
                    finished = true;
                }
            }
            show();
        },
        dispose(): void {
            playing = false;
            view.destroy();
        },
    };

    return clip;
}

/** 从图集取某个动画（按 Pixi 的 JSON 动画段或 `name_0001` 命名） */
export function atlasFrames(atlas: Atlas, name: string): Texture[] {
    const animations = atlas.animations;
    const seq = animations?.[name];
    if (seq && seq.length > 0) return seq as Texture[];

    const frames: Texture[] = [];
    for (let i = 0; i < 9999; i += 1) {
        for (const pad of [4, 3, 2, 1]) {
            const key = `${name}_${String(i).padStart(pad, '0')}`;
            const texture = atlas.frames[key] as Texture | undefined;
            if (texture) {
                frames.push(texture);
                break;
            }
        }
        if (frames.length === i) break;
    }
    if (frames.length === 0) throw new Error(`atlasFrames: 图集里没有动画 "${name}"`);
    return frames;
}

export function createAtlasClip(
    atlas: Atlas,
    name: string,
    options?: SpriteClipOptions,
): SpriteClip {
    return createSpriteClip(atlasFrames(atlas, name), options);
}
