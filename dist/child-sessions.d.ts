import type { PanelApi } from "./panel/panel-api";
/** 按消息顺序收集委托工具的子会话，并去重。 */
export declare function childSessionChoices(api: PanelApi, sessionID: string): {
    title: string;
    value: string;
    description: string;
}[];
