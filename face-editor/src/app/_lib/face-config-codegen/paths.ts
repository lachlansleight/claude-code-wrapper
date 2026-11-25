import path from "path";

export function repoRootFromCwd(): string {
    return path.resolve(process.cwd(), "..");
}

/**
 * Firmware trees that get the generated headers, primary robot first. Every
 * robot gets the same headers; a robot ignores data for hardware it doesn't
 * have (v3 has no LED ring or speaker).
 */
export const FIRMWARE_TARGETS = ["robot/sultana-bot-v4", "robot/sultana-bot-v3"] as const;

export interface FirmwareArtifactPaths {
    faceConfigH: string;
    emotionTriangulationH: string;
    verbEnumH: string;
}

export interface FaceConfigArtifactPaths {
    faceConfigTs: string;
    faceConfigSnapshot: string;
    firmware: FirmwareArtifactPaths[];
}

export function firmwareArtifactPaths(firmwareRoot: string): FirmwareArtifactPaths {
    return {
        faceConfigH: path.join(firmwareRoot, "src/face/FACE_CONFIG_DATA.h"),
        emotionTriangulationH: path.join(firmwareRoot, "src/behaviour/EmotionTriangulation.h"),
        verbEnumH: path.join(firmwareRoot, "src/face/VerbEnum.generated.h"),
    };
}

export function faceConfigArtifactPaths(repoRoot: string): FaceConfigArtifactPaths {
    return {
        faceConfigTs: path.join(repoRoot, "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.ts"),
        faceConfigSnapshot: path.join(
            repoRoot,
            "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json"
        ),
        firmware: FIRMWARE_TARGETS.map(target => firmwareArtifactPaths(path.join(repoRoot, target))),
    };
}
