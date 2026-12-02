# @dragonbones/fairy-gui

FairyGUI 运行时的 PixiJS v8 适配版。参考官方 `FairyGUI-egret` 移植：**上层 UI 逻辑（GObject 体系）保持一致，仅替换渲染后端**，PixiJS 以 peerDependency 引入，不 fork 其源码。

## 类型映射

| Egret 类型 | PixiJS v8 替代 | 说明 |
|---|---|---|
| egret.DisplayObject / DisplayObjectContainer | `Container` | 显示树、变换、mask、filters |
| egret.Sprite（容器+矢量） | `Container` + `Graphics` | 矢量绘制用 v8 Graphics 新 API |
| egret.Bitmap | `Sprite` | tint 直接支持 |
| egret.Shape | `Graphics` | beginFill/drawRect → rect/fill |
| egret.TextField | `Text` / `HTMLText` | 文本层适配 |
| egret.Texture | `Texture` | |
| egret.Point / Rectangle / Matrix | `Point` / `Rectangle` / `Matrix` | 来自 pixi.js/maths |
| egret.EventDispatcher | 自研 `EventDispatcher` | 平台无关，保留 FairyGUI 事件语义 |
| egret.getTimer / startTick | `Ticker` | GTimers 由 pixi Ticker 驱动 |
| egret.ByteArray | 自研 `ByteArray` | 纯 DataView，大端，平台无关 |

## 事件策略

- GObject 层：自研 EventDispatcher，保留 FairyGUI 事件名（CLICK、DRAG、GEAR_STOP 等）与冒泡机制。
- 底层输入：PixiJS Federated Pointer 事件（pointerdown/move/up），在 GRoot 层统一转换。

### 三个必须注意的 pixi v8 细节（都已踩过）

1. **`Container.eventMode` 默认是 `'passive'`**，passive 的容器不会成为事件目标，`on('pointertap')` 永远不回调。每个 GObject 的 displayObject 必须在挂载后设成 `'static'`（`GObject.setDisplayObject` 已统一处理），纯展示型对象（GTextField/GImage）再显式设回 `'none'`。
2. **pixi 事件对象没有 `type` 字段**（事件名只存在于 emit 的参数里），而 FairyGUI 的 `EventDispatcher.dispatchEvent` 靠 `event.type` 查监听器。因此不能用一个共享的 `_reDispatch`，必须按事件名生成闭包，把 type 补回事件对象（见 `GObject.getReDispatcher`）。
3. **`<font size="16">` 在 HTMLText 里会被当成 1~7 的字号等级**，超出范围按最大值渲染，字号会爆炸。UBB 的 `[size]` 必须产出 `<font style="font-size:16px">`。

## 移植顺序

1. 平台无关基础：ByteArray、FieldTypes、GTimers、PixelHitTest、ByteBuffer、EventDispatcher
2. display 适配层：UIContainer、Image、FillUtils、BitmapFont、MovieClip
3. GObject 基类 → GComponent → GImage/GGraph/GGroup/GButton/GLabel 等
4. 文本与输入（GTextField/GTextInput，输入用 DOM input 覆盖）
5. ScrollPane、GList、GRoot、UIPackage
6. Window、PopupMenu、Transition、Relations
7. 最小可运行验证页

## 资源管线（UIPackage，任务 #11）

```ts
// 1) 加载包（异步：fetch + DecompressionStream）
const pkg = await UIPackage.load('/ui/Bag.fui');

// 2) 用包名 + 资源名创建对象
const view = UIPackage.createObject('Bag', 'Main') as GComponent;
GRoot.inst.addChild(view);

// 3) 用 ui:// 地址创建（跨包引用也能解析）
UIPackage.createObjectFromURL('ui://rbw1tv9t/abc12');
```

### 与 egret 版的四个关键差异

1. **加载是异步的。** egret 靠 RES 同步回调，这里用 `fetch` 取 `.fui`，压缩包用浏览器原生
   `DecompressionStream('deflate-raw')` 解压（零依赖）。图集（atlas）在 `load()` 内一次性
   `Assets.load` 成 `Texture` 预加载，因此 `getItemAsset()`、组件构造链仍然是**同步**的。
2. **图集文件名规则。** `.fui` 里 atlas 条目的 `file` 只是 `atlas0.png`，实际文件是
   `<包名>_atlas0.png`（FairyGUI 导出约定）。加载时按
   `目录 + 包名_ + file` → `目录 + file` 依次探测，失败才告警。
3. **图集切图用 `new Texture({ source, frame })`**，所有子图共享同一个 `TextureSource`，
   不复制像素。`rotated` 的图集格 pixi 的 frame 表达不了，目前按未旋转处理并告警。
4. **`GComponent.setup_afterAdd` 不再按 egret 原代码读 `pageController`。** 实测三个真实
   `.fui`(Cooldown/Bag/Basics) 的组件 block4 都是 15 字节，布局与 `constructFromResource2`
   的消费顺序完全一致：
   `[customData s][opaque b][maskId h][hitTestId s][hitX i][hitY i]`。
   egret 代码把 block4 开头当 `pageController`、把 `opaque+maskId` 当 `cnt`，在本机靠
   egret `ByteArray` 越界读 0 侥幸不崩，换成严格 `ByteBuffer` 就会读到 `cnt=511` 然后炸。
   分页控制器绑定待确认新版格式位置，暂未实现。

### 反序列化顺序（GComponent.constructFromResource2）

`block0` 头 → `block1` 控制器 → `block2` 子对象 → `block3` 关联 → `block4` 容器属性
（opaque/遮罩/命中区）→ `block5` 过渡 → `applyAllControllers` → `buildNativeDisplayList`。
子对象先 `constructFromResource()` 递归建自身内容，再 `setup_beforeAdd` 定位置尺寸，
最后 `setup_afterAdd` 挂关系与齿轮。

### 已知缺口

- 九宫格（`scale9Grid`）与平铺（`scaleByTile`）未接 `NineSliceSprite`/`TilingSprite`，当前按普通拉伸。
- 位图字体（`Font` 类型条目）未接 `BitmapFont`，回退系统字体。
- 像素级命中区（`PixelHitTest`）未接入 pixi `hitArea`，点击按包围盒判定。
- `GScrollBar`/`GLoader3D` 未移植，`UIObjectFactory` 里分别兜底为 `GComponent`/`GLoader`。
- `Transition` 仍是骨架（只有签名），包里的转场动画不会播放；`Window`/`GTree` 同理只到"能编译、能被识别"。
- `GList` 虚拟列表（`setVirtual`/`itemRenderer`/`itemProvider`）与 `snapToItem` 未实现。
- **Gear 系列已实现并验证**（GearDisplay/GearDisplay2/GearXY/GearSize/GearLook/GearColor/GearText/GearIcon/GearAnimation/GearFontSize 全部在 `src/gears/`，由 `GearBase.create` 按索引装配）。
  **勘误**：`GearXY`/`GearLook` 的 `tween` 分支走的是 `GTween.to2(...).onUpdate(...)`，`tween/` 子系统（GTween/GTweener/TweenManager/EaseManager/GPath）完整并由 pixi `Ticker.shared` 驱动，不存在"GTween 未移植"。
  Basics 实测切页仍是"一帧到位"属**待复核项**：先查包内该 gear 的 `tween/duration` 与 `RuntimeState.constructingPackage`，不要先怀疑 tween 实现。

- Cooldown 的 60×60 环仍只有边框：该组件 `bar` 用的是 `mask0.png`，需与 egret 版逐帧对照确认是资源本身近乎全透明还是填充方向问题。


### 实测验证（examples/ui-preview）

| 包 | items | 结果 |
| --- | --- | --- |
| Cooldown | 21 | Main 1136×640，2 个 GProgressBar（60×60 / 100×100），冷却环正常 |
| Bag | 17 | Main 1136×640，背包按钮 icon + GGroup 正常 |
| Basics | 222 | Main 1136×640，26 个子对象、1 个控制器，标题文字 + 12 个九宫格按钮正常；点击任意按钮切 `c1` 到页 1，`container` 由 x=-1143 移到 x=0（GearXY）、`btns` 组被 GearDisplay 隐藏，`Demo_Button` 动态建进容器并可交互 |
| ScrollPane | 8 | Main 1136×640，GList 24 项（`?stress=1`）、`contentH=2112` / `viewH=638`，裁剪正常；拖动后 `posY` 0→144→1444、滚轮每次 ±25，越界被钳制 |

截图：`preview-scrollpane.png`（拖动到 1184 时的画面）、`preview-basics.png`（按钮矩阵）、`preview-basics-demo.png`（点击 Button 后的 Demo_Button 页）、`preview-cooldown.png`（径向填充修复后）。

### ScrollPane / GList 的 pixi 细节（已踩）

1. **触摸 move 必须挂在控件自己身上，不能去找 stage。** 最初按 egret 思路沿父链爬到根容器挂
   `pointermove`，实测完全收不到事件：`displayObject` 父链顶端是 pixi 内部的 `_Container`，
   而 `globalpointermove` 由 `rootBoundary.rootTarget`（`app.stage`）发出，挂错对象就静默失效。
   现在 `__touchBegin` 直接在 `owner.displayObject` 上挂 `pointermove/pointerup/pointerupoutside`——
   pixi 只把 move 派发给被命中的对象再向上冒泡，指针在控件内拖动时足够；移出控件由
   `pointerupoutside` 收尾。
2. **拖动状态不要伪装成事件对象。** `EventDispatcher.dispatchEvent` 过去无条件覆盖
   `event.target/currentTarget`，把 pixi `FederatedEvent` 的 `currentTarget` 换成 GObject，
   pixi 继续传播时会对它调 `isInteractive()` 直接抛 `TypeError`。现在按 `nativeEvent` 字段判别，
   原生事件只透传不改写。
3. **裁剪不套容器。** egret 版把内容放进 `_maskContainer` 平移；这里改为内容直接待
   `owner._container` 里，位移改 `_container.position`，裁剪用一个挂在 `_rootContainer` 的
   `Graphics` 矩形遮罩，避免多一层坐标系换算。
4. **`GList` 的 `layout` 与 `GComponent.layout` 属性重名**，TS 直接报 `Duplicate identifier`；
   方法改名 `layoutList()`、属性改名 `listLayout`，对外 API 仍与 egret 版一致（`listLayout` 才是公开字段）。

## 扩展组件（GButton / GLabel / GProgressBar）

三者都是"没有绘制逻辑"的组件：底图、文字、图标、进度条全部是包内子对象，代码只做转发和状态映射。

- **GButton**：状态由同名控制器 `button` 切页（up/down/over/selectedOver/disabled/selectedDisabled），
  `title`/`icon` 转发到子对象 `title`/`icon`；Check/Radio 靠 `relatedController + relatedPageId`
  联动（Radio 组用 `GComponent.adjustRadioGroupDepth` 抬深度）。按下后抬起监听挂在自身
  displayObject（`pointerup`/`pointerupoutside`），不再像 egret 那样挂 `nativeStage`。
- **GLabel**：`titleObject`/`iconObject` 即子对象 `title`/`icon`；`title` 是 GTextInput 时
  `setup_afterAdd` 还会读 prompt/restrict/maxLength。
- **GProgressBar**：横向条优先走 `GImage`/`GLoader` 的 `fillAmount`（真裁剪，九宫格图不变形），
  不支持填充时退回改宽度；`tweenValue` 现在也走 `GTimers` 线性补间（`tween/` 已有实体，后续可直接切 `GTween`）。

**填充遮罩的坑（已修）**：`display/Image` 用 `Graphics` 做 `mask` 时必须把 Graphics 作为
**本 Sprite 的子对象**。挂在场景树之外时它的世界变换是单位矩阵，遮罩会与本精灵的实际位置
错开，表现就是"整张图被裁成空"——Cooldown 那个 60×60 的冷却环只剩一个空边框就是这个原因。
另外 pixi 的 Sprite 尺寸靠缩放实现、不产生事件，`GImage.setSize` 里要显式调用
`Image.refreshFill()` 才会按新尺寸重算遮罩。

**GGraph 的颜色是 ARGB int（已修）**：block5 里线色与填充色各是一个 `readColor(true)` 的
32 位值（`ARGB`），不是"color + alpha 两字段"。按后者读会每处多吃 4 字节，读到
`polygon` 的顶点数组时整段错位，抛 `ByteArray: out of range`（点开 Basics 的 Graph 页必现）。
`polygon` 的点数是 `readShort` 后逐个 `readFloat`，`regular_polygon` 的 `sides` 也是 `readShort`。

**遮罩与命中：整页点不动的四个连环坑（已修，重要）**

`GComboBox` 的下拉点不出来，最后查出根因根本不在 ComboBox，而在命中链被三层东西挡掉：

1. **遮罩 `Graphics` 会参与命中，把整块 UI 的点击全吞掉。** `ScrollPane` 的裁剪遮罩
   （`_rootContainer` 的子对象、覆盖整个可视区）和 `GComponent.updateScrollRect` 的遮罩都没设
   `eventMode`，pixi 默认给它们是 `static`，于是命中测试先命中这块全屏矩形并把它当成事件目标，
   里面的按钮、列表、下拉框一个都收不到 `pointerdown`。修法：所有遮罩创建后立刻
   `eventMode='none'; interactiveChildren=false`（`ScrollPane` / `GComponent` / `display/Image`
   三处都补上了，并加了 `label` 便于调试）。
2. **`GGraph` 是最大的隐患。** 它的 `graphics` 在 `createDisplayObject` 里设了 `none`，但
   `setDisplayObject` 会按 `touchable` 把它覆盖回 `static`；一个 1136×570 的 graph 就能挡住整页
   （实测 `hitTest(43,333)` 返回的正是一个 `Graphics`）。修法：`GGraph` 里覆盖 `touchable`
   getter/setter（图永远不可点），并在 `setDisplayObject` 之后把 `eventMode` 压回 `none`。
3. **pixi v8 没有 `added` 事件。** `addChild` 只对父容器 emit `childAdded`，子对象收不到 `added`，
   所以 `GRoot` 里"等 `added` 再绑舞台监听"的写法永远不执行——舞台鼠标坐标和
   "点击弹窗外部关闭"全部静默失效。修法：`attach(host)` 里 addChild 之后直接用传入的
   `host.stage` 调用绑定方法。另外实测挂在 `app.stage` 上收不到 `pointerdown`，
   于是 GRoot 把舞台级监听挂在**自己的 displayObject**（全屏、`eventMode=static`、必在命中链上）：
   UI 内点击由冒泡送达，UI 外（黑边）不处理。
4. **pixi 事件的 `target` 是 pixi 显示对象，不是 GObject。** `GComboBox.__clickItem` 里
   `while (item.parent !== this._list)` 会一路爬穿 pixi 容器，永远匹配不到 GObject，列表项点击
   直接失效。修法：先 `ToolSet.displayObjectToGObject(evt.target)` 转成 GObject 再回溯。

还有一条 popup 时序问题：pixi 没有捕获阶段，GRoot 的 `pointerdown` 监听是冒泡到末端才执行，
会**晚于** `GComboBox.__mousedown`——下拉刚 `togglePopup` 打开就被当成"点了外部"立刻关掉。
修法：`GRoot.showPopup()` 置 `_popupOpenedThisDown` 标记，`__stageMouseDownCapture` 看到标记
就直接返回（本次点击就是打开弹窗的那次），下一次点击才走"点外部关闭"逻辑。

### GLoader / GSlider / GComboBox（任务 #15）

- **GLoader**：继承 `GObject`（不是 GComponent），`UIContainer` + 内嵌 `display/MovieClip` 作内容载体；
  `ui://` 走 `UIPackage.getItemByURL → getBranch → getHighResolution` 同步取纹理/帧/组件，
  外部 URL 走 `Assets.load` 异步并用 `_loadToken` 防竞态；`updateLayout()` 按 egret 原样支持
  autoSize / fill 六种模式 / shrinkOnly / align / verticalAlign。九宫格、平铺、错误占位未接。
- **GSlider**：`title`/`bar`/`bar_v`/`grip` 四类子对象，`updateWithPercent` 做夹紧与 wholeNumbers 取整，
  拖动 `move` 挂 grip 自身 displayObject（复用 ScrollPane 那条经验），轨道点击可跳转。
- **GComboBox**：`constructExtension` 从 block6 读下拉面板 URL → `createObjectFromURL` →
  `dropdown.getChild('list')` 必须是 `GList`，`addRelation/removeRelation` 绑定宽高；
  `showDropdown` 重建项后 `root.togglePopup`；列表项点击延迟 100ms 选中并 `hidePopup`（对齐
  官方 `GTimers.add(100,1,...)`）。

实测（`examples/ui-preview`）：Demo_Loader 三张头像正常加载；Demo_Slider 横向/竖向滑条出图、
grip 拖动位移正确；Demo_ComboBox 四个下拉框均可弹出（Item 1..8）、点项后关闭且标题变为
`Item N`、点面板外也能关闭。截图 `preview-basics-combobox.png`、`preview-basics-combobox-selected.png`。



