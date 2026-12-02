import { z, type ZodIssue, type ZodType } from 'zod';
import type { ConfigApi } from '@loongbones-engine/contracts';

export interface ConfigIssue {
    /** 点路径，例如 waves[3].enemies[0].hp */
    path: string;
    code: string;
    /** 中文可读描述 */
    message: string;
    expected?: string;
    received?: string;
}

export class ConfigError extends Error {
    readonly issues: ConfigIssue[];

    constructor(issues: ConfigIssue[]) {
        const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
        super(`配置校验失败（${issues.length} 处）\n${lines.join('\n')}`);
        this.name = 'ConfigError';
        this.issues = issues;
    }
}

/** ['waves', 3, 'enemies', 0, 'hp'] → waves[3].enemies[0].hp */
export function formatIssuePath(path: readonly (string | number)[]): string {
    if (path.length === 0) return '<root>';
    let out = '';
    for (const segment of path) {
        if (typeof segment === 'number') out += `[${segment}]`;
        else out += out === '' ? segment : `.${segment}`;
    }
    return out;
}

function describeIssue(issue: ZodIssue): ConfigIssue {
    const expected = (issue as { expected?: string }).expected;
    const received = (issue as { received?: string }).received;

    let message = issue.message;
    if (issue.code === 'invalid_type' && expected) {
        message = `期望 ${expected}，实际 ${received ?? 'undefined'}`;
    } else if (issue.code === 'too_small') {
        message = `值太小（最小 ${(issue as { minimum?: unknown }).minimum}）`;
    } else if (issue.code === 'too_big') {
        message = `值太大（最大 ${(issue as { maximum?: unknown }).maximum}）`;
    } else if (issue.code === 'invalid_enum_value') {
        const options = (issue as { options?: unknown[] }).options ?? [];
        message = `不在允许范围内，可选：${options.join(' / ')}`;
    }

    return {
        path: formatIssuePath(issue.path),
        code: issue.code,
        message,
        expected,
        received,
    };
}

type Primitive = unknown;

/** 只对普通对象做深合并，数组与标量直接覆盖 */
function deepMerge(base: Primitive, override: Primitive): Primitive {
    if (override === undefined) return base;
    if (Array.isArray(base) || Array.isArray(override)) return override;
    if (
        typeof base === 'object' && base !== null &&
        typeof override === 'object' && override !== null
    ) {
        const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
        for (const key of Object.keys(override as Record<string, unknown>)) {
            out[key] = deepMerge(
                (base as Record<string, unknown>)[key],
                (override as Record<string, unknown>)[key],
            );
        }
        return out;
    }
    return override;
}

export interface DefineConfigOptions<T> {
    schema: ZodType<T>;
    /** 与输入深合并的默认值 */
    defaults?: Partial<T>;
    /** 目标版本号，默认 1 */
    version?: number;
    /** 版本 n → n+1 的迁移函数，按顺序应用 */
    migrations?: Record<number, (raw: unknown) => unknown>;
}

export class Config<T> implements ConfigApi {
    private readonly data: T;
    readonly raw: unknown;

    constructor(source: unknown, options: DefineConfigOptions<T>) {
        const targetVersion = options.version ?? 1;
        let working: unknown = structuredClone(source ?? {});

        if (typeof working === 'object' && working !== null) {
            let current = Number((working as Record<string, unknown>).version ?? 1);
            while (current < targetVersion) {
                const migrate = options.migrations?.[current];
                if (!migrate) {
                    throw new ConfigError([{
                        path: 'version',
                        code: 'migration_missing',
                        message: `缺少 v${current} → v${current + 1} 的迁移函数`,
                    }]);
                }
                working = migrate(working);
                current += 1;
            }
            (working as Record<string, unknown>).version = targetVersion;
        }

        if (options.defaults) {
            working = deepMerge(options.defaults, working);
        }

        const result = options.schema.safeParse(working);
        if (!result.success) {
            throw new ConfigError(result.error.issues.map(describeIssue));
        }

        this.data = result.data;
        this.raw = working;
    }

    get<V = unknown>(path?: string): V {
        if (!path) return this.data as unknown as V;
        let cursor: unknown = this.data;
        for (const segment of path.split('.')) {
            if (cursor === null || cursor === undefined) return undefined as V;
            const key = /^\d+$/.test(segment) ? Number(segment) : segment;
            cursor = (cursor as Record<string | number, unknown>)[key];
        }
        return cursor as V;
    }
}

export function defineConfig<T>(source: unknown, options: DefineConfigOptions<T>): Config<T> {
    return new Config<T>(source, options);
}

export { z };
