/** A preset's expression table: where a name is in it, and whether a row is an emotion. */
export function expressionIndexInList(expressions: readonly string[], name: string): number {
    const i = expressions.indexOf(name);
    return i >= 0 ? i : 0;
}

export function isEmotionExpressionIndexInList(
    expressionIsEmotion: readonly boolean[],
    idx: number
): boolean {
    return idx >= 0 && idx < expressionIsEmotion.length && !!expressionIsEmotion[idx];
}
