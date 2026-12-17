/** 新版 v2 使用 idle 标记划分回合；运行中追加的输入仍属当前回合。 */
export declare function usesIdleTurns(messages: readonly {
    role?: unknown;
    type?: unknown;
}[]): boolean;
export declare function isTurnBoundary(role: unknown, idleTurns: boolean): boolean;
