/** @jsxImportSource @opentui/solid */

import type { JSX } from "@opentui/solid"
import type {
  TuiPlugin,
  TuiPluginApi,
  TuiSlotContext,
  TuiSlotPlugin,
  TuiPluginModule,
  TuiDialogStack,
  SequenceBindingLike,
} from "@opencode-ai/plugin/tui"
import type { Message, AssistantMessage } from "@opencode-ai/sdk"
import { createMemo, createSignal, createEffect, onCleanup, Show, For, untrack } from "solid-js"
import {
  balanceProviders,
  getBalanceProvider,
  maskKey,
  type BalanceProvider,
} from "./balance-providers"
import { syncAutoBalance } from "./balance"
import { collectUsageBySession } from "./stats"
import {
  applyBarItem,
  applyStyle,
  applyCurrency,
  applyLang,
  applyPerfFilter,
  applyRate,
  barItemChoices,
  notifySetting,
  currencyChoices,
  langChoices,
  styleChoices,
} from "./commands-shared"
import { createT } from "./i18n"
import { num } from "./tokens"
import { computeLivePerf, lastPerfValues, currentModelKey } from "./perf"
import { FALLBACK, MAX_SAT, desaturateTo, fmtCost, visualWidth, truncateVisual } from "./ui"
import { fmtCompact, formatBalanceText } from "./currency"
import {
  liveStatSegs,
  liveEnabled,
  anyLiveSegment,
  pushPerfSegs,
  createBusyTick,
  createPerfRefreshTick,
  type StatSeg,
} from "./live"
import { KV_PREFIX, type PanelSignals } from "./panel/panel-api"
import { TokenCachePanel } from "./panel/TokenCachePanel"

import { createPanelSignals } from "./panel/signals"
import { createBalanceController, BALANCE_POLL_MS } from "./balance-controller"
import { persistPreference } from "./preferences"
import { createV1Display } from "./v1/display"
import { createV1PromptSlots } from "./v1/prompt-slots"
import { childSessionChoices } from "./child-sessions"

// OpenCode TUI 进程在运行时提供的 Bun / Node 全局变量。
declare const process:
  | {
      env: Record<string, string | undefined>
      getBuiltinModule?: (id: string) => unknown
    }
  | undefined

// ── 语言 ──────────────────────────────────────────────────────
// 初始化：CACHE_TUI_LANG 覆盖 → 系统 locale；/cache-lang 偏好在 KV 就绪后覆盖。

/** 从 OpenCode 已认证 provider 读 API key 兜底（先精确后前缀匹配；OpenAI 优先 OAuth）；无则空串。 */
function readOpenAIOAuthToken(api: TuiPluginApi): string {
  try {
    // OpenAI OAuth 凭据与 provider.key 分开保存。
    const loader = typeof process !== "undefined" ? process?.getBuiltinModule : undefined
    const fs = loader?.("node:fs") as
      { readFileSync(path: string, encoding: "utf8"): string } | undefined
    if (!fs) return ""
    const stateDir = api.state.path.state.replace(/[\\/]+$/, "")
    const home =
      typeof process !== "undefined" ? process?.env.HOME || process?.env.USERPROFILE || "" : ""
    const dataHome = typeof process !== "undefined" ? process?.env.XDG_DATA_HOME : undefined
    const paths = [
      stateDir ? `${stateDir}/auth.json` : "",
      dataHome ? `${dataHome}/opencode/auth.json` : "",
      home ? `${home}/.local/share/opencode/auth.json` : "",
    ]
    for (const path of paths) {
      if (!path) continue
      try {
        const auth = JSON.parse(fs.readFileSync(path, "utf8")) as Record<string, unknown>
        const openai = auth.openai
        if (openai && typeof openai === "object") {
          const record = openai as Record<string, unknown>
          if (record.type === "oauth" && typeof record.access === "string") return record.access
        }
      } catch {
        /* 尝试下一个已知凭据路径 */
      }
    }
    return ""
  } catch {
    return ""
  }
}

function findOpencodeKey(api: TuiPluginApi, provider: BalanceProvider): string {
  try {
    const provs = api.state.provider as unknown as Array<{
      id: string
      key?: string
      options?: { apiKey?: string }
    }>
    const id = provider.id.toLowerCase()
    const hit =
      provs.find((p) => p.id.toLowerCase() === id) ??
      provs.find((p) => p.id.toLowerCase().startsWith(id))
    const isOpenAI = id === "openai"
    // OAuth token 优先于 provider.key，避免把配置占位值当成 access token
    if (isOpenAI) {
      const oauth = readOpenAIOAuthToken(api)
      if (oauth) return oauth
    }
    if (!hit) return ""
    const k = typeof hit.key === "string" ? hit.key : ""
    if (k) return k
    return typeof hit.options?.apiKey === "string" ? hit.options.apiKey : ""
  } catch {
    return ""
  }
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

/** 当前会话 ID（route 为 session 时）；非会话视图返回空串。自动切换余额 provider 用。 */
function currentSessionIdV1(api: TuiPluginApi): string {
  try {
    const rt = api.route.current
    if (rt?.name === "session" && rt.params) return String(rt.params.sessionID ?? "")
  } catch {
    /* 忽略可选数据的读取失败 */
  }
  return ""
}

/** 路径截断的固定布局开销（列数；marginLeft=1 + space-between 余量）。 */
const PATH_CHROME = 2
/** 路径可用宽度低于此列数时整体隐藏（极窄下让位给统计与 commands）。 */
const HIDE_PATH_BELOW = 14

/** 从宿主 keymap 读取命令快捷键显示文本（与宿主 Prompt 同源），取不到回退默认值。 */
function keyShortcut(api: TuiPluginApi, command: string, fallback: string): string {
  try {
    const binds = api.tuiConfig.keybinds.get(command)
    const seq = binds?.map((b) => ({ key: b.key }))
    const s = api.keys.formatBindings(seq as unknown as SequenceBindingLike[])
    return s || fallback
  } catch {
    return fallback
  }
}

/** 替换 hint 左侧，保留宿主右侧的用量和快捷键。 */
function BottomStatusBar(props: {
  api: TuiPluginApi
  signals: PanelSignals
  sessionId: string
}): JSX.Element {
  const t = createT(() => props.signals.langCode())

  const sid = props.sessionId

  const perfVersion = createPerfRefreshTick(props.api)

  const stats = createMemo(() => (sid ? collectUsageBySession(props.api, sid) : null))

  // 单独缓存模型键，避免每次 part 事件都回溯消息。
  const modelKey = createMemo(() => {
    if (!sid || !props.signals.perfModelFilter()) return null
    return currentModelKey(props.api, sid)
  })

  const perfValues = createMemo(() => {
    if (!sid) return { sample: null, tps: null }
    void perfVersion()
    return lastPerfValues(props.api, sid, modelKey())
  })

  const tokTotal = createMemo(() => {
    const s = stats()
    if (!s) return null
    const total = s.input + s.read + s.write
    return total > 0 ? total : null
  })

  const balanceText = createMemo(() => {
    const st = props.signals.balanceState()
    if (st.status === "ok" && st.data)
      return formatBalanceText(
        st.data,
        props.signals.balanceCurrency(),
        props.signals.exchangeRate(),
      )
    if (st.status === "loading") return "…"
    if (st.status === "error") return "\u26a0"
    return "-"
  })

  const pal = createMemo(() => {
    const th = props.api.theme.current as Record<string, unknown>
    const sat = (k: string, fb: string) => desaturateTo(th[k], MAX_SAT, fb)
    return {
      text: sat("text", FALLBACK.text),
      muted: sat("textMuted", FALLBACK.muted),
      success: sat("success", FALLBACK.success),
      warning: sat("warning", FALLBACK.warning),
      error: sat("error", FALLBACK.error),
    }
  })

  const hitColor = createMemo(() => {
    const r = stats()?.hitRate ?? -1
    if (r >= 85) return pal().success
    if (r >= 70) return pal().warning
    return pal().error
  })

  // 小于显示精度的趋势不显示。
  const trend = createMemo(() => {
    const s = stats()
    if (!s || s.prevHitRate < 0 || s.hitRate < 0) return null
    const d = s.hitRate - s.prevHitRate
    return Math.abs(d) < 0.05 ? null : d
  })

  const directory = createMemo(() => {
    try {
      return props.api.state.path.directory
    } catch {
      return ""
    }
  })

  // hint 行没有宽度约束，随终端 resize 重新计算路径截断。
  const [termW, setTermW] = createSignal(props.api.renderer.terminalWidth)
  createEffect(() => {
    const onResize = () => setTermW(props.api.renderer.terminalWidth)
    props.api.renderer.on("resize", onResize)
    onCleanup(() => props.api.renderer.off("resize", onResize))
  })

  const statsSegs = createMemo<StatSeg[]>(() => {
    const s = stats()
    const plain = props.signals.style() === "min"
    const segs: StatSeg[] = []
    const sep = () => {
      if (segs.length) segs.push({ text: " · ", color: pal().muted })
    }
    if (props.signals.barShowHit() && s && s.hitRate >= 0) {
      const hr = (Math.floor(s.hitRate * 10) / 10).toFixed(1) + "%"
      if (!plain) segs.push({ text: t("barHit") + " ", color: pal().muted })
      segs.push({ text: hr, color: hitColor() })
      const tr = trend()
      if (tr !== null) {
        segs.push({
          text: " " + (tr > 0 ? "↑" : "↓") + Math.abs(tr).toFixed(1) + "%",
          color: tr > 0 ? pal().success : pal().error,
        })
      }
    }
    if (props.signals.barShowTokens()) {
      const total = tokTotal()
      if (total !== null) {
        sep()
        if (!plain) segs.push({ text: t("barTok") + " ", color: pal().muted })
        segs.push({ text: fmtCompact(total), color: pal().text })
      }
    }
    // 忙碌时宿主会隐藏 hint，精确值与右侧实时值不会同时出现。
    const { sample, tps } = perfValues()
    pushPerfSegs(segs, sep, {
      style: props.signals.style(),
      t,
      sample,
      tps,
      muted: pal().muted,
      text: pal().text,
      ttft: props.signals.barShowTtft(),
      speed: props.signals.barShowSpeed(),
      lat: props.signals.barShowLat(),
    })
    if (props.signals.barShowBalance() && !props.signals.balanceUnsupported()) {
      sep()
      if (!plain) segs.push({ text: t("barBal") + " ", color: pal().muted })
      segs.push({ text: balanceText(), color: pal().text })
    }
    // 与宿主同行的用量文字分隔。
    if (segs.length) segs.push({ text: " · ", color: pal().muted })
    return segs
  })
  const statsW = createMemo(() =>
    statsSegs().reduce((width, seg) => width + visualWidth(seg.text), 0),
  )

  // 复刻宿主用量格式以估算宽度；宿主格式变化时需同步。
  const sessionCost = createMemo(() => {
    try {
      return num(props.api.state.session.get(sid)?.cost)
    } catch {
      return 0
    }
  })
  const usageText = createMemo(() => {
    if (!sid) return ""
    const msgs = props.api.state.session.messages(sid) as Message[]
    let last: AssistantMessage | undefined
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m.role !== "assistant") continue
      const tk = (m as AssistantMessage).tokens
      if (tk && num(tk.output) > 0) {
        last = m as AssistantMessage
        break
      }
    }
    if (!last) return ""
    const tk = last.tokens
    if (!tk) return ""
    const tokens =
      num(tk.input) +
      num(tk.output) +
      num(tk.reasoning) +
      num(tk.cache?.read) +
      num(tk.cache?.write)
    if (tokens <= 0) return ""
    let pct = ""
    try {
      const p = props.api.state.provider.find((x) => x.id === last.providerID)
      const limit = p?.models?.[last.modelID]?.limit?.context
      if (typeof limit === "number" && limit > 0) pct = ` (${Math.round((tokens / limit) * 100)}%)`
    } catch {}
    const context = fmtCompact(tokens) + pct
    const cost = sessionCost()
    return cost > 0 ? context + " · " + fmtCost(cost) : context
  })

  const rightText = createMemo(() => {
    const cmds = keyShortcut(props.api, "command.palette.show", "ctrl+p") + " commands"
    const u = usageText()
    if (u) return u + " " + cmds
    return keyShortcut(props.api, "agent.cycle", "") + " agents " + cmds
  })
  const rightW = createMemo(() => visualWidth(rightText()))

  // 与宿主布局一致：扣除侧栏 42 列与边距 4 列。
  const inputW = createMemo(() => termW() - (props.signals.sidebarVisible() ? 42 : 0) - 4)

  const dirDisplay = createMemo(() => {
    const avail = inputW() - statsW() - rightW() - PATH_CHROME
    if (avail < HIDE_PATH_BELOW) return ""
    return truncateVisual(directory(), avail)
  })
  return (
    <box
      marginLeft={1}
      flexGrow={1}
      flexShrink={0}
      flexDirection="row"
      justifyContent="space-between"
    >
      <text fg={pal().muted}>{dirDisplay()}</text>
      <box flexDirection="row">
        <text>
          <For each={statsSegs()}>{(sg) => <span style={{ fg: sg.color }}>{sg.text}</span>}</For>
        </text>
      </box>
    </box>
  )
}

/** 右侧插槽只追加实时内容，与其他插件共存。 */
function PromptRightStatus(props: {
  api: TuiPluginApi
  signals: PanelSignals
  sessionId: string
}): JSX.Element {
  const sid = props.sessionId
  const t = createT(() => props.signals.langCode())

  const pal = createMemo(() => {
    const th = props.api.theme.current as Record<string, unknown>
    return {
      muted: desaturateTo(th.textMuted, MAX_SAT, FALLBACK.muted),
      text: desaturateTo(th.text, MAX_SAT, FALLBACK.text),
    }
  })

  // 总开关由插槽控制；所有内容段关闭时也停止心跳。
  const anyLiveOn = createMemo(() => anyLiveSegment(props.signals))
  const liveTick = createBusyTick(props.api, () => sid, anyLiveOn)
  const live = createMemo(() => {
    if (!anyLiveOn()) return null
    liveTick()
    return computeLivePerf(props.api, sid)
  })
  const segs = createMemo(() => {
    const lv = live()
    if (!lv) return []
    return liveStatSegs(
      lv,
      t,
      pal().muted,
      pal().text,
      props.signals.style(),
      liveEnabled(props.signals),
    )
  })

  return (
    <Show when={segs().length > 0}>
      <text wrapMode="none">
        <For each={segs()}>{(sg) => <span style={{ fg: sg.color }}>{sg.text}</span>}</For>
      </text>
    </Show>
  )
}

function createSidebarSlot(api: TuiPluginApi, signals: PanelSignals): TuiSlotPlugin {
  return {
    order: 55,
    slots: {
      sidebar_content(ctx: TuiSlotContext, input: { session_id: string }): JSX.Element {
        return (
          <Show when={signals.sectionSidebar()}>
            <TokenCachePanel
              theme={ctx.theme.current}
              api={api}
              sessionId={input.session_id}
              signals={signals}
            />
          </Show>
        )
      },
    },
  }
}

const tui: TuiPlugin = async (api: TuiPluginApi) => {
  const signals = createPanelSignals()
  const display = createV1Display(api, signals)
  const { balanceProviderId, balanceUnsupported, balanceRefresh, langCode, setBalanceRefresh } =
    signals

  api.slots.register(createSidebarSlot(api, signals))

  api.slots.register(
    createV1PromptSlots(signals, display, {
      prompt: (input) => (
        <api.ui.Prompt
          sessionID={input.session_id}
          visible={input.visible}
          disabled={input.disabled}
          onSubmit={input.on_submit}
          ref={input.ref}
          hint={<BottomStatusBar api={api} signals={signals} sessionId={input.session_id} />}
          right={<api.ui.Slot name="session_prompt_right" session_id={input.session_id} />}
        />
      ),
      right: (input) => (
        <PromptRightStatus api={api} signals={signals} sessionId={input.session_id} />
      ),
    }),
  )

  // KV 就绪后恢复设置，再由插槽决定是否替换输入框。
  const restorePrefs = () => {
    try {
      display.restore()
    } catch {}
  }
  if (api.kv.ready) {
    restorePrefs()
  } else {
    const prefTimer = setInterval(() => {
      if (api.kv.ready) {
        clearInterval(prefTimer)
        restorePrefs()
      }
    }, 10)
    api.lifecycle.onDispose(() => clearInterval(prefTimer))
  }

  const balance = createBalanceController(api, signals, (provider) =>
    findOpencodeKey(api, provider),
  )
  createEffect(() => {
    balanceRefresh()
    balanceProviderId()
    balanceUnsupported()
    if (!api.kv.ready) return
    untrack(() => {
      void balance.poll(true)
    })
  })
  const balanceTimer = setInterval(() => {
    void balance.poll()
  }, BALANCE_POLL_MS)
  api.lifecycle.onDispose(() => {
    clearInterval(balanceTimer)
    balance.dispose()
  })

  let lastMainSid = currentSessionIdV1(api)
  createEffect(() => {
    const sid = currentSessionIdV1(api)
    if (sid === lastMainSid) return
    lastMainSid = sid
    signals.setOverrideSessionId(undefined)
    persistPreference(api, KV_PREFIX + ".session", "")
  })

  // 自动切换余额 provider（实现见 src/balance.ts）：跟随当前会话模型；手动切换即关闭 auto
  createEffect(() => {
    syncAutoBalance(api, signals, signals.overrideSessionId() ?? currentSessionIdV1(api))
  })

  /** 菜单中 provider 选项标题：标注 key 来源（手动配置 / OpenCode 自动复用 / 未配置）。 */
  const providerOptionTitle = (p: BalanceProvider, current?: string) => {
    const t = createT(() => langCode())
    const hasManual = !!api.kv.get<string>(`${KV_PREFIX}.balance.${p.id}.key`, "")
    const hasAuto = !hasManual && !!findOpencodeKey(api, p)
    const mark = hasManual ? t("keyUser") : hasAuto ? t("keyOpenCode") : t("keyNotSet")
    return p.name + mark + (current && p.id === current ? " *" : "")
  }

  /** 弹出指定 provider 的 API Key 输入框（脱敏预填；空清除 / 含 * 保留原 key / 新 key 实时刷新）。 */
  const promptBalanceKey = (dialog: TuiDialogStack | undefined, provider: BalanceProvider) => {
    const t = createT(() => langCode())
    const current = api.kv.get<string>(`${KV_PREFIX}.balance.${provider.id}.key`, "")
    const masked = maskKey(current)
    dialog?.replace(() => (
      <api.ui.DialogPrompt
        title={provider.name}
        description={() => <text>{t("balKeyPrompt", { p: provider.name })}</text>}
        placeholder={provider.keyPlaceholder ?? "sk-..."}
        value={masked}
        onConfirm={(val) => {
          const input = val.trim()
          let key: string
          if (input === "") {
            key = ""
          } else if (input.includes("*")) {
            key = current
          } else {
            key = input
          }
          api.kv.set(`${KV_PREFIX}.balance.${provider.id}.key`, key)
          setBalanceRefresh(balanceRefresh() + 1)
          if (key) {
            api.ui.toast({ message: t("keySaved") })
          } else {
            api.ui.toast({ message: t("keyCleared") })
          }
          dialog?.clear()
        }}
        onCancel={() => dialog?.clear()}
      />
    ))
  }

  api.command?.register(() => [
    {
      title: "Cache: Set Currency",
      value: "cache.currency",
      description: "Change the currency unit for cost display",
      slash: { name: "cache-currency" },
      onSelect: (dialog) => {
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title="Select Currency"
            options={currencyChoices()}
            onSelect={(opt) => {
              void notifySetting(
                applyCurrency(api, signals, opt.value),
                (message) => api.ui.toast(message),
                signals,
              )
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Set Exchange Rate",
      value: "cache.rate",
      description: "Set the exchange rate multiplier for the selected currency",
      slash: { name: "cache-rate" },
      onSelect: (dialog) => {
        dialog?.replace(() => (
          <api.ui.DialogPrompt
            title="Exchange Rate"
            description={() => (
              <text>Enter the exchange rate from USD to your currency (e.g. 7.2 for CNY)</text>
            )}
            placeholder="1.0"
            value={String(signals.exchangeRate())}
            onConfirm={(val) => {
              const msg = applyRate(api, signals, val)
              void notifySetting(msg, (message) => api.ui.toast(message), signals)
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Toggle Perf Model Filter",
      value: "cache.perffilter",
      description: "Filter performance stats (TTFT/TPS/latency) to the current session model",
      slash: { name: "cache-perf-filter" },
      onSelect: () => {
        void notifySetting(
          applyPerfFilter(api, signals),
          (message) => api.ui.toast(message),
          signals,
        )
      },
    },
    {
      title: "Cache: Set Display Style",
      value: "cache.style",
      description: "Set the display style for all info segments (default / dsh / minimal)",
      slash: { name: "cache-style" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        const cur = signals.style()
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("styleTitle")}
            options={styleChoices(signals, cur)}
            onSelect={(opt) => {
              void notifySetting(
                applyStyle(api, signals, opt.value),
                (message) => api.ui.toast(message),
                signals,
              )
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Toggle Status Bar Items",
      value: "cache.bar",
      description:
        "Show or hide info segments (hit / tokens / balance / ttft / speed / latency / tool; live while streaming, exact when idle)",
      slash: { name: "cache-bar" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("barItemsTitle")}
            options={barItemChoices(signals)}
            onSelect={(opt) => {
              void notifySetting(
                applyBarItem(api, signals, opt.value),
                (message) => api.ui.toast(message),
                signals,
              )
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Toggle Section",
      value: "cache.section",
      description: "Show or hide plugin sections and real-time info",
      slash: { name: "cache-section" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("secToggle")}
            options={display.sectionChoices()}
            onSelect={(opt) => {
              void notifySetting(
                display.applySection(opt.value),
                (message) => api.ui.toast(message),
                signals,
              )
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Show Config",
      value: "cache.config",
      description: "Display the current plugin configuration",
      slash: { name: "cache-config" },
      onSelect: (dialog) => {
        api.ui.toast(display.configToast())
        dialog?.clear()
      },
    },
    {
      title: "Cache: Switch Language",
      value: "cache.lang",
      description: "Switch display language (Chinese / English / 日本語 / 한국어)",
      slash: { name: "cache-lang" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        const cur = langCode()
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("langTitle")}
            options={langChoices(cur)}
            onSelect={(opt) => {
              void notifySetting(
                applyLang(api, signals, opt.value),
                (message) => api.ui.toast(message),
                signals,
              )
              dialog?.clear()
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Switch Balance Provider",
      value: "cache.balance",
      description:
        "切换余额提供商 / 自动切换当前会话提供商 | Switch balance provider / auto-switch session provider",
      slash: { name: "cache-balance" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        const current = signals.balanceProviderId()
        const auto = signals.autoBalance()
        const autoLabel = `${t("autoSwitchOpt")} [${auto ? "ON" : "OFF"}]`
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("balProvTitle")}
            options={[
              {
                title: autoLabel,
                value: "__auto__",
              },
              ...balanceProviders.map((p) => ({
                title: providerOptionTitle(p, current),
                value: p.id,
              })),
            ]}
            onSelect={(opt) => {
              if (opt.value === "__auto__") {
                const next = !auto
                api.kv.set(`${KV_PREFIX}.balance.auto`, next)
                signals.setAutoBalance(next)
                api.ui.toast({ message: next ? t("autoSwitchOn") : t("autoSwitchOff") })
                dialog?.clear()
              } else {
                const provider = getBalanceProvider(opt.value)
                // 手动切换会关闭自动切换
                api.kv.set(`${KV_PREFIX}.balance.provider`, provider.id)
                api.kv.set(`${KV_PREFIX}.balance.auto`, false)
                signals.setBalanceProviderId(provider.id)
                signals.setAutoBalance(false)
                signals.setBalanceUnsupported(false)
                // 切换后立即刷新显示，避免残留上一 provider 余额
                signals.setBalanceRefresh(signals.balanceRefresh() + 1)
                const hasKey = !!api.kv.get<string>(`${KV_PREFIX}.balance.${provider.id}.key`, "")
                if (!hasKey) {
                  // 未配置 key → 进入设置流程（对话框保持打开）
                  promptBalanceKey(dialog, provider)
                } else {
                  api.ui.toast({ message: t("providerManual", { p: provider.name }) })
                  dialog?.clear()
                }
              }
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Set Balance API Key",
      value: "cache.balance.key",
      description: "Select a provider and set its API key for balance display",
      slash: { name: "cache-balance-key" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        // 步骤 1：选择 provider
        dialog?.replace(() => (
          <api.ui.DialogSelect
            title={t("balSelectTitle")}
            options={balanceProviders.map((p) => ({
              title: providerOptionTitle(p),
              value: p.id,
            }))}
            onSelect={(opt) => {
              const provider = getBalanceProvider(opt.value)
              // 手动指定 provider 会关闭自动切换
              api.kv.set(`${KV_PREFIX}.balance.provider`, provider.id)
              api.kv.set(`${KV_PREFIX}.balance.auto`, false)
              signals.setBalanceProviderId(provider.id)
              signals.setBalanceUnsupported(false)
              signals.setAutoBalance(false)
              // 切换后立即刷新，防止取消输入残留旧余额
              signals.setBalanceRefresh(signals.balanceRefresh() + 1)
              // 步骤 2：输入 key
              promptBalanceKey(dialog, provider)
            }}
          />
        ))
      },
    },
    {
      title: "Cache: Debug Skills Detection",
      value: "cache.debug-skills",
      description: "Dump all tool parts found in the current session for skill detection debugging",
      slash: { name: "cache-debug-skills" },
      onSelect: () => {
        const t = createT(() => langCode())
        const rt = api.route.current
        if (rt.name !== "session" || !rt.params) {
          api.ui.toast({ message: t("runInSession"), variant: "warning" })
          return
        }
        const sid = String(rt.params.sessionID)
        const msgs = api.state.session.messages(sid)
        const byTool: Record<string, number> = {}
        const skillParts: string[] = []
        for (const msg of msgs) {
          if (msg.role !== "assistant") continue
          let parts: readonly any[] = []
          try {
            parts = api.state.part(msg.id)
          } catch {}
          for (const p of parts) {
            if (p.type === "tool") {
              const t = String(p.tool ?? "?")
              byTool[t] = (byTool[t] ?? 0) + 1
              if (t === "skill") {
                const meta = p.state?.metadata
                const rootMeta = p.metadata
                skillParts.push(
                  `state.metadata=${JSON.stringify(meta)} | root.metadata=${JSON.stringify(rootMeta)} | state.title="${p.state?.title}" | state.output[:80]="${String(p.state?.output ?? "").slice(0, 80)}"`,
                )
              }
            }
          }
        }
        const summary = Object.entries(byTool)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | ")
        const extra =
          skillParts.length > 0
            ? "\n\nSkill parts:\n" + skillParts.join("\n")
            : "\n\n⚠ No skill tool parts found — AI may be reading SKILL.md instead. Try: 'Use the skill tool to load karpathy-guidelines'"
        api.ui.toast({
          title: `Tool Summary (${Object.keys(byTool).length} types)`,
          message: summary + extra,
          duration: 15000,
        })
      },
    },
    {
      title: "Cache: Sub-Agent Stats",
      value: "cache.session",
      description: "View token cache statistics for a sub-agent by session ID",
      slash: { name: "cache-session" },
      onSelect: (dialog) => {
        // ── 扫描当前主 session 的子代理 session ID 列表 ──
        const rt = api.route.current
        const parentSid = rt.name === "session" && rt.params ? String(rt.params.sessionID) : ""
        const unique = childSessionChoices(api, parentSid)

        if (unique.length > 0) {
          // ── 有子代理 → DialogSelect 列表选择 ──
          const t = createT(() => langCode())
          const currentSid =
            signals.overrideSessionId() ?? api.kv.get<string>(`${KV_PREFIX}.session`, "")
          const options = unique.map((c, i) => ({
            title: `${i + 1}. ${c.title}`,
            value: c.value,
            description: c.description,
          }))
          // 首尾各放一个"回到主会话"，长列表时顶部底部均可直达
          const backValue = "__main__"
          const backTitle = `─ ${t("backToMainTitle")}`
          options.unshift({ title: backTitle, value: backValue, description: "" })
          options.push({ title: backTitle, value: backValue, description: "" })
          const currentIdx = currentSid ? options.findIndex((o) => o.value === currentSid) : -1
          dialog?.replace(() => (
            <api.ui.DialogSelect
              title={t("subSelectTitle")}
              options={options}
              current={currentIdx >= 0 ? options[currentIdx].value : undefined}
              onSelect={(opt) => {
                if (opt.value === backValue) {
                  signals.setOverrideSessionId(undefined)
                  api.kv.set(`${KV_PREFIX}.session`, "")
                  api.ui.toast({ message: t("backToMain") })
                } else {
                  signals.setOverrideSessionId(opt.value)
                  api.kv.set(`${KV_PREFIX}.session`, opt.value)
                  api.ui.toast({
                    message: t("subAgentSwitched", { s: opt.value.slice(0, 24) + "…" }),
                  })
                }
                dialog?.clear()
              }}
            />
          ))
        } else {
          // ── 无子代理 → DialogPrompt 手动粘贴 ──
          const t = createT(() => langCode())
          dialog?.replace(() => (
            <api.ui.DialogPrompt
              title={signals.overrideSessionId() ? t("subSwitchTitle") : t("subViewTitle")}
              description={() => <text>{t("subNoFound")}</text>}
              placeholder="ses_..."
              value={
                signals.overrideSessionId() ?? api.kv.get<string>(`${KV_PREFIX}.session`, "") ?? ""
              }
              onConfirm={(val) => {
                const sid = val.trim()
                if (sid) {
                  signals.setOverrideSessionId(sid)
                  api.kv.set(`${KV_PREFIX}.session`, sid)
                  api.ui.toast({ message: t("subAgentSwitched", { s: sid.slice(0, 24) + "…" }) })
                }
                dialog?.clear()
              }}
              onCancel={() => dialog?.clear()}
            />
          ))
        }
      },
    },
    {
      title: "Cache: Back to Main",
      value: "cache.session.back",
      description: "Return to main session stats",
      slash: { name: "cache-session-back" },
      onSelect: (dialog) => {
        const t = createT(() => langCode())
        signals.setOverrideSessionId(undefined)
        api.kv.set(`${KV_PREFIX}.session`, "")
        api.ui.toast({ message: t("backToMain") })
        dialog?.clear()
      },
    },
  ])
}

const mod: TuiPluginModule & { id: string } = {
  id: "opencode-cache-and-tps",
  tui,
}

export default mod
