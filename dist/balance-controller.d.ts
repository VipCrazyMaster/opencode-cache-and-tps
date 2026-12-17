import { type BalanceProvider } from "./balance-providers";
import { type PanelApi } from "./panel/panel-api";
import type { Signals } from "./panel/signals";
export declare const BALANCE_POLL_MS: number;
/** 两版共用的余额请求控制器；异步读取密钥前先使旧请求失效。 */
export declare function createBalanceController(api: PanelApi, signals: Signals, resolveKey: (provider: BalanceProvider) => string | Promise<string>): {
    poll: (force?: boolean) => Promise<void>;
    dispose: () => void;
};
