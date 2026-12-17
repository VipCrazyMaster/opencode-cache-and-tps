// V1/V2 共用的菜单、偏好与提示；对话框控制流留在各版本入口。
import type { PanelSignals, DisplayStyle, TpsMode } from "./panel/panel-api"
import { KV_PREFIX } from "./panel/panel-api"
import {
  BAR_ITEMS,
  STYLES,
  TPS_MODES,
  readBarItem,
  readDisplayStyle,
  readTpsMode,
  type BarItemId,
} from "./live"
import { CURRENCIES, DEFAULT_RATES } from "./currency"
import { balanceProviders } from "./balance-providers"
import { LANG_META, createT, type Translation, type LangCode, detectLang } from "./i18n"
import { visualPadEnd } from "./ui"
import { togglePreference, type BooleanPreference, type PreferenceApi } from "./preferences"

/** 下拉项（与两壳 DialogSelect / dialog.select 的选项形状兼容）。 */
export interface Choice<V> {
  title: string
  value: V
}
/** 待宿主显示的 toast（壳层负责 api.ui.toast / context.ui.toast.show）。 */
export interface ToastMsg {
  message: string
  title?: string
  duration?: number
}

const tr = (signals: PanelSignals) => createT(() => signals.langCode())

export const toggleTitle = (label: string, on: boolean): string =>
  `${visualPadEnd(label, 15)}[${on ? "ON" : "OFF"}]`

/** 单选菜单：标签定宽，标记当前项。 */
export function radioChoices<T extends string>(
  items: readonly { id: T; label: string }[],
  current: string,
  width: number,
): Choice<T>[] {
  return items.map((it) => ({
    title: `${visualPadEnd(it.label, width)}${current === it.id ? "✓" : ""}`,
    value: it.id,
  }))
}

// ── 币种 ────────────────────────────────────────────────────────────────

export function currencyChoices(): Choice<string>[] {
  return Object.entries(CURRENCIES).map(([code, sym]) => ({
    title: `${code}  (${sym})`,
    value: code,
  }))
}

export async function applyCurrency(
  api: PreferenceApi,
  signals: PanelSignals,
  code: string,
): Promise<ToastMsg> {
  const t = tr(signals)
  const sym = CURRENCIES[code] ?? "$"
  const rate = DEFAULT_RATES[code] ?? 1
  // 同步余额显示币种偏好：CNY/USD 原生直显，其余币种按汇率换算
  signals.setBalanceCurrency(code)
  signals.setCurrencySymbol(sym)
  signals.setExchangeRate(rate)
  await api.kv.set(`${KV_PREFIX}.currency`, sym)
  await api.kv.set(`${KV_PREFIX}.rate`, rate)
  await api.kv.set(`${KV_PREFIX}.balance_currency`, code)
  return { message: t("currencySet", { v: code, s: sym, r: rate }) }
}

// ── 汇率 ───────────────────────────────────────────────────────────

/** 解析并应用汇率；非法（≤0）返回 null（调用方不弹 toast）。 */
export async function applyRate(
  api: PreferenceApi,
  signals: PanelSignals,
  raw: string,
): Promise<ToastMsg | null> {
  const n = Number(raw.trim())
  if (!Number.isFinite(n) || !(n > 0)) return null
  signals.setExchangeRate(n)
  await api.kv.set(`${KV_PREFIX}.rate`, n)
  return { message: tr(signals)("rateSet", { r: n }) }
}

// ── 性能模型过滤 ───────────────────────────────────────────────────────

export async function applyPerfFilter(
  api: PreferenceApi,
  signals: PanelSignals,
): Promise<ToastMsg> {
  const enabled = await togglePreference(api, `${KV_PREFIX}.perf_model_filter`, {
    get: signals.perfModelFilter,
    set: signals.setPerfModelFilter,
  })
  const t = tr(signals)
  return { message: t(enabled ? "perfFilterOn" : "perfFilterOff") }
}

// ── 显示样式 ───────────────────────────────────────────────────────────

/** 显示样式菜单选项（/cache-style；全段两态共用）。 */
export function styleChoices(signals: PanelSignals, current: string): Choice<DisplayStyle>[] {
  const t = tr(signals)
  return radioChoices(
    STYLES.map((s) => ({ id: s.id, label: t(s.labelKey) })),
    current,
    10,
  )
}

export async function applyStyle(
  api: PreferenceApi,
  signals: PanelSignals,
  id: string,
): Promise<ToastMsg> {
  const t = tr(signals)
  const hit = STYLES.find((s) => s.id === id)
  const style: DisplayStyle = hit ? hit.id : "default"
  signals.setStyle(style)
  await api.kv.set(`${KV_PREFIX}.style`, style)
  return { message: t("styleSet", { s: t(hit ? hit.labelKey : "styleDefault") }) }
}

// ── 显示区块 ────────────────────────────────────────────────────────

export function sectionChoices(signals: PanelSignals): Choice<string>[] {
  const t = tr(signals)
  return Object.entries(sectionSettings(signals)).map(([value, setting]) => ({
    title: toggleTitle(t(setting.label), setting.get()),
    value,
  }))
}

export async function applySection(
  api: PreferenceApi,
  signals: PanelSignals,
  id: string,
): Promise<ToastMsg | null> {
  const setting = sectionSettings(signals)[id]
  if (!setting) return null
  const enabled = await togglePreference(api, sectionKey(id), setting)
  const t = tr(signals)
  if (id === "border") {
    return { message: t(enabled ? "borderShown" : "borderHidden") }
  }
  return {
    message: t(enabled ? "sectionShown" : "sectionHidden", {
      s: t(setting.label),
    }),
  }
}

// ── 内容段 ──────────────────────────────────────────────────────────

export function barItemChoices(signals: PanelSignals): Choice<BarItemId>[] {
  const t = tr(signals)
  const settings = barItemSettings(signals)
  return BAR_ITEMS.map((it) => ({
    title: toggleTitle(t(it.labelKey), settings[it.id].get()),
    value: it.id,
  }))
}

export async function applyBarItem(
  api: PreferenceApi,
  signals: PanelSignals,
  id: BarItemId,
): Promise<ToastMsg> {
  const t = tr(signals)
  const enabled = await togglePreference(
    api,
    `${KV_PREFIX}.bar.${id}`,
    barItemSettings(signals)[id],
  )
  const item = BAR_ITEMS.find((i) => i.id === id)
  return {
    message: t(enabled ? "sectionShown" : "sectionHidden", {
      s: t(item ? item.labelKey : "barItemsTitle"),
    }),
  }
}

// ── 速度计算方式 ──────────────────────────────────────────────────────

export function tpsModeChoices(signals: PanelSignals, current: TpsMode): Choice<TpsMode>[] {
  const t = tr(signals)
  return radioChoices(
    TPS_MODES.map((m) => ({ id: m.id, label: t(m.labelKey) })),
    current,
    16,
  )
}

export async function applyTpsMode(
  api: PreferenceApi,
  signals: PanelSignals,
  id: string,
): Promise<ToastMsg> {
  const t = tr(signals)
  const hit = TPS_MODES.find((m) => m.id === id)
  const mode: TpsMode = hit ? hit.id : "output"
  signals.setTpsMode(mode)
  await api.kv.set(`${KV_PREFIX}.tps_mode`, mode)
  return { message: t("tpsModeSet", { s: t(hit ? hit.labelKey : "tpsOutput") }) }
}

// ── 偏好恢复 ──────────────────────────────────────────────────────────

/** 由常驻层恢复偏好，不依赖面板挂载。 */
export function restorePanelPrefs(api: PreferenceApi, signals: PanelSignals): void {
  void migrateLegacyKey(api).catch((error) =>
    console.error("[cache-panel] 无法迁移余额密钥", error),
  )
  const symbol = api.kv.get<string>(KV_PREFIX + ".currency")
  const rate = api.kv.get<number>(KV_PREFIX + ".rate")
  const currency = api.kv.get<string>(KV_PREFIX + ".balance_currency")
  if (typeof symbol === "string") signals.setCurrencySymbol(symbol)
  if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) signals.setExchangeRate(rate)
  if (typeof currency === "string" && (currency === "" || currency in CURRENCIES))
    signals.setBalanceCurrency(currency)
  for (const [id, setting] of Object.entries(sectionSettings(signals)))
    setting.set(api.kv.get<boolean>(sectionKey(id), true) !== false)

  const savedLang = api.kv.get<string>(`${KV_PREFIX}.lang`)
  if (savedLang && LANG_META.some((m) => m.code === savedLang))
    signals.setLangCode(savedLang as LangCode)
  signals.setStyle(readDisplayStyle(api.kv))
  signals.setPerfModelFilter(api.kv.get<boolean>(`${KV_PREFIX}.perf_model_filter`, true) !== false)
  const barItems = barItemSettings(signals)
  for (const it of BAR_ITEMS) barItems[it.id].set(readBarItem(api.kv, it.id))
  signals.setTpsMode(readTpsMode(api.kv))
  const provider = api.kv.get<string>(`${KV_PREFIX}.balance.provider`)
  if (typeof provider === "string" && balanceProviders.some((p) => p.id === provider)) {
    signals.setBalanceProviderId(provider)
    signals.setBalanceUnsupported(false)
  }
  const auto = api.kv.get<boolean>(`${KV_PREFIX}.balance.auto`)
  if (typeof auto === "boolean") signals.setAutoBalance(auto)
  signals.setBalanceRefresh(signals.balanceRefresh() + 1)
}

async function migrateLegacyKey(api: PreferenceApi): Promise<void> {
  const legacy = api.kv.get<string>(`${KV_PREFIX}.ds_key`, "")
  if (!legacy) return
  if (!api.kv.get<string>(`${KV_PREFIX}.balance.deepseek.key`, ""))
    await api.kv.set(`${KV_PREFIX}.balance.deepseek.key`, legacy)
  await api.kv.set(`${KV_PREFIX}.ds_key`, "")
}

// ── 语言 ────────────────────────────────────────────────────────────────

export function langChoices(current: LangCode): Choice<LangCode>[] {
  return radioChoices(
    LANG_META.map((m) => ({ id: m.code, label: m.label })),
    current,
    9,
  )
}

export async function applyLang(
  api: PreferenceApi,
  signals: PanelSignals,
  code: LangCode,
): Promise<ToastMsg> {
  signals.setLangCode(code)
  await api.kv.set(`${KV_PREFIX}.lang`, code)
  return { message: tr(signals)("langSwitched") }
}

// ── 配置摘要 ──────────────────────────────────────────────────────────

export function configToast(signals: PanelSignals): ToastMsg {
  const t = tr(signals)
  const sym = signals.currencySymbol()
  const rate = signals.exchangeRate()
  const settings = sectionSettings(signals)
  const on = (k: string) => (settings[k].get() ? "ON" : "OFF")
  return {
    title: t("panelConfigTitle"),
    message: t("panelConfigMsg", {
      c: sym,
      r: rate,
      d: on("detail"),
      m: on("model"),
      t: on("dist"),
      k: on("skills"),
      p: on("perf"),
      b: on("balance"),
      f: on("bottom"),
      s: on("sidebar"),
    }),
    duration: 8000,
  }
}

interface SectionSetting extends BooleanPreference {
  label: keyof Translation
}

function sectionKey(id: string): string {
  return id === "border" ? `${KV_PREFIX}.border` : `${KV_PREFIX}.section.${id}`
}

function sectionSettings(s: PanelSignals): Record<string, SectionSetting> {
  return {
    sidebar: { label: "secSidebar", get: s.sectionSidebar, set: s.setSectionSidebar },
    detail: { label: "secDetail", get: s.sectionDetail, set: s.setSectionDetail },
    model: { label: "secModel", get: s.sectionModel, set: s.setSectionModel },
    dist: { label: "distTitle", get: s.sectionDist, set: s.setSectionDist },
    skills: { label: "secSkills", get: s.sectionSkills, set: s.setSectionSkills },
    perf: { label: "secPerf", get: s.sectionPerf, set: s.setSectionPerf },
    balance: { label: "secBalance", get: s.sectionBalance, set: s.setSectionBalance },
    bottom: { label: "secBottom", get: s.sectionBottom, set: s.setSectionBottom },
    border: { label: "secBorder", get: s.borderVisible, set: s.setBorderVisible },
  }
}

function barItemSettings(s: PanelSignals): Record<BarItemId, BooleanPreference> {
  return {
    hit: { get: s.barShowHit, set: s.setBarShowHit },
    tokens: { get: s.barShowTokens, set: s.setBarShowTokens },
    balance: { get: s.barShowBalance, set: s.setBarShowBalance },
    ttft: { get: s.barShowTtft, set: s.setBarShowTtft },
    speed: { get: s.barShowSpeed, set: s.setBarShowSpeed },
    lat: { get: s.barShowLat, set: s.setBarShowLat },
    tool: { get: s.barShowTool, set: s.setBarShowTool },
  }
}

export async function notifySetting(
  message: ToastMsg | null | Promise<ToastMsg | null>,
  show: (message: ToastMsg) => void,
  signals?: PanelSignals,
): Promise<void> {
  try {
    const result = await message
    if (result) show(result)
  } catch {
    show({ message: createT(() => signals?.langCode() ?? detectLang())("saveFailed") })
  }
}
