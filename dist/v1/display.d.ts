import type { PanelSignals } from "../panel/panel-api";
import { type PreferenceApi } from "../preferences";
export declare const V1_REALTIME_KEY = "cache_panel.v1.realtime";
export declare function createV1Display(api: PreferenceApi, signals: PanelSignals): {
    ready: import("solid-js").Accessor<boolean>;
    realtime: import("solid-js").Accessor<boolean>;
    restore(): void;
    sectionChoices(): import("../commands-shared").Choice<string>[];
    applySection(id: string): Promise<import("../commands-shared").ToastMsg | null>;
    configToast(): {
        message: string;
        title?: string;
        duration?: number;
    };
};
export type V1Display = ReturnType<typeof createV1Display>;
