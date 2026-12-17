/** 取有限数值，非数值或非有限值返回 0。 */
export declare function num(v: unknown): number;
/** token 密度画像：按 part 形态选择 ASCII 字符/token 折算系数。 */
export type TokProfile = "thinking" | "answer" | "code";
/** 各画像的 ASCII 密度（字符/token，实测标定）。 */
export declare const ASCII_PER_TOKEN: Record<TokProfile, number>;
/** 估算文本 token 数：CJK 系按字计，ASCII 按 profile 密度折算；省略 profile 时按文本形态自动检测。 */
export declare function estimateTokens(text: string, profile?: TokProfile): number;
