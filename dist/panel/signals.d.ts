import type { BalanceState, PanelSignals } from "./panel-api";
export type Signals = PanelSignals & {
    setBalanceState: (v: BalanceState) => void;
};
/** 两版共用的信号默认值；由常驻运行时恢复偏好。 */
export declare function createPanelSignals(): Signals;
