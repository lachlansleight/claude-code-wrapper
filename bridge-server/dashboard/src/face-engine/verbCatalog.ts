import type { FaceConfigState } from "./faceConfigState";

/** PascalCase expression names that have a verb timeline row. */
export function verbTimelineExpressionNames(config: FaceConfigState): string[] {
    const names: string[] = [];
    for (const tab of config.verbTimelines) {
        const n = config.expressions[tab.verb];
        if (n) names.push(n);
    }
    return names;
}

export function isVerbTimelineName(config: FaceConfigState, name: string): boolean {
    return verbTimelineExpressionNames(config).includes(name);
}

/**
 * Any verb can go. A trigger that played it plays nothing afterwards, which
 * the Triggers page shows.
 */
export function canRemoveVerbExpression(config: FaceConfigState, expressionName: string): boolean {
    return isVerbTimelineName(config, expressionName);
}
