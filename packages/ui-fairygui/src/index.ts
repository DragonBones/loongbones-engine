// ---------------------------------------------------------------------------
// 枚举与常量
// ---------------------------------------------------------------------------
export * from './FieldTypes.js';
export { UIConfig } from './UIConfig.js';
export { Margin } from './Margin.js';

// ---------------------------------------------------------------------------
// 平台无关基础
// ---------------------------------------------------------------------------
export { ByteArray } from './utils/ByteArray.js';
export { ByteBuffer } from './utils/ByteBuffer.js';
export { GTimers } from './utils/GTimers.js';
export { PixelHitTest, PixelHitTestData } from './utils/PixelHitTest.js';
export { ColorMatrix } from './utils/ColorMatrix.js';
export { ToolSet } from './utils/ToolSet.js';
export { registerKind, getKind, tryGetKind, isKindOf } from './utils/Kind.js';
export { getOwner, setOwner, clearOwner } from './utils/Owner.js';
export { RuntimeState } from './utils/RuntimeState.js';

// ---------------------------------------------------------------------------
// PixiJS display 适配层
// ---------------------------------------------------------------------------
export { UIContainer } from './display/UIContainer.js';
export { Image } from './display/Image.js';
export { MovieClip } from './display/MovieClip.js';
export type { Frame } from './display/MovieClip.js';
export { BitmapFont } from './display/BitmapFont.js';
export type { BMGlyph } from './display/BitmapFont.js';
export { fillImage } from './display/FillUtils.js';

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------
export { Event } from './event/Event.js';
export { EventDispatcher } from './event/EventDispatcher.js';
export { UIEvent } from './event/UIEvent.js';
export { DragEvent } from './event/DragEvent.js';
export { StateChangeEvent } from './event/StateChangeEvent.js';

// ---------------------------------------------------------------------------
// 补间
// ---------------------------------------------------------------------------
export * from './tween/EaseType.js';
export { evaluateEase } from './tween/EaseManager.js';
export { TweenValue } from './tween/TweenValue.js';
export { GPathPoint } from './tween/GPathPoint.js';
export type { CurveType } from './tween/GPathPoint.js';
export { GPath } from './tween/GPath.js';
export { GTweener } from './tween/GTweener.js';
export { TweenManager } from './tween/TweenManager.js';
export { GTween } from './tween/GTween.js';

// ---------------------------------------------------------------------------
// 关联与齿轮
// ---------------------------------------------------------------------------
export { Relations } from './Relations.js';
export { RelationItem } from './RelationItem.js';
export { GearBase } from './gears/GearBase.js';
export type { GearTweenConfig } from './gears/GearBase.js';
export { GearXY } from './gears/GearXY.js';
export { GearSize } from './gears/GearSize.js';
export { GearLook } from './gears/GearLook.js';
export { GearDisplay } from './gears/GearDisplay.js';
export { GearDisplay2 } from './gears/GearDisplay2.js';
export { GearColor } from './gears/GearColor.js';
export { GearAnimation } from './gears/GearAnimation.js';
export { GearText } from './gears/GearText.js';
export { GearIcon } from './gears/GearIcon.js';
export { GearFontSize } from './gears/GearFontSize.js';

// ---------------------------------------------------------------------------
// 控制器 / 过渡 / 动作 / 包
// ---------------------------------------------------------------------------
export { Controller } from './Controller.js';
export { Transition } from './Transition.js';
export { UIPackage } from './UIPackage.js';
export { PackageItem } from './PackageItem.js';
export { ControllerAction } from './action/ControllerAction.js';
export { ChangePageAction } from './action/ChangePageAction.js';
export { PlayTransitionAction } from './action/PlayTransitionAction.js';

// ---------------------------------------------------------------------------
// 显示体系
// ---------------------------------------------------------------------------
export { GObject } from './GObject.js';
export { GComponent } from './GComponent.js';
export { GGroup } from './GGroup.js';
export { GImage } from './GImage.js';
export { GMovieClip } from './GMovieClip.js';
export { GGraph } from './GGraph.js';
export { GTextField } from './GTextField.js';
export { GRichTextField } from './GRichTextField.js';
export { GTextInput } from './GTextInput.js';
export { GButton } from './GButton.js';
export { GLabel } from './GLabel.js';
export { GProgressBar } from './GProgressBar.js';
export { GSlider } from './GSlider.js';
export { GComboBox } from './GComboBox.js';
export { GLoader } from './GLoader.js';
export { GList } from './GList.js';
export { GTreeNode } from './GTreeNode.js';
export { GTree } from './GTree.js';
export { ScrollPane } from './ScrollPane.js';
export { Window } from './Window.js';
export { GRoot } from './GRoot.js';
export type { GRootStageHost } from './GRoot.js';
// ---------------------------------------------------------------------------
// 声明式 UI（JSON → UI）
// ---------------------------------------------------------------------------
export * from './json/index.js';

export { createFairyGuiModule, type FairyGuiModuleOptions } from './EngineModule.js';
