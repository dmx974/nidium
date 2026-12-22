/*
 * What the interface shows, in one reactive store. The session (session.ts) writes it, a few times a second at
 * most : nothing here changes at each frame.
 */

import { emptySave, starCount, type LevelRecord, type Result, type Settings } from "./game/progress.ts";
import { ENDLESS } from "./game/levels/index.ts";

const { defineStore } = require("Store");

export type Screen = "loading" | "title" | "map" | "play" | "pause" | "finish" | "over";

export interface Insets { top: number; right: number; bottom: number; left: number }

export interface State {
    screen: Screen;
    /* The world whose colors the interface takes */
    theme: number;
    selected: number;
    level: number;
    seed: number;
    hint: string;
    toast: string;
    clock: string;
    note: string;
    crystals: number;
    total: number;
    distance: number;
    newBest: boolean;
    result: Result;
    records: Array<LevelRecord | null>;
    endlessBest: number;
    settings: Settings;
    loading: { progress: number; message: string };
    width: number;
    height: number;
    insets: Insets;
}

export interface GameStore extends State {
    readonly stars: number;
    readonly wide: boolean;
    /* May the chosen level be played */
    readonly open: boolean;
    $patch(part: Partial<State>): void;
}

export function isOpen(records: Array<LevelRecord | null>, level: number): boolean {
    return level === 0 || level === ENDLESS || !!records[level - 1]?.done;
}

export const useGame: () => GameStore = defineStore("marble", {
    state: (): State => ({
        screen: "loading", theme: 0, selected: 0, level: 0, seed: 1, hint: "", toast: "", clock: "", note: "",
        crystals: 0, total: 0, distance: 0, newBest: false,
        result: { time: 0, bits: 0, best: 0, record: false },
        records: [], endlessBest: 0, settings: emptySave().settings,
        loading: { progress: 0.3, message: "Raising the temples" },
        width: 402, height: 874, insets: { top: 0, right: 0, bottom: 0, left: 0 }
    }),
    getters: {
        stars: (s: State): number => s.records.reduce((n, r) => n + (r ? starCount(r.stars) : 0), 0),
        wide: (s: State): boolean => s.width > s.height,
        open: (s: State): boolean => isOpen(s.records, s.selected)
    }
});

