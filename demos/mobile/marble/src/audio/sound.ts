/*
 * The sound, all computed while it plays (the Sound library). Nothing starts before a first touch.
 * Rolling follows the speed and what the marble rolls on, crystals are notes of the scale of the world.
 */

import { WORLDS } from "../game/levels/index.ts";
import { MATERIALS } from "../game/physics.ts";
import type { Marble, Solid } from "../game/world.ts";

/* The part of the Sound library used here */
interface Loop { set(params: Record<string, number>): void }
interface SoundEngine {
    start(options: Record<string, number>): boolean;
    mute(on: boolean): void;
    volume(value: number): void;
    bus(name: string, level: number): void;
    loop(name: string, params: Record<string, number>): Loop;
    score(name: string, level: number, options: Record<string, number>): void;
    hit(name: string, params: Record<string, unknown>): void;
    note(patch: string, note: number, params: Record<string, number>): void;
    ui(name: string, params: Record<string, number>): void;
}

export class Audio {
    private engine: SoundEngine | null = null;
    private started = false;
    private muted = false;
    private level = 0.7;
    private theme = 0;
    private music = 0.25;
    private since = 0;
    private rumble: Loop | null = null;
    private wind: Loop | null = null;

    /* Called on the first touch */
    start(): void {
        if (this.started) return;
        this.started = true;
        try {
            const engine = require("Sound") as unknown as SoundEngine;
            if (!engine.start({ voices: 20, meter: 0, volume: this.level })) return;
            this.engine = engine;
            engine.mute(this.muted);
            engine.bus("music", 0.45);
            this.rumble = engine.loop("rumble", { level: 0, gain: 0.5 });
            this.wind = engine.loop("wind", { speed: 0, gain: 0.35 });
            this.world(this.theme, this.music);
        } catch (e) {
            console.log("[marble] no sound: " + (e as Error).message);
        }
    }

    settings(volume: number, muted: boolean): void {
        this.level = volume;
        this.muted = muted;
        this.engine?.volume(volume);
        this.engine?.mute(muted);
    }

    /* The music of a world ; |level| 0 to 1 brings instruments in */
    world(theme: number, level: number): void {
        this.theme = theme;
        this.music = level;
        this.engine?.score(WORLDS[theme].score, level, { fade: 2, seed: 11 + theme });
    }

    /* The sound of rolling, a few times a second */
    rolling(dt: number, marble: Marble): void {
        this.since += dt;
        if (!this.rumble || !this.wind || this.since < 0.07) return;
        this.since = 0;
        const ground = marble.grounded ? marble.ground : null;
        const on = ground ? Math.min(1, marble.speed / 9) : 0;
        const ice = ground?.mat === "ice", metal = ground?.mat === "metal";
        this.rumble.set({ level: on * (ice ? 0.18 : metal ? 0.3 : 0.55), gain: 0.5 });
        this.wind.set({ speed: Math.min(1, marble.speed / 24 + (ice ? on * 0.25 : metal ? on * 0.35 : 0)) });
    }

    impact(speed: number, solid: Solid | null): void {
        const material = solid ? MATERIALS[solid.mat].sound : "stone";
        this.engine?.hit("impact", { intensity: Math.min(1, speed / 16), material, size: 0.25, gain: 0.7 });
    }

    /* A note of the pentatonic of the world, higher at each crystal */
    crystal(count: number): void {
        const w = WORLDS[this.theme];
        const note = w.root + 12 + w.steps[(count - 1) % 5] + 12 * Math.floor((count - 1) / 5);
        this.engine?.note("bell", note, { vel: 0.75, rev: 0.4 });
        this.engine?.note("glass", note + 12, { vel: 0.3, rev: 0.5 });
    }

    chord(up: boolean): void {
        const w = WORLDS[this.theme];
        const notes = (up ? [0, 2, 4, 5] : [0, 2, 4]).map((k) => w.root + w.steps[k % 5] + (k >= 5 ? 12 : 0));
        this.engine?.hit("chord", { patch: "epiano", notes, strum: up ? 0.09 : 0.04, vel: 0.6 });
    }

    play(name: string, params: Record<string, unknown>): void {
        this.engine?.hit(name, params);
    }

    click(): void {
        this.engine?.ui("click", { gain: 0.5 });
    }
}
