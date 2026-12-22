/*
    What the person chose, read when the application starts and kept when it changes. It's with the chats, in the storage of
    their profile: two windows open at once on one machine are two persons.
*/

import type { KeyValue } from "./net/shelf.ts";
import type { AppStore } from "./store.ts";

const KEY = "settings";
const KEPT = ["look", "wall", "sound", "nick", "color", "server", "mode"] as const;

export function keepSettings(store: AppStore, storage: KeyValue): void {
    const chosen = (): Partial<AppStore> => Object.fromEntries(KEPT.map((name) => [name, store[name]]));
    try {
        store.$patch(JSON.parse(String(storage.get(KEY) || "{}")));
    } catch (e) {
        console.error(`[tern] the settings can't be read: ${(e as Error).message}`);
    }
    watch(() => JSON.stringify(chosen()), (text: string) => storage.set(KEY, text));
}
