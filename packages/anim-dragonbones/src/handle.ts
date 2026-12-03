import { Assets, Container, type Texture } from 'pixi.js';
import type { PixiArmatureDisplay, PixiFactory } from 'dragonbones-pixijs';
import type { AnimCreateOptions, AnimHandle } from '@loongbones-engine/contracts';
import { resolveAtlasPaths } from './atlas.js';

interface RawSkeleton {
    name?: string;
    armatures?: { name?: string }[];
}

/**
 * 一个骨架实例。构造时立刻开始加载，`ready` 完成前 `play` 会先记住意图。
 *
 * `node` 始终是同一个 Container：加载完把骨架塞进去，所以调用方可以在 ready 之前
 * 就把它挂到舞台上，不会出现"节点被替换"的时序问题。
 */
export class DragonBonesAnimHandle implements AnimHandle {
    readonly node = new Container();

    readonly ready: Promise<void>;

    private display: PixiArmatureDisplay | null = null;
    private readonly pendingPlays: { name: string; loop: boolean }[] = [];
    private disposed = false;

    constructor(
        private readonly factory: PixiFactory,
        url: string,
        private readonly options: AnimCreateOptions = {},
    ) {
        this.ready = this.load(url);
        // 调用方可以不 await ready；这里吞掉错误，避免未处理的 rejection，真正的错误由 ready 抛出
        this.ready.catch(() => undefined);
    }

    play(name: string, loop = true): void {
        if (this.disposed) return;
        this.pendingPlays.push({ name, loop });
        this.applyPendingPlays();
    }

    stop(): void {
        this.display?.animation.stop();
    }

    get finished(): boolean {
        return this.display ? this.display.animation.isCompleted : false;
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.pendingPlays.length = 0;
        if (this.display) {
            // 先解绑再销毁，避免 node.destroy({children:true}) 对同一个显示对象二次销毁
            this.node.removeChild(this.display);
            this.display.dispose();
            this.display = null;
        }
        this.node.removeFromParent();
        this.node.destroy({ children: true });
    }

    private async load(url: string): Promise<void> {
        const paths = resolveAtlasPaths(url);
        const [skeleton, atlasData, texture] = await Promise.all([
            Assets.load<RawSkeleton>(paths.skeleton),
            Assets.load<unknown>(this.options.atlas ?? paths.atlas),
            Assets.load<Texture>(this.options.texture ?? paths.texture),
        ]);
        if (this.disposed) return;

        const dataName = skeleton.name ?? guessName(paths.skeleton);
        this.factory.parseDragonBonesData(skeleton, dataName);
        this.factory.parseTextureAtlasData(atlasData, texture, dataName);

        const armatureName = this.options.armature ?? skeleton.armatures?.[0]?.name ?? dataName;
        const display = this.factory.buildArmatureDisplay(armatureName, dataName, null, dataName);
        if (!display) {
            throw new Error(`骨骼 ${armatureName} 在 ${paths.skeleton} 里找不到`);
        }
        this.display = display;
        this.node.addChild(display);
        this.applyPendingPlays();
    }

    private applyPendingPlays(): void {
        if (!this.display || this.pendingPlays.length === 0) return;
        const last = this.pendingPlays[this.pendingPlays.length - 1]!;
        this.pendingPlays.length = 0;
        this.display.animation.play(last.name, last.loop ? 0 : 1);
    }
}

/** 从 URL 末段猜缓存名，只用于数据里没有 name 的情况 */
function guessName(url: string): string {
    const path = url.split(/[?#]/)[0] ?? url;
    const file = path.slice(path.lastIndexOf('/') + 1);
    return file.replace(/\.json$/i, '').replace(/_ske$/i, '') || 'dragonbones';
}
