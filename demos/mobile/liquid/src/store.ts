/*
 * The state of the interface: the world, its controls, the sound, the window. Components read it, their actions
 * change it, and session.ts brings the changes to the stage. What moves at each frame isn't here.
 */
import { defineStore } from "Store";
import { layoutOf, type Layout } from "./layout.ts";
import { WORLDS } from "./worlds/index.ts";
import { initialValues, type WorldInfo } from "./worlds/world.ts";

export const INFOS: readonly WorldInfo[] = WORLDS.map((world) => world.info);

export interface LiquidState {
    /** The matter is there */
    ready: boolean;
    /** Why it can't be */
    failure: string;
    world: number;
    /** By world */
    presets: number[];
    values: Record<string, number>[];
    /** The knobs are shown */
    tuning: boolean;
    sound: boolean;
    /** Fingers are on the matter: the interface leaves */
    playing: boolean;
    /** Someone touched the matter: no need for a hint anymore */
    played: boolean;
    width: number;
    height: number;
    insets: NidiumInsets;
    /** What it computes, for who wants to know */
    detail: string;
    fps: number;
}

export const useLiquidStore = defineStore("liquid", {
    state: (): LiquidState => ({
        ready: false,
        failure: "",
        world: 0,
        presets: INFOS.map(() => 0),
        values: INFOS.map(initialValues),
        tuning: false,
        sound: true,
        playing: false,
        played: false,
        width: window.innerWidth,
        height: window.innerHeight,
        insets: { ...window.safeAreaInsets },
        detail: "",
        fps: 0
    }),

    getters: {
        info(state): WorldInfo {
            return INFOS[state.world];
        },
        preset(state): number {
            return state.presets[state.world];
        },
        /** The color of the matter, which the controls take */
        accent(state): string {
            return INFOS[state.world].presets[state.presets[state.world]].colors[0];
        },
        /** The color of what is written on the matter */
        ink(state): string {
            return INFOS[state.world].presets[state.presets[state.world]].bright ? "#1b2030" : "#ffffff";
        },
        layout(state): Layout {
            return layoutOf(state.width, state.height, state.insets);
        }
    },

    actions: {
        setWorld(index: number): void {
            this.world = index;
        },
        setPreset(index: number): void {
            this.presets[this.world] = index;
        },
        setValue(key: string, value: number): void {
            this.values[this.world][key] = value;
        },
        /** The controls of this world as they were */
        resetValues(): void {
            Object.assign(this.values[this.world], initialValues(INFOS[this.world]));
        },
        toggleTuning(): void {
            this.tuning = !this.tuning;
        },
        toggleSound(): void {
            this.sound = !this.sound;
        },
        /** What the window says of itself */
        readWindow(): void {
            this.width = window.innerWidth;
            this.height = window.innerHeight;
            this.insets = { ...window.safeAreaInsets };
        }
    }
});

export type LiquidStore = ReturnType<typeof useLiquidStore>;
