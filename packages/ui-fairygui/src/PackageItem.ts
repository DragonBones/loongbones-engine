import { PackageItemType, ObjectType } from './FieldTypes.js';
import { GRoot } from './GRoot.js';
import type { UIPackage } from './UIPackage.js';
import type { ByteBuffer } from './utils/ByteBuffer.js';
import type { PixelHitTestData } from './utils/PixelHitTest.js';
import type { Frame } from './display/MovieClip.js';
import type { BitmapFont } from './display/BitmapFont.js';
import type { Rectangle } from 'pixi.js';

/**
 * 包内资源条目。一个 PackageItem 描述"一件东西"的元数据（图、序列帧、组件、字体……），
 * asset 字段在 load() 之后才有效。
 */
export class PackageItem {
    public owner!: UIPackage;

    public type!: PackageItemType;
    public objectType?: ObjectType;
    public id: string = '';
    public name: string = '';
    public width: number = 0;
    public height: number = 0;
    public file: string = '';
    public decoded?: boolean;
    public loading?: Array<Function>;
    public rawData?: ByteBuffer;
    /** 已解码资产：Texture / Array<Frame> / BitmapFont / 组件蓝图 等。 */
    public asset?: unknown;

    public highResolution?: Array<string>;
    public branches?: Array<string>;

    // image
    public scale9Grid?: Rectangle;
    public scaleByTile?: boolean;
    public tileGridIndice?: number;
    public smoothing?: boolean;
    public pixelHitTestData?: PixelHitTestData;

    // image：图集切图信息（pixi 没有 egret 的 Texture.$initData，这些要单独存）
    public spriteRect?: Rectangle;
    public spriteOffset?: { x: number; y: number };
    public spriteOriginalSize?: { x: number; y: number };
    public rotated?: boolean;

    // movieclip
    public interval?: number;
    public repeatDelay?: number;
    public swing?: boolean;
    public frames?: Array<Frame>;

    // component
    public extensionType?: unknown;

    // font
    public bitmapFont?: BitmapFont;

    // skeleton
    public skeletonAnchor?: { x: number; y: number };
    public armatureName?: string;

    public constructor() {
    }

    public load(): unknown {
        return this.owner.getItemAsset(this);
    }

    public getBranch(): PackageItem {
        if (this.branches && this.owner._branchIndex !== -1) {
            const itemId = this.branches[this.owner._branchIndex];
            if (itemId)
                return this.owner.getItemById(itemId);
        }
        return this;
    }

    public getHighResolution(): PackageItem {
        if (this.highResolution && GRoot.contentScaleLevel > 0) {
            const itemId = this.highResolution[GRoot.contentScaleLevel - 1];
            if (itemId)
                return this.owner.getItemById(itemId);
        }
        return this;
    }

    public toString(): string {
        return this.name;
    }
}
