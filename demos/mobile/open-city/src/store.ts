/*
 * What the interface shows, in one reactive store. The session writes it, a few times a second at most: nothing here
 * changes at each frame.
 */
import { DEFAULT_RECONSTRUCTION, Quality } from "./gpu/quality.ts";
import type { Reconstruction } from "./gpu/quality.ts";
import { Weather } from "./game/clock.ts";
import type { Offer } from "./game/services.ts";
import { Shape } from "./physics/car-types.ts";
import { layoutHud } from "./layout.ts";
import type { ButtonName, HudLayout, Insets } from "./layout.ts";

const { defineStore } = require("Store");

export enum Phase { Loading, Playing, Failed }
/* The pages of the phone, then the counter of a shop; None: the game plays */
export enum Page { None, Map, Work, People, Camera, Radio, Settings, Shop }

export interface Volumes { master: number; radio: number; engine: number; world: number }
export interface Settings { sensitivity: number; haptics: boolean; quality: Quality; reconstruction: Reconstruction; muted: boolean; volumes: Volumes }
/* seconds under 0: no hurry; progress under 0: none; meters under 0: nowhere to go */
export interface JobView { title: string; objective: string; seconds: number; progress: number; place: number; meters: number }
export interface Message { from: string; text: string; tone: "plain" | "good" | "bad" }
export interface LineView { name: string; color: string; text: string }
/* rounds under 0: it needs none */
export interface WeaponView { name: string; icon: string; rounds: number; pocket: number }
export interface ServiceView { action: string; icon: string }
export interface ShopView { name: string; motto: string; offers: Offer[] }

export interface State {
    phase: Phase;
    progress: number;
    step: string;
    page: Page;
    width: number;
    height: number;
    insets: Insets;
    /* A finger was seen: the controls are on the screen whatever its size */
    touched: boolean;
    driving: boolean;
    /* What is driven: a car, a motorbike, a boat, a helicopter; and how high it is, in meters */
    craft: Shape;
    altitude: number;
    canEnter: boolean;
    pressed: ButtonName[];
    carName: string;
    speed: number;
    gear: number;
    /* 0 to 20: the steps of the needle */
    revs: number;
    /* 0 to 100, by steps */
    health: number;
    armor: number;
    breath: number;
    weapon: WeaponView;
    /* It carries more than its hands */
    carries: boolean;
    aiming: boolean;
    crouched: boolean;
    /* What can be done here: a shop, a shift in a cab */
    service: ServiceView | null;
    shop: ShopView | null;
    cash: number;
    stars: number;
    /* The patrols lost the player: how close it is to be over, 0 to 10 */
    fading: number;
    held: number;
    hour: number;
    timeRuns: boolean;
    weather: Weather;
    street: string;
    job: JobView | null;
    /* What somebody says now, and whether a scene plays */
    line: LineView | null;
    scene: boolean;
    done: string[];
    /* The missions of the story that are done, the letters found, the guests of the cab */
    story: string[];
    finds: number;
    fares: number;
    /* The name of the place the player marked on the map */
    waypoint: string;
    message: Message | null;
    station: number;
    settings: Settings;
    resolution: string;
    /* Before and after the reconstruction: where they meet, 0 to 1; -1 without */
    split: number;
    look: number;
    photos: number;
}

export interface GameStore extends State {
    readonly hud: HudLayout;
    readonly clock: string;
    readonly showsPads: boolean;
    readonly wide: boolean;
    say(from: string, text: string, tone?: Message["tone"]): void;
    $patch(part: Partial<State>): void;
}

export function clockText(hour: number): string {
    const minutes = Math.floor(hour * 60 / 5) * 5 % 1440, pad = (n: number): string => (n < 10 ? "0" : "") + n;
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export const money = (amount: number): string => "$" + String(Math.round(amount)).replace(/\B(?=(\d{3})+$)/g, ",");

export function firstSettings(): Settings {
    return { sensitivity: 1, haptics: true, quality: Quality.Auto, reconstruction: DEFAULT_RECONSTRUCTION, muted: false, volumes: { master: 0.7, radio: 0.6, engine: 0.7, world: 0.7 } };
}

/* How long a message stays, in milliseconds */
const READING = 5200;
let reading = 0;

export const useGame: () => GameStore = defineStore("game", {
    state: (): State => ({
        phase: Phase.Loading, progress: 0, step: "Raising the island", page: Page.None,
        width: 402, height: 874, insets: { top: 0, right: 0, bottom: 0, left: 0 }, touched: false,
        driving: false, craft: Shape.Car, altitude: 0, canEnter: false, pressed: [], carName: "", speed: 0, gear: 1, revs: 0,
        health: 100, armor: 0, breath: 100, weapon: { name: "Fists", icon: "ion-android-hand", rounds: -1, pocket: 0 }, carries: false, aiming: false, crouched: false,
        service: null, shop: null, cash: 0, stars: 0, fading: 0, held: 0, hour: 18.6, timeRuns: true, weather: Weather.Clear, street: "",
        job: null, line: null, scene: false, done: [], story: [], finds: 0, fares: 0, waypoint: "", message: null, station: 1, settings: firstSettings(), resolution: "",
        split: -1, look: 0, photos: 0
    }),
    getters: {
        hud: (s: State): HudLayout => layoutHud(s.width, s.height, s.insets),
        clock: (s: State): string => clockText(s.hour),
        showsPads: (s: State): boolean => s.touched || s.width < 900,
        wide: (s: State): boolean => s.width > s.height
    },
    actions: {
        say(this: GameStore, from: string, text: string, tone: Message["tone"] = "plain"): void {
            this.message = { from, text, tone };
            clearTimeout(reading);
            reading = setTimeout(() => { this.message = null; }, READING);
        }
    }
});
