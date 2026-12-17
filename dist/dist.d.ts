import type { PanelApi } from "./panel/panel-api";
import type { Message } from "@opencode-ai/sdk";
import type { Part } from "@opencode-ai/sdk/v2";
/** 单条消息 token 分布与当前回合 API 精确值（字段见行内注释）。 */
export interface TokenDist {
    system: number;
    user: number;
    agent: number;
    toolCall: number;
    toolResult: number;
    output: number;
    reasoning: number;
    apiOutput: number;
    apiInput: number;
    stepCost: number;
    stepCount: number;
}
/** 回合统计：最后一条有 token 数据消息的 context 大小 + 其 parentID 链的 step 数与末次成本。 */
export declare function collectRoundUsage(api: PanelApi, msgs: Message[]): {
    apiInput: number;
    apiOutput: number;
    stepCount: number;
    stepCost: number;
};
/** 比较实际值，确保等长编辑也会使 token 估算缓存失效。 */
export declare function distFingerprint(msg: Message, parts: readonly Part[]): readonly unknown[];
/** token 分布扫描：user 消息（system/text/file）、assistant 消息（tool 输入/结果、task/skill 子代理指令）
 *  以及 v2 的 skill 独立消息（文本计入 toolResult、名称计入已加载技能）。 */
export declare function collectTokenDist(api: PanelApi, msgs: Message[], session: {
    agent?: unknown;
} | undefined): {
    dist: TokenDist;
    hasDistData: boolean;
    skills: {
        name: string;
        tokens: number;
    }[];
};
