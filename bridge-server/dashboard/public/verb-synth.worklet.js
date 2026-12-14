// @ts-check
// The robot's four-voice synth, for the Face Editor's sound preview.
//
// A line-for-line port of robot/sultana-bot-v4/src/audio/Synth.cpp, run as an
// AudioWorklet so it keeps time on the audio thread: change one, change the
// other. Plain JavaScript in public/ because a worklet is loaded by URL, not
// through the bundler (scripts/build-dashboard.mjs copies it into the built
// site). The page sends it the same requests the firmware's main loop sends
// its speaker task (src/editor/lib/verbSoundPreview.ts):
//
//   { type: "noteOn", params, tag, holdMs }   params: { wave, freqHz, level,
//   { type: "noteOff", tag }                            attackMs, decayMs,
//   { type: "allNotesOff" }                             sustain, releaseMs }
//   { type: "reset" }                         wave: 0 sine, 1 triangle,
//   { type: "gain", gain }                          2 square, 3 saw, 4 noise

const VOICE_COUNT = 4;
const MIN_RAMP_MS = 3;
const SINE_SIZE = 1024;
const MIX_GAIN = 0.5;
const GAIN_RAMP_MS = 10;
const NOISE_STEPS_PER_CYCLE = 16;

const WAVE_SINE = 0;
const WAVE_TRIANGLE = 1;
const WAVE_SQUARE = 2;
const WAVE_SAW = 3;
const WAVE_NOISE = 4;

const STAGE_IDLE = 0;
const STAGE_ATTACK = 1;
const STAGE_DECAY = 2;
const STAGE_SUSTAIN = 3;
const STAGE_RELEASE = 4;

const SINE = new Float32Array(SINE_SIZE + 1);
for (let i = 0; i <= SINE_SIZE; i++) SINE[i] = Math.sin((2 * Math.PI * i) / SINE_SIZE);

/** Square, saw and noise are turned down to sit level with a sine. */
function waveGain(wave) {
    if (wave === WAVE_SQUARE) return 0.5;
    if (wave === WAVE_SAW) return 0.6;
    if (wave === WAVE_NOISE) return 0.7;
    return 1;
}

function clamp01(x) {
    return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Rounds off the step in a square or saw so it does not alias (polyBLEP). */
function polyBlep(t, dt) {
    if (t < dt) {
        t /= dt;
        return t + t - t * t - 1;
    }
    if (t > 1 - dt) {
        t = (t - 1) / dt;
        return t * t + t + t + 1;
    }
    return 0;
}

function xorshift32(x) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x >>> 0;
}

/** A 32-bit state as a level in -1..1, as the firmware reads it. */
function noiseLevel(rng) {
    return (rng | 0) / 2147483648;
}

/** Gentle limiter: straight for small signals, flat by full scale. */
function softClip(x) {
    if (x >= 1) return 1;
    if (x <= -1) return -1;
    return 1.5 * x - 0.5 * x * x * x;
}

function newVoice() {
    return {
        stage: STAGE_IDLE,
        wave: WAVE_SINE,
        tag: 0,
        level: 0,
        sustain: 1,
        phase: 0,
        phaseInc: 0,
        env: 0,
        attackInc: 0,
        decayDec: 0,
        releaseFrames: 1,
        releaseDec: 0,
        holdFrames: 0,
        age: 0,
        rng: 1,
        noise: 0,
        hasPending: false,
        pending: null,
        pendingTag: 0,
        pendingHoldMs: 0,
    };
}

class Engine {
    constructor(rate) {
        this.sampleRate = rate;
        this.gain = 1;
        this.gainTarget = 1;
        this.gainStep = 1000 / (GAIN_RAMP_MS * rate);
        this.noiseSeed = 0x9e3779b9;
        this.voices = [];
        this.reset();
    }

    framesFor(ms) {
        const frames = ((ms < MIN_RAMP_MS ? MIN_RAMP_MS : ms) * this.sampleRate) / 1000;
        return frames < 1 ? 1 : frames;
    }

    start(v, p, tag, holdMs) {
        v.stage = STAGE_ATTACK;
        v.wave = p.wave;
        v.tag = tag;
        v.level = clamp01(p.level) * waveGain(p.wave);
        v.sustain = clamp01(p.sustain);
        v.phase = 0;
        let cyclesPerFrame = p.freqHz / this.sampleRate;
        if (p.wave === WAVE_NOISE) cyclesPerFrame *= NOISE_STEPS_PER_CYCLE;
        const limit = p.wave === WAVE_NOISE ? 1 : 0.45;
        v.phaseInc = cyclesPerFrame < 0 ? 0 : cyclesPerFrame > limit ? limit : cyclesPerFrame;
        v.env = 0;
        v.attackInc = 1 / this.framesFor(p.attackMs);
        v.decayDec = (1 - v.sustain) / this.framesFor(p.decayMs);
        v.releaseFrames = this.framesFor(p.releaseMs);
        v.releaseDec = 0;
        v.holdFrames = holdMs === 0 ? 0 : Math.floor((holdMs * this.sampleRate) / 1000) + 1;
        v.age = 0;
        this.noiseSeed = xorshift32(this.noiseSeed);
        v.rng = this.noiseSeed;
        v.noise = noiseLevel(v.rng);
        v.hasPending = false;
    }

    release(v, frames) {
        if (v.env <= 0) {
            v.stage = STAGE_IDLE;
            return;
        }
        v.stage = STAGE_RELEASE;
        v.releaseDec = v.env / frames;
        v.holdFrames = 0;
    }

    noteOn(params, tag, holdMs) {
        if (!(params.level > 0) || !(params.freqHz > 0)) return;

        for (const v of this.voices) {
            if (v.stage === STAGE_IDLE && !v.hasPending) {
                this.start(v, params, tag, holdMs);
                return;
            }
        }

        // All busy: take the quietest voice that is fading out, else the one
        // that has sounded longest, and fade it quickly.
        let victim = null;
        for (const v of this.voices) {
            if (v.stage !== STAGE_RELEASE) continue;
            if (!victim || v.env < victim.env) victim = v;
        }
        if (!victim) {
            for (const v of this.voices) {
                if (!victim || v.age > victim.age) victim = v;
            }
        }
        this.release(victim, this.framesFor(MIN_RAMP_MS));
        victim.hasPending = true;
        victim.pending = params;
        victim.pendingTag = tag;
        victim.pendingHoldMs = holdMs;
    }

    noteOff(tag) {
        for (const v of this.voices) {
            if (v.hasPending && v.pendingTag === tag) v.hasPending = false;
            if (v.tag !== tag) continue;
            if (v.stage === STAGE_ATTACK || v.stage === STAGE_DECAY || v.stage === STAGE_SUSTAIN) {
                this.release(v, v.releaseFrames);
            }
        }
    }

    allNotesOff() {
        for (const v of this.voices) {
            v.hasPending = false;
            if (v.stage === STAGE_ATTACK || v.stage === STAGE_DECAY || v.stage === STAGE_SUSTAIN) {
                this.release(v, v.releaseFrames);
            }
        }
    }

    reset() {
        this.voices = [];
        for (let i = 0; i < VOICE_COUNT; i++) this.voices.push(newVoice());
    }

    idle() {
        for (const v of this.voices) {
            if (v.stage !== STAGE_IDLE || v.hasPending) return false;
        }
        return true;
    }

    setGain(gain) {
        this.gainTarget = clamp01(gain);
        if (this.idle()) this.gain = this.gainTarget;
    }

    nextSample() {
        let sum = 0;
        for (const v of this.voices) {
            if (v.stage === STAGE_IDLE) {
                if (!v.hasPending) continue;
                this.start(v, v.pending, v.pendingTag, v.pendingHoldMs);
            }

            if (v.stage === STAGE_ATTACK) {
                v.env += v.attackInc;
                if (v.env >= 1) {
                    v.env = 1;
                    v.stage = STAGE_DECAY;
                }
            } else if (v.stage === STAGE_DECAY) {
                v.env -= v.decayDec;
                if (v.env <= v.sustain) {
                    v.env = v.sustain;
                    v.stage = v.sustain > 0 ? STAGE_SUSTAIN : STAGE_IDLE;
                }
            } else if (v.stage === STAGE_RELEASE) {
                v.env -= v.releaseDec;
                if (v.env <= 0) {
                    v.env = 0;
                    v.stage = STAGE_IDLE;
                }
            }
            if (v.stage === STAGE_IDLE) continue;

            let s = 0;
            const p = v.phase;
            if (v.wave === WAVE_SINE) {
                const x = p * SINE_SIZE;
                const i = Math.floor(x);
                s = SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
            } else if (v.wave === WAVE_TRIANGLE) {
                s = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
            } else if (v.wave === WAVE_SQUARE) {
                let half = p + 0.5;
                if (half >= 1) half -= 1;
                s = (p < 0.5 ? 1 : -1) + polyBlep(p, v.phaseInc) - polyBlep(half, v.phaseInc);
            } else if (v.wave === WAVE_SAW) {
                s = 2 * p - 1 - polyBlep(p, v.phaseInc);
            } else {
                s = v.noise;
            }
            sum += s * v.env * v.level;

            v.phase += v.phaseInc;
            if (v.phase >= 1) {
                v.phase -= 1;
                if (v.wave === WAVE_NOISE) {
                    v.rng = xorshift32(v.rng);
                    v.noise = noiseLevel(v.rng);
                }
            }
            v.age++;
            if (v.holdFrames !== 0 && --v.holdFrames === 0) this.release(v, v.releaseFrames);
        }

        if (this.gain < this.gainTarget) {
            this.gain = Math.min(this.gainTarget, this.gain + this.gainStep);
        } else if (this.gain > this.gainTarget) {
            this.gain = Math.max(this.gainTarget, this.gain - this.gainStep);
        }
        return softClip(sum * MIX_GAIN) * this.gain;
    }
}

class VerbSynthProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        // `sampleRate` is the audio thread's global: the output device's rate.
        this.engine = new Engine(sampleRate);
        this.port.onmessage = e => {
            const m = e.data;
            if (m.type === "noteOn") this.engine.noteOn(m.params, m.tag, m.holdMs || 0);
            else if (m.type === "noteOff") this.engine.noteOff(m.tag);
            else if (m.type === "allNotesOff") this.engine.allNotesOff();
            else if (m.type === "reset") this.engine.reset();
            else if (m.type === "gain") this.engine.setGain(m.gain);
        };
    }

    process(_inputs, outputs) {
        const out = outputs[0];
        if (!out || !out[0]) return true;
        const first = out[0];
        for (let i = 0; i < first.length; i++) first[i] = this.engine.nextSample();
        for (let c = 1; c < out.length; c++) out[c].set(first);
        return true;
    }
}

registerProcessor("verb-synth", VerbSynthProcessor);
