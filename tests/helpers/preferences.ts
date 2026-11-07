import { createPanelSignals } from "../../src/panel/signals"
import type { PreferenceApi } from "../../src/preferences"

export function createPreferenceFixture(saved: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(saved))
  const api: PreferenceApi = {
    kv: {
      ready: true,
      get: <T>(key: string, fallback?: T): T | undefined =>
        store.has(key) ? (store.get(key) as T) : fallback,
      set: (key, value) => {
        store.set(key, value)
      },
    },
  }
  const signals = createPanelSignals()
  signals.setLangCode("en")
  return { api, store, signals }
}
