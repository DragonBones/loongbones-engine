import { Assets, Rectangle, Texture } from 'pixi.js';

import { ObjectType, PackageItemType } from './FieldTypes.js';
import { PackageItem } from './PackageItem.js';
import { UIObjectFactory } from './UIObjectFactory.js';
import { ByteBuffer } from './utils/ByteBuffer.js';
import { PixelHitTestData } from './utils/PixelHitTest.js';
import { RuntimeState } from './utils/RuntimeState.js';
import type { GObject } from './GObject.js';
import type { Frame } from './display/MovieClip.js';

interface AtlasSprite {
    atlas: PackageItem;
    rect: Rectangle;
    offset: { x: number; y: number };
    originalSize: { x: number; y: number };
    rotated: boolean;
}

const PACKAGE_MAGIC = 0x46475549;

/**
 * FairyGUI 资源包。
 *
 * 与 egret 版的差异集中在 IO：
 * - 描述文件用 `fetch` 读，压缩包用浏览器原生 `DecompressionStream('deflate-raw')` 解压，
 *   因此入口是 **异步** 的 `UIPackage.load(url)`（egret 版靠 RES 同步回调）。
 * - 图集（atlas）在装配阶段一次性预加载成 `Texture`，之后 `getItemAsset` 仍是同步的 ——
 *   GImage/GComponent 的构造链因此不需要异步化。
 * - 图集切图用 `new Texture({ source, frame })` 共享同一张 TextureSource。
 */
export class UIPackage {
    public id: string = '';
    public name: string = '';
    public customId: string | null = null;

    public _branchIndex: number = -1;
    public _branches: string[] | null = null;

    private _items: PackageItem[] = [];
    private _itemsById: Record<string, PackageItem> = {};
    private _itemsByName: Record<string, PackageItem> = {};
    private _sprites: Record<string, AtlasSprite> = {};
    private _dependencies: { id: string; name: string }[] = [];
    private _resKey: string = '';

    /** 资源根目录；不传则从 .fui 的 URL 推导。 */
    public static basePath: string = '';

    public static branch: string = '';
    public static vars: Record<string, string> = {};

    private static _instById: Record<string, UIPackage> = {};
    private static _instByName: Record<string, UIPackage> = {};

    public static get _constructing(): boolean {
        return RuntimeState.constructingPackage;
    }

    public static set _constructing(value: boolean) {
        RuntimeState.constructingPackage = value;
    }

    // -------------------------------------------------------------------
    // 加载
    // -------------------------------------------------------------------

    /**
     * 加载一个 .fui 包（同名图集需在描述文件同目录下）。
     *
     * @param url 形如 `/ui/Bag.fui` 或 `https://cdn/ui/Bag.fui`
     */
    public static async load(url: string): Promise<UIPackage> {
        const res = await fetch(url);
        if (!res.ok)
            throw new Error(`[fairy-gui] 加载包失败: ${url} (${res.status})`);

        const pkg = new UIPackage();
        pkg._resKey = url;
        await pkg.loadFromBuffer(new Uint8Array(await res.arrayBuffer()), url);
        return pkg;
    }

    private async loadFromBuffer(data: Uint8Array, url: string): Promise<void> {
        const baseDir = url.substring(0, url.lastIndexOf('/') + 1);

        let buffer = new ByteBuffer(data);
        if (buffer.readUnsignedInt() !== PACKAGE_MAGIC)
            throw new Error(`[fairy-gui] 不是有效的 FairyGUI 包: ${url}`);

        buffer.version = buffer.readInt();
        const compressed = buffer.readBool();
        this.id = buffer.readUTF();
        this.name = buffer.readUTF();
        buffer.skip(20);

        if (compressed) {
            const rest = data.subarray(buffer.position);
            const inflated = await inflateRaw(rest);
            const version = buffer.version;
            buffer = new ByteBuffer(inflated);
            buffer.version = version;
        }

        this.parseDescription(buffer);

        await this.preloadAtlases(baseDir);

        UIPackage._instById[this.id] = this;
        UIPackage._instByName[this.name] = this;
        if (this.customId)
            UIPackage._instById[this.customId] = this;
    }

    private parseDescription(buffer: ByteBuffer): void {
        const indexTablePos = buffer.position;
        let cnt: number;

        buffer.seek(indexTablePos, 4);
        cnt = buffer.readInt();
        const stringTable = new Array<string>(cnt);
        for (let i = 0; i < cnt; i++)
            stringTable[i] = buffer.readUTF();
        buffer.stringTable = stringTable;

        buffer.seek(indexTablePos, 0);
        cnt = buffer.readShort();
        for (let i = 0; i < cnt; i++)
            this._dependencies.push({ id: buffer.readS()!, name: buffer.readS()! });

        const ver2 = buffer.version >= 2;
        let branchIncluded = false;
        if (ver2) {
            cnt = buffer.readShort();
            if (cnt > 0) {
                this._branches = buffer.readSArray(cnt);
                if (UIPackage.branch)
                    this._branchIndex = this._branches.indexOf(UIPackage.branch);
                branchIncluded = true;
            }
        }

        buffer.seek(indexTablePos, 1);
        cnt = buffer.readShort();
        for (let i = 0; i < cnt; i++) {
            const nextPos = buffer.readInt() + buffer.position;

            const pi = new PackageItem();
            pi.owner = this;
            pi.type = buffer.readByte();
            pi.id = buffer.readS()!;
            pi.name = buffer.readS()!;
            buffer.readS(); // path
            pi.file = buffer.readS() ?? '';
            buffer.readBool(); // exported
            pi.width = buffer.readInt();
            pi.height = buffer.readInt();

            switch (pi.type) {
                case PackageItemType.Image: {
                    pi.objectType = ObjectType.Image;
                    const scaleOption = buffer.readByte();
                    if (scaleOption === 1) {
                        pi.scale9Grid = new Rectangle();
                        pi.scale9Grid.x = buffer.readInt();
                        pi.scale9Grid.y = buffer.readInt();
                        pi.scale9Grid.width = buffer.readInt();
                        pi.scale9Grid.height = buffer.readInt();
                        pi.tileGridIndice = buffer.readInt();
                    }
                    else if (scaleOption === 2) {
                        pi.scaleByTile = true;
                    }
                    pi.smoothing = buffer.readBool();
                    break;
                }

                case PackageItemType.MovieClip:
                    pi.smoothing = buffer.readBool();
                    pi.objectType = ObjectType.MovieClip;
                    pi.rawData = buffer.readBuffer();
                    break;

                case PackageItemType.Font:
                    pi.rawData = buffer.readBuffer();
                    break;

                case PackageItemType.Component: {
                    const extension = buffer.readByte();
                    pi.objectType = extension > 0 ? extension : ObjectType.Component;
                    pi.rawData = buffer.readBuffer();
                    UIObjectFactory.resolvePackageItemExtension(pi);
                    break;
                }

                case PackageItemType.Spine:
                case PackageItemType.DragonBones:
                    pi.skeletonAnchor = {
                        x: buffer.readFloat(),
                        y: buffer.readFloat(),
                    };
                    break;

                default:
                    break;
            }

            if (ver2) {
                const branch = buffer.readS();
                if (branch)
                    pi.name = branch + '/' + pi.name;

                const branchCnt = buffer.readUnsignedByte();
                if (branchCnt > 0) {
                    if (branchIncluded)
                        pi.branches = buffer.readSArray(branchCnt);
                    else
                        this._itemsById[buffer.readS()!] = pi;
                }

                const highResCnt = buffer.readUnsignedByte();
                if (highResCnt > 0)
                    pi.highResolution = buffer.readSArray(highResCnt);
            }

            this._items.push(pi);
            this._itemsById[pi.id] = pi;
            if (pi.name != null)
                this._itemsByName[pi.name] = pi;

            buffer.position = nextPos;
        }

        // 图集切图表
        buffer.seek(indexTablePos, 2);
        cnt = buffer.readShort();
        for (let i = 0; i < cnt; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            const itemId = buffer.readS()!;
            const atlas = this._itemsById[buffer.readS()!];
            const sprite: AtlasSprite = {
                atlas,
                rect: new Rectangle(),
                offset: { x: 0, y: 0 },
                originalSize: { x: 0, y: 0 },
                rotated: false,
            };

            sprite.rect.x = buffer.readInt();
            sprite.rect.y = buffer.readInt();
            sprite.rect.width = buffer.readInt();
            sprite.rect.height = buffer.readInt();
            sprite.rotated = buffer.readBool();

            if (ver2 && buffer.readBool()) {
                sprite.offset.x = buffer.readInt();
                sprite.offset.y = buffer.readInt();
                sprite.originalSize.x = buffer.readInt();
                sprite.originalSize.y = buffer.readInt();
            }
            else {
                sprite.originalSize.x = sprite.rect.width;
                sprite.originalSize.y = sprite.rect.height;
            }

            this._sprites[itemId] = sprite;

            // 顺手把切图信息写回条目，GImage 之后直接读，不用再回表
            const imageItem = this._itemsById[itemId];
            if (imageItem) {
                imageItem.spriteRect = sprite.rect;
                imageItem.spriteOffset = sprite.offset;
                imageItem.spriteOriginalSize = sprite.originalSize;
                imageItem.rotated = sprite.rotated;
            }

            buffer.position = nextPos;
        }

        // 像素级命中区
        if (buffer.seek(indexTablePos, 3)) {
            cnt = buffer.readShort();
            for (let i = 0; i < cnt; i++) {
                const nextPos = buffer.readInt() + buffer.position;
                const pi = this._itemsById[buffer.readS()!];
                if (pi && pi.type === PackageItemType.Image) {
                    pi.pixelHitTestData = new PixelHitTestData();
                    pi.pixelHitTestData.load(buffer);
                }
                buffer.position = nextPos;
            }
        }
    }

    /** 图集在装配期一次性加载，保证 getItemAsset 保持同步语义。 */
    private async preloadAtlases(baseDir: string): Promise<void> {
        for (const pi of this._items) {
            if (pi.type !== PackageItemType.Atlas)
                continue;

            const candidates = [
                `${baseDir}${this.name}_${pi.file}`,
                `${UIPackage.basePath}${this.name}_${pi.file}`,
                `${baseDir}${pi.file}`,
                `${UIPackage.basePath}${pi.file}`,
            ];

            let texture: Texture | null = null;
            for (const url of candidates) {
                try {
                    texture = await Assets.load(url) as Texture;
                    break;
                }
                catch {
                    // 试下一个候选路径
                }
            }

            if (!texture) {
                console.warn(`[fairy-gui] 找不到图集 ${pi.file}（包 ${this.name}），相关图片将显示为空`);
                continue;
            }

            pi.asset = texture;
            pi.decoded = true;
        }
    }

    // -------------------------------------------------------------------
    // 查询
    // -------------------------------------------------------------------

    public static getById(id: string): UIPackage | null {
        return UIPackage._instById[id] ?? null;
    }

    public static getByName(name: string): UIPackage | null {
        return UIPackage._instByName[name] ?? null;
    }

    public static removePackage(packageIdOrName: string): void {
        const pkg = UIPackage._instById[packageIdOrName] ?? UIPackage._instByName[packageIdOrName];
        if (!pkg)
            return;

        pkg.dispose();
        delete UIPackage._instById[pkg.id];
        delete UIPackage._instByName[pkg.name];
        if (pkg.customId)
            delete UIPackage._instById[pkg.customId];
    }

    public dispose(): void {
        for (const pi of this._items) {
            if (pi.type === PackageItemType.Atlas)
                pi.asset = null;
        }
        this._items.length = 0;
        this._itemsById = {};
        this._itemsByName = {};
        this._sprites = {};
    }

    public get numItems(): number {
        return this._items.length;
    }

    public getItemById(itemId: string): PackageItem {
        return this._itemsById[itemId];
    }

    public getItemByName(resName: string): PackageItem {
        return this._itemsByName[resName];
    }

    public getItemAssetByName(resName: string): unknown {
        const pi = this._itemsByName[resName];
        if (!pi)
            throw new Error('[fairy-gui] Resource not found - ' + resName);
        return this.getItemAsset(pi);
    }

    // -------------------------------------------------------------------
    // 资产
    // -------------------------------------------------------------------

    public getItemAsset(item: PackageItem): unknown {
        switch (item.type) {
            case PackageItemType.Image: {
                if (!item.decoded) {
                    item.decoded = true;
                    const sprite = this._sprites[item.id];
                    if (sprite)
                        item.asset = this.createSubTexture(sprite);
                }
                return item.asset;
            }

            case PackageItemType.Atlas:
            case PackageItemType.Sound:
                return item.asset;

            case PackageItemType.MovieClip:
                if (!item.decoded) {
                    item.decoded = true;
                    this.loadMovieClip(item);
                }
                return item.frames;

            case PackageItemType.Font:
                if (!item.decoded) {
                    item.decoded = true;
                    // TODO: 位图字体逐字排版（BitmapFont）尚未接入，先退回系统字体
                    console.warn(`[fairy-gui] 位图字体 ${item.name} 暂未支持，文本会使用系统字体`);
                }
                return item.bitmapFont;

            default:
                return null;
        }
    }

    private createSubTexture(sprite: AtlasSprite): Texture | null {
        const atlas = this.getItemAsset(sprite.atlas) as Texture | null;
        if (!atlas)
            return null;

        if (sprite.rotated) {
            // pixi 的 frame 不支持 90° 旋转，旋转图集需要额外的容器变换，先按未旋转处理
            console.warn('[fairy-gui] 图集内旋转的图暂不支持，可能出现错位');
        }

        return new Texture({
            source: atlas.source,
            frame: new Rectangle(sprite.rect.x, sprite.rect.y, sprite.rect.width, sprite.rect.height),
        });
    }

    private loadMovieClip(item: PackageItem): void {
        const buffer = item.rawData;
        if (!buffer)
            return;

        buffer.seek(0, 0);
        item.interval = buffer.readInt();
        item.swing = buffer.readBool();
        item.repeatDelay = buffer.readInt();

        buffer.seek(0, 1);
        const frameCount = buffer.readShort();
        const frames: Frame[] = new Array(frameCount);

        for (let i = 0; i < frameCount; i++) {
            const nextPos = buffer.readShort() + buffer.position;

            const fx = buffer.readInt();
            const fy = buffer.readInt();
            buffer.readInt(); // width
            buffer.readInt(); // height
            const delay = buffer.readInt();
            const spriteId = buffer.readS();

            const frame: Frame = {};
            if (delay > 0)
                frame.addDelay = delay;

            if (spriteId != null) {
                const sprite = this._sprites[spriteId];
                if (sprite) {
                    const tex = this.createSubTexture(sprite);
                    if (tex)
                        frame.texture = tex;
                }
            }
            void fx;
            void fy;

            frames[i] = frame;
            buffer.position = nextPos;
        }

        item.frames = frames;
    }

    // -------------------------------------------------------------------
    // 构造对象
    // -------------------------------------------------------------------

    public createObject(resName: string, userClass?: new () => GObject): GObject | null {
        const pi = this._itemsByName[resName];
        return pi ? this.internalCreateObject(pi, userClass) : null;
    }

    public internalCreateObject(item: PackageItem, userClass?: new () => GObject): GObject | null {
        const g = UIObjectFactory.newObject(item, userClass);
        if (!g)
            return null;

        UIPackage._constructing = true;
        g.constructFromResource();
        UIPackage._constructing = false;
        return g;
    }

    public static createObject(pkgName: string, resName: string, userClass?: new () => GObject): GObject | null {
        const pkg = UIPackage.getByName(pkgName);
        return pkg ? pkg.createObject(resName, userClass) : null;
    }

    public static createObjectFromURL(url: string, userClass?: new () => GObject): GObject | null {
        const pi = UIPackage.getItemByURL(url);
        return pi ? pi.owner.internalCreateObject(pi, userClass) : null;
    }

    public static getItemURL(pkgName: string, resName: string): string | null {
        const pkg = UIPackage.getByName(pkgName);
        if (!pkg)
            return null;
        const pi = pkg._itemsByName[resName];
        return pi ? 'ui://' + pkg.id + pi.id : null;
    }

    /**
     * 解析两种 ui 地址：
     * - `ui://<8位包id><条目id>`（getItemURL 生成的无分隔形式）
     * - `ui://包名/资源名`（手写/跨包引用更友好）
     */
    public static getItemByURL(url: string): PackageItem | null {
        if (!url)
            return null;

        const pos1 = url.indexOf('//');
        if (pos1 === -1)
            return null;

        const pos2 = url.indexOf('/', pos1 + 2);

        if (pos2 === -1) {
            if (url.length <= 13)
                return null;
            const pkg = UIPackage.getById(url.substring(5, 13));
            return pkg ? pkg.getItemById(url.substring(13)) : null;
        }

        const pkg = UIPackage.getByName(url.substring(pos1 + 2, pos2));
        return pkg ? pkg.getItemByName(url.substring(pos2 + 1)) : null;
    }

    /** 把 `ui://包名/资源名` 归一成 `ui://包id条目id`；已经是 id 形式则原样返回。 */
    public static normalizeURL(url: string): string | null {
        if (!url)
            return null;

        const pos1 = url.indexOf('//');
        if (pos1 === -1)
            return null;

        const pos2 = url.indexOf('/', pos1 + 2);
        if (pos2 === -1)
            return url;

        return UIPackage.getItemURL(url.substring(pos1 + 2, pos2), url.substring(pos2 + 1));
    }

    public static getVar(key: string): string {
        return UIPackage.vars[key];
    }

    public static setVar(key: string, value: string): void {
        UIPackage.vars[key] = value;
    }
}

/** 用浏览器原生能力解 deflate-raw（FairyGUI 的压缩包格式）。 */
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
}
