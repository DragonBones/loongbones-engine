import { Container, Graphics } from 'pixi.js';

/**
 * 轻量粒子层：一个 Graphics 重绘所有粒子，够用且没有纹理依赖。
 *
 * 粒子只做「位置 + 重力 + 淡出」，不做碰撞——平台跳跃里尘土/火花不需要物理，
 * 需要的是数量可控、开销可预期，所以给了对象池上限。
 */
export interface BurstOptions {
    /** 初始速度范围（像素/秒） */
    speed?: number;
    /** 角度范围（弧度），默认整圆 */
    angle?: number;
    /** 角度中心（弧度） */
    direction?: number;
    gravity?: number;
    size?: number;
    color?: number;
    /** 存活毫秒 */
    lifeMs?: number;
    /** 速度随机抖动 */
    spread?: number;
}

interface Particle {
    x: number;
    y: number;
    vx: number;
    vy: number;
    gravity: number;
    size: number;
    color: number;
    life: number;
    maxLife: number;
}

export class FxLayer {
    readonly container = new Container();

    private readonly graphics = new Graphics();
    private readonly particles: Particle[] = [];
    private readonly maxParticles: number;

    constructor(maxParticles = 96) {
        this.maxParticles = maxParticles;
        this.container.addChild(this.graphics);
    }

    get count(): number {
        return this.particles.length;
    }

    burst(x: number, y: number, count: number, options: BurstOptions = {}): void {
        const {
            speed = 120,
            angle = Math.PI * 2,
            direction = 0,
            gravity = 0,
            size = 2,
            color = 0xffffff,
            lifeMs = 320,
            spread = 0.3,
        } = options;

        for (let i = 0; i < count; i += 1) {
            if (this.particles.length >= this.maxParticles) break;
            const a = direction + (Math.random() - 0.5) * angle + (Math.random() - 0.5) * spread;
            const v = speed * (0.55 + Math.random() * 0.9);
            const life = lifeMs * (0.7 + Math.random() * 0.6);
            this.particles.push({
                x,
                y,
                vx: Math.cos(a) * v,
                vy: Math.sin(a) * v,
                gravity,
                size: size * (0.6 + Math.random() * 0.8),
                color,
                life,
                maxLife: life,
            });
        }
    }

    /** 落地/起跳的尘土：只往左右上方喷 */
    dust(x: number, y: number, count = 6, color = 0x8b93a7): void {
        this.burst(x, y, count, {
            speed: 95,
            angle: Math.PI * 1.1,
            direction: -Math.PI / 2,
            gravity: 60,
            size: 2.4,
            color,
            lifeMs: 380,
        });
    }

    update(dtMs: number): void {
        const dt = Math.min(dtMs, 50) / 1000;
        let write = 0;
        for (let i = 0; i < this.particles.length; i += 1) {
            const p = this.particles[i]!;
            p.life -= dtMs;
            if (p.life <= 0) continue;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vy += p.gravity * dt;
            p.vx *= 1 - Math.min(1, dt * 4);
            this.particles[write] = p;
            write += 1;
        }
        this.particles.length = write;

        this.graphics.clear();
        for (const p of this.particles) {
            const k = p.life / p.maxLife;
            this.graphics.circle(p.x, p.y, p.size * (0.5 + k * 0.5)).fill({
                color: p.color,
                alpha: Math.min(1, k * 1.4),
            });
        }
    }

    clear(): void {
        this.particles.length = 0;
        this.graphics.clear();
    }

    destroy(): void {
        this.particles.length = 0;
        this.container.destroy({ children: true });
    }
}
