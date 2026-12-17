import type { Context } from "./types";
import type { PanelApi } from "../panel/panel-api";
/** 工具输出 content[]（ToolTextContent | ToolFileContent）→ 文本。 */
export declare function contentText(content: unknown): string;
/**
 * v2 message.content → V1 part 形状（分布/性能/技能区块消费）。
 * textStart 为该 assistant 消息的实时首字时刻，由 createPanelApi 订阅内容开始
 * 事件捕获后传入。
 */
export declare function buildParts(rec: Record<string, any>, textStart?: number): any[];
/** 将 v2 消息及新旧回合标识转换为共用的 v1 结构。 */
export declare function normalizeMessages(raw: readonly any[], firstOutput?: (messageID: string) => number | undefined): {
    messages: Record<string, any>[];
    parts: Map<string, any[]>;
};
/**
 * 把 v2 的整条消息模型（content[] + 顶层 tokens/cost/time）归一化为组件消费的
 * V1 形状。组件体保持零改动；v2 缺失字段做合理近似（见各注释）。
 */
export declare function createPanelApi(context: Context): PanelApi & {
    dispose(): void;
};
