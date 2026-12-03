# __PROJECT_TITLE__

由 `loongbones create` 生成的竖版打飞机工程。

## 运行

```bash
pnpm install
pnpm dev
```

## 改玩法

只改 `game.config.json`，不用碰代码：

- `player`：速度、半径、生命、射击间隔、弹速
- `waves`：每波的敌机数量、出怪间隔、下落速度、血量
- `stress`：压力模式（维持固定数量的子弹与敌机，用来验收帧率）
- `audio`：射击、命中、爆炸三个音效的路径与音量
- `storage`：最高分存档的键名（只写键名，命名空间前缀由 storage 模块加）

改完先校验：

```bash
loongbones validate
```

## 换皮

只改 `game.config.json` 的 `sprites`，再替换 `public/assets/` 里的图，不用碰代码：

```json
"sprites": {
  "player": "assets/player.png",
  "enemy": "assets/enemy.png",
  "bullet": "assets/bullet.png",
  "background": { "src": "assets/bg.png", "speed": 60 }
}
```

- 路径相对页面根目录，放在 `public/assets/` 下即可（`vite build` 会把 `public/` 原样拷进产物）
- 贴图以自身中心对齐碰撞圆，所以选图时让**主体视觉尺寸接近配置里的半径**（默认玩家 13、敌机 15、子弹 4，半径即半个宽度）
- `background.speed` 是每秒滚动像素数，`0` 表示静止
- 删掉整个 `sprites` 字段（或删掉其中某一项），该对象会退回内置几何图形，方便先跑通再逐步换图；某张图 404 也不会拦住开局，只会在控制台警告

## 音效与最高分

两者都是可选能力：宿主装了模块才会生效，没装就静音、最高分只留在内存里。

```json
"audio": {
  "shoot": "assets/shoot.wav",
  "hit": "assets/hit.wav",
  "boom": "assets/boom.wav",
  "volume": 0.6
},
"storage": { "bestKey": "best" }
```

- 音效文件放 `public/assets/`，换成自己的 WAV/MP3 即可；删掉 `audio` 整段就完全静音
- 浏览器不允许无手势播音频，`@loongbones-engine/audio` 会在**第一次点击或按键**时解锁 AudioContext，所以进游戏点一下才开始有声音（这是浏览器策略，不是 bug）
- `storage` 由 `createStorageModule({ namespace: 'shooter' })` 实现，实际落盘键是 `shooter:best`（`namespace:key`），存的是 JSON
- 只有本局分数超过存档里的最高分才写入，所以刷新后 HUD 的「最高 X」会接着上一次的记录
- 想清档：`localStorage.removeItem('shooter:best')`

## 结构

- `src/main.ts`：装配渲染器、物理、UI 与玩法插件，全部通过 `createGame` 的能力表接起来
- `game.config.json`：玩法数据
