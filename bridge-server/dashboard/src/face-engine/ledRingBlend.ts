/**
 * Port of the second half of `robot/sultana-bot-v4/src/face/LedSpotlight.cpp`
 * (`ledRingBlendTick`, `ledRingBlendedLights`): the LED ring across a verb
 * change.
 *
 * The rest of the face cross-fades its fields when the verb changes. That is
 * wrong for the ring: a spotlight position that has turned to 1.7 would be
 * carried back to 0 in half a second, a fast spin nobody asked for. So the
 * ring does not read the effective row's `led_*` fields. It keeps every verb
 * that is still fading as a layer, each playing its own timeline on its own
 * clock, works out each layer's lights, and blends the lights: the old
 * spotlight keeps turning as it dims while the new one brightens where it is.
 *
 * A layer's weight ramps over `kVerbTransitionDurMs`, like the face's
 * cross-fade. A verb that arrives during a fade starts another: the layers
 * already there keep the shares they had and fade out together. No verb (an
 * emotion alone) is a layer too, lit as the emotion's row says.
 *
 * Unlike `verbTimeline.ts` this keeps its state per engine.
 */

import { Expression, FieldIndex, type ParamI16, kVerbTransitionDurMs } from "./engineBase";
import { LED_RING_COUNT, type LedFieldValues, type LedLight, ledRingLights } from "./ledRing";
import { combineEmotionVerbField } from "./sceneFaceCombine";
import { sampleVerbTimelineFromTable, type VerbTimelineTableResolver } from "./verbTimeline";

/**
 * Enough for a verb to arrive during a fade that itself interrupted one. A
 * fifth within the same half second pushes out the faintest.
 */
const MAX_LAYERS = 4;

/** One verb the ring is showing. The newest is last. */
interface Layer {
    /** `Expression.Count`: no verb, the emotion's own values. */
    verb: Expression;
    /** The verb's clock reads `nowMs - epochMs`. */
    epochMs: number;
    /** Weight when the newest layer arrived; the older layers' sum to 1. */
    share: number;
    row: LedFieldValues;
}

const emptyRow = (): LedFieldValues => ({
    led_brightness: 0,
    led_spot_brightness: 0,
    led_spot_size: 0,
    led_spot_pos: 0,
});

export interface LedRingBlend {
    /** Forget every layer. */
    reset(): void;
    /**
     * Once per engine tick, with the expression, time and clock the verb
     * cross-fade was given. `emotion` is the emotion's row under the verbs.
     */
    tick(
        expression: Expression,
        nowMs: number,
        timeInVerbMs: number,
        emotion: readonly ParamI16[],
        resolveTable: VerbTimelineTableResolver
    ): void;
    /** Light for each LED as of the last `tick`; LED `i` is `i / count` of a turn clockwise from the front. */
    lights(count?: number): LedLight[];
    /** How many verbs the ring is showing at once (1 when no fade is running). */
    layerCount(): number;
}

export function createLedRingBlend(): LedRingBlend {
    let layers: Layer[] = [];
    let fadeStartMs = 0;
    /** How far the newest layer has faded in, as of the last tick. */
    let fadeT = 1;

    function fadeAt(nowMs: number): number {
        if (layers.length <= 1) return 1;
        return Math.min(Math.max((nowMs - fadeStartMs) / kVerbTransitionDurMs, 0), 1);
    }

    function layerWeight(i: number, t: number): number {
        if (layers.length === 1) return 1;
        return i + 1 === layers.length ? t : layers[i]!.share * (1 - t);
    }

    /** A verb has arrived: every layer keeps the weight it has now as its share, and room is made for the new one. */
    function startFade(verb: Expression, nowMs: number): void {
        const t = fadeAt(nowMs);
        layers.forEach((layer, i) => {
            layer.share = layerWeight(i, t);
        });
        if (layers.length === MAX_LAYERS) {
            let faintest = 0;
            for (let i = 1; i < layers.length; ++i) {
                if (layers[i]!.share < layers[faintest]!.share) faintest = i;
            }
            layers.splice(faintest, 1);
            const sum = layers.reduce((s, layer) => s + layer.share, 0);
            for (const layer of layers) {
                layer.share = sum > 0 ? layer.share / sum : 1 / layers.length;
            }
        }
        layers.push({ verb, epochMs: nowMs, share: 0, row: emptyRow() });
        fadeStartMs = nowMs;
    }

    const has: boolean[] = new Array(FieldIndex.Count).fill(false);
    const vals: ParamI16[] = Array.from({ length: FieldIndex.Count }, () => ({ value: 0, strength: 0 }));

    return {
        reset(): void {
            layers = [];
            fadeStartMs = 0;
            fadeT = 1;
        },

        tick(expression, nowMs, timeInVerbMs, emotion, resolveTable): void {
            // Every expression without a timeline lights the ring the same
            // way (the emotion's row), so going from one to another is no change.
            const verb = resolveTable(expression) !== undefined ? expression : Expression.Count;
            if (layers.length === 0) {
                layers.push({ verb, epochMs: nowMs, share: 0, row: emptyRow() });
            } else if (layers[layers.length - 1]!.verb !== verb) {
                startFade(verb, nowMs);
            }

            // The newest layer follows the verb's own clock (which a restart
            // or a scrub sets); the older ones run on from where theirs was
            // when they were left.
            const newest = layers[layers.length - 1]!;
            newest.epochMs = nowMs - timeInVerbMs;

            fadeT = fadeAt(nowMs);
            if (layers.length > 1 && fadeT >= 1) layers = [newest];

            for (const layer of layers) {
                const tab = layer.verb === Expression.Count ? undefined : resolveTable(layer.verb);
                if (tab) {
                    sampleVerbTimelineFromTable(tab, nowMs - layer.epochMs, has, vals);
                } else {
                    has.fill(false);
                }
                const field = (f: FieldIndex) =>
                    combineEmotionVerbField(emotion[f]!, has[f]!, vals[f]!).value;
                layer.row = {
                    led_brightness: field(FieldIndex.LedBrightness),
                    led_spot_brightness: field(FieldIndex.LedSpotBrightness),
                    led_spot_size: field(FieldIndex.LedSpotSize),
                    led_spot_pos: field(FieldIndex.LedSpotPos),
                };
            }
        },

        lights(count = LED_RING_COUNT): LedLight[] {
            const out: LedLight[] = Array.from({ length: count }, () => ({ scale: 0, add: 0 }));
            layers.forEach((layer, i) => {
                const w = layerWeight(i, fadeT);
                ledRingLights(layer.row, count).forEach((light, led) => {
                    out[led]!.scale += w * light.scale;
                    out[led]!.add += w * light.add;
                });
            });
            return out;
        },

        layerCount(): number {
            return layers.length;
        },
    };
}
