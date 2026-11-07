import { createSignal } from "solid-js"
import type { PanelSignals } from "../panel/panel-api"
import { KV_PREFIX } from "../panel/panel-api"
import {
  applySection,
  configToast,
  restorePanelPrefs,
  sectionChoices,
  toggleTitle,
} from "../commands-shared"
import { createT } from "../i18n"
import { togglePreference, type PreferenceApi } from "../preferences"

export const V1_REALTIME_KEY = `${KV_PREFIX}.v1.realtime`
const REALTIME_SECTION = "v1_realtime"

export function createV1Display(api: PreferenceApi, signals: PanelSignals) {
  const [ready, setReady] = createSignal(false)
  const [realtime, setRealtime] = createSignal(true)
  const t = createT(signals.langCode)

  return {
    ready,
    realtime,
    restore() {
      try {
        restorePanelPrefs(api, signals)
        setRealtime(api.kv.get<boolean>(V1_REALTIME_KEY, true) !== false)
      } finally {
        setReady(true)
      }
    },
    sectionChoices() {
      return sectionChoices(signals).flatMap((choice) =>
        choice.value === "bottom"
          ? [
              choice,
              {
                title: toggleTitle(t("secRealtimeV1"), realtime()),
                value: REALTIME_SECTION,
              },
            ]
          : [choice],
      )
    },
    async applySection(id: string) {
      if (id !== REALTIME_SECTION) return applySection(api, signals, id)
      const enabled = await togglePreference(api, V1_REALTIME_KEY, {
        get: realtime,
        set: setRealtime,
      })
      return {
        message: t(enabled ? "sectionShown" : "sectionHidden", { s: t("secRealtimeV1") }),
      }
    },
    configToast() {
      const toast = configToast(signals)
      return {
        ...toast,
        message: `${toast.message} | ${t("secRealtimeV1")}: ${realtime() ? "ON" : "OFF"}`,
      }
    },
  }
}

export type V1Display = ReturnType<typeof createV1Display>
