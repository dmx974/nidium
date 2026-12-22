/*
    The state of the interface. Components read it and call its actions; the controller (editor/controller.ts)
    watches it and drives the GPU. The picture itself is never in here: only what describes the edit.
*/
import { ASPECTS, SLIDERS } from "./model/catalog.ts";
import type { ScalarKey, ToolId } from "./model/catalog.ts";
import { fitAspect, oriented } from "./model/geometry.ts";
import { History } from "./model/history.ts";
import { applyPortable, copy, defaults, fullCrop, MASK_MAX, newMask, portable } from "./model/settings.ts";
import type { MaskType, Portable, Settings, Zone } from "./model/settings.ts";

const { defineStore } = require("Store");

export interface PhotoInfo {
    readonly id: string;
    readonly title: string;
    readonly generated: boolean;
    readonly width: number;
    readonly height: number;
}

export interface Preset { readonly name: string; readonly settings: Portable }
export interface StepInfo { readonly id: number; readonly label: string }
export interface Insets { top: number; right: number; bottom: number; left: number }
export type GradeZone = Zone | "split";

export interface State {
    screen: "gallery" | "editor";
    photos: PhotoInfo[];
    photo: PhotoInfo | null;
    /* 0..1 while the picture is being made, null once it is there */
    loading: number | null;
    settings: Settings;
    /* Bumped by every change of the settings: what the renderer watches */
    revision: number;
    tool: ToolId;
    steps: StepInfo[];
    step: number;
    /* The adjustment a tool shows: a hue, a curve, a wheel, a mask */
    hue: number;
    curveChannel: number;
    zone: GradeZone;
    mask: number;
    showMask: boolean;
    /* Before and after: a split that can be dragged, or "before" while the button is held */
    split: boolean;
    holding: boolean;
    /* 0 off, 1 histogram, 2 histogram and clipping warnings */
    scopes: number;
    /* Bumped when thumbnails were drawn */
    thumbs: number;
    presets: Preset[];
    clipboard: Portable | null;
    toast: string;
    exporting: number | null;
    exported: string;
    width: number;
    height: number;
    insets: Insets;
}

export interface Store extends State {
    readonly wide: boolean;
    edit(change: (settings: Settings) => void): void;
    adjust(key: ScalarKey, value: number): void;
    set<K extends keyof Settings>(key: K, value: Settings[K], label: string): void;
    commit(label: string): void;
    undo(): void;
    redo(): void;
    jump(index: number): void;
    start(photo: PhotoInfo): void;
    ready(): void;
    setTool(tool: ToolId): void;
    addMask(type: MaskType): void;
    removeMask(): void;
    setAspect(id: string): void;
    turn(): void;
    mirror(): void;
    resetCrop(): void;
    resetAll(): void;
    copySettings(): void;
    pasteSettings(): void;
    savePreset(): void;
    applyPreset(index: number): void;
    deletePreset(index: number): void;
    say(message: string): void;
}

let history = new History(defaults());
let toastTimer = 0;

/* The crop rectangle of an aspect, in the turned picture */
function frameFor(aspect: string, turn: number, photo: PhotoInfo) {
    const ratio = ASPECTS.find((a) => a.id == aspect)?.ratio ?? 0;
    const [w, h] = oriented({ ...fullCrop(), turn }, photo.width, photo.height);
    return fitAspect(ratio, w, h);
}

export const useStore: () => Store = defineStore("darkroom", {
    state: (): State => ({
        screen: "gallery", photos: [], photo: null, loading: null,
        settings: defaults(), revision: 0, tool: "light", steps: [], step: 0,
        hue: 0, curveChannel: 0, zone: "shadows", mask: 0, showMask: true,
        split: false, holding: false, scopes: 1, thumbs: 0, presets: [], clipboard: null, toast: "",
        exporting: null, exported: "",
        width: window.innerWidth, height: window.innerHeight, insets: { top: 0, right: 0, bottom: 0, left: 0 }
    }),

    getters: {
        /* The panel goes to the side when the window is wide */
        wide: (state: State): boolean => state.width >= 640 && state.width > state.height * 1.05
    },

    actions: {
        edit(this: Store, change: (settings: Settings) => void): void {
            change(this.settings);
            this.revision++;
        },
        adjust(this: Store, key: ScalarKey, value: number): void {
            const def = SLIDERS[key].def, before = this.settings[key];
            if (value === before) return;
            if ((before - def) * (value - def) < 0 || value === def) window.haptic("light");
            this.edit((s) => { s[key] = value; });
        },
        set<K extends keyof Settings>(this: Store, key: K, value: Settings[K], label: string): void {
            this.edit((s) => { s[key] = value; });
            this.commit(label);
        },
        /* One step of the history: called when a gesture ends, never while a finger moves */
        commit(this: Store, label: string): void {
            if (!history.push(copy(this.settings), label)) return;
            syncHistory(this);
        },
        undo(this: Store): void { this.jump(this.step - 1); },
        redo(this: Store): void { this.jump(this.step + 1); },
        jump(this: Store, index: number): void {
            const settings = history.go(index);
            if (!settings) return;
            this.settings = settings;
            this.mask = Math.min(this.mask, Math.max(0, settings.masks.length - 1));
            this.revision++;
            syncHistory(this);
        },

        start(this: Store, photo: PhotoInfo): void {
            this.photo = photo;
            this.screen = "editor";
            this.loading = 0;
            this.settings = defaults();
            this.tool = "light";
            this.split = false;
            this.mask = 0;
            this.exported = "";
        },
        ready(this: Store): void {
            this.loading = null;
            history = new History(copy(this.settings));
            syncHistory(this);
            this.revision++;
        },
        setTool(this: Store, tool: ToolId): void {
            this.tool = tool;
        },

        addMask(this: Store, type: MaskType): void {
            if (this.settings.masks.length >= MASK_MAX) return;
            this.edit((s) => { s.masks.push(newMask(type)); });
            this.mask = this.settings.masks.length - 1;
            this.showMask = true;
            this.commit("New mask");
        },
        removeMask(this: Store): void {
            this.edit((s) => { s.masks.splice(this.mask, 1); });
            this.mask = Math.max(0, this.mask - 1);
            this.commit("Mask removed");
        },

        setAspect(this: Store, id: string): void {
            const photo = this.photo!;
            this.edit((s) => {
                s.crop.aspect = id;
                if (id != "free") s.crop.rect = frameFor(id, s.crop.turn, photo);
            });
            this.commit("Aspect " + id);
        },
        turn(this: Store): void {
            const photo = this.photo!;
            this.edit((s) => {
                s.crop.turn = (s.crop.turn + 1) & 3;
                s.crop.rect = frameFor(s.crop.aspect, s.crop.turn, photo);
            });
            this.commit("Rotate");
        },
        mirror(this: Store): void {
            this.edit((s) => { s.crop.flip = !s.crop.flip; });
            this.commit("Mirror");
        },
        resetCrop(this: Store): void {
            this.edit((s) => { s.crop = fullCrop(); });
            this.commit("Crop reset");
        },
        resetAll(this: Store): void {
            this.edit((s) => { Object.assign(s, defaults()); });
            this.commit("Reset");
        },

        copySettings(this: Store): void {
            this.clipboard = portable(copy(this.settings));
            this.say("Settings copied");
        },
        pasteSettings(this: Store): void {
            if (!this.clipboard) return this.say("Copy the settings of a picture first");
            this.settings = applyPortable(copy(this.settings), copy(this.clipboard));
            this.revision++;
            this.commit("Paste");
            this.say("Settings pasted");
        },
        savePreset(this: Store): void {
            const n = this.presets.reduce((max, p) => Math.max(max, +p.name.split(" ")[1] || 0), 0) + 1;
            this.presets = [...this.presets, { name: "Preset " + n, settings: portable(copy(this.settings)) }].slice(-8);
            this.say("Saved as Preset " + n);
        },
        applyPreset(this: Store, index: number): void {
            const preset = this.presets[index];
            if (!preset) return;
            this.settings = applyPortable(copy(this.settings), copy(preset.settings));
            this.revision++;
            this.commit(preset.name);
        },
        deletePreset(this: Store, index: number): void {
            this.presets = this.presets.filter((_, i) => i != index);
        },

        say(this: Store, message: string): void {
            this.toast = message;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => { this.toast = ""; }, 2200);
        }
    }
});

function syncHistory(store: Store): void {
    store.steps = history.entries.map(({ id, label }) => ({ id, label }));
    store.step = history.index;
}
