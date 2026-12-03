import { describe, expect, it } from 'vitest';
import { createBody, stepBody, type Body, type ControllerConfig, type TerrainSource } from '../src/controller.js';
import type { Solid } from '../src/level.js';
import { platformerDefaults } from '../src/config.js';

const PC = platformerDefaults.player!;
const cfg: ControllerConfig = PC;
const W = PC.width;
const H = PC.height;

function terrainOf(solids: Solid[]): TerrainSource {
    return {
        queryBox(minX, minY, maxX, maxY) {
            return solids.filter(
                (s) =>
                    s.x < maxX &&
                    s.x + s.w > minX &&
                    s.y < maxY &&
                    s.y + s.h > minY,
            );
        },
    };
}

const idle = { axisX: 0, jumpPressed: false, jumpHeld: false };
const STEP = 1000 / 60;

/** 空跑若干帧，返回最后一次事件与 body */
function run(
    body: Body,
    terrain: TerrainSource,
    frames: number,
    input: Partial<typeof idle> = {},
): { body: Body; jumped: boolean; landed: boolean } {
    let jumped = false;
    let landed = false;
    for (let i = 0; i < frames; i += 1) {
        const e = stepBody(body, { ...idle, ...input }, STEP, terrain, cfg);
        jumped = jumped || e.jumped;
        landed = landed || e.landed;
    }
    return { body, jumped, landed };
}

const ground = (h = 20): Solid[] => [{ x: 0, y: 200, w: 400, h }];

describe('platformer controller', () => {
    it('自由落体后停在地面上，vy 归零', () => {
        const body = createBody(10, 0, W, H);
        const t = terrainOf(ground());
        const { landed } = run(body, t, 120);

        expect(landed).toBe(true);
        expect(body.onGround).toBe(true);
        expect(body.vy).toBe(0);
        expect(Math.abs(body.y + body.h - 200)).toBeLessThan(0.5);
    });

    it('高速下落不会穿过 1px 薄地面', () => {
        const body = createBody(10, 60, W, H);
        body.vy = 1500; // 超过 maxFallSpeed 也会被 clamp，但先验证子步
        const t = terrainOf([{ x: 0, y: 200, w: 400, h: 1 }]);
        run(body, t, 40);

        expect(body.onGround).toBe(true);
        expect(body.y + body.h).toBeLessThanOrEqual(200 + 0.5);
    });

    it('在地面上按跳会起跳，初速等于 jumpSpeed', () => {
        const body = createBody(10, 0, W, H);
        const t = terrainOf(ground());
        run(body, t, 60);

        const e = stepBody(body, { axisX: 0, jumpPressed: true, jumpHeld: true }, STEP, t, cfg);
        expect(e.jumped).toBe(true);
        expect(body.vy).toBeLessThan(-cfg.jumpSpeed + 40); // 上升后重力已经吃掉一点
        expect(body.onGround).toBe(false);
    });

    it('按住跳跃键比点一下就松跳得更高', () => {
        const measure = (hold: boolean): number => {
            const body = createBody(10, 200 - H, W, H);
            const t = terrainOf(ground());
            // 先落地
            for (let i = 0; i < 10; i += 1) stepBody(body, idle, STEP, t, cfg);
            stepBody(body, { axisX: 0, jumpPressed: true, jumpHeld: true }, STEP, t, cfg);
            let peak = body.y;
            for (let i = 0; i < 120; i += 1) {
                stepBody(body, { axisX: 0, jumpPressed: false, jumpHeld: hold }, STEP, t, cfg);
                peak = Math.min(peak, body.y);
            }
            return peak;
        };

        expect(measure(true)).toBeLessThan(measure(false)); // 更小的 y = 更高
    });

    it('走出平台边缘后土狼时间内仍能起跳', () => {
        const body = createBody(170, 200 - H, W, H);
        const t = terrainOf([{ x: 0, y: 200, w: 200, h: 20 }]);
        for (let i = 0; i < 6; i += 1) stepBody(body, idle, STEP, t, cfg);
        expect(body.onGround).toBe(true);

        // 往右走出平台，一直走到刚离地那一帧
        let leftFrame = -1;
        for (let i = 0; i < 30; i += 1) {
            const e = stepBody(body, { axisX: 1, jumpPressed: false, jumpHeld: false }, STEP, t, cfg);
            if (e.leftGround) {
                leftFrame = i;
                break;
            }
        }
        expect(leftFrame).toBeGreaterThanOrEqual(0);
        expect(body.onGround).toBe(false);

        // 离地后第一帧按跳：土狼时间 100ms 还没走完，应该起跳
        const e = stepBody(body, { axisX: 0, jumpPressed: true, jumpHeld: true }, STEP, t, cfg);
        expect(e.jumped).toBe(true);
    });

    it('落地前提前按跳，落地当帧起跳（跳跃缓冲）', () => {
        const body = createBody(10, 150, W, H);
        body.vy = 400;
        const t = terrainOf(ground());
        // 先落到接近地面
        let landedAt = -1;
        let jumpedAt = -1;
        for (let i = 0; i < 60; i += 1) {
            const e = stepBody(body, { axisX: 0, jumpPressed: i === 0, jumpHeld: true }, STEP, t, cfg);
            if (e.landed) landedAt = i;
            if (e.jumped && i > 0) jumpedAt = i;
            if (jumpedAt >= 0) break;
        }
        expect(jumpedAt).toBeGreaterThan(0);
        expect(landedAt).toBeGreaterThan(0);
    });

    it('单向平台：从下方穿过不阻挡，从上方落会接住', () => {
        const oneWay = terrainOf([{ x: 0, y: 150, w: 400, h: 10, oneWay: true }]);

        // 从下往上
        const up = createBody(10, 190, W, H);
        up.vy = -400;
        let hitCeiling = false;
        for (let i = 0; i < 20; i += 1) {
            const e = stepBody(up, { axisX: 0, jumpPressed: false, jumpHeld: true }, STEP, oneWay, cfg);
            hitCeiling = hitCeiling || e.hitCeiling;
        }
        expect(hitCeiling).toBe(false);
        expect(up.y).toBeLessThan(150); // 已经穿过去了

        // 从上往下
        const down = createBody(10, 100, W, H);
        down.vy = 200;
        run(down, oneWay, 60);
        expect(down.onGround).toBe(true);
        expect(Math.abs(down.y + down.h - 150)).toBeLessThan(0.5);
    });

    it('撞侧墙时贴边停下，vx 归零', () => {
        const body = createBody(250, 200 - H, W, H);
        const t = terrainOf([{ x: 0, y: 200, w: 400, h: 20 }, { x: 300, y: 0, w: 20, h: 400 }]);
        for (let i = 0; i < 40; i += 1) stepBody(body, { axisX: 1, jumpPressed: false, jumpHeld: false }, STEP, t, cfg);

        expect(body.vx).toBe(0);
        expect(Math.abs(body.x + body.w - 300)).toBeLessThan(0.5);
    });

    it('撞天花板后上升到顶停下，不会穿进砖里', () => {
        const body = createBody(100, 100, W, H);
        const t = terrainOf([{ x: 0, y: 0, w: 400, h: 20 }]);
        body.vy = -cfg.jumpSpeed;
        let hitCeiling = false;
        for (let i = 0; i < 20; i += 1) {
            const e = stepBody(body, { axisX: 0, jumpPressed: false, jumpHeld: true }, STEP, t, cfg);
            hitCeiling = hitCeiling || e.hitCeiling;
        }
        expect(hitCeiling).toBe(true);
        expect(body.y).toBeGreaterThanOrEqual(20 - 0.5);
        expect(body.y).toBeLessThan(40); // 撞完就停在砖块下方
    });

    it('头擦砖角时被水平推开而不是卡死（顶角修正）', () => {
        // 砖块右沿在 200，角色右沿在 203：只重叠 3px，修正上限 4px 应该能推开
        const body = createBody(180, 120, W, H);
        const t = terrainOf([{ x: 100, y: 0, w: 100, h: 30 }]);
        body.vy = -cfg.jumpSpeed;

        for (let i = 0; i < 40; i += 1) {
            stepBody(body, { axisX: 0, jumpPressed: false, jumpHeld: true }, STEP, t, cfg);
        }
        expect(body.x + body.w).toBeLessThanOrEqual(200.5);
        expect(body.y).toBeLessThan(120); // 确实往上走了
    });
});
