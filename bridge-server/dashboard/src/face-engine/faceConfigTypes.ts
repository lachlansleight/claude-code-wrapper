/**
 * A preset's tables as the engine holds them: enums, row types, and helpers.
 * The data comes from a preset's document (`preset-document/snapshot.ts`).
 */

export enum FieldIndex {
    EyeDy = 0,
    EyeRx,
    EyeOpenAmt,
    EyeArcAmt,
    EyeThick,
    EyeWaveAmp,
    EyeWaveFreq,
    EyeWaveSpeed,
    PupilDx,
    PupilDy,
    PupilR,
    MouthDy,
    MouthRx,
    MouthOpenAmt,
    MouthArcAmt,
    MouthThick,
    MouthWaveAmp,
    MouthWaveFreq,
    MouthWaveSpeed,
    FaceRot,
    FaceY,
    RingR,
    RingG,
    RingB,
    ArmMinDeg,
    ArmMaxDeg,
    ArmPeriodMs,
    ArmIntervalMs,
    LedBrightness,
    LedSpotBrightness,
    LedSpotSize,
    LedSpotPos,
    Count = 32,
}

export interface ParamI16 {
    value: number;
    strength: number;
}

export const P = (value: number, strength = 100): ParamI16 => ({
    value,
    strength,
});

export type FaceParamsIndexed = readonly ParamI16[];

export const kVerbKeyframeOverridesMax = 32 as const;
export const kVerbKeyframesMax = 16 as const;

export interface KeyframeOverride {
    field: FieldIndex;
    targetValue: number;
    strength: number;
}

export interface VerbKeyframe {
    time_ms: number;
    override_count: number;
    overrides: readonly KeyframeOverride[];
}

/** Oscillator shape of a note's tone (firmware `FaceConfig::SoundWave`). */
export enum SoundWave {
    Sine = 0,
    Triangle,
    Square,
    Saw,
}

/** Lowest and highest note the piano roll offers (C2 to C6). */
export const kSoundMidiMin = 36 as const;
export const kSoundMidiMax = 84 as const;
/** Most notes one verb can hold (firmware `FaceConfig::kVerbSoundNotesMax`). */
export const kVerbSoundNotesMax = 48 as const;
/** Voices the robot's synth can sound at once. */
export const kSoundVoiceCount = 4 as const;

/**
 * One note on a verb's timeline. Times are in ms and levels in percent, as
 * the firmware stores them. A note sounds a tone at `amplitude` and, when
 * `noise` is above zero, pitched noise at that level on a second voice; with
 * `amplitude` at zero it is noise alone, on one voice.
 */
export interface VerbNote {
    start_ms: number;
    duration_ms: number;
    /** MIDI note number, `kSoundMidiMin`..`kSoundMidiMax`. */
    midi: number;
    wave: SoundWave;
    /** Tone level, 0..100. */
    amplitude: number;
    /** Noise level, 0..100. */
    noise: number;
    attack_ms: number;
    decay_ms: number;
    /** Level held after the decay, 0..100 (percent of the note's level). */
    sustain: number;
    release_ms: number;
}

export interface VerbTimeline {
    /** `Face::Expression` table index. */
    verb: number;
    loop_duration_ms: number;
    keyframe_count: number;
    keyframes: readonly VerbKeyframe[];
    /** True: the notes repeat with the animation. False: they play once, when the verb starts. */
    sound_loop: boolean;
    notes: readonly VerbNote[];
}

/** Same sentinel as firmware `FaceConfig::kBobAmpFollowEmotionArm` (int16 0x8000). */
export const BOB_AMP_FOLLOW_EMOTION_ARM = -32768;

export enum GazeStyle {
    Off = 0,
    IdleRandom,
    Orbit,
    ScanX,
}

export interface IdleAnimRow {
    blink_period_min_ms: number;
    blink_period_max_ms: number;
    blink_close_ms: number;
    blink_open_ms: number;
    bob_amplitude_px: number;
    gaze_style: GazeStyle;
    gaze_move_ms: number;
    gaze_rand_span_x: number;
    gaze_rand_span_y: number;
    gaze_reroll_min_ms: number;
    gaze_reroll_max_ms: number;
    gaze_scan_period_ms: number;
    gaze_amp_x: number;
    gaze_amp_y: number;
}

export interface EmotionSimConfig {
    tau_ms_activation: number;
    tau_ms_valence: number;
    tau_ms_raw_follow: number;
    snap_hysteresis_dist: number;
    snap_hysteresis_hold_ms: number;
    dist_sq_tie_eps: number;
    baseline_activation: number;
}

export interface FrameAnimConfig {
    mood_ring_tau_ms: number;
    emotion_geometry_smooth_tau_ms: number;
    tick_interval_ms: number;
    tick_interval_stream_ms: number;
    thinking_flip_dur_ms: number;
    thinking_flip_min_ms: number;
    thinking_flip_max_ms: number;
    progress_fade_ms: number;
    effects_fade_ms: number;
    breath_period_ms: number;
    breath_eye_amp_px: number;
    breath_mouth_scale: number;
    emotion_bob_amp_follow_arm: number;
    default_blink_close_ms: number;
    default_blink_open_ms: number;
    default_gaze_move_ms: number;
    invalid_gaze_reroll_fallback_ms: number;
}

export interface VerbSimConfig {
    strain_delay_ms: number;
    default_overlay_duration_ms: number;
}

export interface MotionRuntimeConfig {
    default_static_slew_ms: number;
    default_drift_slew_ms: number;
}

export interface EmotionPoint {
    v: number;
    a: number;
}

/** Most emotions and verbs a preset may hold (the firmware's `FaceConfig::kMaxEmotions` / `kMaxVerbs`). */
export const kMaxEmotions = 32;
export const kMaxVerbs = 24;

/**
 * The situations the firmware plays a verb for, in the order of its
 * `VerbSystem::Trigger` enum (which starts with None, so a trigger's value
 * there is its index here plus one). A preset says which verb each plays.
 */
export const TRIGGER_NAMES = [
    "thinking",
    "reading",
    "writing",
    "executing",
    "straining",
    "asleep",
    "waking",
    "attention",
    "celebrating",
] as const;

export type TriggerName = (typeof TRIGGER_NAMES)[number];

/** Each trigger's verb, as that verb's expression name ("VerbThinking"), or null for none. */
export type TriggerVerbs = Record<TriggerName, string | null>;

/** Red, green, blue, each 0..255. */
export type Rgb = [number, number, number];

/** The colours a preset draws with (the mood ring's are per emotion and verb, in their rows). */
export interface PresetColours {
    background: Rgb;
    foreground: Rgb;
}
