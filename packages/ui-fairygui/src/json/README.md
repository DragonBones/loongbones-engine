# 声明式 UI（`ui.json`）

用一份 JSON 把界面写出来，不走 DOM、不依赖 FairyGUI 编辑器导出的 `.fui`。构建出来的仍是同一套
`GComponent / GGraph / GTextField` 对象，所以可以和 `.fui` 包、事件系统、Gear 混用。

## 最小用法

```ts
import { createFairyGuiModule } from '@loongbones-engine/ui-fairygui';

const modules = [createFairyGuiModule({ width: 960, height: 620 })];

// 装配完成后
const built = await game.ctx.caps.ui!.createFromJson({
    font: '"Microsoft YaHei", system-ui, sans-serif',
    components: {
        HUD: {
            size: [960, 620],
            children: [
                { type: 'graph', name: 'panel', shape: 'rect', pos: [24, 20], size: [400, 200], corner: 16, fill: '#1a2130' },
                { type: 'text', name: 'title', text: 'Living Room', pos: [48, 40], size: [300, 32], fontSize: 20, color: '#e8f1ff' },
                { type: 'button', name: 'feed', title: '喂食', pos: [48, 200], size: [160, 52], corner: 12, fill: '#2f6f4f' },
            ],
        },
    },
});
(ui.layer('hud').native as GComponent).addChild(built.HUD as GComponent);
```

`createFromJson` 也接受 URL（`'/ui/pet-hud.json'`），内部就是 `fetch` + `buildUi`。

## 节点类型（v1）

| type | 关键字段 | 说明 |
| --- | --- | --- |
| `component` / `group` | `children` | 容器；`group` 默认 `touchable=false` |
| `graph` | `shape`(`rect`/`ellipse`/`polygon`/`regular`/`empty`)、`fill`、`fillAlpha`、`line`、`lineColor`、`corner`（仅矩形）、`sides`/`startAngle`（仅正多边形）、`points`（仅多边形） | 真矢量，没有贴图也能出界面 |
| `text` | `text`、`fontSize`、`color`、`bold`、`italic`、`align`、`valign`、`font` | `valign: 'middle'` 在 `size` 高度内竖直居中（单行） |
| `button` | `title`、`fill`、`corner`、`fontSize`、`textColor`、`opaque`（默认 `true`） | 自绘圆角底 + 居中标题；`addClickListener` 可用。`opaque` 决定整块矩形是否算命中区——按钮背景是 GGraph、标题是 GTextField，两者都 `eventMode='none'`，关掉 `opaque` 就彻底点不动（做纯装饰色块时才设 `false`） |
| `image` | `url`、`fill`(`fit`/`cover`)、`color` | `GLoader`，按 `size` 预留布局。`color` 是乘法染色（只压暗、不提亮），用来表达同一张图的不可用态 |
| `list` | `layout`(`row`/`column`/`grid`)、`gap`(单值或 `[x,y]`)、`columns`、`padding`(1/2/4 值)、`itemSize` | 流式排布子项，位置由布局算、子项的 `pos` 被忽略；`grid` 不给 `columns` 时按容器宽度自动换行（必须给 `size`） |

`list` 是后半段补的第一个 v1.1 节点——捏脸界面的 5 排选项、毛色色板、商店货架都用它，
省掉几十个手写坐标。

颜色写 `#rgb` 或 `#rrggbb`。包级 `font` 会下发到所有文本，缺省仍是 `UIConfig.defaultFont`（SimSun）。

## 命中和玩法抢点击

UI 走 pixi 的交互系统，游戏自己的指针输入通常走 DOM，两套系统互不知情。要让「点按钮」不再
连带拖家具/开火，用引擎给的 `ui.hitTest(x, y)`：设计坐标点上最上层是不是 UI。

```ts
input.onPointer((s) => {
    if (s.phase === 'down' && ui.hitTest?.(s.x, s.y)) return; // 这次点击归 UI
    // ... 玩法
});
```

`ui.hitTest` 底下是 `RenderApi.hitTest`（设计坐标 → 最上层显示对象），没有 UI 模块时可以不实现，
调用方按「没命中」降级。

**还要关掉指针捕获**：`KeyboardInput` 在 pointerdown 时默认 `captureTarget.setPointerCapture()`，
按在画布里的按钮上会把后续 pointerup 抢到容器，画布再也收不到抬起，click 静默消失。所以构造时给
`pointerConsumed: (x, y) => ui.hitTest(x, y)`，命中 UI 就既不捕获也不发手势。

## 校验

```ts
const issues = validateUiSpec(spec); // [] = 通过
```

先跑 zod 结构校验（`.strict()`，字段拼错直接报），再跑语义校验：空包、同层重名、多边形缺点、
正多边形缺边数、`corner` 用在非矩形上、颜色格式。`buildUi` 遇到 issues 会抛 `UiSpecError`，
不返回半成品——错误里带 `path: message`，直接能定位到节点。

## 还没做（留给 v1.1）

`scrollPane` / `progress` / `slider` / `controller`+`transition` / `loader3D`。补齐的方式：
在 `types.ts` 加 spec、`schema.ts` 加分支、`builder.ts` 加 `buildXxx`，`validate.ts` 加语义规则，
再补一条 `test/json-ui.test.ts` 用例——不需要动 `EngineModule`。
