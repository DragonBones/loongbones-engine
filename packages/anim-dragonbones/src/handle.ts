import { Assets, Container, type Texture } from 'pixi.js';
import type { PixiArmatureDisplay, PixiFactory } from 'dragonbones-pixijs';
import type { AnimCreateOptions, AnimHandle } from '@loongbones-engine/contracts';
import { resolveAtlasPaths, type AtlasPaths } from './atlas.js';
import type { SkeletonRegistry, SkeletonTicket } from './registry.js';

interface RawSkeleton {
    name?: string;
    armatures?: { name?: string }[];
}

/**
 * 一个骨架实例。构造时立刻开始加载，`ready` 完成前 `play` 会先记住意图。
 *
 * `node` 始终是同一个 Container：加载完把骨架塞进去，所以调用方可以在 ready 之前
 * 就把它挂到舞台上，不会出现"节点被替换"的时序问题。
 *
 * 骨架数据走 `SkeletonRegistry`：同 URL 只解析一次，多个 handle 各自持一份引用，
 * 最后一个销毁时才从 factory 上摘掉。
 */
export class DragonBonesAnimHandle implements AnimHandle {
    readonly node = new Container();

    readonly ready: Promise<void>;

    private display: PixiArmatureDisplay | null = null;
    private readonly pendingPlays: { name: string; loop: boolean }[] = [];
    private disposed = false;
    private ticket: SkeletonTicket | null = null;

    constructor(
        private readonly factory: PixiFactory,
        private readonly registry: SkeletonRegistry,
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
        // 显示对象销毁后再放数据，保证 armature 释放时数据还在
        this.ticket?.release();
        this.ticket = null;
    }

    private async load(url: string): Promise<void> {
        const paths = resolveAtlasPaths(url);
        // 贴图来源进 key：同一份骨骼 JSON 换贴图是两条不同的资源
        const key = [
            paths.skeleton,
            this.options.atlas ?? paths.atlas,
            this.options.texture ?? paths.texture,
        ].join('|');

        const ticket = await this.registry.acquire(key, () => this.parseSkeleton(paths));
        if (this.disposed) {
            ticket.release();
            return;
        }
        this.ticket = ticket;

        const armatureName = this.options.armature ?? ticket.armatureName;
        const display = this.factory.buildArmatureDisplay(
            armatureName, ticket.dataName, null, ticket.dataName,
        );
        if (!display) {
            ticket.release();
            this.ticket = null;
            throw new Error(`骨骼 ${armatureName} 在 ${paths.skeleton} 里找不到`);
        }
        this.display = display;
        this.node.addChild(display);
        this.applyPendingPlays();
    }

    /** 首次解析：加载三份资源并塞进 factory，返回后续 build 需要的名字 */
    private async parseSkeleton(paths: AtlasPaths): Promise<{ dataName: string; armatureName: string }> {
        const [skeleton, atlasData, texture] = await Promise.all([
            Assets.load<RawSkeleton>(paths.skeleton),
            Assets.load<unknown>(this.options.atlas ?? paths.atlas),
            Assets.load<Texture>(this.options.texture ?? paths.texture),
        ]);

        const dataName = skeleton.name ?? guessName(paths.skeleton);
        this.factory.parseDragonBonesData(skeleton, dataName);
        this.factory.parseTextureAtlasData(atlasData, texture, dataName);

        return {
            dataName,
            armatureName: skeleton.armatures?.[0]?.name ?? dataName,
        };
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
