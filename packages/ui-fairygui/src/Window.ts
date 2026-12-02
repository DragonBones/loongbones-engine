import { GComponent } from './GComponent.js';
import { registerKind } from './utils/Kind.js';
import type { GObject } from './GObject.js';

/**
 * 窗口基类骨架。
 *
 * GRoot 的模态层、窗口栈已经依赖 Window 这一"类型身份"（modal/显示隐藏），
 * 因此先落一个能编译、能被 GRoot 正确识别的最小实现；
 * 完整能力（Frame/closeButton/contentPane/dragArea/doShow/doHide/居中/弹出过渡）
 * 排在任务 #11 的容器/包批次，见 TODO 标记。
 */
export class Window extends GComponent {
    public modal: boolean = false;
    public modalWaiting: boolean = false;
    public inited: boolean = false;
    public isShowing: boolean = false;

    public closeButton: GObject | null = null;
    public dragArea: GObject | null = null;
    public contentPane: GComponent | null = null;

    public constructor() {
        super();
    }

    public show(): void {
        // TODO(task#11): 走 UIConfig.window* 模板资源构造
        this.isShowing = true;
        this.visible = true;
    }

    public hide(): void {
        this.isShowing = false;
        this.visible = false;
    }

    public hideImmediately(): void {
        this.isShowing = false;
        if (this.parent)
            this.parent.removeChild(this);
    }

    public override requestFocus(): void {
        // TODO(task#11): 焦点系统
    }

    public toggleStatus(): void {
        if (this.isShowing)
            this.hide();
        else
            this.show();
    }

    public get frame(): GComponent | null {
        // TODO(task#11): WindowFrame
        return null;
    }

    public get contentPane2(): GComponent | null {
        return this.contentPane;
    }

    public get closeButton2(): GObject | null {
        return this.closeButton;
    }
}

registerKind('Window', Window);
