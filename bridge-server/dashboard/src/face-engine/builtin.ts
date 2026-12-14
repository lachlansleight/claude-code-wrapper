import builtinDocument from "../../../presets/builtin.json";
import { faceConfigFromSnapshot, type FaceConfigSnapshot } from "../face-config-codegen/snapshot";
import type { FaceConfigState } from "./faceConfigState";

/**
 * The built-in preset, ready for an engine: the same document the bridge
 * hands out as "builtin" (`bridge-server/presets/builtin.json`), bundled
 * into the page so that a bridge which keeps no presets can still draw it.
 */
export function builtinFaceConfig(): FaceConfigState {
    return faceConfigFromSnapshot(builtinDocument as unknown as FaceConfigSnapshot);
}
