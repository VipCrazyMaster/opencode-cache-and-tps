import type { PanelApi } from "./panel/panel-api";
import type { AssistantMessage, Message } from "@opencode-ai/sdk";
import type { Part } from "@opencode-ai/sdk/v2";
/** 过滤时间戳噪声较大的短生成窗口；校准见 benchmarks/tps-display-probe.mts。 */
export declare const MIN_GEN_MS = 300;
/** 过滤缓冲网关瞬间吐出的异常速度；校准见 benchmarks/tps-display-probe.mts。 */
export declare const BUFFER_MS_PER_TOKEN = 1;
/** 实时估算守卫：生成窗口过短或产出 token 过少时波动过大 → 速度回落本回合最近实时值（无历史则留空）。
 *  刻意与精确侧 MIN_GEN_MS 解耦：实时分子是估算值（±1 成误差），需要更长窗口才稳定，不随之下调。 */
export declare const LIVE_MIN_GEN_MS = 500;
/** 实时估算守卫：流式产出 token 数下限。 */
export declare const LIVE_MIN_TOK = 8;
/**
 * 整包参数守卫（三阈值联动）：缓冲 router 把工具参数整块送达（不经可见流式
 * 窗口）→ 参数 token 计入分子而解码时间不在分母，TPS 虚高。当 ① 参数估算 ≥
 * BUFFERED_MIN_PARAM_TOK ② 参数窗口 gap ≤ BUFFERED_GAP_MS ③ 隐含参数速度 ≥
 * BUFFERED_SPEED_RATIO × 同窗口文本速度三者同时命中 → 该步分子剔除工具参数
 * 估算（退回可见口径）。阈值取宽（实测 deepseek 误伤 1/586 步）、方向保守：
 * 最多退回可见速度，不会虚高。
 */
export declare const BUFFERED_GAP_MS = 150;
/** 整包参数守卫阈值：参数估算 token 数下限。 */
export declare const BUFFERED_MIN_PARAM_TOK = 30;
/** 整包参数守卫阈值：隐含参数速度 / 同窗口文本速度倍数下限。 */
export declare const BUFFERED_SPEED_RATIO = 5;
/** 单条 assistant 消息性能样本：ttft 首字延迟 (ms)、tps 输出速度（守卫不通过记 null）、latency 净模型延迟 (ms)。 */
export interface PerfSample {
    ttft: number;
    tps: number | null;
    latency: number;
}
/** 阈值扫描复用采样时的真实分子与净生成窗口。 */
export interface PerfGateInputs {
    genTok: number;
    genMs: number;
}
export declare function passesTpsGate(genTok: number, genMs: number, minGenMs?: number, minMsPerToken?: number): boolean;
/**
 * 单条 assistant 消息的性能样本（精确口径唯一实现）：侧边栏「性能」累计与
 * 两壳底栏最近值（lastPerfValues）共用。条件：已完成、无错误、非压缩、产出
 * token>0、有内容 part 且首 part 晚于创建；返回 null 表示不计入样本。
 */
export declare function computePerfSample(am: AssistantMessage, parts: readonly Part[], gateInputs?: PerfGateInputs): PerfSample | null;
/**
 * 会话性能聚合（中位数口径，可被 tests/perf.test.ts 直接单测；KV 快照只存
 * 聚合结果不存原始样本）。用中位数而非均值：会话常跨模型/跨路由，均值被
 * 高速段与离群短步拉偏；偶数样本取中间两值平均。
 */
export interface PerfStats {
    ttftLast: number | null;
    tpsLast: number | null;
    latLast: number | null;
    ttftMed: number | null;
    tpsMed: number | null;
    latMed: number | null;
    ttftN: number;
    tpsN: number;
    hasPerf: boolean;
}
/** PerfStats 全空初始值。 */
export declare const EMPTY_PERF: PerfStats;
/**
 * 消息的模型指纹（`providerID/modelID`）。字段缺失（旧版数据）→ null，
 * 表示无法归属任何模型；过滤开启时该类消息被排除。
 */
export declare function modelKeyOf(am: AssistantMessage): string | null;
/**
 * 当前会话的模型指纹：优先 `session.model`（下一条回复将使用的模型，
 * 切换模型后 session 更新即生效，无消息也能得到正确目标），
 * 回退到最后一条 assistant 消息的模型（旧版 SDK/子代理会话缺 model 信息）。
 * 返回 null 表示当前模型不可知——调用方可据此退化为"不过滤"（全局统计）。
 */
export declare function currentModelKey(api: PanelApi, sid: string): string | null;
/** aggregatePerf 的可选过滤：modelKey 存在时只统计该模型归属的样本。 */
export interface PerfFilterOpts {
    modelKey?: string | null;
}
/** 遍历 assistant 消息逐条采样（computePerfSample 唯一口径），聚合为中位数 PerfStats。 */
export declare function aggregatePerf(api: PanelApi, msgs: readonly Message[], opts?: PerfFilterOpts): PerfStats;
/** 最近有效样本提供首字/延迟；速度独立回溯，口径同 aggregatePerf.tpsLast。 */
export declare function lastPerfValues(api: PanelApi, sid: string, filterKey?: string | null): {
    sample: PerfSample | null;
    tps: number | null;
};
/** 与宿主回合划分一致：新版 v2 使用 idle 标记，旧会话使用用户输入。 */
export declare function splitTurns(msgs: readonly Message[]): AssistantMessage[][];
/** 会话级宿主口径 TPS 聚合（底栏「速度」精确值 + 侧边栏「速度」行在体感模式下消费）。 */
export interface HostTpsStats {
    last: number | null;
    med: number | null;
    n: number;
}
/** HostTpsStats 空值（无有效回合 / 回落；与 EMPTY_PERF 同源约定）。 */
export declare const EMPTY_HOST_TPS: HostTpsStats;
/**
 * 遍历全部回合逐回合计算宿主 TPS（turnTps 唯一口径），聚合为最近值 + 中位数。
 * filterKey 非空时按回合归属模型过滤（命中 perfModelFilter，整回合计入/排除）。
 * 无有效回合 → 全空，调用方回落输出速度口径（V1 无 streamed → 恒空 → 自动回落）。
 */
export declare function aggregateHostTps(msgs: readonly Message[], filterKey?: string | null): HostTpsStats;
/**
 * 宿主口径回合 TPS（最近一个「有效匹配」回合；v2 底栏精确速度段消费）。内部复用
 * aggregateHostTps，口径与侧边栏完全一致（同一取值来源）：跳过无效回合，filterKey
 * 非空时按回合归属模型过滤——末回合不属于该模型时取更早的匹配回合，而非回落输出
 * 速度。无任何有效回合（如 V1 无 streamed）→ null，调用方回落最近样本输出速度。
 */
export declare function hostTurnTps(api: PanelApi, sid: string, filterKey?: string | null): number | null;
/**
 * usage 与 time.completed 仅在 step 结束时写入，流式期间从 part 增量实时估算：
 *   TTFT = 首个内容 part 的 time.start − time.created（首个 part 到达前显示等待时长）
 *   TPS  = Σ estimateTokens(text/reasoning + 已完成工具参数) / 纯生成时长
 *          （含 reasoning，全量方向：工具参数经 input/raw 近似——pending 段无
 *            增量可估；估算有误差，step 结束产出精确值（会话统计/回合结束口径））
 *   纯生成时长 = now − 首个 part start − 已完成工具区间并集（重叠去重、钳位）
 *   工具相位仅覆盖工具运行中（pending/running）→ 计入工具计时，工具返回即转回非工具阶段；
 *   工具恢复后速度与暂停前严格连续。时钟同机同钟，可直接相减。
 */
/**
 * 实时估算值（单一对象；各段按位取用，不可用为 null）。
 * 工具相位仅覆盖工具运行中（pending/running）：ttft/tps/elapsed 以工具起点为终点冻结
 * （分子分母同时停摆，即「暂停前的最近值」），toolMs 供 /cache-bar「工具」段显示计时；
 * 工具返回后即转为 prefill/streaming。工具相位是否只显工具计时由渲染层段开关决定（liveStatSegs）。
 */
export interface LivePerf {
    phase: "prefill" | "streaming" | "tool";
    waitMs: number | null;
    ttft: number | null;
    tps: number | null;
    elapsed: number | null;
    toolMs: number | null;
}
/**
 * 流式期间实时估算当前步性能（口径见 LivePerf）；无进行中 step 返回 null。
 * 回合内冻结：当前步尚无内容产出（纯工具步 / 首字前等待）或速度被守卫记为 null 时，
 * tps/elapsed（及工具相位下的 ttft）按字段回落本回合内最近一条有内容产出的 assistant
 * 的冻结值——busy 期间不回落精确、不闪断，直到回合结束才由调用方回落精确收官值。
 * 回合边界同 hostTurnTps（user/synthetic/idle 断开），新回合第一步无历史 → 回落精确。
 */
export declare function computeLivePerf(api: PanelApi, sid: string): LivePerf | null;
