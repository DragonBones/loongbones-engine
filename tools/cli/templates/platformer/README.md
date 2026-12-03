# __PROJECT_TITLE__

用 [loongbones-engine](https://github.com/) 生成的横版平台跳跃工程。

## 命令

```bash
pnpm install
pnpm dev        # 开发服务器
pnpm build      # 产出 dist
```

或者：

```bash
loongbones preview --port 5200
loongbones build
loongbones validate
```

## 操作

- `A / D` 或 `← / →` 移动
- `空格 / W / ↑` 跳跃（**按住跳得更高**）
- `P / Esc` 暂停，`R` 重开
- `F1` 调试线框（需在 `game.config.json` 里打开 `debug.enabled`）
- 触摸设备：左下摇杆移动，右下「跳」「暂停」；桌面端 `?pad=1` 可预览摇杆

## 关卡

编辑 `public/level.json`，改完刷新页面即生效，不需要重新构建。

```jsonc
{
  "bounds": { "x": 0, "y": 0, "w": 1800, "h": 720 },   // 相机活动范围
  "spawn": { "x": 100, "y": 502 },                      // 出生点（玩家中心）
  "goal":  { "x": 1640, "y": 340, "w": 60, "h": 180 },  // 终点矩形
  "killY": 820,                                          // 低于这条线算摔死
  "solids": [                                            // 实心块；加 "oneWay": true 变成单向平台
    { "x": 0, "y": 520, "w": 1800, "h": 200 },
    { "x": 260, "y": 430, "w": 140, "h": 18 }
  ],
  "moving": [                                            // 移动平台：正弦往返
    { "x": 900, "y": 460, "w": 100, "h": 16, "dx": 180, "dy": 0, "periodMs": 3200 }
  ],
  "hazards": [{ "x": 1120, "y": 500, "w": 100, "h": 20 }], // 碰到扣一条命
  "coins": [{ "x": 330, "y": 400 }]                        // 金币（中心点），最高分按金币数记
}
```

其它地形语义：

- **单向平台**：只能从上面踩，上升时可以直接穿过
- **移动平台**：站在上面会被平台带走，`phase`（0~1）可以错开多个平台的节奏
- 敌人不在第一版范围内

## 手感与表现

`game.config.json`：

```jsonc
{
  "level": { "url": "level.json" },
  "player": { "jumpSpeed": 430 },     // 起跳初速，跳高 ≈ jumpSpeed² / 2g
  "camera": { "lerp": 0.1 },          // 相机跟随松紧
  "audio":  { "volume": 0.65, "music": true, "musicVolume": 0.35 },  // 音效与 BGM 音量分开
  "debug":  { "enabled": false }      // true 时叠加碰撞盒/矢量线框，F1 热切换；hud 控制右上角数值面板
}
```

完整参数表（runSpeed、coyoteMs、jumpBufferMs、maxSubStep 等）见 `node_modules/@loongbones-engine/template-platformer/README.md`。

音效在 `public/assets/sfx/`（jump / land / coin / hurt / win / pause），换成自己的音频文件、保持文件名即可。

## 换成自己的角色美术

角色默认是代码绘制的分部件动画（头、身、双臂、双腿），想换贴图或龙骨骨骼动画时：

- 替换 `PlayerView` 的 `art` 容器内容
- 位移、朝向翻转、挤压回弹、震屏都由外层负责，不用动

## 结构

```
src/main.ts            装配：渲染器 + 输入 + 存档 + 音频 + 平台插件
game.config.json       手感配置
public/level.json      关卡
public/assets/sfx/     音效
```
