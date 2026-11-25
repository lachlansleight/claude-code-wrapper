/** Client for the bridge's HTTP API and WebSocket feed. */

import type { ParsedLogEvent } from "./logReplay";

export const BRIDGE_HTTP_BASE_KEY = "claude-code-wrapper.bridge_http_base";

export function normalizeBridgeBase(raw: string | null): string {
    const s = (raw || "").trim().replace(/\/+$/, "");
    return s || "http://localhost:8787";
}

export function bridgeBase(): string {
    if (typeof window === "undefined") return "http://localhost:8787";
    try {
        return normalizeBridgeBase(localStorage.getItem(BRIDGE_HTTP_BASE_KEY));
    } catch {
        return "http://localhost:8787";
    }
}

/** Fired on `window` when `setBridgeBase` changes the address. */
export const BRIDGE_BASE_CHANGE_EVENT = "bridge-base-change";

/** Remember another bridge address for every page of the editor. */
export function setBridgeBase(raw: string): string {
    const base = normalizeBridgeBase(raw);
    try {
        localStorage.setItem(BRIDGE_HTTP_BASE_KEY, base);
    } catch {
        // Storage blocked: the address applies to this page load only.
    }
    window.dispatchEvent(new Event(BRIDGE_BASE_CHANGE_EVENT));
    return base;
}

export function bridgeToken(): string {
    return process.env.NEXT_PUBLIC_BRIDGE_TOKEN || "";
}

/** The bridge's WebSocket feed (`/ws?token=…`), on the same host as `bridgeBase()`. */
export function bridgeWsUrl(): string {
    const url = new URL(bridgeBase());
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.search = "";
    url.searchParams.set("token", bridgeToken());
    return url.toString();
}

/** `GET` a bridge JSON endpoint; null if the bridge can't be reached or answers with an error. */
export async function getBridgeJson<T>(path: string): Promise<T | null> {
    const token = bridgeToken();
    try {
        const res = await fetch(bridgeBase() + path, {
            headers: token ? { Authorization: "Bearer " + token } : {},
        });
        if (!res.ok) return null;
        return (await res.json()) as T;
    } catch {
        return null;
    }
}

/**
 * Inject already-parsed agent events as if an agent sent them
 * (`POST /hooksRaw/:agent`). The bridge tracks sessions and permissions from
 * them exactly as it does for real hooks.
 */
export function postAgentEvents(agent: string, events: ParsedLogEvent[]): Promise<Response | null> {
    return postBridge(`/hooksRaw/${encodeURIComponent(agent)}`, { events });
}

export type BridgeDisplayMode = "face" | "text" | "debug";

/** Switch robot scene via `POST /api/raw/config/display-mode` (face / text / debug). */
export function postDisplayMode(mode: BridgeDisplayMode): Promise<Response | null> {
    return postRaw("/api/raw/config/display-mode", { display_mode: mode });
}

/**
 * Enable/disable arm (servo) movement via `POST /api/raw/config/motors-disabled`.
 * `true` holds the servo centred; the value is persisted in device NVS and survives reboot.
 */
export function postMotorsDisabled(disabled: boolean): Promise<Response | null> {
    return postRaw("/api/raw/config/motors-disabled", { motors_disabled: disabled });
}

/** `POST` to one of the bridge's `/api/raw/*` routes, which it broadcasts to the robot and the app. */
export function postRaw(path: string, body: unknown): Promise<Response | null> {
    return postBridge(path, body);
}

/** `POST` JSON to any bridge route with the token; null if the bridge can't be reached. */
export async function postBridge(path: string, body: unknown): Promise<Response | null> {
    const url = bridgeBase() + path;
    const token = bridgeToken();
    try {
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
        };
        if (token) headers.Authorization = "Bearer " + token;
        const res = await fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify(body ?? {}),
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            console.warn("raw POST failed", res.status, res.statusText, url, text);
        }
        return res;
    } catch (e) {
        console.warn("raw POST error", url, e);
        return null;
    }
}
