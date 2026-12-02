import type { EventBus, Unsubscribe } from '@loongbones-engine/contracts';

/**
 * 同步事件总线。
 *
 * 刻意不做"延迟派发"或"层级冒泡"：事件是模块与玩法之间的松耦合通道，
 * 需要顺序保证的地方（物理步、渲染步）应在调用点自行控制，而不是依赖派发器。
 */
export class Bus implements EventBus {
    private readonly handlers = new Map<string, Set<(payload: unknown) => void>>();

    on<T = unknown>(type: string, handler: (payload: T) => void): Unsubscribe {
        let set = this.handlers.get(type);
        if (!set) {
            set = new Set();
            this.handlers.set(type, set);
        }
        const fn = handler as (payload: unknown) => void;
        set.add(fn);
        return () => {
            set.delete(fn);
        };
    }

    once<T = unknown>(type: string, handler: (payload: T) => void): Unsubscribe {
        const off = this.on<T>(type, (payload) => {
            off();
            handler(payload);
        });
        return off;
    }

    off<T = unknown>(type: string, handler: (payload: T) => void): void {
        this.handlers.get(type)?.delete(handler as (payload: unknown) => void);
    }

    emit<T = unknown>(type: string, payload: T): void {
        const set = this.handlers.get(type);
        if (!set) return;
        // 复制一份，允许处理器在回调里 off 自己
        for (const fn of [...set]) fn(payload);
    }

    clear(type?: string): void {
        if (type === undefined) this.handlers.clear();
        else this.handlers.delete(type);
    }
}
