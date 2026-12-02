import { describe, expect, it } from 'vitest';
import { defineManifest, toPixiManifest } from '../src/index';

const valid = {
    bundles: [
        { name: 'boot', assets: [{ alias: 'logo', src: 'logo.png' }] },
        {
            name: 'game',
            assets: [
                { alias: 'ship', src: 'ship.png', data: { scaleMode: 'nearest' } },
                { alias: 'level', src: 'level.json' },
            ],
        },
    ],
};

describe('defineManifest', () => {
    it('规范化合法 manifest', () => {
        const manifest = defineManifest(valid);
        expect(manifest.bundles).toHaveLength(2);
        expect(manifest.bundles[1]!.assets[0]!.data).toEqual({ scaleMode: 'nearest' });
    });

    it('缺 alias 报出精确位置', () => {
        expect(() => defineManifest({
            bundles: [{ name: 'game', assets: [{ src: 'ship.png' }] }],
        })).toThrow(/bundles\[0\]\.assets\[0\]\.alias/);
    });

    it('重复 bundle 名报错', () => {
        expect(() => defineManifest({
            bundles: [
                { name: 'game', assets: [] },
                { name: 'game', assets: [] },
            ],
        })).toThrow(/重复的 bundle/);
    });

    it('bundles 不是数组直接拒绝', () => {
        expect(() => defineManifest({ bundles: {} })).toThrow(/bundles: 必须是数组/);
    });
});

describe('toPixiManifest', () => {
    it('结构符合 @pixi/assets 的 bundles/assets 约定', () => {
        const pixiManifest = toPixiManifest(defineManifest(valid)) as {
            bundles: { name: string; assets: { alias: string; src: string }[] }[];
        };
        expect(pixiManifest.bundles[0]!.name).toBe('boot');
        expect(pixiManifest.bundles[1]!.assets[0]).toMatchObject({ alias: 'ship', src: 'ship.png' });
    });
});
