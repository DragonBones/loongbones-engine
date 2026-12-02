import { ObjectType, PackageItemType } from './FieldTypes.js';
import { getKind } from './utils/Kind.js';
import type { GObject } from './GObject.js';
import type { GComponent } from './GComponent.js';
import type { GLoader } from './GLoader.js';
import type { PackageItem } from './PackageItem.js';

type GObjectCtor = new () => GObject;

/**
 * 对象工厂：把 `ObjectType`（包描述里的类型字节）变成具体组件实例。
 *
 * 这里刻意不 import 任何组件类，只通过 `Kind` 注册表按名字取构造函数 ——
 * GComponent/GList 等又会反过来依赖 UIPackage/工厂，静态 import 会形成 ESM 循环
 * 并在模块求值阶段触发 TDZ。
 */
export class UIObjectFactory {
    /** ui:// 地址 → 自定义组件类。 */
    public static extensions: Record<string, GObjectCtor> = {};
    public static loaderType: (new () => GLoader) | null = null;

    public static setExtension(url: string, type: GObjectCtor): void {
        if (!url)
            throw new Error('Invaild url: ' + url);
        UIObjectFactory.extensions[url] = type;
    }

    public static setPackageItemExtension(url: string, type: GObjectCtor): void {
        UIObjectFactory.setExtension(url, type);
    }

    public static setLoaderExtension(type: new () => GLoader): void {
        UIObjectFactory.loaderType = type;
    }

    /** 解析时调用的占位：扩展表在 newObject 时实时查询，这里无需动作。 */
    public static resolvePackageItemExtension(_pi: PackageItem): void {
    }

    public static newObject(type: number | PackageItem, userClass?: GObjectCtor): GObject | null {
        if (typeof type === 'number')
            return UIObjectFactory.createByType(type);

        const item = type;

        if (userClass)
            return UIObjectFactory.finish(new (userClass as GObjectCtor)(), item);

        if (item.type === PackageItemType.Component) {
            const ext = UIObjectFactory.findExtension(item);
            if (ext)
                return UIObjectFactory.finish(new ext(), item);
        }

        const obj = UIObjectFactory.createByType(item.objectType ?? ObjectType.Component);
        return obj ? UIObjectFactory.finish(obj, item) : null;
    }

    private static finish(obj: GObject, item: PackageItem): GObject {
        obj.packageItem = item;
        return obj;
    }

    private static findExtension(item: PackageItem): GObjectCtor | null {
        const owner = item.owner;
        return UIObjectFactory.extensions['ui://' + owner.id + item.id]
            ?? UIObjectFactory.extensions['ui://' + owner.name + '/' + item.name]
            ?? (item.extensionType as GObjectCtor | undefined)
            ?? null;
    }

    private static createByType(type: number): GObject | null {
        switch (type) {
            case ObjectType.Image:
                return new (getKind<GObjectCtor>('GImage'))();
            case ObjectType.MovieClip:
                return new (getKind<GObjectCtor>('GMovieClip'))();
            case ObjectType.Component:
                return new (getKind<GObjectCtor>('GComponent'))();
            case ObjectType.Text:
                return new (getKind<GObjectCtor>('GTextField'))();
            case ObjectType.RichText:
                return new (getKind<GObjectCtor>('GRichTextField'))();
            case ObjectType.InputText:
                return new (getKind<GObjectCtor>('GTextInput'))();
            case ObjectType.Group:
                return new (getKind<GObjectCtor>('GGroup'))();
            case ObjectType.List:
                return new (getKind<GObjectCtor>('GList'))();
            case ObjectType.Graph:
                return new (getKind<GObjectCtor>('GGraph'))();
            case ObjectType.Loader:
                return UIObjectFactory.loaderType
                    ? new UIObjectFactory.loaderType()
                    : new (getKind<GObjectCtor>('GLoader'))();
            case ObjectType.Button:
                return new (getKind<GObjectCtor>('GButton'))();
            case ObjectType.Label:
                return new (getKind<GObjectCtor>('GLabel'))();
            case ObjectType.ProgressBar:
                return new (getKind<GObjectCtor>('GProgressBar'))();
            case ObjectType.Slider:
                return new (getKind<GObjectCtor>('GSlider'))();
            case ObjectType.ComboBox:
                return new (getKind<GObjectCtor>('GComboBox'))();
            case ObjectType.Tree:
                return new (getKind<GObjectCtor>('GTree'))();
            case ObjectType.ScrollBar:
                // TODO: 独立的 GScrollBar 还没移植，先用 GComponent 兜底，滚动条外观会缺失
                return new (getKind<GObjectCtor>('GComponent'))();
            case ObjectType.Loader3D:
                // 3D 加载器不适用于纯 2D 引擎，降级为普通 GLoader
                return new (getKind<GObjectCtor>('GLoader'))();
            default:
                return null;
        }
    }
}
