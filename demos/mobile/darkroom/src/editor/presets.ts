/* The presets the user saved, in the private storage of the application. */
import type { Preset } from "../store.ts";
import { writeFile } from "./export.ts";

const PATH = "private://presets.json";

export function loadPresets(): Preset[] {
    try {
        /* Looked up first: opening a file that is not there writes an error */
        if (!File.listFiles("private://").some((name) => name.endsWith("presets.json"))) return [];
        const file = new File(PATH);
        file.openSync("r");
        const text = new TextDecoder().decode(file.readSync() as ArrayBuffer);
        file.closeSync();
        const list: unknown = JSON.parse(text);
        return Array.isArray(list) ? list as Preset[] : [];
    } catch {
        return [];
    }
}

export function savePresets(presets: Preset[]): void {
    writeFile(PATH, JSON.stringify(presets));
}
