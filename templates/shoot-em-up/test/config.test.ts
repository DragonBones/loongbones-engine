import { describe, expect, it } from 'vitest';
import { ConfigError } from '@loongbones-engine/config';
import { createShooterConfig, shooterDefaults } from '../src/index';

describe('createShooterConfig', () => {
    it('不传任何覆盖时给出完整默认值', () => {
        const config = createShooterConfig();
        expect(config.get('player.speed')).toBe(340);
        expect(config.get('player.bulletSpeed')).toBe(900);
        expect(config.get<number[]>('waves')?.length).toBe(3);
        expect(config.get('stress.enabled')).toBe(false);
        expect(config.get('stress.bullets')).toBe(300);
    });

    it('只开压力模式时其它默认值保留', () => {
        const config = createShooterConfig({ stress: { enabled: true } });
        expect(config.get('stress.enabled')).toBe(true);
        expect(config.get('stress.enemies')).toBe(40);
        expect(config.get('player.radius')).toBe((shooterDefaults.player as { radius: number }).radius);
    });

    it('可以覆盖波次与玩家参数', () => {
        const config = createShooterConfig({
            player: { speed: 520 },
            waves: [{ count: 2, spawnEveryMs: 1000, speed: 90, hp: 1 }],
        });
        expect(config.get('player.speed')).toBe(520);
        expect(config.get<unknown[]>('waves')?.length).toBe(1);
        expect(config.get('waves.0.count')).toBe(2);
    });

    it('非法值抛 ConfigError 并指出路径', () => {
        expect(() =>
            createShooterConfig({ waves: [{ count: 0, spawnEveryMs: 500, speed: 100, hp: 1 }] }),
        ).toThrow(ConfigError);

        try {
            createShooterConfig({ waves: [{ count: 0, spawnEveryMs: 500, speed: 100, hp: 1 }] });
        } catch (error) {
            expect((error as ConfigError).issues[0]?.path).toBe('waves[0].count');
        }
    });

    it('stress.bullets 允许 0（只压敌机）', () => {
        const config = createShooterConfig({ stress: { enabled: true, bullets: 0 } });
        expect(config.get('stress.bullets')).toBe(0);
    });
});
