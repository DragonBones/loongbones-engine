import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { Controller } from '../Controller.js';
import { getKind, isKindOf } from '../utils/Kind.js';
import { EaseType } from '../tween/EaseType.js';
import type { GTweener } from '../tween/GTweener.js';
import type { GObject } from '../GObject.js';

/** 与 Gear 子类共用索引，顺序必须与官方编辑器导出的 gear 顺序一致。 */
const GEAR_CLASS_NAMES = [
    'GearDisplay',
    'GearXY',
    'GearSize',
    'GearLook',
    'GearColor',
    'GearAnimation',
    'GearText',
    'GearIcon',
    'GearDisplay2',
    'GearFontSize'
] as const;

/** GearBase.setup 里访问到的子类专属成员，集中一处断言，避免基类字段被污染。 */
interface GearSubclassMembers {
    pages?: string[] | null;
    positionsInPercent?: boolean;
    condition?: number;
    addExtStatus(pageId: string | null, buffer: ByteBuffer): void;
}

export class GearTweenConfig {
    public tween: boolean = true;
    public easeType: number = EaseType.QuadOut;
    public duration: number = 0.3;
    public delay: number = 0;
    public _displayLockToken: number = 0;
    public _tweener: GTweener | null = null;
}

export class GearBase {
    public static disableAllTweenEffect: boolean = false;

    protected _owner: GObject;
    protected _controller: Controller | null = null;
    protected _tweenConfig?: GearTweenConfig;

    public static create(owner: GObject, index: number): GearBase {
        const name = GEAR_CLASS_NAMES[index];
        const ctor = getKind<new (owner: GObject) => GearBase>(name);
        return new ctor(owner);
    }

    public constructor(owner: GObject) {
        this._owner = owner;
    }

    public dispose(): void {
        if (this._tweenConfig && this._tweenConfig._tweener) {
            this._tweenConfig._tweener.kill();
            this._tweenConfig._tweener = null;
        }
    }

    public get controller(): Controller | null {
        return this._controller;
    }

    public set controller(val: Controller | null) {
        if (val !== this._controller) {
            this._controller = val;
            if (this._controller)
                this.init();
        }
    }

    public get tweenConfig(): GearTweenConfig {
        if (!this._tweenConfig)
            this._tweenConfig = new GearTweenConfig();
        return this._tweenConfig;
    }

    public setup(buffer: ByteBuffer): void {
        this._controller = this._owner.parent!.getControllerAt(buffer.readShort());
        this.init();

        let page: string | null;
        const cnt = buffer.readShort();
        const self = this as unknown as GearSubclassMembers;

        if (isKindOf(this, 'GearDisplay') || isKindOf(this, 'GearDisplay2')) {
            self.pages = buffer.readSArray(cnt);
        }
        else {
            for (let i = 0; i < cnt; i++) {
                page = buffer.readS();
                if (page == null)
                    continue;
                this.addStatus(page, buffer);
            }

            if (buffer.readBool())
                this.addStatus(null, buffer);
        }

        if (buffer.readBool()) {
            this._tweenConfig = new GearTweenConfig();
            this._tweenConfig.easeType = buffer.readByte();
            this._tweenConfig.duration = buffer.readFloat();
            this._tweenConfig.delay = buffer.readFloat();
        }

        if (buffer.version >= 2) {
            if (isKindOf(this, 'GearXY')) {
                if (buffer.readBool()) {
                    self.positionsInPercent = true;
                    for (let i = 0; i < cnt; i++) {
                        page = buffer.readS();
                        if (page == null)
                            continue;
                        self.addExtStatus(page, buffer);
                    }

                    if (buffer.readBool())
                        self.addExtStatus(null, buffer);
                }
            }
            else if (isKindOf(this, 'GearDisplay2'))
                self.condition = buffer.readByte();
        }
    }

    public updateFromRelations(_dx: number, _dy: number): void {
    }

    protected addStatus(_pageId: string | null, _buffer: ByteBuffer): void {
    }

    protected init(): void {
    }

    public apply(): void {
    }

    public updateState(): void {
    }
}
