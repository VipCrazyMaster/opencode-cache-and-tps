/**
 * V2 凭据解析：宿主 SQLite 优先，auth.json 兜底。
 *
 * opencode 2.x 把已认证凭据保存在 `~/.local/share/opencode/opencode.db`
 * 的 `credential` 表，OAuth 刷新只更新该库；`auth.json` 是迁移前的遗留
 * 快照，刷新后不再同步——只读 auth.json 会在 token 过期后拿到陈旧凭据
 * （OpenAI 余额查询因此 401 “Invalid API Key”）。
 *
 * bun:sqlite 仅 Bun 运行时可用：字符串变量让 tsc/esbuild 不做静态解析，
 * 动态 import 失败（Node/CI 测试）时静默回退 auth.json，不影响面板其余功能。
 */
export interface CredentialValue {
    type?: string;
    access?: string;
    key?: string;
    token?: string;
}
/** 宿主数据库路径（OPENCODE_DB 覆盖，遵循 XDG_DATA_HOME）。 */
export declare function findCredentialDbPath(env?: Record<string, string | undefined>, home?: string): string | undefined;
/** 解析宿主持久化的凭据 JSON（oauth.access / api.key）。 */
export declare function parseCredentialValue(raw: unknown): CredentialValue | undefined;
/** 余额查询前等待凭据库初始化；同步解析未就绪时会回退 auth.json。 */
export declare function credentialsDbReady(): Promise<void>;
/** v2 插件卸载时关闭只读数据库句柄。 */
export declare function closeCredentialDatabase(): Promise<void>;
/** 读取宿主 SQLite 中该 integration 的启用凭据（库未就绪/无记录时 undefined）。 */
export declare function readDbCredential(integrationId: string): CredentialValue | undefined;
/** 读取 auth.json（opencode 1.x / 迁移遗留）中某个 provider 的凭据。 */
export declare function readAuthJsonCredential(providerID: string): CredentialValue | undefined;
/** 凭据 → 余额查询 token（oauth 用 access，api/key 用 key，wellknown 用 token）。 */
export declare function credentialToken(value: CredentialValue | undefined): string;
/** 统一解析：宿主 SQLite active 凭据优先（V2 的唯一实时来源），auth.json 兜底。 */
export declare function resolveCredentialToken(providerID: string): string;
