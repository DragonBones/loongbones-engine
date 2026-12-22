# @loongbones-engine/template-tower-defense

塔防品类模板（Kingdom Rush 风格）：路径推进、波次调度、塔位/集结点、按关卡切底图。

**能力边界**：塔防专属系统都住在这个包里（`src/systems/`），引擎 `packages/` 不为它加包。
只有当第二个品类出现同样的调用方式时才把它提成公共包——见仓库 `docs/塔防复刻-分析与计划.md` 的「晋升规则」。

## 快速开始

```bash
loongbones create my-td --template tower-defense
cd my-td && pnpm install
pnpm dev            # 默认 5173，?level=N 选关
loongbones validate
```

## 文件分工

| 文件 | 放什么 |
| --- | --- |
| `game.config.json` | 设计分辨率、`level.json`/`balance.json` 地址、规则常量（出售返还、建造耗时、射程椭圆短轴系数、提前叫波奖励）、调试开关 |
| `public/level.json` | 多关文档 `{ levels: { "1": {...} } }`：塔位、路径点列、三个模式的初始资源与波次 |
| `public/balance.json` | 数值表：`globals` / `towers`（四系塔 1~3 级 + 进阶）/ `enemies` / `powers` |
| `public/art/levelN/bg.png` | 每关一张地形底图（配置里写 `art/level{level}/bg.png`，运行时按关卡号替换） |

## 系统

- `systems/path.ts` — `PathWalker`：沿点列按 px/s 推进，节点容差 `speed/30 + 0.1`（原作 30fps 的 `speed+0.1` 帧数换算），支持起点偏移、隧道隐藏加速、漏怪判定；`samplePath` / `pathLength`。
- `systems/waves.ts` — `WaveDirector`：串行波次、`delayMs` 从**上一波刷完**起算、组内间隔与组后间隔、交替组（`groupSize` + `auxType`）、并行波（`delayMs: 0` 紧跟上一条）、`setSpeed` / `pause` / `next`。
- `systems/enemies.ts` — `Enemy` / `EnemyManager`：血量、护甲（物理/魔法/真伤）、闪避、死亡赏金（只发一次）、漏怪扣命；死亡动画播完才移除。
- `systems/towers.ts` — `Tower`：椭圆射程（`w = range`、`h = range × rangeRatio`、圆心塔位上方 10px）、选「最靠近终点」的敌人、冷却开火、升级/出售数值。
- `systems/battle.ts` — `Battle`：生命/金币/建造校验/升级（`upgrade`）/波次接线（含提前叫波奖励）/胜负判定，纯逻辑可单测；命中/击杀回调 `onDamage` / `onEnemyKilled` 供视图层做飘字与音效；统一开波入口 `callWave()`（`start` / `early` / `next` 三种局面），快照里带 `countdownMs`。
- `systems/units.ts` — `UnitSprite`：按帧标签播序列帧（`idle/walking/walkingUp/walkingDown/dead/shoot`），没美术时退化成方块，不阻塞玩法；`flash(color, ms)` 受击闪色（tint，不额外导受击帧）。
- `systems/progress.ts` — 三星评价（满血 3 星 / ≥60% 2 星 / 通关 1 星）+ 本地存档（`storage` 能力可选，缺了静默降级）；`isBetter` 先比星再比剩余生命。
- `systems/soldiers.ts` — `Soldier`：单个士兵（M4）。索敌 = `range` 内、非飞行、没被别的士兵缠住、走得最远的那只；贴到 12px 就占住敌人的 `blockedBy`（敌人当帧不再前进），双方按各自冷却互砍；`respawnMs`（兵营 L1 = 10 秒）后在集结点满血复活；站着不动且不满血时按 `regen` 回血。三个士兵围着同一只敌人按 90°/210°/330° 三个方向贴上去，不会叠成一张。
- `systems/barracks.ts` — `Barracks`：一个兵营 = 3 个士兵 + 一个集结点（`setRally` 能让三个士兵重新站位：先把点夹进 `rangeRally` 椭圆，再按「离路 ≤ `globals.rallyToPathRange`」判能不能放）；升级 `setLevel` 换装并回满血；卖塔 `dispose` 松开被缠住的敌人（否则它们会停在原地）。`Powers` 仍是其余技能的占位（`cast()` 返回「技能尚未实现」）。
- `systems/fireball.ts` — `FireballRain`：全局技能「落石」（M4）。`cast()` 只排一次施法，之后由 `update(dtMs, enemies)` 按 `intervalMs` 依次放出 `meteors` 颗火球，每颗从 `y=0` 加速落到落点（`progress += dt/fallMs`），落地对「半轴 `range/2` × `range*rangeRatio/2`」的椭圆内每只敌人各 roll 一次 `minDamage~maxDamage` 物理伤害；冷却倒数与 `ready` 都在这里，`onMeteor` / `onImpact` 两个回调给视图层做火球与爆炸。
- `systems/reinforcements.ts` — `ReinforcementSquad`：全局技能「召唤援军」（M4）。`canCastAt(离路距离)` 判落点、`cast(point)` 在 `(±spread, ±spread)` 摆 `count` 个**临时士兵**（复用 `Soldier`，只是带 `lifeMs`）、冷却倒数、到点或阵亡后摘名单并回调 `onRemove`。士兵本体没有第二份代码，差别只有「`lifeMs` 有限、死了不复活」。
- `systems/path.ts` 里的 `distanceToPath` / `distanceToAnyPath` 是「点到折线**线段**」的距离：原作按路径**节点**判 `< 30px`，两个节点正中间反而放不下，按线段才符合手感。
- `systems/decor.ts` — `DecorLayer`：地图上的**可点装饰物**（原作 `addBackground()` 那批：风车、羊）。它们不挡路、不打人、不进 `Battle`，只吃指针：风车点一下停扇叶、再点继续；羊平时随机低头吃草，点一下咩一声，**连点 8 次**炸掉并飘「羊羊杀手！」（原作 `BackgroundElementSheep.§_-1u§ == 8`）。命中盒用**精灵实测包围盒**、多个重叠时取中心最近的那只（大风机和小风机天生重叠，按绘制顺序取会把点大风机的操作判给小风机）。
- `ui/hud.ts` — 左上角原版木牌 `Hud`（生命 / 金币 / 波次）+ 右上四个八角钮（百科 / 暂停 / 设置 / 倍速）。牌面是原作 sprite，里面的样例数字是烤死的，所以用三块同色遮罩盖住再画自己的数；右上钮除倍速外都是「透明命中区 + 原作图标」。
- `ui/bottom-bar.ts` — 原版底栏 `MenuBottom`（左边木箱放技能图标、右边骷髅牌 = 开波）+ 技能图标（`PowerReinforcement` / `PowerFireball` 首帧）。技能四态靠压暗 + 冒秒数表达（我们的 JSON UI 还没有圆形遮罩，硬画扇形会糊）；开波钮上方的提示行会随局面变 `开波 / 提前叫波 +5 / 下一波 9s`（空场时淡出）。
- `ui/build-menu.ts` — 点空塔位弹出的**建造轮盘**（原作 `TowerMenu` 铁环 + 四个圆钮，北东南西对应弓/法/工程/兵营）。原作没有底部塔卡，玩家点塔位就地选塔，手机上不用来回挪手指。
- `ui/tower-panel.ts` — 选中塔时贴底栏上沿的**信息条**（原作 `MenuBottomTowerInfo`）：左圆图标 + 塔名，右侧三格是伤害 / 攻速 / 射程（兵营换成士兵伤害 / 复活 / 索敌）。**这条牌上没有任何按钮** —— 原作就是纯信息牌，升级/出售在塔身上的环菜单里。牌上的 `0 / Very Slow / Extreme` 是烤死的，用遮罩盖掉再画自己的数。
- `ui/tower-quick-menu.ts` — 选中塔时塔身上那圈**环状快捷菜单**（原作 `TowerMenu`）：环底直接复用 `art/ui/tower-menu/0001.png`，上「升级 + 价格」、下「出售 + 退款」，满级时环上只剩出售（原作也靠 `items` 长度控制）。菜单中心 = `(塔x, 塔y - 25)`（原作 `load()` 里 `y-10` 再 `-15`），钮的分布半径 54，和建造轮盘同量级。钱不够的钮压暗但仍可点，点了飘原因。
- `ui/format.ts` — `formatCountdown` / `uiColor` / `HUD_COLORS`，上面几个模块共用的小工具。
- 地图上的**可建塔标记**不走 UI，而是塔位精灵（原作 `TowerHolder`：沙土 + 木桩 + 问号牌，`art/ui/slot-holder/0001.png`，锚点 `SLOT_ART_ANCHOR_Y = 0.62`）。`syncSlotMarkers()` 按「塔位有没有塔」切显隐；没导美术或宿主没给 `loadTexture` 时退回小圆圈，保证点击目标可见。
- `ui/result-panel.ts` — 结算面板（通关三星 / 失败重玩）的 JSON 规格；面板只发 `TOWER_DEFENSE_ACTION`（`replay` / `next-level`），URL 怎么变由宿主决定。

## 操作

**触屏优先**（手机上只有这一套可用）：

- 点空塔位 → 冒出建造轮盘，点四个圆钮之一建塔（价格印在钮上，买不起压暗、本关没解锁显示「锁」）；再点同一个塔位 = 选中它
- 选中塔 → 塔身浮出一圈**铁环菜单**（上：升级 / 下：出售；兵营右下再多一个**集结点**小旗钮），同时底栏上沿出**信息条**（名字 + 伤害/攻速/射程，纯信息）；点空白处关闭，点出售则卖塔并自动收起两块 UI
  - 环上的钮照原作分四种态：能升（绿箭头 + 价格）、钱不够（压暗，仍可点，点了飘「金币不够」）、**本关没解锁这一级（换成锁图标、不挂价格、不可点）**、已满级（绿箭头、藏价格、不可点）；可点的钮悬停时那一个钮外会亮一圈暖白光（原作 `GlowFilter(0xFFFFC4, 0.7, 6, 6, 6)`），不可点的不亮
- 兵营：点环上的**小旗钮** → 菜单收起、地图像「放旗」模式，点地面任意位置就搬集结点（离路太远不提交并飘原因），放完旗菜单保持收起，再点兵营恢复；也可以直接拖地图上的旗子
- 点右下骷髅牌开第一波；一波还在出兵时点它 = **提前叫波**（`rules.earlyWaveBonus` 加金币）
- 一波出完后牌上读秒（`下一波 25s`），到 0 **自动开波**，也可以点一下立刻开（不额外给奖励）
- 右上 `1×/2×` 切倍速，左边的暂停钮（`⏸`）把逻辑步长乘 0（画面还在，敌人不动），再点恢复
- 兵营：选中兵营会亮出**集结点旗子**（塔位到旗子的连线），按住旗子拖到别处 = 搬集结点，三个士兵会跑过去重新站位；拖到**离路太远**的地方不提交、旗子停住并飘「集结点要靠近道路」（原作 `TowerRallyPoint.canPlace` 的 30px 判定）。信息条固定在底栏上，不会再盖住旗子
- 技能位「召唤援军」：点一下进入瞄准模式（提示条 + 跟随指针的落点圈），**路边 = 绿圈、草地 = 红圈**，点地图落兵；落成了自动退瞄准、进冷却，落不成只飘原因、仍留在瞄准模式；再点技能位或 `Esc` 取消
- 技能位「落石」：同样点一下进瞄准（橙圈 = 爆炸范围），点地图后 3 颗火球从天而降、每颗间隔 333ms、落点 ±15px 散布，砸中范围内的敌人各吃 30~60 物理伤害；落点**不限路边**（原作 `PowerPointerFireball` 没有路径判定），冷却 80s

**键盘只是同一批函数的快捷方式**：`1~4` 选塔系、`空格` 开波/提前叫、`X` 倍速、`U` 升级、`Del` 出售、`Esc` 关面板 / 取消瞄准。

**悬停（鼠标）**：移到塔位/塔/装饰物上会变手型并播一声极轻的 `hover`；塔位和塔会**整张建筑图标外发光**（原作 `GlowFilter(0xFFF9C4, 0.9, 4, 4, 8)`）。**命中是像素级的**：包围盒先粗筛，再用 `factory.hitTestAlpha` 查贴图 alpha，问号牌/塔的四角空白点不中（触屏走放宽的包围盒，不做像素级）。装饰物按原作**只变手型、不发光**。

**空地的 hover 只发光、不出幽灵塔**：幽灵塔只在**建造轮盘开着、指针悬在某个圆钮上**时出现（并带射程椭圆，对应原作 `checkMenuRollOverAction`）；轮盘开着时也不会点亮邻近塔位。

## 悬停发光依赖（可选）

发光走渲染能力，不是塔防专有：

```ts
// 宿主（renderer-pixi）自动就有；别的后端按同一契约实现即可
factory.glow?(node, { color: 0xfff9c4, alpha: 0.9, blur: 4, strength: 8 });
factory.glow?.(node, null); // 取消
```

模板在 `syncHoverGlow()` 里只挑「当前该亮的那一个」：有塔亮塔、建造轮盘开着亮幽灵塔、空塔位亮问号牌，已开面板的塔不亮（原作 `if (quickMenu.cTower == this) return`）。宿主没有 `glow` 时静默跳过，玩法不受影响。

同一个能力还被**环菜单**复用：`syncQuickHover()` 给指针压住的那颗钮套 `glow(view, { color: 0xFFFFC4, alpha: 0.7, blur: 6, strength: 6 })`（原作 `TowerMenuItem.addGlow()` 的参数），不可点的钮（`locked` / `max`）不发光；目标精灵是 `GLoader.content`，所以光晕形状跟着图标轮廓走，不需要为每颗钮烘贴图。

## 像素级命中依赖（可选）

```ts
// 宿主（renderer-pixi）自动就有
factory.hitTestAlpha?.(node, 设计x, 设计y, 24); // true / false / null
```

三态语义：`true` 命中、`false` 明确判掉（这一像素是透明的）、**`null` = 判不了**（没贴图、没加载、跨域污染）。模板把 `null` 当命中，退回包围盒 —— 宁可多给一点命中区，也不要把能点的东西点不到。宿主没有这个能力时全套退回包围盒。


## UI 依赖（可选但推荐）

塔面板、提示条、底部操作栏都走 `ui.createFromJson`。宿主需要：

```ts
modules: [createFairyGuiModule({ width, height })];
// 并且 KeyboardInput 要接 pointerConsumed，否则按下会被指针捕获，按钮 click 静默消失
new KeyboardInput({ pointerConsumed: (x, y) => ui.hitTest?.(x, y) ?? false });
```

没装 UI 模块时插件只打一条 warn，玩法照常（快捷键仍可用），不会崩。

## 音效（可选）

`config.audio = { sfxBase: 'audio/', volume: 0.6 }`，插件按 `<sfxBase><name>.wav` 取音（缺 `audio` 能力或文件 404 都只 warn，不影响玩法）。

| 事件 | 文件 | 事件 | 文件 |
| --- | --- | --- | --- |
| 建塔 | `build` | 命中 | `hit` |
| 升级 | `upgrade` | 击杀 | `kill` |
| 出售 | `sell` | 漏怪 | `leak` |
| 开波 | `wave` | 通关 / 失败 | `win` / `lose` |
| 提前叫波 | `wave-early` | 三星定格 | `star` |
| 通用点按 | `click` | 开火（按塔系） | `shoot-arrow` / `shoot-magic` / `shoot-engineer` |
| 召唤援军 | `reinforcement` | 落石 | `fireball` |

同名音效默认 60ms 内只播一次（`playSfx` 内节流）——2× 时几十座塔同时开火，不节流会糊成噪音。

## 扩展指南

**加一关**：`public/level.json` 里 `levels[]` 追加一项。每关需要 `id`、`lives`、`cash`、`paths[]`（点列 + `activeFrom` / `hideAtRemain` / `leakAtRemain`）、`slots[]`（`id` + 点 + 可选 `rally`）、`waves[]`（`delayMs` + `groups[]`）。底图放在 `art/level<N>/bg.png`（`config.art.background` 里的 `{level}` 会自动替换）。剩下的交给 `validate`。

**加敌人**：`public/balance.json` 的 `enemies` 加一条（`health` / `armor` / `magicArmor` / `dodge` / `speed` / `gold` / `isFlying` / `minDamage` / `maxDamage`…），美术放 `art/units/<className 的 kebab-case>/`，帧标签写 `art/labels.json`。波次里用 `EnemyXxx@pathIndex` 引用。

**加塔**：`balance.json` 的 `towers` 加一个系，每级一组（`cost` / `range` / `minDamage` / `maxDamage` / `reloadMs`）。美术用 `tower-<系单数><级>.png` 序列帧；建造轮盘的四个钮在 `ui/build-menu.ts` 的 `items` 里（目前写死四系，因为第 1 关就这四种）。

**改数值**：`rules`（`sellPercent` / `rangeRatio` / `earlyWaveBonus` / `buildMs`）在 `game.config.json`；升级曲线与塔/敌数值在 `balance.json`。别改 `src/`——模板是这套数据的解释器。

**兵营与技能（M4）**：兵营士兵（`systems/barracks.ts` + `systems/soldiers.ts`）、「召唤援军」（`systems/reinforcements.ts`）、「落石」（`systems/fireball.ts`）都已实现。要加**别的全局技能**：在 `balance.json` 的 `powers` 下加一段数值 + 给它写 schema，然后走 `Battle.castPower(id, x, y)`——若技能需要瞄落点，照抄 `canCastReinforcementAt()` / `canCastFireballAt()` 的思路，让「画瞄准圈」和「真正落地」调同一个判断，别各写一份。加**技能位**只需在 `src/index.ts` 的 `POWER_META` 里补一条（id/名称/图标/提示/失败原因），底栏技能位与点击绑定会跟着生成。

**落石数值**：`balance.json` 的 `powers.fireball`（`coolDownMs / minDamage / maxDamage / range / meteors / intervalMs / scatter / fallMs / boomMs`）。**没有这个键 = 本关没有落石**，技能位显示「本关不可用」。`range` 同样是直径（爆炸椭圆用它当横轴、`× rangeRatio` 当纵轴）。原作的余火（`scorchedEarth`）、天崩（`cataclysm`）没有实现，对应键留在 `balance.json` 里但没人读。

## 已知约定

- 单位美术目录名 = 敌人 className 的 kebab-case（`EnemyFatOrc` → `enemy-fat-orc`），塔 = `tower-<family 单数><level>`。
- **敌人序列帧必须用「本体帧」**：`ffdec -format sprite:png` 导出容器精灵时会把 depth>1 的中毒/诅咒叠加物也烤进帧里（原作靠脚本控制显隐），画面会变成满身红叉。用 `game/kingdom/scripts/extract-unit-bodies.mjs`（`pnpm extract:bodies`）按帧取 depth=1 的 shape。
- **塔不能用本体帧**：塔顶的弓手/法师本身就是 depth>1 的子元素，裁 depth=1 会把它们弄丢。所以 `extract-unit-bodies.mjs` 默认只处理 `enemy-` 前缀，`extract-art.mjs` 抽完单位后会自动补跑这一步（只对敌人）。
- 帧标签来自 `public/art/labels.json`（`extract-labels.mjs` 从 SWF XML 抽 `FrameLabelTag` + `ShowFrameTag` 计数）。
- `UnitSprite.play()` 在加载未完成时会记 `reloadAfterLoad`，加载结束后补一次——**不要**在 `loading` 时直接丢弃标签切换，否则新标签的帧永远不加载，精灵会停在 1×1 的 `Texture.EMPTY`（表现为「看不见」）。
- 伤害飘字：`onDamage` 由 `Battle.update` 在每次 `takeDamage` 后回调，视图层用 `render.factory.text` 造临时文字，上飘 28px 后淡出（用**真实** dt，不随 2× 加速变快）。`Enemy.takeDamage` 返回的 `applied` 已经截到剩余血量（超杀不会显示 -500），伤害本身是区间随机出来的浮点，**飘字必须取整**。
- 页面挂载：画布必须挂进铺满全屏的那层容器（脚手架用 `#stage`），挂 `body` 会被上层 div 挡掉所有点击——这是本次踩到的坑。
- 触屏：塔位命中半径按指针类型区分（鼠标 16px、手指 30px）；`pointermove` 在 `pointerType === 'touch'` 时直接返回，因为手指没有 hover。
- HUD / 底栏只能在建好后原地改字：FairyGUI 的按钮标题是构建时画上去的，`getChild('txtWave')` 这样拿到 `GTextField` 改 `.text`，别整块重建（每秒重建会掉监听、也会闪）。技能图标同理走 `applyBottomState`。
- 自动化排查：`?dbg=1` 会把「设计坐标 + 这次点击是否命中 UI」写进 `document.title`（拖动集结点时写 `rally x,y ok= at=`），读不到 console 时靠它定位点击问题。注意画布有上下留白（803 高装 700×600×1.0843 的画面，顶部空 76px），手算坐标要加这个偏移。
- 提示条必须压住面板：两者同在 `ui.layer('top')`，而面板往往后加，所以提示条要 `sortingOrder = 100`，否则「集结点要靠近道路」这种关键提示会被面板盖掉大半。
- 受击闪色用 `UnitSprite.flash()`（tint），**不要**去原件多导一套受击帧：tint 跨后端零成本，换后端不用重做美术。
- 结算面板发的是 `TOWER_DEFENSE_ACTION` 事件（`{ action, levelId }`），宿主自己决定 `replay` 是 reload 还是重开场景；模板不认识 URL。
- 浏览器的 AudioContext 需要用户手势：`packages/audio` 在 `pointerdown` 时 resume，所以第一声「建塔」一定在点击之后才响——这是预期行为，不是 bug。
- 士兵美术目录 = `soldier-<兵营等级>`（`soldier-1/2/3`，各 24 帧），标签和敌人同一套命名：`idle / running / fighting / dead`（+ `runningEnd / fightingEnd / deadEnd`）。升级时**整只精灵换掉**，因为原作换的是单位本身、不是同一套帧换色。援军美术目录 = `art/units/farmer-john|farmer-paul|farmer-ringo`（原作是三个不同的农民造型，各 32 帧，标签同上），`units.ts` 的 `farmerArtKey(index)` 按第几个士兵轮着取。
- 士兵数值全部来自 `balance.json` 的 `towers.soldiers.levels[]`：`health / armor / minDamage / maxDamage / reloadMs / respawnMs / regen / range / rangeRally`（L1 = 50 血 / 1-3 伤 / 1s / 10s 复活 / 5 血每秒回 / 索敌 100 / 集结点最远 230）。模板里没有硬编码的数字，改平衡只改 `balance.json`。
- 援军数值来自 `balance.json` 的 `powers.reinforcements`：`coolDownMs / lifeTimeMs / health / armor / minDamage / maxDamage / reloadMs / range / regen / regenReloadMs / count / spread / castRange`（默认 10s 冷却、20s 存活、2 个、±7 落点、离路 30px 内可放）。**没有这个键 = 本关没有召唤援军**，技能位显示「本关不可用」。
- **`range` / `rangeRally` 一律是「直径」**，照原作 `new Ellipse(x - range/2, y - range*ratio/2, range, range*ratio)`：横向总宽就是它、纵向总高是它乘 `rangeRatio`（默认 0.7）。所以判断用 `range/2` 做半轴，**画圈也必须 `/2`**——M1 的 `drawOverlays` 曾把 `range` 当半轴，画面上的射程圈是真实的两倍，直到 M4 返工才修。兵营不画「塔的射程圈」（它自己不开火），只画集结点范围（`rangeRally`，青）和士兵索敌圈（`range`，黄，圆心在集结点下移 10px）。
- 士兵索敌是**以集结点为圆心的椭圆**，不是以自己为圆心：跑出椭圆就 `release()` 松绑、走回站位，敌人继续前进。集结点只能在以塔位 y-10 为圆心的 `rangeRally` 椭圆内（`Battle.setRally` 夹紧），并且**离路不得超过 `globals.rallyToPathRange`（默认 30px，原作 `TowerRallyPoint.canPlace`）**；`level.json` 里写死的默认 `rally` 不做这条判定，只有拖拽时才拦。
- 全局技能回调里**别把加载做进可选调用的参数**：`this.hooks.onImpact?.(m, this.damageAt(...))` 这种写法在没人订阅时会把 `damageAt()` 一起短路掉，伤害静默不发。先算值再调用（`fireball.test.ts` 里有一条就是守这个）。
- 士兵与敌人的互相伤害走同一个 `takeDamage`：敌人打士兵用敌人自己的 `minDamage/maxDamage/attackReloadTimeMs`，按士兵 `armor` 减伤；士兵打敌人按物理伤害。
- `Enemy.blockedBy` 是「被谁缠住」的唯一真相：`Battle.update` 每帧先 `clearBlocks()`，再跑士兵、最后跑敌人行走，所以被缠住的敌人在当帧就不动。卖兵营必须先 `dispose()` 松开，否则敌人会被永久钉住。
- 集结点旗子画在 `td-overlay` 层（压在单位上面），只在选中兵营时出现；拖动旗子的命中半径鼠标 22px、手指 40px。信息条固定在底栏上沿（`INFO_POS`），所以不会再和旗子抢位置，也不用做翻转摆放。
- FairyGUI 的 `hitTest` 只认按钮类组件，点面板空白区域会漏到画布上（表现为「点面板就取消选中」）——所以插件自己记 `panelRect`，落在矩形内一律当 UI 吃掉。提示条和塔面板的异步创建各有自己的 token（共用会把刚建好的面板判成过期）。
- **贴原作美术时，烤死在图里的样例数值要遮掉**：`Hud`（50 / 100 / WAVE 99/99）和 `MenuBottomTowerInfo`（0 / Very Slow / Extreme）都是导出时就带着字的位图。做法是用与牌面同色的 `graph` 矩形盖住，再把动态文字画在同一坐标（位置是从 4 倍放大的原图上一格格量的，别估）。
- **「发光」不能只靠 tint**：tint 是乘法，贴图上的暗线和杂色会一起透出来，光晕会变成一层乳白糊影。pixi 版的做法是 `ColorMatrixFilter` 把副本 RGB 压成常数色（只留 alpha）得到纯色剪影，再交给 `BlurFilter`，叠在对象下面。描边强度靠「同一层重复几张」堆（有效不透明度 `1-(1-a)^n`），因为半透明的建造预览单张压不亮。
- **装饰物坐标的核对方式**：`game.config.json` 里 `debug.decor = true` 会画出每只风车/羊的命中盒（青框）和锚点（粉点）。`?dbg=1` 会把每次点击的设计坐标 + 命中的装饰物写进 console（`[td-click] ... prop=mill-big paused=false`）——排查「点了没反应」先看这两样，别猜坐标。
- 装饰物是**压在塔位下面**的一层（`td-decor` 建在 `td-slots` 之前），和原作 `background` 在 `entities` 之前的层级一致；点它是先于塔位判定的（`decor.hitTest` 抢在前面），所以羊站在塔位边上也不会点不到。

- **像素级命中要算两次偏移**：精灵的局部原点在**锚点**上，图集 frame 自己还有 `frame.x/y`。查询像素是 `px = local.x + anchor.x * frameWidth + frame.x`（y 同理）。只做 `abs(local.x)` 会整体错位，表现是「整块问号牌点不动」——第一版就栽在这。alpha 表按**贴图源**缓存（同一张图集的多 frame 共用一份），读不出来（跨域污染）记 `MISS` 且不再重试。
- **环菜单的节点尺寸要比环大**：环 116×117，但上下两个钮（各 46 高、中心半径 60 上下）会探出环外，所以组件高取 170、环在其中居中。负坐标在 FairyGUI 里能用，但没必要——给节点留够高度更稳。
- **原作 item 图标别按 sprite 导**：`TowerMenuItem`（sprite 1410）本体第一帧是空的，图标在 40 帧的 `§_-L8§`（sprite 1409）里逐帧换子 shape；按 sprite 导还会把价格牌和烘死的"200"一起带出来。要 `-format shape:png` 按 shape id 导（见 `scripts/extract-ui.mjs` 的 `ITEM_SHAPES`）。
- **别给环菜单每秒无条件重建节点**：模板每 60 帧会重算一次「钱变了要把灰变亮」，无条件重建会把插在图标旁边的光晕层一起带走（悬停光晕只闪一下）。现在用状态指纹（`quickKey`）挡掉无变化的重建，真重建时再按 `quickHover` 重新挂一次。
- **JSON UI 的两个坑（本轮补的引擎能力）**：`text` 给了 `size` 现在会自动关掉宽高自适应（`autoSize = None`），否则 `align: 'center'/'right'` 会被文本自身宽度吃掉、退化成左对齐；`button` 支持 `fillAlpha`（做「图片按钮」必须设 0，否则按钮底色会在图标四周露一个色块），`image` 支持 `fill: 'fit' | 'cover'`（等比装进框 / 盖满框，不设就按原图像素画）。

## 坐标与数值约定

- 设计分辨率像素、y 向下；路径与塔位都是**点**（不是矩形），底图 1:1 铺满。
- 时间一律毫秒；原作 30fps 的帧数在数据生成阶段就换算完，模板里不出现"帧"。
- 敌人 `speed` 是 px/s（原作 px/帧 × 30）。

## 数据来源

`game/kingdom/scripts/` 里三个脚本从原作 SWF/AS3 源码生成数据与美术：

```bash
node scripts/extract-levels.mjs     # Level1~15.as → public/level.json
node scripts/extract-balance.mjs    # game_settings.json → public/balance.json
node scripts/extract-art.mjs        # SWF → 地形底图 + 单位序列帧
```

`level.json` / `balance.json` **归编辑器/人管**，导出脚本只在显式 `--force` 时才写它们：

```bash
node scripts/extract-levels.mjs --dry-run          # 只看抽取统计，不写盘
node scripts/extract-levels.mjs                    # 已存在 → 拒绝覆盖，退出码 2
node scripts/extract-levels.mjs --force            # 整体重写 15 关（先备份 level.json.bak，打印增删改摘要）
node scripts/extract-levels.mjs --level 1 --force  # 只重抽第 1 关，decor 等手写字段保留
```

美术（`public/art/**`、`art/manifest.json`）仍然归脚本，没有护栏。



