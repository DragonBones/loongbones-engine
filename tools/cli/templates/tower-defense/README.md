# 塔防工程（tower-defense 模板）

```bash
pnpm install
pnpm dev        # http://localhost:5173/?level=1
```

## 改什么

- `game.config.json`：设计分辨率、数据文件地址、规则常量、调试叠图开关
- `public/level.json`：塔位、路径点列、每关的波次与初始资源
- `public/balance.json`：塔/敌/技能数值
- `public/art/levelN/bg.png`：每关一张地形底图

改完跑 `loongbones validate`；报错会把 JSON 路径指到具体字段。

## 模板能力

路径推进（`PathWalker`）与波次调度（`WaveDirector`）由 `@loongbones-engine/template-tower-defense` 提供；
塔、敌人、伤害结算在后续里程碑接入。调试叠图（路径线 / 塔位圈 / 沿路小球）用 `game.config.json` 的 `debug` 开关关掉。
