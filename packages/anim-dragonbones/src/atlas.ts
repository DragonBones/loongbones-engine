export interface AtlasPaths {
    /** 骨骼数据（xxx_ske.json） */
    skeleton: string;
    /** 图集描述（xxx_tex.json） */
    atlas: string;
    /** 图集贴图（xxx_tex.png），贴图加载后才能建出骨架 */
    texture: string;
}

/**
 * 按 DragonBones 的导出命名规范推导图集地址。
 *
 * 编辑器导出的三个文件是成组的：`xxx_ske.json` / `xxx_tex.json` / `xxx_tex.png`。
 * 所以只要给骨骼文件，另外两个就能算出来；`create(url, {atlas, texture})` 可覆盖。
 * 查询串会被保留，方便带缓存参数的 CDN 地址。
 */
export function resolveAtlasPaths(skeletonUrl: string): AtlasPaths {
    const matched = /^([^?#]*)(.*)$/.exec(skeletonUrl);
    const path = matched ? matched[1]! : skeletonUrl;
    const suffix = matched ? matched[2]! : '';
    const stem = path.replace(/(?:_(?:ske|subtex|tex))?\.json$/i, '');
    return {
        skeleton: skeletonUrl,
        atlas: `${stem}_tex.json${suffix}`,
        texture: `${stem}_tex.png${suffix}`,
    };
}
