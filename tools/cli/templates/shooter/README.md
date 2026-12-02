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

改完先校验：

```bash
loongbones validate
```

## 结构

- `src/main.ts`：装配渲染器、物理、UI 与玩法插件，全部通过 `createGame` 的能力表接起来
- `game.config.json`：玩法数据
