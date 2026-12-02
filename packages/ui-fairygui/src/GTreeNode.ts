import type { GComponent } from './GComponent.js';
import type { GTree } from './GTree.js';

/**
 * 树节点。只是数据模型（父/子/展开状态/所在层级），
 * 真正显示的格子由 GTree 按需从池里取 GComponent 填充，挂在 _cell 上。
 */
export class GTreeNode {
    public data: unknown;

    private _parent: GTreeNode | null = null;
    private _children: Array<GTreeNode> | null = null;
    private _expanded: boolean = false;
    private _level: number = 0;
    private _tree: GTree | null = null;

    public _cell: GComponent | null = null;
    public _resURL?: string;

    public constructor(hasChild: boolean, resURL?: string) {
        this._resURL = resURL;
        if (hasChild)
            this._children = [];
    }

    public set expanded(value: boolean) {
        if (!this._children)
            return;

        if (this._expanded !== value) {
            this._expanded = value;
            if (this._tree) {
                if (this._expanded)
                    this._tree._afterExpanded(this);
                else
                    this._tree._afterCollapsed(this);
            }
        }
    }

    public get expanded(): boolean {
        return this._expanded;
    }

    public get isFolder(): boolean {
        return this._children != null;
    }

    public get parent(): GTreeNode | null {
        return this._parent;
    }

    public get text(): string | null {
        return this._cell ? this._cell.text : null;
    }

    public set text(value: string | null) {
        if (this._cell)
            this._cell.text = value;
    }

    public get icon(): string | null {
        return this._cell ? this._cell.icon : null;
    }

    public set icon(value: string | null) {
        if (this._cell)
            this._cell.icon = value;
    }

    public get cell(): GComponent | null {
        return this._cell;
    }

    public get level(): number {
        return this._level;
    }

    public _setLevel(value: number): void {
        this._level = value;
    }

    public addChild(child: GTreeNode): GTreeNode {
        this.addChildAt(child, this._children!.length);
        return child;
    }

    public addChildAt(child: GTreeNode, index: number): GTreeNode {
        if (!child)
            throw new Error('child is null');
        if (!this._children)
            throw new Error('never add child to a leaf node');

        const numChildren = this._children.length;

        if (index < 0 || index > numChildren)
            throw new RangeError('Invalid child index');

        if (child._parent === this) {
            this.setChildIndex(child, index);
        }
        else {
            if (child._parent)
                child._parent.removeChild(child);

            if (index === numChildren)
                this._children.push(child);
            else
                this._children.splice(index, 0, child);

            child._parent = this;
            child._level = this._level + 1;
            child._setTree(this._tree);
            if (this._tree && (this === this._tree.rootNode || (this._cell && this._cell.parent && this._expanded)))
                this._tree._afterInserted(child);
        }

        return child;
    }

    public removeChild(child: GTreeNode): GTreeNode {
        const childIndex = this._children!.indexOf(child);
        if (childIndex !== -1)
            this.removeChildAt(childIndex);
        return child;
    }

    public removeChildAt(index: number): GTreeNode {
        if (!this._children)
            throw new Error('never remove child from a leaf node');
        if (index < 0 || index >= this.numChildren)
            throw new RangeError('Invalid child index');

        const child = this._children[index];
        this._children.splice(index, 1);

        child._parent = null;
        if (this._tree) {
            child._setTree(null);
            this._tree._afterRemoved(child);
        }

        return child;
    }

    public removeChildren(beginIndex: number = 0, endIndex: number = -1): void {
        if (endIndex < 0 || endIndex >= this.numChildren)
            endIndex = this.numChildren - 1;

        for (let i = beginIndex; i <= endIndex; ++i)
            this.removeChildAt(beginIndex);
    }

    public getChildAt(index: number): GTreeNode {
        if (this._children && index >= 0 && index < this._children.length)
            return this._children[index];
        throw new RangeError('Invalid child index');
    }

    public getChildIndex(child: GTreeNode): number {
        return this._children!.indexOf(child);
    }

    public getPrevSibling(): GTreeNode | null {
        if (this._parent == null)
            return null;

        const i = this._parent._children!.indexOf(this);
        if (i <= 0)
            return null;

        return this._parent._children![i - 1];
    }

    public getNextSibling(): GTreeNode | null {
        if (this._parent == null)
            return null;

        const siblings = this._parent._children!;
        const i = siblings.indexOf(this);
        if (i < 0 || i >= siblings.length - 1)
            return null;

        return siblings[i + 1];
    }

    public setChildIndex(child: GTreeNode, index: number): void {
        const oldIndex = this._children!.indexOf(child);
        if (oldIndex === -1)
            throw new Error('Not a child of this container');

        let cnt = this._children!.length;
        if (index < 0)
            index = 0;
        else if (index > cnt)
            index = cnt;

        if (oldIndex === index)
            return;

        this._children!.splice(oldIndex, 1);
        this._children!.splice(index, 0, child);
        if (this._tree && (this === this._tree.rootNode || (this._cell && this._cell.parent && this._expanded)))
            this._tree._afterMoved(child);
    }

    public swapChildren(child1: GTreeNode, child2: GTreeNode): void {
        const index1 = this._children!.indexOf(child1);
        const index2 = this._children!.indexOf(child2);
        if (index1 === -1 || index2 === -1)
            throw new Error('Not a child of this container');
        this.swapChildrenAt(index1, index2);
    }

    public swapChildrenAt(index1: number, index2: number): void {
        const child1 = this._children![index1];
        const child2 = this._children![index2];

        this.setChildIndex(child1, index2);
        this.setChildIndex(child2, index1);
    }

    public get numChildren(): number {
        return this._children ? this._children.length : 0;
    }

    public expandToRoot(): void {
        let p: GTreeNode | null = this;
        while (p) {
            p.expanded = true;
            p = p.parent;
        }
    }

    public get tree(): GTree | null {
        return this._tree;
    }

    public _setTree(value: GTree | null): void {
        this._tree = value;
        if (this._tree && this._tree.treeNodeWillExpand && this._expanded)
            this._tree.treeNodeWillExpand(this, true);

        if (this._children) {
            const cnt = this._children.length;
            for (let i = 0; i < cnt; i++) {
                const node = this._children[i];
                node._level = this._level + 1;
                node._setTree(value);
            }
        }
    }
}
