import type { BalanceEntry } from "./balance-providers";
declare const CURRENCIES: Record<string, string>;
/** 切换币种时使用的默认美元参考汇率。
 *  可通过 /cache-rate 覆盖；更新于 2026-05。 */
declare const DEFAULT_RATES: Record<string, number>;
/**
 * 将余额从来源币种换算为目标币种。
 * DEFAULT_RATES 以 USD=1 为基准：先折算为 USD，再换算到目标币种。
 */
declare function convertBalance(target: string, targetRate: number, amount: number, from: string): number;
/** 货币符号：优先取 /cache-currency 内置映射，未知币种回退为代码。 */
declare function balanceSymbol(currency: string): string;
/** 紧凑数字缩写（底部状态栏用）：1234 → "1.2K"，1234567 → "1.2M"。 */
declare function fmtCompact(n: number): string;
/** 余额数值格式化：≥1 或 0 显示固定 2 位小数；小额（<1）保留精度（最多 6 位），避免抹成 0.00。 */
declare function formatBalanceAmount(total: string): string;
/**
 * 将余额列表格式化为单行文本。
 * 优先直接显示偏好币种（CNY/USD…）；偏好币种为换算币种时按汇率折算第一条余额。
 */
declare function formatBalanceText(list: BalanceEntry[], pref: string, rate: number): string;
export { CURRENCIES, DEFAULT_RATES, convertBalance, balanceSymbol, fmtCompact, formatBalanceAmount, formatBalanceText, };
