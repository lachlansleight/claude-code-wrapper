/**
 * Port of `robot/sultana-bot-v4/src/face/LedSpotlight.{h,cpp}`: how the four
 * `led_*` face fields light the eight LEDs on the robot's base.
 *
 * Every LED shows the mood-ring colour scaled by `led_brightness`. A
 * spotlight `led_spot_size` of the ring wide, centred on `led_spot_pos`, is
 * further scaled by `led_spot_brightness`. Positions are in turns: 0 is the
 * front of the robot, 0.25 a quarter turn clockwise (seen from above), and
 * the ring wraps, so 1.25 is the same place as 0.25.
 *
 * The fields are int16 like every face field, in thousandths
 * (`LED_FIELD_SCALE`): 300 is 0.3.
 */

/** Stored value per unit for the `led_*` fields. */
export const LED_FIELD_SCALE = 1000;

/** LEDs on the ring (sultana-bot-v4 `Board::kLedRingCount`). */
export const LED_RING_COUNT = 8;

/** Defaults, in stored units: every emotion row and every shipped verb's first keyframe. */
export const LED_FIELD_DEFAULTS = {
    led_brightness: 300,
    led_spot_brightness: 1000,
    led_spot_size: 200,
    led_spot_pos: 0,
} as const;

/** Emotion rows hold the defaults at this strength, so verbs fade in and out of them linearly. */
export const LED_EMOTION_STRENGTH = 50;

/** Stored `led_*` values (thousandths), as read from effective face params. */
export interface LedFieldValues {
    led_brightness: number;
    led_spot_brightness: number;
    led_spot_size: number;
    led_spot_pos: number;
}

/**
 * Fraction [0, 1] of LED `index`'s 1/count share of the ring that the
 * spotlight covers. `spotCentre` and the LED's own position are in turns.
 */
function spotCoverage(ledCentre: number, spotCentre: number, spotSize: number, count: number): number {
    const ledHalf = 0.5 / count;
    const spotHalf = Math.min(Math.max(spotSize, 0), 1) * 0.5;
    if (spotHalf <= 0) return 0;
    // Distance from the LED to the spot centre, folded into [-0.5, 0.5).
    let d = spotCentre - ledCentre;
    d -= Math.floor(d + 0.5);
    // The spot can reach the LED from either side once it is wide, so add
    // the overlap with the spot one turn either way.
    let overlap = 0;
    for (let shift = -1; shift <= 1; ++shift) {
        const c = d + shift;
        const lo = Math.max(-ledHalf, c - spotHalf);
        const hi = Math.min(ledHalf, c + spotHalf);
        if (hi > lo) overlap += hi - lo;
    }
    return Math.min(overlap / (2 * ledHalf), 1);
}

/**
 * Light level of each LED, 0..1, in linear light (the firmware applies it
 * after gamma correction). LED `i` sits `i / count` of a turn clockwise from
 * the front.
 */
export function ledRingLevels(v: LedFieldValues, count = LED_RING_COUNT): number[] {
    const brightness = v.led_brightness / LED_FIELD_SCALE;
    const spotBrightness = v.led_spot_brightness / LED_FIELD_SCALE;
    const spotSize = v.led_spot_size / LED_FIELD_SCALE;
    const spotPos = v.led_spot_pos / LED_FIELD_SCALE;
    const out: number[] = [];
    for (let i = 0; i < count; ++i) {
        const w = spotCoverage(i / count, spotPos, spotSize, count);
        const level = brightness * (1 + (spotBrightness - 1) * w);
        out.push(Math.min(Math.max(level, 0), 1));
    }
    return out;
}
