import { Container, Graphics } from 'pixi.js';

export type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'hurt' | 'dead';

export interface PoseInput {
    onGround: boolean;
    vx: number;
    vy: number;
    dying: boolean;
    cleared: boolean;
}

/**
 * 姿态选择是纯逻辑，方便单测：地面静止→idle，地面移动→run，
 * 离地上升→jump，离地下落→fall，死亡→hurt。
 */
export function choosePose(input: PoseInput): Pose {
    if (input.dying) return 'hurt';
    if (input.cleared) return 'idle';
    if (input.onGround) return Math.abs(input.vx) > 40 ? 'run' : 'idle';
    return input.vy < -20 ? 'jump' : 'fall';
}

/** 落地压扁的衰减系数（每秒），越大恢复越快 */
const SQUASH_RECOVER = 12;
/** 姿态过渡系数（每秒），避免状态硬切 */
const POSE_BLEND = 14;

const SKIN = 0x6cc7ff;
const SKIN_DARK = 0x3e8fbe;
const EYE = 0x0b0d12;
const SHOE = 0x141c28;

/**
 * 程序化角色视图：六块几何（头、身、双臂、双腿）在代码里摆姿势。
 *
 * 不依赖任何美术资源，也不依赖骨骼数据的解析——但姿势接口与骨骼动画一致
 * （idle/run/jump/fall/hurt），以后换成 `anim` 模块的龙骨骨架时，
 * 只需要把 `root` 里的内容替换掉，外层的位移/翻转/挤压不变。
 */
export class PlayerView {
    readonly root = new Container();

    private readonly art = new Container();
    private readonly bodyG = new Graphics();
    private readonly headG = new Graphics();
    private readonly eyeL = new Graphics();
    private readonly eyeR = new Graphics();
    private readonly armL = new Graphics();
    private readonly armR = new Graphics();
    private readonly legL = new Graphics();
    private readonly legR = new Graphics();

    private readonly width: number;
    private readonly height: number;

    private pose: Pose = 'idle';
    private stride = 0;
    private squash = 0;
    private hurtMs = 0;
    private deadTilt = 0;

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.layout();
        this.root.addChild(this.art);
    }

    private layout(): void {
        const w = this.width;
        const h = this.height;
        const cx = w / 2;
        const headR = Math.min(8, w * 0.42);
        const headY = headR + 0.5;

        // 双腿：以髋部为轴，向下画
        const legW = Math.max(3, w * 0.22);
        const legH = h - headR * 2 - 8;
        for (const [g, x] of [[this.legL, cx - legW - 1], [this.legR, cx + 1]] as const) {
            g.clear();
            g.roundRect(-legW / 2, 0, legW, legH, legW / 2).fill({ color: SKIN_DARK });
            g.roundRect(-legW / 2, legH - 3, legW, 3, 1.5).fill({ color: SHOE });
            g.pivot.set(0, 0);
            g.position.set(x + legW / 2, h - legH);
        }

        // 躯干
        this.bodyG.clear();
        this.bodyG
            .roundRect(cx - w * 0.34, headR + 3, w * 0.68, h - headR - 10, 3)
            .fill({ color: SKIN })
            .stroke({ width: 1.2, color: 0x1a2433, alpha: 0.85 });

        // 头
        this.headG.clear();
        this.headG
            .circle(cx, headY, headR)
            .fill({ color: SKIN })
            .stroke({ width: 1.2, color: 0x1a2433, alpha: 0.85 });
        this.headG.circle(cx - headR * 0.35, headY - headR * 0.35, headR * 0.5).fill({
            color: 0xa5e0ff,
            alpha: 0.55,
        });
        // 眼睛（朝右时在右侧；整体翻转会跟着镜像）
        const eyeR2 = Math.max(1.1, headR * 0.2);
        this.eyeL.clear().circle(cx + headR * 0.15, headY + headR * 0.05, eyeR2).fill({ color: EYE });
        this.eyeR.clear().circle(cx + headR * 0.62, headY + headR * 0.05, eyeR2).fill({ color: EYE });

        // 双臂：以肩为轴
        const armW = Math.max(2.5, w * 0.15);
        const armH = h * 0.36;
        for (const [g, x] of [[this.armL, cx - w * 0.33], [this.armR, cx + w * 0.33]] as const) {
            g.clear();
            g.roundRect(-armW / 2, 0, armW, armH, armW / 2).fill({ color: SKIN_DARK });
            g.position.set(x, headR + 5);
        }

        this.art.addChild(
            this.legL,
            this.legR,
            this.bodyG,
            this.headG,
            this.eyeL,
            this.eyeR,
            this.armL,
            this.armR,
        );
    }

    /** 朝向：1 朝右，-1 朝左。外层位置补偿由插件负责 */
    setFacing(direction: 1 | -1): void {
        this.root.scale.x = direction;
    }

    get facing(): 1 | -1 {
        return this.root.scale.x < 0 ? -1 : 1;
    }

    /** 落地/撞墙的压扁，0~1 */
    impact(strength = 1): void {
        this.squash = Math.max(this.squash, Math.min(1, strength));
    }

    /** 起跳的拉伸，传负值 */
    stretch(strength = 0.45): void {
        this.squash = Math.min(this.squash, -Math.min(0.6, strength));
    }

    /** 受击闪白/虚化，毫秒 */
    hurt(ms = 420): void {
        this.hurtMs = ms;
    }

    update(dtMs: number, input: PoseInput): void {
        const dt = Math.min(dtMs, 40) / 1000;
        this.pose = choosePose(input);

        const speedRatio = Math.min(1.4, Math.abs(input.vx) / 220);
        this.stride += dt * (this.pose === 'run' ? 7 + speedRatio * 7 : 3);

        // 目标姿势
        let legL = 0;
        let legR = 0;
        let armL = 0.12;
        let armR = -0.12;
        let bob = 0;

        switch (this.pose) {
            case 'run': {
                const swing = Math.sin(this.stride) * 0.62 * speedRatio;
                legL = swing;
                legR = -swing;
                armL = -swing * 0.7;
                armR = swing * 0.7;
                bob = Math.abs(Math.sin(this.stride)) * -1.6;
                break;
            }
            case 'jump': {
                legL = -0.55;
                legR = 0.35;
                armL = -2.1;
                armR = -2.4;
                break;
            }
            case 'fall': {
                legL = 0.28;
                legR = -0.22;
                armL = -1.05;
                armR = -1.25;
                break;
            }
            case 'hurt': {
                legL = 0.5;
                legR = -0.4;
                armL = -1.3;
                armR = 1.1;
                break;
            }
            case 'idle':
            default: {
                bob = Math.sin(this.stride) * 0.8;
                break;
            }
        }

        const blend = Math.min(1, dt * POSE_BLEND);
        this.legL.rotation += (legL - this.legL.rotation) * blend;
        this.legR.rotation += (legR - this.legR.rotation) * blend;
        this.armL.rotation += (armL - this.armL.rotation) * blend;
        this.armR.rotation += (armR - this.armR.rotation) * blend;

        this.art.y = bob;

        // 挤压/拉伸：squash>0 压扁，<0 拉长，自动回弹
        this.squash *= 1 - Math.min(1, dt * SQUASH_RECOVER);
        const sy = 1 - this.squash * 0.3;
        const sx = 1 + this.squash * 0.25;
        this.art.scale.set(sx, sy);

        // 倒地
        if (this.pose === 'hurt') {
            this.deadTilt = Math.min(1, this.deadTilt + dt * 3.2);
        }
        else {
            this.deadTilt = Math.max(0, this.deadTilt - dt * 6);
        }
        this.art.rotation = -1.35 * this.deadTilt;
        this.art.y = bob + 3 * this.deadTilt;

        // 受击闪烁
        if (this.hurtMs > 0) {
            this.hurtMs -= dtMs;
            this.art.alpha = Math.floor(this.hurtMs / 40) % 2 === 0 ? 1 : 0.35;
        }
        else {
            this.art.alpha = 1;
        }
    }

    /** 死亡演出结束后复位姿势 */
    revive(): void {
        this.deadTilt = 0;
        this.hurtMs = 0;
        this.squash = 0;
        this.art.rotation = 0;
        this.art.alpha = 1;
    }

    destroy(): void {
        this.root.destroy({ children: true });
    }
}
