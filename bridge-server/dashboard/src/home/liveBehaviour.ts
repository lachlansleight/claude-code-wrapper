/**
 * The firmware's behaviour rules (docs/firmware/EVENT_RULES.md), ported just
 * far enough to mirror a live agent on the site's home page: the session
 * latch, the event → verb/emotion table, the verb tick (overlays, linger,
 * Executing → Straining) and the emotion goal with its decays and held drivers.
 *
 * The firmware is the source of truth (EventRouter.cpp, VerbSystem.cpp,
 * EmotionSystem.cpp, AgentEvents.cpp). This is for display only; if the two
 * drift, fix this to match.
 */

import type { TriggerName } from "../face-engine/faceConfigTypes";

/**
 * What the face is doing, as one of the firmware's triggers (`null` is
 * nothing). Which verb a trigger plays is the preset's business, not this
 * file's: the caller looks it up.
 */
export type Verb = TriggerName | null;

const LINGER_MS = 1000;
const OVERLAY_MS = 1500;
const CELEBRATE_MS = 3000;
const CROSSFADE_MS = 500;
const STRAIN_DELAY_MS = 5000;
const STRAIN_STRESS_DELAY_MS = 30000;
const BLOCKED_V = -0.6;
const STRAIN_V = -0.4;
const ERROR_TURN_V = -0.3;
const TAU_ACTIVATION_MS = 6000;
const TAU_VALENCE_MS = 90000;
const TAU_RAW_MS = 50;
const BASELINE_ACTIVATION = 0.5;

type Frame = { type?: string; [key: string]: unknown };
type Event = { kind?: string; [key: string]: unknown };

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const follow = (from: number, to: number, dtMs: number, tauMs: number) =>
    from + (to - from) * (1 - Math.exp(-dtMs / tauMs));

export class LiveBehaviour {
    private latched: string | null = null;
    private pendingPermission: string | null = null;
    private verb: Verb = null;
    private verbSince = 0;
    private lingerUntil = 0;
    private overlay: { verb: Verb; until: number; post: Verb } | null = null;
    private goal: { v: number; a: number };
    private raw: { v: number; a: number };

    /** Starts from the face's current point, so taking over doesn't jump. */
    constructor(start: { v: number; a: number }) {
        this.goal = { ...start };
        this.raw = { ...start };
    }

    /** The point the face blends at. */
    point(): { v: number; a: number } {
        return { ...this.raw };
    }

    /** The trigger the face shows: an overlay until 500 ms before it ends, then what follows it. */
    effectiveTrigger(now: number): Verb {
        if (this.overlay)
            return now < this.overlay.until - CROSSFADE_MS ? this.overlay.verb : this.overlay.post;
        return this.verb;
    }

    /** Apply one bridge frame. */
    onFrame(frame: Frame, now: number): void {
        if (frame.type === "active_sessions") {
            const ids = Array.isArray(frame.session_ids) ? (frame.session_ids as string[]) : [];
            if (!this.latched && ids.length > 0) this.latched = ids[0]!;
            else if (this.latched && !ids.includes(this.latched)) this.latched = null;
            return;
        }
        if (frame.type !== "agent_event") return;
        const ev = (frame.event ?? {}) as Event;
        const sid =
            typeof frame.session_id === "string" && frame.session_id ? frame.session_id : null;

        if (!sid) {
            if (this.latched) return;
        } else if (!this.latched) {
            this.latched = sid;
        } else if (sid !== this.latched) {
            if (ev.kind !== "turn.started" && ev.kind !== "session.started") return;
            this.latched = sid;
        }

        this.apply(ev, now);
        if (ev.kind === "session.ended" && sid === this.latched) this.latched = null;
    }

    /** The WebSocket dropped. */
    onDisconnect(): void {
        this.latched = null;
        this.pendingPermission = null;
        if (this.verb !== "asleep") this.clearVerb();
    }

    /** Advance the verb and emotion state; call every frame. */
    tick(now: number, dtMs: number): void {
        this.tickVerb(now);

        const strainHeld =
            this.verb === "straining" && now - this.verbSince >= STRAIN_STRESS_DELAY_MS
                ? STRAIN_V
                : null;
        const permissionHeld = this.pendingPermission ? BLOCKED_V : null;
        const held = [permissionHeld, strainHeld]
            .filter((t): t is number => t !== null)
            .sort((x, y) => Math.abs(y) - Math.abs(x))[0];

        if (this.goal.a > BASELINE_ACTIVATION) {
            this.goal.a = follow(this.goal.a, BASELINE_ACTIVATION, dtMs, TAU_ACTIVATION_MS);
        }
        this.goal.v = follow(this.goal.v, held ?? 0, dtMs, TAU_VALENCE_MS);
        this.raw.v = follow(this.raw.v, this.goal.v, dtMs, TAU_RAW_MS);
        this.raw.a = follow(this.raw.a, this.goal.a, dtMs, TAU_RAW_MS);
    }

    private apply(ev: Event, now: number): void {
        switch (ev.kind) {
            case "session.started":
                this.fireOverlay("waking", OVERLAY_MS, now, null);
                this.goal = { v: 0.6, a: 0.6 };
                break;
            case "session.ended":
                this.pendingPermission = null;
                this.setVerb("asleep", now);
                break;
            case "turn.started":
                this.pendingPermission = null;
                if (this.verb === "asleep")
                    this.fireOverlay("waking", OVERLAY_MS, now, "thinking");
                else this.setVerb("thinking", now);
                break;
            case "activity.started": {
                const kind = String((ev.activity as { kind?: unknown } | undefined)?.kind ?? "");
                const writes =
                    kind === "file.write" || kind === "file.delete" || kind === "notebook.edit";
                this.setVerb(
                    kind === "shell.exec"
                        ? "executing"
                        : writes
                          ? "writing"
                          : "reading",
                    now
                );
                break;
            }
            case "activity.finished":
            case "activity.failed":
                this.lingerUntil = now + LINGER_MS;
                break;
            case "turn.ended":
                this.pendingPermission = null;
                if (ev.cause === "error") {
                    this.clearVerb();
                    this.impulse(ERROR_TURN_V, 0);
                } else if (ev.cause === "aborted") {
                    this.clearVerb();
                } else {
                    this.fireOverlay("celebrating", CELEBRATE_MS, now, null);
                    this.impulse(0.7, 0.9);
                }
                break;
            case "notification":
                if (typeof ev.text === "string" && ev.text.startsWith("Claude needs")) {
                    this.fireOverlay("attention", OVERLAY_MS, now);
                }
                break;
            case "permission.requested":
                if (typeof ev.request_id === "string") this.pendingPermission = ev.request_id;
                break;
            case "permission.resolved":
                if (ev.request_id === this.pendingPermission) this.pendingPermission = null;
                break;
        }
    }

    private tickVerb(now: number): void {
        if (this.overlay && now >= this.overlay.until) {
            this.verb = this.overlay.post;
            // Its time counts from when it began to show, as in the firmware.
            this.verbSince = this.overlay.until - CROSSFADE_MS;
            this.lingerUntil = 0;
            this.overlay = null;
            return;
        }
        if (this.lingerUntil && now >= this.lingerUntil) {
            this.lingerUntil = 0;
            if (this.verb !== null && this.verb !== "asleep") {
                this.verb = "thinking";
                this.verbSince = now;
            }
        }
        if (this.verb === "executing" && now - this.verbSince >= STRAIN_DELAY_MS) {
            this.verb = "straining";
            this.verbSince = now;
        }
    }

    private setVerb(verb: Verb, now: number): void {
        this.overlay = null;
        this.verb = verb;
        this.verbSince = now;
        this.lingerUntil = 0;
    }

    private clearVerb(): void {
        this.overlay = null;
        this.verb = null;
        this.lingerUntil = 0;
    }

    /** Play `verb` for `ms`, then `post` (or, if omitted, the verb current now). */
    private fireOverlay(verb: Verb, ms: number, now: number, post?: Verb): void {
        this.overlay = {
            verb,
            until: now + Math.max(ms, CROSSFADE_MS + 1),
            post: post === undefined ? this.verb : post,
        };
    }

    private impulse(dv: number, da: number): void {
        this.goal.v = clamp(this.goal.v + dv, -1, 1);
        this.goal.a = clamp(this.goal.a + da, 0, 1);
    }
}
