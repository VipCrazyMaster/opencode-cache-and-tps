import assert from "node:assert/strict"
import { children, createRoot, onCleanup } from "solid-js"
import { SlotRegistry, type CliRenderer } from "@opentui/core"
import { createSlot, type JSX } from "@opentui/solid"
import type { TuiHostSlotMap, TuiSlotContext } from "@opencode-ai/plugin/tui"
import { configToast, sectionChoices } from "../src/commands-shared"
import { createV1Display, V1_REALTIME_KEY } from "../src/v1/display"
import { createV1PromptSlots } from "../src/v1/prompt-slots"
import { createPreferenceFixture } from "./helpers/preferences"

function fixture(saved: Record<string, unknown> = {}) {
  const shared = createPreferenceFixture(saved)
  return { ...shared, display: createV1Display(shared.api, shared.signals) }
}

// V1 专用选项不进入 V2 的共享菜单和配置摘要。
{
  const { store, signals, display } = fixture()
  assert.equal(display.ready(), false)
  display.restore()
  assert.equal(display.ready(), true)
  assert.equal(display.realtime(), true, "existing users keep real-time info enabled")
  const choices = display.sectionChoices()
  const bottom = choices.findIndex((choice) => choice.value === "bottom")
  assert.equal(choices[bottom + 1].value, "v1_realtime")
  assert.match(choices[bottom + 1].title, /Real-time Info\s+\[ON\]/)
  assert.equal(
    sectionChoices(signals).some((choice) => choice.value === "v1_realtime"),
    false,
  )
  assert.doesNotMatch(configToast(signals).message, /Real-time/)

  const message = await display.applySection("v1_realtime")
  assert.ok(message)
  assert.equal(display.realtime(), false)
  assert.equal(store.get(V1_REALTIME_KEY), false)
  assert.match(message.message, /Real-time Info.*hidden/)
  assert.match(display.configToast().message, /Real-time Info: OFF/)
  assert.equal(signals.sectionBottom(), true)
  assert.equal(signals.barShowSpeed(), true)
  assert.equal(signals.barShowTool(), true)

  await display.applySection("bottom")
  assert.equal(signals.sectionBottom(), false)
  assert.equal(store.get("cache_panel.section.bottom"), false)
  assert.equal(display.realtime(), false)
  await display.applySection("bottom")
  assert.equal(display.realtime(), false, "toggling the bottom bar must not reset real-time prefs")

  const restarted = fixture(Object.fromEntries(store))
  restarted.display.restore()
  assert.equal(restarted.display.realtime(), false)
  assert.equal(restarted.signals.sectionBottom(), true)
}

// 使用真实插槽调度；字符串视图不访问原生 renderer/context。
for (const otherPlugin of [false, true]) {
  for (const savedBottom of [false, true]) {
    const { signals, display } = fixture({ "cache_panel.section.bottom": savedBottom })
    let promptMounts = 0
    let promptDisposals = 0
    let rightDisposals = 0
    let promptInput: TuiHostSlotMap["session_prompt"] | undefined
    let rightInput: TuiHostSlotMap["session_prompt_right"] | undefined
    const onSubmit = () => {}
    const ref = () => {}
    const app = createRoot((dispose) => {
      const registry = new SlotRegistry<JSX.Element, TuiHostSlotMap, TuiSlotContext>(
        {} as CliRenderer,
        {} as TuiSlotContext,
      )
      const plugin = createV1PromptSlots(signals, display, {
        prompt: (input) => {
          promptMounts += 1
          promptInput = input
          onCleanup(() => promptDisposals++)
          return "CACHE_INPUT"
        },
        right: (input) => {
          rightInput = input
          onCleanup(() => rightDisposals++)
          return "CACHE_LIVE"
        },
      })
      registry.register({ ...plugin, id: "cache" })
      if (otherPlugin)
        registry.register({
          id: "other",
          order: 10,
          slots: {
            session_prompt: () => "OTHER_INPUT",
            session_prompt_right: () => "OTHER_RIGHT",
          },
        })
      const Slot = createSlot(registry)
      const prompt = children(() =>
        Slot({
          name: "session_prompt",
          mode: "replace",
          children: "HOST_INPUT",
          session_id: "session-1",
          visible: true,
          disabled: false,
          on_submit: onSubmit,
          ref,
        }),
      )
      const right = children(() => Slot({ name: "session_prompt_right", session_id: "session-1" }))
      const visible = (value: ReturnType<typeof children>) =>
        value.toArray().filter((node) => node != null && node !== false)
      return { dispose, prompt: () => visible(prompt), right: () => visible(right), registry }
    })
    try {
      const native = otherPlugin ? ["OTHER_INPUT"] : ["HOST_INPUT"]
      assert.deepEqual(app.prompt(), native, "never create a replacement before prefs are ready")
      assert.equal(promptMounts, 0)
      display.restore()
      assert.equal(promptMounts, savedBottom ? 1 : 0)

      for (const [bottom, realtime] of [
        [false, false],
        [false, true],
        [true, true],
        [true, false],
        [false, false],
      ]) {
        if (signals.sectionBottom() !== bottom) await display.applySection("bottom")
        const mountsBeforeLiveToggle: number = promptMounts
        if (display.realtime() !== realtime) await display.applySection("v1_realtime")
        assert.equal(
          promptMounts,
          mountsBeforeLiveToggle,
          "live toggles must not remount the input",
        )
        assert.deepEqual(
          app.prompt(),
          bottom ? [...(otherPlugin ? ["OTHER_INPUT"] : []), "CACHE_INPUT"] : native,
        )
        assert.deepEqual(app.right(), [
          ...(otherPlugin ? ["OTHER_RIGHT"] : []),
          ...(realtime ? ["CACHE_LIVE"] : []),
        ])
        assert.equal(promptMounts - promptDisposals, bottom ? 1 : 0)
      }
      assert.equal(promptInput?.session_id, "session-1")
      assert.equal(promptInput?.visible, true)
      assert.equal(promptInput?.disabled, false)
      assert.equal(promptInput?.on_submit, onSubmit)
      assert.equal(promptInput?.ref, ref)
      assert.equal(rightInput?.session_id, "session-1")
      assert.ok(rightDisposals > 0, "turning live info off disposes its effects/timers")
      assert.deepEqual(app.registry.getPluginErrors(), [])
    } finally {
      app.dispose()
    }
    assert.equal(promptMounts, promptDisposals)
  }
}

console.log("V1 显示设置与动态输入框插槽测试通过")
