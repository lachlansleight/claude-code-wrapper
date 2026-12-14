/**
 * The colours the preview draws with. The frame controller sets both from
 * the face config's `colours`, as the firmware takes them from its preset;
 * these are only what shows before a config is applied.
 */
const DEFAULTS: Record<string, [number, number, number]> = {
    background: [0, 0, 0],
    foreground: [255, 255, 255],
};

export interface RobotSettings {
    rgb(name: string): [number, number, number];
    set(name: string, r: number, g: number, b: number): void;
    version(): number;
    keys(): string[];
}

export function createRobotSettings(): RobotSettings {
    const colors: Record<string, [number, number, number]> = JSON.parse(
        JSON.stringify(DEFAULTS)
    ) as Record<string, [number, number, number]>;
    let version = 1;
    return {
        rgb(name: string): [number, number, number] {
            return colors[name] ?? [0, 0, 0];
        },
        set(name: string, r: number, g: number, b: number): void {
            if (!colors[name]) return;
            colors[name] = [r & 0xff, g & 0xff, b & 0xff];
            version += 1;
        },
        version(): number {
            return version;
        },
        keys(): string[] {
            return Object.keys(DEFAULTS);
        },
    };
}
