import { describe, expect, it } from 'vitest';
import { resolveAtlasPaths } from '../src/atlas.js';

describe('resolveAtlasPaths', () => {
    it('按 DragonBones 导出规范推导 tex.json 与 png', () => {
        expect(resolveAtlasPaths('/assets/hero/hero_ske.json')).toEqual({
            skeleton: '/assets/hero/hero_ske.json',
            atlas: '/assets/hero/hero_tex.json',
            texture: '/assets/hero/hero_tex.png',
        });
    });

    it('骨骼文件不带 _ske 后缀时也能推导', () => {
        expect(resolveAtlasPaths('/assets/hero/hero.json')).toEqual({
            skeleton: '/assets/hero/hero.json',
            atlas: '/assets/hero/hero_tex.json',
            texture: '/assets/hero/hero_tex.png',
        });
    });

    it('相对路径与查询串原样保留', () => {
        expect(resolveAtlasPaths('hero_ske.json?v=3')).toEqual({
            skeleton: 'hero_ske.json?v=3',
            atlas: 'hero_tex.json?v=3',
            texture: 'hero_tex.png?v=3',
        });
    });

    it('大小写后缀都识别', () => {
        expect(resolveAtlasPaths('Hero_SKE.JSON').atlas).toBe('Hero_tex.json');
    });
});
