import type { Expression } from "../../face-engine/engineBase";

/**
 * A verb's name as the firmware knows it ("thinking" for "VerbThinking"),
 * for the body of `POST /api/raw/verb/start`. Null if the row is not a verb.
 */
export function robotVerbStartSlug(expressions: readonly string[], verb: Expression): string | null {
    const name = expressions[verb];
    if (typeof name !== "string" || !name.startsWith("Verb")) return null;
    const tail = name.slice(4);
    if (!tail) return null;
    return tail.charAt(0).toLowerCase() + tail.slice(1);
}
