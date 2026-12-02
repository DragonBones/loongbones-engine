import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { GComponent } from './GComponent.js';
import type { GObject } from './GObject.js';
import { RelationItem } from './RelationItem.js';

/**
 * 一个 GObject 身上的关联集合（对应编辑器里的"关联"设置）。
 * 语义与原版一致：当 target 的位置/尺寸变化时，owner 按关联规则跟随。
 */
export class Relations {
    private _owner: GObject;
    private _items: RelationItem[] = [];

    /** 正在处理中的 target，用于阻断关联回环。 */
    public handling: GObject | null = null;
    public sizeDirty: boolean = false;

    public constructor(owner: GObject) {
        this._owner = owner;
    }

    public add(target: GObject, relationType: number, usePercent?: boolean): void {
        const length = this._items.length;
        for (let i = 0; i < length; i++) {
            const item = this._items[i];
            if (item.target === target) {
                item.add(relationType, !!usePercent);
                return;
            }
        }
        const newItem = new RelationItem(this._owner);
        newItem.target = target;
        newItem.add(relationType, !!usePercent);
        this._items.push(newItem);
    }

    public remove(target: GObject, relationType?: number): void {
        relationType = relationType || 0;
        let cnt = this._items.length;
        let i = 0;
        while (i < cnt) {
            const item = this._items[i];
            if (item.target === target) {
                item.remove(relationType);
                if (item.isEmpty) {
                    item.dispose();
                    this._items.splice(i, 1);
                    cnt--;
                }
                else
                    i++;
            }
            else
                i++;
        }
    }

    public contains(target: GObject): boolean {
        const length = this._items.length;
        for (let i = 0; i < length; i++) {
            if (this._items[i].target === target)
                return true;
        }
        return false;
    }

    public clearFor(target: GObject): void {
        let cnt = this._items.length;
        let i = 0;
        while (i < cnt) {
            const item = this._items[i];
            if (item.target === target) {
                item.dispose();
                this._items.splice(i, 1);
                cnt--;
            }
            else
                i++;
        }
    }

    public clearAll(): void {
        const length = this._items.length;
        for (let i = 0; i < length; i++)
            this._items[i].dispose();
        this._items.length = 0;
    }

    public copyFrom(source: Relations): void {
        this.clearAll();

        const length = source._items.length;
        for (let i = 0; i < length; i++) {
            const item = new RelationItem(this._owner);
            item.copyFrom(source._items[i]);
            this._items.push(item);
        }
    }

    public dispose(): void {
        this.clearAll();
    }

    public onOwnerSizeChanged(dWidth: number, dHeight: number, applyPivot: boolean): void {
        const length = this._items.length;
        for (let i = 0; i < length; i++)
            this._items[i].applyOnSelfResized(dWidth, dHeight, applyPivot);
    }

    public ensureRelationsSizeCorrect(): void {
        if (this._items.length === 0)
            return;

        this.sizeDirty = false;
        const length = this._items.length;
        for (let i = 0; i < length; i++)
            this._items[i].target?.ensureSizeCorrect();
    }

    public get empty(): boolean {
        return this._items.length === 0;
    }

    public setup(buffer: ByteBuffer, parentToChild: boolean): void {
        const cnt = buffer.readByte();
        let target: GObject | null;
        for (let i = 0; i < cnt; i++) {
            const targetIndex = buffer.readShort();
            if (targetIndex === -1)
                target = this._owner.parent;
            else if (parentToChild)
                target = (this._owner as GComponent).getChildAt(targetIndex);
            else
                target = this._owner.parent!.getChildAt(targetIndex);

            const newItem = new RelationItem(this._owner);
            newItem.target = target;
            this._items.push(newItem);

            const cnt2 = buffer.readByte();
            for (let j = 0; j < cnt2; j++) {
                const rt = buffer.readByte();
                const usePercent = buffer.readBool();
                newItem.internalAdd(rt, usePercent);
            }
        }
    }
}
