import { ScrollBarDisplayType } from './FieldTypes.js';

export class UIConfig {
    // Default font name
    public static defaultFont: string = 'SimSun';

    public static windowModalWaiting: string;
    public static globalModalWaiting: string;

    public static modalLayerColor: number = 0x333333;
    public static modalLayerAlpha: number = 0.2;

    public static buttonSound: string;
    public static buttonSoundVolumeScale: number = 1;

    public static horizontalScrollBar: string;
    public static verticalScrollBar: string;
    public static defaultScrollStep: number = 25;
    public static defaultScrollDecelerationRate: number = 0.967;
    public static defaultScrollBarDisplay: number = ScrollBarDisplayType.Visible;
    public static defaultScrollTouchEffect: boolean = true;
    public static defaultScrollBounceEffect: boolean = true;

    public static popupMenu: string;
    public static popupMenu_seperator: string;
    public static loaderErrorSign: string;
    public static tooltipsWin: string;

    public static defaultComboBoxVisibleItemCount: number = 10;

    public static touchScrollSensitivity: number = 20;
    public static touchDragSensitivity: number = 10;
    public static clickDragSensitivity: number = 2;

    /** 点击窗口时是否自动提到最前（原名 bringWindowToFrontOnClick，保持与官方运行时一致）。 */
    public static bringWindowToFrontOnClick: boolean = true;

    public static frameTimeForAsyncUIConstruction: number = 2;
}
