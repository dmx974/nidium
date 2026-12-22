/*
 * What is kept from a run to the next: how far the player is, and the settings.
 */
import { newProgress } from "./game/profile.ts";
import type { Progress } from "./game/profile.ts";
import { firstSettings } from "./store.ts";
import type { Settings } from "./store.ts";

export interface Save { progress: Progress; station: number; settings: Settings }

const PATH = "private://santa-coralina-2.json";

export function readSave(): Save {
    const fresh: Save = { progress: newProgress(), station: 1, settings: firstSettings() };
    if (!File.statSync(PATH)) return fresh;
    try {
        const kept = JSON.parse(File.readSync(PATH, { encoding: "utf8" })) as Partial<Save>;
        const settings = { ...fresh.settings, ...kept.settings, volumes: { ...fresh.settings.volumes, ...kept.settings?.volumes } };
        return { ...fresh, ...kept, progress: { ...fresh.progress, ...kept.progress }, settings };
    } catch (_) {
        /* It was cut, or edited */
        return fresh;
    }
}

export function writeSave(save: Save): void {
    const file = new File(PATH);
    file.openSync("w");
    file.writeSync(JSON.stringify(save));
    file.closeSync();
}
