# 部件化角色（`@loongbones-engine/figure`）

把「角色 = 若干槽 + 每槽若干变体部件 + 一套调色板」这层通用模型做成引擎能力。
宠物换装、捏脸、敌人换色、NPC 组合外观都走它；渲染后端可插，包本身不 import 任何渲染器。

## 构成

```ts
interface FigureSpec {
    palette?: Record<string, '#rrggbb'>;        // 初始配色
    slots: Array<{
        id: 'body' | 'head' | 'ears' | ...;      // 调用方定义
        z: number;                               // 小的在后，按 z 升序挂
        initial: string;                         // 必须是 variants 的键
        variants: Record<string, FigurePartSpec[]>;
    }>;
}
interface FigurePartSpec {
    id: string;                                  // 变体内唯一
    asset: VectorSpriteSpec;                     // 矢量几何（走 E3 的色槽）
    x?: number; y?: number; rotation?: number;   // 相对槽原点，rotation 单位=度
    scale?: number;
    colors?: Record<string, string>;             // 部件内部槽 → 调色板键；缺省同名直取
}
```

## 用法

```ts
const pet = createFigure(spec, {
    vector: render.vector,          // 需要 view()（部件要能换色）
    createNode: render.factory.node, // 需要 node()（拼层级）
    poseTauMs: 150,                 // 姿态缓动时间常数，可选
});

(render.stage as DisplayNode).addChild(pet.root);

pet.setPart('ears', 'short');       // 换耳朵：只重建这个槽
pet.setPalette({ body: '#7d95ad' }); // 换毛色：所有部件重新上色，几何不重建
pet.setPose('arms', { rotation: 30 }); // 设姿态目标
pet.update(16);                      // 每帧缓动（dt=0 立即到位）
```

## 关键约定（踩过的坑）

- **rotation 是角度**。pixi 的 `Container.rotation` 是弧度，`VectorHandle.setTransform` 在渲染端换算；
  早先直接把 40 当弧度传，部件被甩到屏幕外（耳朵变成三个漂浮三角形）。
- **pose 里 scale 的"没有"是 1，位移/旋转的"没有"是 0**。缓动时用 0 当 scale 默认会让角色从 0 倍长出来。
- **部件枢轴 = 部件容器原点**，`asset.anchor` 只是几何自己的偏移。要"绕肩挥手"，
  就把 `part.x/y` 放在肩窝、几何相对原点画（`anchor: [0,0]`），而不是把 anchor 当枢轴。
- 同一份 `asset` 可以给很多 figure 共用：几何只烘焙一次，颜色在调色板里。

## 校验

`validateFigureSpec(spec)` 返回 `path: message` 列表：槽 id 重复、`initial` 不在 variants、
空变体、变体内部件重名、部件无几何、`scale <= 0`、初始调色板缺键。
`createFigure` 遇问题抛 `FigureSpecError`，不返回半成品。

## 还没做

- 位图部件（图集）后端：`FigureOptions` 换一个 `vector` 实现即可，规格不动；
- 姿态关键帧表（现在由游戏侧每帧 `setPose`，计划里交给 E1 状态机驱动）；
- 部件挂点树（一个部件挂在另一个部件上，用于尾巴跟身体联动）。
