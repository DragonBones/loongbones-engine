import { Container } from 'pixi.js';
import type { AnimApi, AnimHandle } from '@loongbones-engine/contracts';
import { type ArtContext, type ArtLayer, type Pose } from './view.js';

/** 平台角色的五个姿态 → 骨架动画名。可按项目自己的骨骼命名覆盖 */
export interface SkeletonAnimations {
    idle: string;
    run: string;
    jump: string;
    fall: string;
    hurt: string;
}

export const DEFAULT_SKELETON_ANIMATIONS: SkeletonAnimations = {
    idle: 'stand',
    run: 'walk',
    jump: 'jump',
    fall: 'fall',
    hurt: 'fail',
};

export interface SkeletonSkin extends Partial<SkeletonAnimations> {
    /** 骨骼数据地址（相对页面根目录） */
    skeleton: string;
    /** 骨架名（armature） */
    armature: string;
    /** 图集 json；省略时按 `xxx_tex.json` 推导 */
    atlas?: string;
    /** 图集贴图；省略时按 `xxx_tex.png` 推导 */
    texture?: string;
    /** 骨骼数据的原始高度（骨骼单位），用于首帧估算缩放，默认 700 */
    nativeHeight?: number;
    /** 目标高度 = 角色框高 × heightRatio，默认 1 */
    heightRatio?: number;
    /** 贴合后的像素微调 */
    offsetX?: number;
    offsetY?: number;
}

export function animationForPose(pose: Pose, map: SkeletonAnimations = DEFAULT_SKELETON_ANIMATIONS): string {
    return map[pose];
}

/**
 * 龙骨骨骼版角色美术。
 *
 * 关键点：
 * - 骨架按"脚底 + 水平居中"对齐到角色碰撞框，缩放按 stand 帧的包围盒算，
 *   这样不同骨架的骨骼单位大小不需要手工调参数
 * - 动画切换靠姿态去重，不会每帧重置动画（重置会让 walk 永远停在第一帧）
 * - 姿态与动画名的映射可在 config 里覆盖（stand/walk/jump/fail 是默认约定）
 */
export class SkeletonArt implements ArtLayer {
    readonly node = new Container();
    readonly ready: Promise<void>;

    private readonly handle: AnimHandle;
    private readonly animations: SkeletonAnimations;
    private currentAnimation = '';
    private disposed = false;

    constructor(
        anim: AnimApi,
        skin: SkeletonSkin,
        private readonly playerWidth: number,
        private readonly playerHeight: number,
    ) {
        this.handle = anim.create(skin.skeleton, {
            armature: skin.armature,
            atlas: skin.atlas,
            texture: skin.texture,
        });
        this.node.addChild(this.handle.node as Container);

        const map: SkeletonAnimations = {
            ...DEFAULT_SKELETON_ANIMATIONS,
            ...pickAnimations(skin),
        };
        this.animations = map;

        // 首帧先按估算缩放，避免骨架以原始尺寸（通常是几百像素高）闪一下
        const estimate = (playerHeight * (skin.heightRatio ?? 1)) / (skin.nativeHeight ?? 700);
        this.node.scale.set(estimate);
        this.node.position.set(playerWidth / 2, playerHeight);

        this.handle.play(map.idle, true);
        this.currentAnimation = map.idle;

        // ready 后再等一帧，让骨架完成首次布局，然后按真实包围盒重算贴合
        this.ready = this.handle.ready
            .then(() => new Promise<void>((resolve) => setTimeout(resolve, 40)))
            .then(() => this.fit(skin))
            .catch((error: unknown) => {
                throw error instanceof Error ? error : new Error(String(error));
            });
    }

    private fit(skin: SkeletonSkin): void {
        if (this.disposed) return;
        const display = this.handle.node as Container;
        const bounds = display.getLocalBounds();
        if (!(bounds.width > 1) || !(bounds.height > 1)) return;

        const scale = (this.playerHeight * (skin.heightRatio ?? 1)) / bounds.height;
        this.node.scale.set(scale);
        this.node.position.set(
            this.playerWidth / 2 - (bounds.x + bounds.width / 2) * scale + (skin.offsetX ?? 0),
            this.playerHeight - (bounds.y + bounds.height) * scale + (skin.offsetY ?? 0),
        );
    }

    update(_dtMs: number, pose: Pose, _ctx: ArtContext): void {
        if (this.disposed) return;
        const name = animationForPose(pose, this.animations);
        if (name === this.currentAnimation) return;
        this.currentAnimation = name;
        this.handle.play(name, true);
    }

    destroy(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.handle.dispose();
        this.node.destroy({ children: true });
    }
}

function pickAnimations(skin: SkeletonSkin): Partial<SkeletonAnimations> {
    const picked: Partial<SkeletonAnimations> = {};
    for (const key of ['idle', 'run', 'jump', 'fall', 'hurt'] as const) {
        const value = skin[key];
        if (typeof value === 'string' && value !== '') picked[key] = value;
    }
    return picked;
}
