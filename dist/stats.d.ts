import type { PanelApi, PanelSession } from "./panel/panel-api";
export interface UsageStats {
    /** 最后一条有 token 的 assistant 消息命中率（%）；-1 表示无数据。 */
    hitRate: number;
    /** 上一条命中率（%）；-1 表示不足两条。 */
    prevHitRate: number;
    /** 趋势是否可用（最后两条都有 token 数据）。 */
    hasTrend: boolean;
    input: number;
    read: number;
    write: number;
    output: number;
    cost: number;
    providerID: string;
    modelID: string;
}
/**
 * 扫描会话消息汇总用量：
 * - 累计值优先取 Session 聚合字段（数据库级，不受 sync 层 limit 截断），
 *   字段缺失（旧版 SDK）时降级为消息遍历累加；
 * - 命中率为最后两条有 token 的 assistant 消息（分母含缓存写：
 *   read / (input + read + write)），返回 -1 表示无数据。
 */
export declare function collectUsage(msgs: readonly any[], session: PanelSession | undefined): UsageStats;
/** 便捷版：从 api 读取会话与消息后汇总（底栏使用）。 */
export declare function collectUsageBySession(api: PanelApi, sessionId: string): UsageStats;
