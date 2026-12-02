/**
 * 事件名常量。值与 PixiJS v8 Federated Pointer 事件名保持一致，
 * 这样底层 displayObject 的原生事件可直接经 _reDispatch 重派发到 GObject。
 */
export class UIEvent {
    public static readonly TOUCH_BEGIN: string = 'pointerdown';
    public static readonly TOUCH_MOVE: string = 'pointermove';
    public static readonly TOUCH_END: string = 'pointerup';
    public static readonly TOUCH_TAP: string = 'pointertap';
    public static readonly TOUCH_RELEASE_OUTSIDE: string = 'pointerupoutside';
    public static readonly ROLL_OVER: string = 'pointerenter';
    public static readonly ROLL_OUT: string = 'pointerleave';

    public static readonly ADDED: string = 'added';
    public static readonly REMOVED: string = 'removed';
    public static readonly RESIZE: string = 'resize';
}
