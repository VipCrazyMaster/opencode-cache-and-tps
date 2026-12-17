import assert from "node:assert/strict"
import {
  applyBarItem,
  applyStyle,
  applyCurrency,
  applyLang,
  applyPerfFilter,
  applyRate,
  applySection,
  sectionChoices,
  applyTpsMode,
  configToast,
  restorePanelPrefs,
  notifySetting,
} from "../src/commands-shared"
import { createPreferenceFixture } from "./helpers/preferences"

// ── currency：写入符号/汇率/余额币种并同步信号 ──────────────────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  const msg = await applyCurrency(api, signals, "CNY")
  assert.equal(store.get("cache_panel.currency"), "¥")
  assert.equal(store.get("cache_panel.rate"), 7.2)
  assert.equal(store.get("cache_panel.balance_currency"), "CNY")
  assert.equal(signals.currencySymbol(), "¥")
  assert.equal(signals.exchangeRate(), 7.2)
  assert.equal(signals.balanceCurrency(), "CNY")
  assert.match(msg.message, /CNY/)
}

// ── rate：非法值不改动且返回 null ───────────────────────────────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  for (const invalid of ["0", "Infinity", "1e999", "7.2abc", "", "-1"])
    assert.equal(await applyRate(api, signals, invalid), null)
  assert.equal(store.has("cache_panel.rate"), false)
  assert.ok(await applyRate(api, signals, "7.5"))
  assert.equal(signals.exchangeRate(), 7.5)
  assert.equal(store.get("cache_panel.rate"), 7.5)
}

// ── perf filter：默认 on → 关 ───────────────────────────────────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  const msg = await applyPerfFilter(api, signals)
  assert.equal(store.get("cache_panel.perf_model_filter"), false)
  assert.equal(signals.perfModelFilter(), false)
  assert.equal(msg.message, "Performance stats now cover the whole session")
}

// 区块菜单、持久化键和恢复共用同一份定义。
{
  const { api, store, signals } = createPreferenceFixture()
  const choices = sectionChoices(signals)
  assert.deepEqual(
    choices.map((choice) => choice.value),
    ["sidebar", "detail", "model", "dist", "skills", "perf", "balance", "bottom", "border"],
  )
  for (const { value } of choices) {
    const message = await applySection(api, signals, value)
    const key = value === "border" ? "cache_panel.border" : `cache_panel.section.${value}`
    assert.equal(store.get(key), false)
    assert.match(sectionChoices(signals).find((choice) => choice.value === value)!.title, /\[OFF\]/)
    assert.ok(message?.message.includes("hidden"))
  }
  const restored = createPreferenceFixture(Object.fromEntries(store))
  restorePanelPrefs(restored.api, restored.signals)
  assert.deepEqual(sectionChoices(restored.signals), sectionChoices(signals))
  const saved = [...store]
  assert.equal(await applySection(api, signals, "unknown"), null)
  assert.deepEqual([...store], saved)
}

// ── bar items：tokens 默认 off → on，并更新信号 + toast 文案 ────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  const msg = await applyBarItem(api, signals, "tokens")
  assert.equal(store.get("cache_panel.bar.tokens"), true)
  assert.equal(signals.barShowTokens(), true)
  assert.match(msg.message, /Tok/)
}

// ── bar items：tool 默认 on → off（工具计时段，仅流式工具相位消费）──────────
{
  const { api, store, signals } = createPreferenceFixture()
  const msg = await applyBarItem(api, signals, "tool")
  assert.equal(store.get("cache_panel.bar.tool"), false)
  assert.equal(signals.barShowTool(), false)
  assert.match(msg.message, /Tool/)
}

// ── 速度计算方式（/cache-tps）：写 cache_panel.tps_mode 并更新信号；非法值回落 output ──
{
  const { api, store, signals } = createPreferenceFixture()
  const msg = await applyTpsMode(api, signals, "perceived")
  assert.equal(store.get("cache_panel.tps_mode"), "perceived")
  assert.equal(signals.tpsMode(), "perceived")
  assert.match(msg.message, /Perceived Speed/)

  await applyTpsMode(api, signals, "bogus")
  assert.equal(store.get("cache_panel.tps_mode"), "output")
  assert.equal(signals.tpsMode(), "output")
}

// ── display style：非法 id 回退 default；min 去标签生效 ─────────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  await applyStyle(api, signals, "bogus")
  assert.equal(store.get("cache_panel.style"), "default")

  await applyStyle(api, signals, "min")
  assert.equal(store.get("cache_panel.style"), "min")
  assert.equal(signals.style(), "min")
}

// ── 语言与配置 ───────────────────────────────────────────────────────────
{
  const { api, store, signals } = createPreferenceFixture()
  await applyLang(api, signals, "ja")
  assert.equal(store.get("cache_panel.lang"), "ja")
  assert.equal(signals.langCode(), "ja")

  signals.setLangCode("en")
  const cfg = configToast(signals)
  assert.equal(typeof cfg.title, "string")
  assert.match(cfg.message, /Currency|Rate|Detail/)
}

{
  const { api, store, signals } = createPreferenceFixture()
  store.set("cache_panel.currency", "¥")
  store.set("cache_panel.rate", 7.2)
  store.set("cache_panel.balance_currency", "CNY")
  store.set("cache_panel.section.detail", false)
  store.set("cache_panel.border", false)
  restorePanelPrefs(api, signals)
  assert.equal(signals.currencySymbol(), "¥")
  assert.equal(signals.exchangeRate(), 7.2)
  assert.equal(signals.balanceCurrency(), "CNY")
  assert.equal(signals.sectionDetail(), false)
  assert.equal(signals.borderVisible(), false)
  store.set("cache_panel.rate", Infinity)
  restorePanelPrefs(api, signals)
  assert.equal(signals.exchangeRate(), 7.2, "invalid persisted rates cannot enter signals")
}

{
  const { api, signals } = createPreferenceFixture()
  const writes: (() => void)[] = []
  api.kv.set = () =>
    new Promise<void>((resolve) => {
      writes.push(resolve)
    })
  const first = applyPerfFilter(api, signals)
  const second = applyPerfFilter(api, signals)
  assert.equal(
    signals.perfModelFilter(),
    true,
    "fast toggles read current signals while disk writes are pending",
  )
  writes.forEach((resolve) => resolve())
  await Promise.all([first, second])
  api.kv.set = async () => {
    throw new Error("磁盘空间不足")
  }
  const messages: string[] = []
  await notifySetting(
    applySection(api, signals, "bottom"),
    (message) => {
      messages.push(message.message)
    },
    signals,
  )
  assert.equal(messages.length, 1)
  assert.match(messages[0], /Could not save/)
  assert.equal(signals.sectionBottom(), false)
}

console.log("共用命令逻辑测试通过")
