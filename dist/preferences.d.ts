import type { PanelApi } from "./panel/panel-api";
export type PreferenceApi = Pick<PanelApi, "kv">;
export interface BooleanPreference {
    get: () => boolean;
    set: (value: boolean) => void;
}
/** 先更新界面，再保存；连续切换时不依赖尚未完成的磁盘写入。 */
export declare function togglePreference(api: PreferenceApi, key: string, state: BooleanPreference): Promise<boolean>;
/** 保存非关键偏好，记录失败但不抛出。 */
export declare function persistPreference(api: PreferenceApi, key: string, value: unknown): void;
