/**
 * Port of `robot/sultana-bot-v4/src/core/ScreenGeometry.h`: the panel size and
 * the design-space → device-pixel scale.
 *
 * The face is authored in a 240-unit **design space** (`FaceParams`,
 * `FACE_CONFIG_DATA`, gaze, bob, verb keyframes). sultana-bot-v4's panel is
 * 360×360, so the renderers multiply by `SCREEN_SCALE` (1.5) where they draw.
 * Nothing upstream of the renderers knows the panel size.
 */

/** Panel width in device pixels. */
export const SCREEN_WIDTH = 360;
/** Panel height in device pixels. */
export const SCREEN_HEIGHT = 360;
/** Side of the square design space the face data is authored in. */
export const DESIGN_SIZE = 240;
/** Device pixels per design unit. */
export const SCREEN_SCALE = SCREEN_WIDTH / DESIGN_SIZE;

/** A design-space length or coordinate in device pixels, rounded half away from zero like the firmware. */
export function px(design: number): number {
    return Math.trunc(design * SCREEN_SCALE + (design >= 0 ? 0.5 : -0.5));
}

/** Device-pixel size of the design-space span [start, start + size), so adjacent spans tile without gaps. */
export function pxSpan(start: number, size: number): number {
    return px(start + size) - px(start);
}
