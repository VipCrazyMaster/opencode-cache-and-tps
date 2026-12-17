/**
 * v2 斜杠命令：此处只构建命令数组，由 app 插槽的 RuntimeRoot 经 keymap.layer 注册
 * （layer 须在组件渲染上下文调用）。
 */
import type { Context, KeymapCommand } from "./types";
import type { PanelApi, PanelSignals } from "../panel/panel-api";
import { type BalanceProvider } from "../balance-providers";
/** V2 版 findOpencodeKey：优先使用 V2 provider list 暴露的 key（宿主提供时），
 *  否则解析宿主已认证凭据——V2 的 Provider.Info 不含 key 字段，且凭据保存在
 *  宿主 SQLite（credential 表），auth.json 仅作迁移遗留兜底（见 credentials.ts）。
 *  导出供 index.tsx 的余额轮询复用。 */
export declare function findOpencodeKeyV2(context: Context, provider: BalanceProvider): string;
/** 当前会话 ID（v2 Route = { type:"session", sessionID }）。 */
export declare function currentSessionID(context: Context): string;
export declare function makeCommands(context: Context, api: PanelApi, signals: PanelSignals): KeymapCommand[];
