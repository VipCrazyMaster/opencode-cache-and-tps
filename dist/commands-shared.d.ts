import type { PanelSignals, DisplayStyle, TpsMode } from "./panel/panel-api";
import { type BarItemId } from "./live";
import { type LangCode } from "./i18n";
import { type PreferenceApi } from "./preferences";
/** 下拉项（与两壳 DialogSelect / dialog.select 的选项形状兼容）。 */
export interface Choice<V> {
    title: string;
    value: V;
}
/** 待宿主显示的 toast（壳层负责 api.ui.toast / context.ui.toast.show）。 */
export interface ToastMsg {
    message: string;
    title?: string;
    duration?: number;
}
export declare const toggleTitle: (label: string, on: boolean) => string;
/** 单选菜单：标签定宽，标记当前项。 */
export declare function radioChoices<T extends string>(items: readonly {
    id: T;
    label: string;
}[], current: string, width: number): Choice<T>[];
export declare function currencyChoices(): Choice<string>[];
export declare function applyCurrency(api: PreferenceApi, signals: PanelSignals, code: string): Promise<ToastMsg>;
/** 解析并应用汇率；非法（≤0）返回 null（调用方不弹 toast）。 */
export declare function applyRate(api: PreferenceApi, signals: PanelSignals, raw: string): Promise<ToastMsg | null>;
export declare function applyPerfFilter(api: PreferenceApi, signals: PanelSignals): Promise<ToastMsg>;
/** 显示样式菜单选项（/cache-style；全段两态共用）。 */
export declare function styleChoices(signals: PanelSignals, current: string): Choice<DisplayStyle>[];
export declare function applyStyle(api: PreferenceApi, signals: PanelSignals, id: string): Promise<ToastMsg>;
export declare function sectionChoices(signals: PanelSignals): Choice<string>[];
export declare function applySection(api: PreferenceApi, signals: PanelSignals, id: string): Promise<ToastMsg | null>;
export declare function barItemChoices(signals: PanelSignals): Choice<BarItemId>[];
export declare function applyBarItem(api: PreferenceApi, signals: PanelSignals, id: BarItemId): Promise<ToastMsg>;
export declare function tpsModeChoices(signals: PanelSignals, current: TpsMode): Choice<TpsMode>[];
export declare function applyTpsMode(api: PreferenceApi, signals: PanelSignals, id: string): Promise<ToastMsg>;
/** 由常驻层恢复偏好，不依赖面板挂载。 */
export declare function restorePanelPrefs(api: PreferenceApi, signals: PanelSignals): void;
export declare function langChoices(current: LangCode): Choice<LangCode>[];
export declare function applyLang(api: PreferenceApi, signals: PanelSignals, code: LangCode): Promise<ToastMsg>;
export declare function configToast(signals: PanelSignals): ToastMsg;
export declare function notifySetting(message: ToastMsg | null | Promise<ToastMsg | null>, show: (message: ToastMsg) => void, signals?: PanelSignals): Promise<void>;
