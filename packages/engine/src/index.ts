/**
 * 元包：一条 import 拿到「内核 + 渲染 + 输入 + 配置 + 资源 + 装配器」。
 *
 * 可选能力（ui / physics / anim / audio / storage）不在这里转发，
 * 它们各自是独立包，按需安装后显式注册，这样不用 UI 的项目不会被拖进 FairyGUI。
 */
export * from '@loongbones-engine/contracts';
export * from '@loongbones-engine/core';
export * from '@loongbones-engine/config';
export * from '@loongbones-engine/assets';
export * from '@loongbones-engine/input';
export * from '@loongbones-engine/plugin-sdk';
export * from '@loongbones-engine/renderer-pixi';
