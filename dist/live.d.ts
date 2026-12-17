import { createT } from "./i18n";
import type { LivePerf, PerfSample } from "./perf";
import { type PanelApi, type PanelSignals, type DisplayStyle, type TpsMode } from "./panel/panel-api";
export declare function createBusyTick(api: PanelApi, sid: () => string, enabled?: () => boolean): () => number;
export type StatSeg = {
    text: string;
    color: string | undefined;
};
export type Translate = ReturnType<typeof createT>;
/** part/message 事件触发的重算间隔；V1/V2 底栏与侧边栏共用。 */
export declare const PART_THROTTLE_MS = 100;
/** 订阅精确值更新事件，返回供 memo 读取的节流版本号。 */
export declare function createPerfRefreshTick(api: PanelApi): () => number;
/** 显示样式注册表（/cache-style；菜单与 KV 校验自动跟随，渲染分支与 i18n 文案手动补）。 */
export declare const STYLES: readonly [{
    readonly id: "default";
    readonly labelKey: "styleDefault";
}, {
    readonly id: "dsh";
    readonly labelKey: "styleDsh";
}, {
    readonly id: "min";
    readonly labelKey: "styleMin";
}];
/**
 * 精确 TPS 计算方式注册表（/cache-tps 菜单与 KV 校验共用）。output 输出速度
 * （默认，偏解码速度）；perceived 体感速度（对齐宿主 footer，含首字等待，仅 V2 可算）。
 */
export declare const TPS_MODES: readonly [{
    readonly id: "output";
    readonly labelKey: "tpsOutput";
}, {
    readonly id: "perceived";
    readonly labelKey: "tpsPerceived";
}];
/**
 * 内容段开关注册表（/cache-bar、偏好恢复与两壳渲染共用）；default 即 KV 缺失默认值。
 * 每段一个开关管两态：命中率/Tokens/余额为常显精确值；首字/速度/延迟流式时显实时值
 * （V1 输入框右侧 / V2 底栏内联）、回合内间隙冻结为最近实时值、回合结束显精确值；
 * 工具仅在工具相位显示计时。
 */
export type BarItemId = "hit" | "tokens" | "balance" | "ttft" | "speed" | "lat" | "tool";
export declare const BAR_ITEMS: readonly [{
    readonly id: "hit";
    readonly labelKey: "barHit";
    readonly default: true;
}, {
    readonly id: "tokens";
    readonly labelKey: "barTok";
    readonly default: false;
}, {
    readonly id: "balance";
    readonly labelKey: "barBal";
    readonly default: false;
}, {
    readonly id: "ttft";
    readonly labelKey: "barTTFT";
    readonly default: false;
}, {
    readonly id: "speed";
    readonly labelKey: "barTPS";
    readonly default: true;
}, {
    readonly id: "lat";
    readonly labelKey: "barLat";
    readonly default: false;
}, {
    readonly id: "tool";
    readonly labelKey: "barTool";
    readonly default: true;
}];
/**
 * 读取精确 TPS 计算方式及旧键迁移：新键 tps_mode 优先；旧布尔键 tps_host（曾在
 * /cache-bar 内的宿主速度开关）为 true 时迁移为 perceived；非法/缺失回落 output。
 */
export declare function readTpsMode(kv: PanelApi["kv"]): TpsMode;
/** 读取某个内容段的开关状态（KV 缺失时回落到注册表默认值）。 */
export declare function readBarItem(kv: PanelApi["kv"], id: BarItemId): boolean;
/**
 * 读取显示样式及旧键迁移：新键 style 优先，其次 style_live、style_bar=min、tps_style；
 * 非法/缺失值回落 default（STYLES 为唯一校验源）。
 */
export declare function readDisplayStyle(kv: PanelApi["kv"]): DisplayStyle;
/**
 * 性能段（首字/速度/延迟）精确值标签，与实时块 dsh/min 口径完全一致：
 * min 全省；dsh 首字用 DeepSeek 文案「首 Token」、速度/延迟省去标签；default 全带。
 * 返回 null 表示不渲染标签（命中率/Tokens/余额非性能段，仍只受 min 影响）。
 */
export declare function perfLabel(style: DisplayStyle, t: Translate, key: "ttft" | "tps" | "lat"): string | null;
export interface LiveEnabled {
    ttft: boolean;
    tps: boolean;
    lat: boolean;
    tool: boolean;
}
/** 由信号派生实时段开关（首字/速度/延迟/工具），避免两壳各自拼装。 */
export declare function liveEnabled(signals: Pick<PanelSignals, "barShowTtft" | "barShowSpeed" | "barShowLat" | "barShowTool">): LiveEnabled;
/** 任一实时段开启（决定是否启动 250ms 心跳与实时估算；全关走精确分支）。 */
export declare function anyLiveSegment(signals: Pick<PanelSignals, "barShowTtft" | "barShowSpeed" | "barShowLat" | "barShowTool">): boolean;
export declare function liveStatSegs(lv: LivePerf, t: Translate, muted: string | undefined, text: string | undefined, style: DisplayStyle | undefined, enabled: LiveEnabled): StatSeg[];
/** 按首字、速度、延迟顺序追加；sample 与 tps 独立，缺值时只隐藏对应段。 */
export declare function pushPerfSegs(out: StatSeg[], sep: () => void, opts: {
    style: DisplayStyle;
    t: Translate;
    sample: PerfSample | null;
    tps: number | null;
    ttft: boolean;
    speed: boolean;
    lat: boolean;
    muted: string | undefined;
    text: string | undefined;
}): void;
