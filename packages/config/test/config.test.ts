import { describe, expect, it } from 'vitest';
import { Config, ConfigError, defineConfig, formatIssuePath, z } from '../src/index';

const schema = z.object({
    version: z.number().optional(),
    speed: z.number(),
    waves: z.array(z.object({
        t: z.number(),
        enemies: z.array(z.object({ type: z.string(), hp: z.number() })),
    })),
    mode: z.enum(['normal', 'hard']).optional(),
});

describe('Config 校验', () => {
    it('合法配置可按点路径读取', () => {
        const config = defineConfig({
            speed: 220,
            waves: [{ t: 0, enemies: [{ type: 'mob', hp: 1 }] }],
        }, { schema });

        expect(config.get('speed')).toBe(220);
        expect(config.get<number>('waves.0.enemies.0.hp')).toBe(1);
        expect(config.get('not.exist')).toBeUndefined();
    });

    it('缺字段与类型错误能定位到字段路径', () => {
        const bad = {
            speed: 'fast',
            waves: [{ t: 0, enemies: [{ type: 'mob' }] }],
        };

        let error: ConfigError | null = null;
        try {
            defineConfig(bad, { schema });
        } catch (err) {
            error = err as ConfigError;
        }

        expect(error).toBeInstanceOf(ConfigError);
        expect(error!.issues.length).toBe(2);
        expect(error!.issues[0]!.path).toBe('speed');
        expect(error!.issues[0]!.message).toContain('期望 number');
        expect(error!.issues[1]!.path).toBe('waves[0].enemies[0].hp');
    });

    it('错误信息带中文与具体路径', () => {
        let message = '';
        try {
            defineConfig({ speed: 1, waves: [{ t: 0, enemies: [{ type: 'mob', hp: 'x' }] }] }, { schema });
        } catch (err) {
            message = (err as Error).message;
        }
        expect(message).toContain('配置校验失败（1 处）');
        expect(message).toContain('waves[0].enemies[0].hp');
        expect(message).toContain('期望 number');
    });

    it('默认值与输入深合并', () => {
        const config = defineConfig(
            { waves: [], mode: 'hard' },
            { schema, defaults: { speed: 100, mode: 'normal', waves: [] } },
        );
        expect(config.get('speed')).toBe(100);
        expect(config.get('mode')).toBe('hard');
    });

    it('枚举越界给出可选项', () => {
        let message = '';
        try {
            defineConfig({ speed: 1, waves: [], mode: 'nightmare' }, { schema });
        } catch (err) {
            message = (err as Error).message;
        }
        expect(message).toContain('normal / hard');
    });
});

describe('版本迁移', () => {
    it('按版本号逐步迁移到目标版本', () => {
        const raw = { version: 1, speed: 10 };
        const config = defineConfig(raw, {
            schema,
            version: 3,
            migrations: {
                1: (value) => ({ ...(value as object), waves: [] }),
                2: (value) => ({ ...(value as object), speed: 20 }),
            },
        });
        expect(config.get('version')).toBe(3);
        expect(config.get('speed')).toBe(20);
        expect(config.get('waves')).toEqual([]);
    });

    it('缺迁移函数时抛出可读错误', () => {
        expect(() => defineConfig({ version: 1, speed: 1, waves: [] }, {
            schema,
            version: 2,
        })).toThrow(/v1 → v2/);
    });
});

describe('formatIssuePath', () => {
    it('数组下标用方括号', () => {
        expect(formatIssuePath(['waves', 3, 'enemies', 0, 'hp'])).toBe('waves[3].enemies[0].hp');
        expect(formatIssuePath([])).toBe('<root>');
    });
});
