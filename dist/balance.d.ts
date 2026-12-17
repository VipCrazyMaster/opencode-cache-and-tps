import type { PanelApi, PanelSignals } from "./panel/panel-api";
/**
 * 幂等：auto 关闭、无会话或 provider 不可知时直接返回。
 * 直接追踪 messages 取最后一条 assistant 消息的 providerID——不依赖
 * session.model 的响应式更新（模型切换时该链路可能不触发重算）；
 * 无 assistant 消息时回退 session.model.providerID。
 */
export declare function syncAutoBalance(api: PanelApi, signals: PanelSignals, sessionId: string): void;
