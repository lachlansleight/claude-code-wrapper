import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import type { FaceConfigState } from "../face-engine/faceConfigState";
import { emitBuiltinPresetH } from "./emitBuiltinPresetH";
import { emitFaceConfigTs } from "./emitFaceConfigTs";
import { faceConfigArtifactPaths } from "./paths";
import { prepareFaceConfigForSave } from "./prepareForSave";
import { faceConfigToSnapshot } from "./snapshot";
import { validateFaceConfigState } from "./validate";

export { loadFaceConfigFromDisk } from "./loadFaceConfigFromDisk";
export { prepareFaceConfigForSave } from "./prepareForSave";
export { repoRootFromCwd, faceConfigArtifactPaths, FIRMWARE_TARGETS } from "./paths";

export interface EmitAllResult {
    filesWritten: string[];
    config: FaceConfigState;
}

export function emitAllFaceConfigArtifacts(
    repoRoot: string,
    rawConfig: FaceConfigState
): EmitAllResult {
    const err = validateFaceConfigState(rawConfig);
    if (err) throw new Error(err);

    const config = prepareFaceConfigForSave(rawConfig);
    const paths = faceConfigArtifactPaths(repoRoot);

    const builtinPresetH = emitBuiltinPresetH(config);
    // The same document twice: this editor's own copy, and the one the bridge
    // ships with and hands out as the built-in preset.
    const snapshot = JSON.stringify(faceConfigToSnapshot(config), null, 2) + "\n";

    const faceConfigTs = emitFaceConfigTs(config);
    const writes: { file: string; content: string }[] = [
        { file: paths.faceConfigTs, content: faceConfigTs },
        // The bridge's site carries the face engine too, for its home page.
        { file: paths.siteFaceConfigTs, content: faceConfigTs },
        { file: paths.faceConfigSnapshot, content: snapshot },
        { file: paths.bridgeBuiltin, content: snapshot },
        ...paths.firmware.map(fw => ({ file: fw.builtinPresetH, content: builtinPresetH })),
    ];

    const filesWritten: string[] = [];
    for (const { file, content } of writes) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content, "utf8");
        filesWritten.push(file);
    }

    return { filesWritten, config };
}
