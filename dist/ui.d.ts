declare function charColumns(c: string): number;
declare function visualWidth(s: string): number;
declare function visualPadEnd(s: string, cols: number): string;
/** 将 s 截断至 maxCols 显示列，截断时追加省略号。 */
declare function truncateVisual(s: string, maxCols: number): string;
/** 从十六进制字符串或 RGBA 对象提取 0–255 的 RGB 通道值。 */
declare function rgb(raw: unknown): {
    r: number;
    g: number;
    b: number;
} | null;
/** 计算 RGB 颜色的 HSL 饱和度（0–1）。 */
declare function saturation(r: number, g: number, b: number): number;
/**
 * 饱和度超过 maxSat 时混入灰色，降低至上限；返回十六进制颜色。
 */
declare function desaturateTo(raw: unknown, maxSat: number, fallback: string): string;
/** 各颜色通道乘以 factor（0–1），使十六进制颜色变暗。 */
declare function dimColor(hex: string, factor?: number): string;
declare const FALLBACK: {
    readonly primary: "#8B9DAF";
    readonly text: "#C5C5BB";
    readonly muted: "#7A7A72";
    readonly success: "#9CAF8B";
    readonly warning: "#C5B88D";
    readonly error: "#B08A8A";
    readonly border: "#6B6B63";
};
/**
 * 莫兰迪配色的饱和度上限：0.28 可柔化鲜艳主题，同时保留命中率的绿、橙、红区分。
 * 值越低越偏灰，越高越接近原主题。
 */
declare const MAX_SAT = 0.28;
declare function progressBar(percent: number, width: number): string;
declare function fmt(n: number): string;
declare function fmtCost(n: number, symbol?: string, rate?: number): string;
/** 时长格式化：<1s 显示 "834ms"，否则 "1.2s"。 */
declare function fmtMs(ms: number): string;
/** 秒格式化（性能段实时值与精确值共用，三样式统一口径）：830 → "0.83s"，始终两位小数。 */
declare function fmtSec(ms: number): string;
export { charColumns, visualWidth, visualPadEnd, truncateVisual, rgb, saturation, desaturateTo, dimColor, FALLBACK, MAX_SAT, progressBar, fmt, fmtCost, fmtMs, fmtSec, };
