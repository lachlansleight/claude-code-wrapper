import {
    FieldIndex,
    GazeStyle,
    SoundWave,
    TRIGGER_NAMES,
    kMaxEmotions,
    kMaxVerbs,
    kSoundMidiMax,
    kSoundMidiMin,
    kVerbSoundNotesMax,
} from "../face-engine/faceConfigTypes";
import type { FaceConfigState } from "../face-engine/faceConfigState";
import type { IdleAnimRow } from "../face-engine/faceConfigTypes";
import {
    buildEmotionTriangulationFromPoints,
    namedEmotionSlugFromAnchor,
} from "../face-engine/emotionTriangulationLive";
import { expressionNameToVerbSlug } from "../face-engine/faceSchema";
import {
    bobAmpCppLiteral,
    emitFacePRowCpp,
    expressionToFirmwareSlug,
    fieldIndexEnumName,
    fmtCppFloat,
    fmtCppFloatLiteral,
} from "./format";

/**
 * The firmware's built-in preset: `src/face/BuiltinPreset.generated.h` in
 * each robot. It holds data only. The types, the capacities and the
 * `Preset` these tables are gathered into are the firmware's own
 * (`src/face/FacePreset.h`), and nothing here is named in firmware code:
 * emotions, verbs and expressions are indices.
 */

interface PresetVerb {
    slug: string;
    /** Index of the verb's row in the expression tables. */
    expression: number;
}

/** Index of the resting emotion among the emotions. */
function restingEmotionIndex(config: FaceConfigState): number {
    const i = config.emotionNames.indexOf(config.restingEmotion);
    if (i < 0) throw new Error(`restingEmotion "${config.restingEmotion}" is not an emotion`);
    return i;
}

/**
 * The verbs in the order the firmware indexes them: "none" first (its row is
 * the resting emotion's, and is never drawn as a verb), then every verb
 * expression in expression order.
 */
export function presetVerbs(config: FaceConfigState): PresetVerb[] {
    const verbs: PresetVerb[] = [
        {
            slug: "none",
            expression: config.namedEmotionToExpressionIndex[restingEmotionIndex(config)]!,
        },
    ];
    for (let i = 0; i < config.expressions.length; i++) {
        if (config.expressionIsEmotion[i]) continue;
        const slug = expressionNameToVerbSlug(config.expressions[i]!);
        if (slug && slug !== "none") verbs.push({ slug, expression: i });
    }
    return verbs;
}

const expr = (config: FaceConfigState, i: number) =>
    `PRESET_EXPR(${i}) /* ${config.expressions[i] ?? "?"} */`;

const emotion = (config: FaceConfigState, i: number) =>
    `PRESET_EMOTION(${i}) /* ${config.emotionNames[i] ?? "?"} */`;

/** Quoted strings, `perLine` to a line. */
function stringRows(values: readonly string[], perLine: number): string {
    const lines: string[] = [];
    for (let i = 0; i < values.length; i += perLine) {
        lines.push(
            "    " +
                values
                    .slice(i, i + perLine)
                    .map(s => `"${s}"`)
                    .join(", ") +
                ","
        );
    }
    return lines.join("\n");
}

function emitExpressionFlags(config: FaceConfigState): string {
    const lines = config.expressions.map((name, i) => {
        if (!config.expressionIsEmotion[i]) return `    kExpressionBreathes,  // ${name}`;
        const e = config.namedEmotionToExpressionIndex.indexOf(i);
        const breathes = e >= 0 ? config.emotionBreathes[e] : true;
        return `    kExpressionIsEmotion${breathes ? " | kExpressionBreathes" : ""},  // ${name}`;
    });
    return `static constexpr uint8_t kExpressionFlags[] = {\n${lines.join("\n")}\n};`;
}

function emitBaseTargets(config: FaceConfigState): string {
    const rows = config.baseTargets.map((row, i) => {
        const name = config.expressions[i]!;
        // A verb's row is empty: its face comes from its timeline.
        if (!config.expressionIsEmotion[i]) return `    /* ${name} */ FACE_ROW_EMPTY,`;
        return emitFacePRowCpp(name, row).replace(/\n$/, "");
    });
    return `static constexpr Face::FaceParams kBaseTargets[] = {\n${rows.join("\n")}\n};`;
}

/** `FACE_ROW_EMPTY`: one `FACE_PZ` per field, ten to a line. */
function emitEmptyRowMacro(): string {
    const cells = Array.from({ length: FieldIndex.Count }, () => "FACE_PZ");
    const lines: string[] = [];
    for (let i = 0; i < cells.length; i += 10) {
        const last = i + 10 >= cells.length;
        lines.push(`    ${cells.slice(i, i + 10).join(", ")}${last ? "" : ","} \\`);
    }
    return ["#define FACE_ROW_EMPTY \\", "  { \\", ...lines, "  }"].join("\n");
}

function emitIdleAnimRowCpp(row: IdleAnimRow): string {
    const gaze = GazeStyle[row.gaze_style];
    return `{${row.blink_period_min_ms}, ${row.blink_period_max_ms}, ${row.blink_close_ms}, ${row.blink_open_ms}, ${bobAmpCppLiteral(row.bob_amplitude_px)}, GazeStyle::${gaze}, ${row.gaze_move_ms}, ${row.gaze_rand_span_x}, ${row.gaze_rand_span_y}, ${row.gaze_reroll_min_ms}, ${row.gaze_reroll_max_ms}, ${row.gaze_scan_period_ms}, ${row.gaze_amp_x}, ${row.gaze_amp_y}}`;
}

function emitIdleAnim(config: FaceConfigState): string {
    const lines = config.idleAnim.map(
        (row, i) => `    /* ${config.expressions[i]!} */ ${emitIdleAnimRowCpp(row)}`
    );
    return `static constexpr IdleAnimRow kIdleAnim[] = {\n${lines.join(",\n")},\n};`;
}

function emitEmotionPoints(config: FaceConfigState): string {
    const lines = config.emotionPoints.map(
        (p, i) => `    {${fmtCppFloat(p.v)}, ${fmtCppFloat(p.a)}},  // ${config.emotionNames[i]!}`
    );
    return `static constexpr EmotionPoint kEmotionPoints[] = {\n${lines.join("\n")}\n};`;
}

function emitPickOrder(config: FaceConfigState): string {
    const lines = config.pickOrderIndices.map(i => `    ${emotion(config, i)},`);
    return `static constexpr EmotionSystem::NamedEmotion kPickOrder[] = {\n${lines.join("\n")}\n};`;
}

function emitEmotionExpressions(config: FaceConfigState): string {
    const lines = config.namedEmotionToExpressionIndex.map(
        (e, i) => `    PRESET_EXPR(${e}),  // ${config.emotionNames[i]!}`
    );
    return `static constexpr Face::Expression kEmotionExpressions[] = {\n${lines.join("\n")}\n};`;
}

function emitTriangulation(config: FaceConfigState): string {
    const tri = buildEmotionTriangulationFromPoints(config.emotionNames, config.emotionPoints);
    const anchors = tri.anchors.map(a => {
        const i = config.emotionNames.indexOf(namedEmotionSlugFromAnchor(a.emotion));
        if (i < 0) throw new Error(`triangulation anchor "${a.emotion}" is not an emotion`);
        return `    {${fmtCppFloat(a.v)}, ${fmtCppFloat(a.a)}, ${emotion(config, i)}},`;
    });
    const triangles = tri.triangles.map(t => `    {${t[0]}, ${t[1]}, ${t[2]}},`);
    return `static constexpr EmotionSystem::Anchor kAnchors[] = {
${anchors.join("\n")}
};

static constexpr EmotionSystem::Triangle kTriangles[] = {
${triangles.join("\n")}
};`;
}

function emitVerbTables(config: FaceConfigState, verbs: readonly PresetVerb[]): string {
    const exprLines = verbs.map((v, i) =>
        i === 0
            ? `    PRESET_EXPR(${v.expression}),  // none: the resting emotion's row, never drawn as a verb`
            : `    PRESET_EXPR(${v.expression}),  // ${v.slug}`
    );
    return `static constexpr const char* kVerbSlugs[] = {
${stringRows(
    verbs.map(v => v.slug),
    5
)}
};

static constexpr Face::Expression kVerbExpressions[] = {
${exprLines.join("\n")}
};`;
}

function emitVerbTimelines(config: FaceConfigState): string {
    const blocks: string[] = [];
    for (const tab of config.verbTimelines) {
        const kfBlocks: string[] = [];
        for (const kf of tab.keyframes) {
            const ko = kf.overrides
                .map(o => {
                    const s = Math.max(0, Math.min(100, o.strength | 0));
                    return `             KO(Face::FieldIndex::${fieldIndexEnumName(o.field)}, ${o.targetValue}, ${s})`;
                })
                .join(",\n");
            kfBlocks.push(`         {
             ${kf.time_ms}u,
             ${kf.override_count}u,
             {
${ko},
             },
         }`);
        }
        blocks.push(`    {${expr(config, tab.verb)},
     ${tab.loop_duration_ms}u,
     ${tab.keyframe_count}u,
     {
${kfBlocks.join(",\n")},
     }}`);
    }
    return `#define KO(F, V, S) KeyframeOverride{(uint8_t)(F), (int16_t)(V), (uint8_t)(S)}
static constexpr VerbTimeline kVerbTimelines[] = {
${blocks.join(",\n")},
};
#undef KO`;
}

function emitVerbSounds(config: FaceConfigState): string {
    const blocks: string[] = [];
    for (const tab of config.verbTimelines) {
        const notes = tab.notes.map(
            n =>
                `         SN(${n.start_ms}, ${n.duration_ms}, ${n.midi}, SoundWave::${SoundWave[n.wave]}, ${n.amplitude}, ${n.noise}, ${n.attack_ms}, ${n.decay_ms}, ${n.sustain}, ${n.release_ms}),`
        );
        blocks.push(`    {${expr(config, tab.verb)},
     ${tab.loop_duration_ms}u,
     ${tab.sound_loop ? "true" : "false"},
     ${tab.notes.length}u,
     {${notes.length ? "\n" + notes.join("\n") + "\n     " : ""}}}`);
    }
    return `#define SN(START, DUR, MIDI, WAVE, AMP, NOISE, A, D, S, R) \\
  SoundNote{(uint16_t)(START), (uint16_t)(DUR), (uint8_t)(MIDI), (WAVE), (uint8_t)(AMP), (uint8_t)(NOISE), \\
            (uint16_t)(A), (uint16_t)(D), (uint8_t)(S), (uint16_t)(R)}
static constexpr VerbSound kVerbSounds[] = {
${blocks.join(",\n")},
};
#undef SN`;
}

function emitTriggerVerbs(config: FaceConfigState, verbs: readonly PresetVerb[]): string {
    const lines = ["    PRESET_VERB(0),  // (no trigger)"];
    for (const name of TRIGGER_NAMES) {
        const verbName = config.triggers[name];
        if (verbName === null) {
            lines.push(`    PRESET_VERB(0),  // ${name}: plays nothing`);
            continue;
        }
        const exprIdx = config.expressions.indexOf(verbName);
        const v = verbs.findIndex((verb, i) => i > 0 && verb.expression === exprIdx);
        if (v < 0) throw new Error(`trigger "${name}" plays "${verbName}", which is not a verb`);
        lines.push(`    PRESET_VERB(${v}),  // ${name}: ${verbs[v]!.slug}`);
    }
    return `/// The verb each \`VerbSystem::Trigger\` plays, in that enum's order.
static constexpr VerbSystem::Verb kTriggerVerbs[] = {
${lines.join("\n")}
};`;
}

function emitEmotionSim(config: FaceConfigState): string {
    const s = config.emotionSim;
    return `static constexpr EmotionSimConfig kEmotionSim = {
    ${fmtCppFloatLiteral(s.tau_ms_activation)},  // tau_ms_activation
    ${fmtCppFloatLiteral(s.tau_ms_valence)}, // tau_ms_valence
    ${fmtCppFloatLiteral(s.tau_ms_raw_follow)},    // tau_ms_raw_follow
    ${fmtCppFloatLiteral(s.snap_hysteresis_dist)},    // snap_hysteresis_dist
    ${s.snap_hysteresis_hold_ms},      // snap_hysteresis_hold_ms
    ${fmtCppFloatLiteral(s.dist_sq_tie_eps)},    // dist_sq_tie_eps
    ${fmtCppFloatLiteral(s.baseline_activation)},     // baseline_activation
};`;
}

function emitFrameAnim(config: FaceConfigState): string {
    const f = config.frameAnim;
    return `static constexpr FrameAnimConfig kFrameAnim = {
    ${fmtCppFloatLiteral(f.mood_ring_tau_ms)}, // mood_ring_tau_ms
    ${fmtCppFloatLiteral(f.emotion_geometry_smooth_tau_ms)}, // emotion_geometry_smooth_tau_ms
    ${f.tick_interval_ms},     // tick_interval_ms
    ${f.tick_interval_stream_ms},     // tick_interval_stream_ms
    ${f.thinking_flip_dur_ms},    // thinking_flip_dur_ms
    ${f.thinking_flip_min_ms},    // thinking_flip_min_ms
    ${f.thinking_flip_max_ms},    // thinking_flip_max_ms
    ${f.progress_fade_ms},    // progress_fade_ms
    ${f.effects_fade_ms},    // effects_fade_ms
    ${f.breath_period_ms},   // breath_period_ms
    ${fmtCppFloatLiteral(f.breath_eye_amp_px)},   // breath_eye_amp_px
    ${fmtCppFloatLiteral(f.breath_mouth_scale)},   // breath_mouth_scale
    ${f.emotion_bob_amp_follow_arm},      // emotion_bob_amp_follow_arm
    ${f.default_blink_close_ms},     // default_blink_close_ms
    ${f.default_blink_open_ms},     // default_blink_open_ms
    ${f.default_gaze_move_ms},     // default_gaze_move_ms
    ${f.invalid_gaze_reroll_fallback_ms},   // invalid_gaze_reroll_fallback_ms
};`;
}

export function emitBuiltinPresetH(config: FaceConfigState): string {
    const verbs = presetVerbs(config);
    if (config.emotionNames.length > kMaxEmotions) {
        throw new Error(`at most ${kMaxEmotions} emotions`);
    }
    if (verbs.length - 1 > kMaxVerbs) throw new Error(`at most ${kMaxVerbs} verbs`);

    return `#pragma once

/**
 * @file BuiltinPreset.generated.h
 * @brief The built-in face preset's data. GENERATED by the face editor
 *        (Save, or \`npm run emit-config\`): do not edit by hand.
 *
 * Data only: the types, the capacities and the \`Preset\` these tables are
 * gathered into are in \`FacePreset.h\`. Included by \`FacePreset.cpp\` and
 * nowhere else; everything else reads the tables through
 * \`FaceConfig::active()\`.
 */

#include "FacePreset.h"

namespace FaceConfig {
namespace Builtin {

#define PRESET_EXPR(I) ((Face::Expression)(I))
#define PRESET_EMOTION(I) ((EmotionSystem::NamedEmotion)(I))
#define PRESET_VERB(I) ((VerbSystem::Verb)(I))

// ─── Expressions: one row per emotion and per verb ───────────────────────

static constexpr const char* kExpressionNames[] = {
${stringRows(config.expressions.map(expressionToFirmwareSlug), 6)}
};

${emitExpressionFlags(config)}

#define FACE_P(V, S) ::Face::ParamI16{ (int16_t)(V), (uint8_t)(S) }
#define FACE_PZ ::Face::ParamI16{ 0, 0 }
${emitEmptyRowMacro()}
${emitBaseTargets(config)}
#undef FACE_ROW_EMPTY
#undef FACE_PZ
#undef FACE_P

${emitIdleAnim(config)}

// ─── Emotions ────────────────────────────────────────────────────────────

static constexpr const char* kEmotionNames[] = {
${stringRows(config.emotionNames, 6)}
};

${emitEmotionPoints(config)}

/// When two emotions are as near as each other, the earlier one here wins.
${emitPickOrder(config)}

/// Each emotion's row in the expression tables.
${emitEmotionExpressions(config)}

/// The emotion the mood rests at.
static constexpr EmotionSystem::NamedEmotion kRestingEmotion = ${emotion(config, restingEmotionIndex(config))};

// Delaunay triangulation of the emotion points, for blending between them.
${emitTriangulation(config)}

// ─── Verbs (index 0 is "none") ───────────────────────────────────────────

${emitVerbTables(config, verbs)}

${emitVerbTimelines(config)}

// A verb's notes for the speaker; a robot without one ignores them.
${emitVerbSounds(config)}

${emitTriggerVerbs(config, verbs)}

// ─── General ─────────────────────────────────────────────────────────────

${emitEmotionSim(config)}

${emitFrameAnim(config)}

static constexpr VerbSimConfig kVerbSim = {
    ${config.verbSim.strain_delay_ms}, // strain_delay_ms
    ${config.verbSim.default_overlay_duration_ms}, // default_overlay_duration_ms
};

static constexpr Rgb kBackground = {${config.colours.background.join(", ")}};
static constexpr Rgb kForeground = {${config.colours.foreground.join(", ")}};

#undef PRESET_VERB
#undef PRESET_EMOTION
#undef PRESET_EXPR

// What the editor wrote this data for. A firmware with other limits must not
// build with it.
static_assert((size_t)Face::FieldIndex::Count == ${FieldIndex.Count}, "a row has ${FieldIndex.Count} fields");
static_assert(kVerbKeyframeOverridesMax == ${config.verbKeyframeOverridesMax}, "overrides per keyframe");
static_assert(kVerbKeyframesMax == ${config.verbKeyframesMax}, "keyframes per verb");
static_assert(kVerbSoundNotesMax == ${kVerbSoundNotesMax}, "notes per verb");
static_assert(kSoundMidiMin == ${kSoundMidiMin} && kSoundMidiMax == ${kSoundMidiMax}, "note range");
static_assert(kMaxEmotions == ${kMaxEmotions} && kMaxVerbs == ${kMaxVerbs}, "preset capacity");

}  // namespace Builtin
}  // namespace FaceConfig
`;
}
