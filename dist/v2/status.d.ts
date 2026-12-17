/** @jsxImportSource @opentui/solid */
import type { Context } from "./types";
import type { PanelApi, PanelSignals } from "../panel/panel-api";
/**
 * v2 底部状态栏（prompt.footer.status，append）：命中率(+趋势) · Tokens · 首字 · 速度 · 延迟 · 余额。
 * 内容段由 /cache-bar 逐段开关（默认 命中/速度/工具 开）；流式期间实时块接管
 * 速度/首字/延迟 槽位显示实时值——同一段信息同一时刻只出现一次，回合内间隙冻结为
 * 最近实时值、回合结束回落精确值，与 V1（右侧实时行 + 底栏精确段）口径一致。
 * 首字/延迟取最近有效样本，输出速度独立回溯到最近一次有效值。
 * /cache-tps 的体感模式优先取宿主回合 TPS，无有效回合时回落输出速度。
 * 颜色与侧边栏同源（mapTheme → desaturateTo）。
 * 仅会话内渲染：宿主在首页 Prompt 下方也挂此插槽（sessionID 为空），此时隐藏。
 */
export declare function StatusView(props: {
    context: Context;
    api: PanelApi;
    signals: PanelSignals;
    sessionID: string;
}): import("solid-js").JSX.Element;
