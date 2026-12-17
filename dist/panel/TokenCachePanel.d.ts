/** @jsxImportSource @opentui/solid */
import type { JSX } from "@opentui/solid";
import type { TuiThemeCurrent } from "@opencode-ai/plugin/tui";
import { type PanelApi, type PanelSignals } from "./panel-api";
export declare function TokenCachePanel(props: {
    theme: TuiThemeCurrent;
    api: PanelApi;
    sessionId: string;
    signals: PanelSignals;
}): JSX.Element;
