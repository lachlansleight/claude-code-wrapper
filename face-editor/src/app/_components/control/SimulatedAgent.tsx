"use client";

import { useState } from "react";
import { postAgentEvents } from "../../_lib/face-editor/bridge";
import type { ParsedLogEvent } from "../../_lib/face-editor/logReplay";
import { Btn, INPUT_CLASS, Row, Section, describe } from "./ui";

type ActivitySlot = "read" | "write" | "run";

interface ActivityRef {
    id: string;
    kind: string;
    tool: string;
    summary: string;
}

const ACTIVITIES: Record<ActivitySlot, { label: string; kind: string; tool: string; summary: string }> = {
    read: { label: "Read", kind: "file.read", tool: "Read", summary: "src/index.ts" },
    write: { label: "Write", kind: "file.write", tool: "Edit", summary: "src/index.ts" },
    run: { label: "Run", kind: "shell.exec", tool: "Bash", summary: "npm test" },
};

function uid(prefix: string): string {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Plays a fake agent through the bridge (`POST /hooksRaw/simulator`), so the
 * robot and the app run their whole event pipeline: latching the session,
 * verbs, emotions, the permission pull. Unlike the Emotions/Verbs buttons in
 * the editor, which set the face directly.
 */
export function SimulatedAgent(): JSX.Element {
    const [sessionId, setSessionId] = useState("simulator");
    const [sessionOn, setSessionOn] = useState(false);
    const [turnId, setTurnId] = useState<string | null>(null);
    const [activities, setActivities] = useState<Record<ActivitySlot, ActivityRef | null>>({
        read: null,
        write: null,
        run: null,
    });
    const [permission, setPermission] = useState<string | null>(null);
    const [status, setStatus] = useState<string | null>(null);

    const send = async (label: string, events: ParsedLogEvent["event"][], turn: string | null = turnId) => {
        const res = await postAgentEvents(
            "simulator",
            events.map(event => ({ event, session_id: sessionId, turn_id: turn ?? undefined }))
        );
        setStatus(await describe(res, label));
        return res?.ok ?? false;
    };

    const startSession = () => send("session.started", [{ kind: "session.started", cause: "startup" }]).then(ok => ok && setSessionOn(true));
    const endSession = () =>
        send("session.ended", [{ kind: "session.ended" }]).then(ok => {
            if (!ok) return;
            setSessionOn(false);
            setTurnId(null);
            setActivities({ read: null, write: null, run: null });
            setPermission(null);
        });

    const startTurn = () => {
        const id = uid("turn");
        void send("turn.started", [{ kind: "turn.started", prompt: "Simulated turn" }], id).then(ok => ok && setTurnId(id));
    };

    /** Finish open activities, then end the turn with a cause. */
    const endTurn = (cause: "completed" | "error" | "aborted") => {
        const open = Object.values(activities).filter((a): a is ActivityRef => a !== null);
        const events: ParsedLogEvent["event"][] = open.map(activity => ({ kind: "activity.finished", activity }));
        events.push({ kind: "turn.ended", cause, ...(cause === "error" ? { error: "simulated_error" } : {}) });
        void send(`turn.ended (${cause})`, events).then(ok => {
            if (!ok) return;
            setTurnId(null);
            setActivities({ read: null, write: null, run: null });
        });
    };

    const toggleActivity = (slot: ActivitySlot) => {
        const open = activities[slot];
        if (open) {
            void send(`${open.kind} finished`, [{ kind: "activity.finished", activity: open }]).then(
                ok => ok && setActivities(cur => ({ ...cur, [slot]: null }))
            );
            return;
        }
        const { kind, tool, summary } = ACTIVITIES[slot];
        const activity = { id: uid("act"), kind, tool, summary };
        void send(`${kind} started`, [{ kind: "activity.started", activity }]).then(
            ok => ok && setActivities(cur => ({ ...cur, [slot]: activity }))
        );
    };

    const askPermission = () => {
        const request_id = uid("perm");
        const activity = { id: uid("act"), kind: "shell.exec", tool: "Bash", summary: "rm -rf build" };
        void send("permission.requested", [
            { kind: "permission.requested", request_id, activity, description: "Simulated: allow Bash to run rm -rf build?" },
        ]).then(ok => ok && setPermission(request_id));
    };

    const answerPermission = (decision: "allow" | "deny") => {
        if (!permission) return;
        void send(`permission.resolved (${decision})`, [
            { kind: "permission.resolved", request_id: permission, decision, scope: "once" },
        ]).then(ok => ok && setPermission(null));
    };

    return (
        <Section
            title="Simulated agent"
            hint="Sends agent events as the “simulator” agent, so the robot reacts as it would to a real one. The robot follows the session that most recently started a turn."
            status={status}
        >
            <label className="flex items-center gap-2 text-[0.75rem] text-face-muted">
                Session id
                <input
                    className={`${INPUT_CLASS} w-40`}
                    value={sessionId}
                    onChange={e => setSessionId(e.target.value.trim() || "simulator")}
                />
                {turnId ? <span className="font-mono">turn {turnId.slice(-6)}</span> : null}
            </label>
            <Row>
                <Btn tone="accent" active={sessionOn} onClick={() => void (sessionOn ? endSession() : startSession())}>
                    {sessionOn ? "End session" : "Start session"}
                </Btn>
                {turnId ? (
                    <>
                        <Btn tone="good" onClick={() => endTurn("completed")} title="cause: completed → Celebrating">
                            End turn
                        </Btn>
                        <Btn tone="bad" onClick={() => endTurn("error")} title="cause: error → mood dip">
                            Fail turn
                        </Btn>
                        <Btn onClick={() => endTurn("aborted")} title="cause: aborted → idle">
                            Stop turn
                        </Btn>
                    </>
                ) : (
                    <Btn tone="accent" onClick={startTurn}>
                        Start turn
                    </Btn>
                )}
            </Row>
            <Row>
                {(Object.keys(ACTIVITIES) as ActivitySlot[]).map(slot => (
                    <Btn key={slot} active={activities[slot] !== null} onClick={() => toggleActivity(slot)}>
                        {activities[slot] ? `Stop ${ACTIVITIES[slot].label.toLowerCase()}` : ACTIVITIES[slot].label}
                    </Btn>
                ))}
            </Row>
            <Row>
                {permission ? (
                    <>
                        <span className="text-[0.75rem] text-amber-200">Waiting for permission</span>
                        <Btn tone="good" onClick={() => answerPermission("allow")}>
                            Allow
                        </Btn>
                        <Btn tone="bad" onClick={() => answerPermission("deny")}>
                            Deny
                        </Btn>
                    </>
                ) : (
                    <Btn tone="amber" onClick={askPermission}>
                        Ask permission
                    </Btn>
                )}
            </Row>
        </Section>
    );
}
