import { EventDispatcher } from './event/EventDispatcher.js';
import { StateChangeEvent } from './event/StateChangeEvent.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GComponent } from './GComponent.js';
import type { ControllerAction } from './action/ControllerAction.js';
import { ControllerAction as ControllerActionClass } from './action/ControllerAction.js';
import { UIPackage } from './UIPackage.js';

let _nextPageId: number = 0;

/**
 * 页面控制器：一套页面索引 + 每个页面触发一次 gear 重算 / 动作执行。
 * 逻辑与 FairyGUI-egret 一致，事件基类换成自研 EventDispatcher。
 */
export class Controller extends EventDispatcher {
    private _selectedIndex: number = -1;
    private _previousIndex: number = -1;
    private _pageIds: string[] = [];
    private _pageNames: string[] = [];
    private _actions: ControllerAction[] | null = null;

    public name: string = '';
    public parent: GComponent | null = null;
    public autoRadioGroupDepth: boolean = false;
    public changing: boolean = false;

    public constructor() {
        super();
    }

    public dispose(): void {
        this._actions = null;
    }

    public get selectedIndex(): number {
        return this._selectedIndex;
    }

    public set selectedIndex(value: number) {
        if (this._selectedIndex !== value) {
            if (value > this._pageIds.length - 1)
                throw new Error('index out of bounds: ' + value);

            this.changing = true;
            this._previousIndex = this._selectedIndex;
            this._selectedIndex = value;
            this.parent?.applyController(this);

            this.dispatchEvent(new StateChangeEvent(StateChangeEvent.CHANGED));

            this.changing = false;
        }
    }

    /** 与 selectedIndex 等价，但不触发事件。 */
    public setSelectedIndex(value: number): void {
        if (this._selectedIndex !== value) {
            if (value > this._pageIds.length - 1)
                throw new Error('index out of bounds: ' + value);

            this.changing = true;
            this._previousIndex = this._selectedIndex;
            this._selectedIndex = value;
            this.parent?.applyController(this);
            this.changing = false;
        }
    }

    public get previsousIndex(): number {
        return this._previousIndex;
    }

    public get selectedPage(): string | null {
        if (this._selectedIndex === -1)
            return null;
        return this._pageNames[this._selectedIndex];
    }

    public set selectedPage(val: string | null) {
        let i = this._pageNames.indexOf(val!);
        if (i === -1)
            i = 0;
        this.selectedIndex = i;
    }

    /** 与 selectedPage 等价，但不触发事件。 */
    public setSelectedPage(value: string): void {
        let i = this._pageNames.indexOf(value);
        if (i === -1)
            i = 0;
        this.setSelectedIndex(i);
    }

    public get previousPage(): string | null {
        if (this._previousIndex === -1)
            return null;
        return this._pageNames[this._previousIndex];
    }

    public get pageCount(): number {
        return this._pageIds.length;
    }

    public getPageName(index: number): string {
        return this._pageNames[index];
    }

    public addPage(name?: string): void {
        this.addPageAt(name || '', this._pageIds.length);
    }

    public addPageAt(name: string, index: number): void {
        const nid = '' + (_nextPageId++);
        if (index === this._pageIds.length) {
            this._pageIds.push(nid);
            this._pageNames.push(name);
        }
        else {
            this._pageIds.splice(index, 0, nid);
            this._pageNames.splice(index, 0, name);
        }
    }

    public removePage(name: string): void {
        const i = this._pageNames.indexOf(name);
        if (i !== -1) {
            this._pageIds.splice(i, 1);
            this._pageNames.splice(i, 1);
            if (this._selectedIndex >= this._pageIds.length)
                this.selectedIndex = this._selectedIndex - 1;
            else
                this.parent?.applyController(this);
        }
    }

    public removePageAt(index: number = 0): void {
        this._pageIds.splice(index, 1);
        this._pageNames.splice(index, 1);
        if (this._selectedIndex >= this._pageIds.length)
            this.selectedIndex = this._selectedIndex - 1;
        else
            this.parent?.applyController(this);
    }

    public clearPages(): void {
        this._pageIds.length = 0;
        this._pageNames.length = 0;
        if (this._selectedIndex !== -1)
            this.selectedIndex = -1;
        else
            this.parent?.applyController(this);
    }

    public hasPage(aName: string): boolean {
        return this._pageNames.indexOf(aName) !== -1;
    }

    public getPageIndexById(aId: string): number {
        return this._pageIds.indexOf(aId);
    }

    public getPageIdByName(aName: string): string | null {
        const i = this._pageNames.indexOf(aName);
        if (i !== -1)
            return this._pageIds[i];
        return null;
    }

    public getPageNameById(aId: string): string | null {
        const i = this._pageIds.indexOf(aId);
        if (i !== -1)
            return this._pageNames[i];
        return null;
    }

    public getPageId(index: number = 0): string | null {
        return this._pageIds[index] ?? null;
    }

    public get selectedPageId(): string | null {
        if (this._selectedIndex === -1)
            return null;
        return this._pageIds[this._selectedIndex];
    }

    public set selectedPageId(val: string | null) {
        const i = this._pageIds.indexOf(val!);
        this.selectedIndex = i;
    }

    public set oppositePageId(val: string) {
        const i = this._pageIds.indexOf(val);
        if (i > 0)
            this.selectedIndex = 0;
        else if (this._pageIds.length > 1)
            this.selectedIndex = 1;
    }

    public get previousPageId(): string | null {
        if (this._previousIndex === -1)
            return null;
        return this._pageIds[this._previousIndex];
    }

    public runActions(): void {
        if (this._actions) {
            const cnt = this._actions.length;
            for (let i = 0; i < cnt; i++)
                this._actions[i].run(this, this.previousPageId, this.selectedPageId);
        }
    }

    public setup(buffer: ByteBuffer): void {
        const beginPos = buffer.position;
        buffer.seek(beginPos, 0);

        this.name = buffer.readS() ?? '';
        if (buffer.readBool())
            this.autoRadioGroupDepth = true;

        buffer.seek(beginPos, 1);

        const cnt = buffer.readShort();

        for (let i = 0; i < cnt; i++) {
            this._pageIds.push(buffer.readS()!);
            this._pageNames.push(buffer.readS()!);
        }

        let homePageIndex = 0;
        if (buffer.version >= 2) {
            const homePageType = buffer.readByte();
            switch (homePageType) {
                case 1:
                    homePageIndex = buffer.readShort();
                    break;

                case 2:
                    homePageIndex = this._pageNames.indexOf(UIPackage.branch);
                    if (homePageIndex === -1)
                        homePageIndex = 0;
                    break;

                case 3:
                    homePageIndex = this._pageNames.indexOf(UIPackage.getVar(buffer.readS()!));
                    if (homePageIndex === -1)
                        homePageIndex = 0;
                    break;
            }
        }

        buffer.seek(beginPos, 2);

        const actionCount = buffer.readShort();
        if (actionCount > 0) {
            if (!this._actions)
                this._actions = [];

            for (let i = 0; i < actionCount; i++) {
                let nextPos = buffer.readShort();
                nextPos += buffer.position;

                const action = ControllerActionClass.createAction(buffer.readByte());
                if (action) {
                    action.setup(buffer);
                    this._actions.push(action);
                }

                buffer.position = nextPos;
            }
        }

        if (this.parent && this._pageIds.length > 0)
            this._selectedIndex = homePageIndex;
        else
            this._selectedIndex = -1;
    }
}
