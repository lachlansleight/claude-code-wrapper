import path from "path";

export function repoRootFromCwd(): string {
    return path.resolve(process.cwd(), "..");
}

export interface FaceConfigArtifactPaths {
    faceConfigTs: string;
    faceConfigH: string;
    faceConfigSnapshot: string;
    emotionTriangulationH: string;
    verbEnumH: string;
}

export function faceConfigArtifactPaths(repoRoot: string): FaceConfigArtifactPaths {
    return {
        faceConfigTs: path.join(
            repoRoot,
            "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.ts"
        ),
        faceConfigH: path.join(repoRoot, "robot/sultana-bot-v3/src/face/FACE_CONFIG_DATA.h"),
        faceConfigSnapshot: path.join(
            repoRoot,
            "face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json"
        ),
        emotionTriangulationH: path.join(repoRoot, "robot/sultana-bot-v3/src/behaviour/EmotionTriangulation.h"),
        verbEnumH: path.join(repoRoot, "robot/sultana-bot-v3/src/face/VerbEnum.generated.h"),
    };
}
