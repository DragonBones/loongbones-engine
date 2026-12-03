import { defineConfig, z, type Config } from '@loongbones-engine/config';

/**
 * 平台跳跃的手感参数。单位统一为「设计分辨率下的像素」与「秒」，
 * 跟具体物理引擎无关（这也是不用刚体驱动角色的原因之一）。
 */
export const platformerSchema = z.object({
    player: z.object({
        width: z.number().positive(),
        height: z.number().positive(),
        /** 水平最大速度 */
        runSpeed: z.number().positive(),
        /** 地面上按住方向键的加速度 */
        groundAccel: z.number().positive(),
        /** 空中按住方向键的加速度（一般小于地面，空中更好微调） */
        airAccel: z.number().positive(),
        /** 松开方向键且在地面时的减速度 */
        groundFriction: z.number().positive(),
        gravity: z.number().positive(),
        maxFallSpeed: z.number().positive(),
        /** 起跳初速（正值，内部取负） */
        jumpSpeed: z.number().positive(),
        /** 按住跳跃且还在上升时的重力倍率；<1 就是「跳得更高」 */
        jumpHoldGravityScale: z.number().min(0).max(1),
        /** 土狼时间：离开地面后仍允许起跳的窗口 */
        coyoteMs: z.number().nonnegative(),
        /** 跳跃缓冲：落地前提前按跳，落地立即起跳的窗口 */
        jumpBufferMs: z.number().nonnegative(),
        /** 顶角修正：头顶擦到砖角时允许的水平微调像素 */
        cornerCorrection: z.number().nonnegative(),
        /** 单次扫掠子步上限（像素）。越小越不会穿，代价是循环次数 */
        maxSubStep: z.number().positive(),
        /**
         * 可选：用龙骨骨骼动画当角色美术。
         * 不给就用模板内置的几何体角色。
         */
        skin: z
            .object({
                skeleton: z.string().min(1),
                armature: z.string().min(1),
                atlas: z.string().min(1).optional(),
                texture: z.string().min(1).optional(),
                /** 骨骼原始高度（骨骼单位），首帧估算缩放用 */
                nativeHeight: z.number().positive().optional(),
                /** 目标高度 = 角色框高 × heightRatio */
                heightRatio: z.number().positive().optional(),
                offsetX: z.number().optional(),
                offsetY: z.number().optional(),
                /** 骨架本身朝左时置 true，内部先镜像，使 facing=1 即为朝右 */
                flipX: z.boolean().optional(),
                idle: z.string().min(1).optional(),
                run: z.string().min(1).optional(),
                jump: z.string().min(1).optional(),
                fall: z.string().min(1).optional(),
                hurt: z.string().min(1).optional(),
            })
            .optional(),
    }),
    camera: z.object({
        /** 跟随插值系数，按 60fps 归一 */
        lerp: z.number().min(0).max(1),
        /** 死区：角色在这个范围内移动相机不动 */
        deadzoneX: z.number().nonnegative(),
        deadzoneY: z.number().nonnegative(),
    }),
    level: z.object({
        /** 关卡 JSON 地址，相对页面根目录 */
        url: z.string().min(1),
    }),
    fx: z.object({
        /** 粒子总开关 */
        particles: z.boolean(),
        /** 粒子池上限，超过就丢弃新粒子 */
        maxParticles: z.number().int().positive(),
        /** 震屏强度倍率，0 关闭 */
        screenShake: z.number().min(0).max(2),
        /** 视差背景（星空 + 山脊），纯代码绘制 */
        parallax: z.boolean(),
    }),
    audio: z.object({
        enabled: z.boolean(),
        /** 音效目录，末尾要带斜杠 */
        baseUrl: z.string(),
        volume: z.number().min(0).max(1),
        /** 背景音乐开关；关掉就不请求 bgm.wav */
        music: z.boolean(),
        /** 背景音乐音量，独立于音效 */
        musicVolume: z.number().min(0).max(1),
    }),
    debug: z.object({
        /** 调试绘制：地形/实体轮廓、玩家碰撞盒与速度矢量、数值面板 */
        enabled: z.boolean(),
        /** 右上角数值面板 */
        hud: z.boolean(),
    }),
});

export type PlatformerConfig = z.infer<typeof platformerSchema>;

export const platformerDefaults: Partial<PlatformerConfig> = {
    player: {
        width: 20,
        height: 36,
        runSpeed: 260,
        groundAccel: 1400,
        airAccel: 700,
        groundFriction: 1100,
        gravity: 1000,
        maxFallSpeed: 720,
        jumpSpeed: 420,
        jumpHoldGravityScale: 0.55,
        coyoteMs: 100,
        jumpBufferMs: 120,
        cornerCorrection: 4,
        maxSubStep: 1,
    },
    camera: {
        lerp: 0.12,
        deadzoneX: 40,
        deadzoneY: 24,
    },
    level: {
        url: 'level.json',
    },
    fx: {
        particles: true,
        maxParticles: 120,
        screenShake: 1,
        parallax: true,
    },
    audio: {
        enabled: true,
        baseUrl: '/assets/sfx/',
        volume: 0.7,
        music: true,
        musicVolume: 0.35,
    },
    debug: {
        enabled: false,
        hud: true,
    },
};

export function createPlatformerConfig(source: unknown = {}): Config<PlatformerConfig> {
    return defineConfig<PlatformerConfig>(source, {
        schema: platformerSchema,
        defaults: platformerDefaults,
    });
}
