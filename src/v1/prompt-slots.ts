import type { JSX } from "@opentui/solid"
import type { TuiHostSlotMap, TuiSlotPlugin } from "@opencode-ai/plugin/tui"
import type { PanelSignals } from "../panel/panel-api"
import type { V1Display } from "./display"

export function createV1PromptSlots(
  signals: Pick<PanelSignals, "sectionBottom">,
  display: Pick<V1Display, "ready" | "realtime">,
  render: {
    prompt: (input: TuiHostSlotMap["session_prompt"]) => JSX.Element
    right: (input: TuiHostSlotMap["session_prompt_right"]) => JSX.Element
  },
): TuiSlotPlugin {
  return {
    order: 55,
    slots: {
      session_prompt(_ctx, input) {
        // 直接返回 null 才能退出替换；只隐藏 Prompt 内容仍会接管输入框。
        if (!display.ready() || !signals.sectionBottom()) return null
        return render.prompt(input)
      },
      session_prompt_right(_ctx, input) {
        if (!display.ready() || !display.realtime()) return null
        return render.right(input)
      },
    },
  }
}
