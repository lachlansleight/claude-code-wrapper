/**
 * The editor's line to a real robot. Its emotion and verb buttons, and the
 * blend diagram's "send" switch, can drive whatever follows a bus as well as
 * the preview: the bridge's raw commands (`/api/raw/…`), sent to the bus
 * chosen in the Face Editor's header. With no bus chosen they do nothing.
 *
 * These drive the face a device already has. They are not a preview of
 * unsaved edits: a device only gets those when the preset is saved.
 */

import { api, onBus } from "../../api";

let bus: string | null = null;

/** The bus the editor's buttons also drive, or null for the preview alone. */
export function setEditorBus(next: string | null): void {
    bus = next;
}

export function editorBus(): string | null {
    return bus;
}

/** `POST` one of the bridge's raw commands to the chosen bus. Failures are not the editor's concern. */
export async function postRaw(path: string, body: unknown): Promise<void> {
    if (!bus) return;
    try {
        await api("POST", onBus(path, bus), body);
    } catch {
        // The preview has already shown it; a robot that missed it is not an error here.
    }
}
