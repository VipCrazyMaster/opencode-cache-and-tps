import type { JSX } from "@opentui/solid";
import type { TuiHostSlotMap, TuiSlotPlugin } from "@opencode-ai/plugin/tui";
import type { PanelSignals } from "../panel/panel-api";
import type { V1Display } from "./display";
export declare function createV1PromptSlots(signals: Pick<PanelSignals, "sectionBottom">, display: Pick<V1Display, "ready" | "realtime">, render: {
    prompt: (input: TuiHostSlotMap["session_prompt"]) => JSX.Element;
    right: (input: TuiHostSlotMap["session_prompt_right"]) => JSX.Element;
}): TuiSlotPlugin;
