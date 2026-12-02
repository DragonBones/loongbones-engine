import { GList } from './GList.js';
import { GTreeNode } from './GTreeNode.js';
import { registerKind } from './utils/Kind.js';

/**
 * 树骨架（任务 #11 填充）。
 *
 * 树 = 虚拟列表 + 展开处理：node 只存数据，展开时才把子节点拍平进列表；
 * _afterInserted/_afterRemoved/_afterMoved/_afterExpanded/_afterCollapsed 是
 * GTreeNode 回调进来的入口，必须先占位，否则 GTreeNode 一编译就报缺失。
 */
export class GTree extends GList {
    public rootNode: GTreeNode | null = null;
    public treeNodeWillExpand: ((node: GTreeNode, expand: boolean) => void) | null = null;

    public constructor() {
        super();
    }

    public getSelectedNode(): GTreeNode | null {
        return null;
    }

    public getNodeAt(_index: number): GTreeNode | null {
        return null;
    }

    public expandAll(_folderNode?: GTreeNode): void {
        // TODO(task#11)
    }

    public collapseAll(_folderNode?: GTreeNode): void {
        // TODO(task#11)
    }

    // ---- GTreeNode 回调入口 ----

    public _afterInserted(_node: GTreeNode): void {
        // TODO(task#11)
    }

    public _afterRemoved(_node: GTreeNode): void {
        // TODO(task#11)
    }

    public _afterExpanded(_node: GTreeNode): void {
        // TODO(task#11)
    }

    public _afterCollapsed(_node: GTreeNode): void {
        // TODO(task#11)
    }

    public _afterMoved(_node: GTreeNode): void {
        // TODO(task#11)
    }
}

registerKind('GTree', GTree);
