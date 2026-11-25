import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import type { FaceConfigState } from "../face-engine/faceConfigState";
import { emitEmotionTriangulationH } from "./emitEmotionTriangulationH";
import { emitFaceConfigH } from "./emitFaceConfigH";
import { emitFaceConfigTs } from "./emitFaceConfigTs";
import { emitVerbEnumH } from "./emitVerbEnumH";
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

    const faceConfigH = emitFaceConfigH(config);
    const emotionTriangulationH = emitEmotionTriangulationH(config);
    const verbEnumH = emitVerbEnumH(config);

    const writes: { file: string; content: string }[] = [
        { file: paths.faceConfigTs, content: emitFaceConfigTs(config) },
        {
            file: paths.faceConfigSnapshot,
            content: JSON.stringify(faceConfigToSnapshot(config), null, 2) + "\n",
        },
        ...paths.firmware.flatMap(fw => [
            { file: fw.faceConfigH, content: faceConfigH },
            { file: fw.emotionTriangulationH, content: emotionTriangulationH },
            { file: fw.verbEnumH, content: verbEnumH },
        ]),
    ];

    const filesWritten: string[] = [];
    for (const { file, content } of writes) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content, "utf8");
        filesWritten.push(file);
    }

    return { filesWritten, config };
}
