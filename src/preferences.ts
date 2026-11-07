import type { PanelApi } from "./panel/panel-api"

export type PreferenceApi = Pick<PanelApi, "kv">

export interface BooleanPreference {
  get: () => boolean
  set: (value: boolean) => void
}

/** 先更新界面，再保存；连续切换时不依赖尚未完成的磁盘写入。 */
export async function togglePreference(
  api: PreferenceApi,
  key: string,
  state: BooleanPreference,
): Promise<boolean> {
  const enabled = !state.get()
  state.set(enabled)
  await api.kv.set(key, enabled)
  return enabled
}

/** 保存非关键偏好，记录失败但不抛出。 */
export function persistPreference(api: PreferenceApi, key: string, value: unknown): void {
  try {
    Promise.resolve(api.kv.set(key, value)).catch((error) =>
      console.error(`[cache-panel] 无法保存 ${key}`, error),
    )
  } catch (error) {
    console.error(`[cache-panel] 无法保存 ${key}`, error)
  }
}
