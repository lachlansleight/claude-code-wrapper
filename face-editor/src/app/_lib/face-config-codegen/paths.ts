import path from "path";

export function repoRootFromCwd(): string {
    return path.resolve(process.cwd(), "..");
}

/**
 * Firmware trees that get the generated built-in preset, primary robot first.
 * Every robot gets the same file; a robot ignores data for hardware it
 * doesn't have (v3 has no LED ring or speaker).
 */
export const FIRMWARE_TARGETS = ["robot/sultana-bot-v4", "robot/sultana-bot-v3"] as const;

export interface FirmwareArtifactPaths {
    builtinPresetH: string;
}

export interface FaceConfigArtifactPaths {
    faceConfigTs: string;
    faceConfigSnapshot: string;
    /** The bridge's copy of the built-in preset, which new presets start from. */
    bridgeBuiltin: string;
    /** The site's copy of the generated TypeScript: its home page draws the built-in face. */
    siteFaceConfigTs: string;
    firmware: FirmwareArtifactPaths[];
}

export function firmwareArtifactPaths(firmwareRoot: string): FirmwareArtifactPaths {
    return {
        builtinPresetH: path.join(firmwareRoot, "src/face/BuiltinPreset.generated.h"),
    };
}

export function faceConfigArtifactPaths(repoRoot: string): FaceConfigArtifactPaths {
    return {
        faceConfigTs: path.join(repoRoot, "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.ts"),
        faceConfigSnapshot: path.join(
            repoRoot,
            "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json"
        ),
        bridgeBuiltin: path.join(repoRoot, "bridge-server/presets/builtin.json"),
        siteFaceConfigTs: path.join(repoRoot, "bridge-server/dashboard/src/face-engine/FACE_CONFIG_DATA.ts"),
        firmware: FIRMWARE_TARGETS.map(target => firmwareArtifactPaths(path.join(repoRoot, target))),
    };
}
