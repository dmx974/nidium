/*
 * The game as a whole : the screens, what the buttons and the thumb do, and what is shown at each frame. The
 * components call it, it writes the store.
 */

import { Stage } from "./stage.ts";
import { LevelView, type Tilt } from "./level-view.ts";
import { MenuView } from "./menu-view.ts";
import { Audio } from "./audio/sound.ts";
import { Thumb } from "./input/thumb.ts";
import { Progress, type Quality } from "./game/progress.ts";
import { ENDLESS, worldOf } from "./game/levels/index.ts";
import { buildMap } from "./render/map-scene.ts";
import { dress } from "./render/scenery.ts";
import { useGame, type GameStore } from "./store.ts";

const clamp = (v: number, a: number, b: number): number => v < a ? a : v > b ? b : v;
const randomSeed = (): number => 1 + Math.floor(Math.random() * 9999);

export class Session {
    readonly store: GameStore = useGame();
    readonly stage = new Stage();
    readonly audio = new Audio();
    readonly thumb = new Thumb();
    readonly progress: Progress;
    readonly level: LevelView;
    /* Arrows of a keyboard, for a desktop */
    readonly keys = new Set<number>();
    private readonly menu = new MenuView(this.stage);
    private map: ReturnType<typeof buildMap> | null = null;
    private readonly tilt: Tilt = { x: 0, z: 0 };

    constructor(storage: string) {
        this.progress = new Progress(storage);
        this.level = new LevelView(this.stage, this.store, this.audio, this.progress, () => this.endRun());
        const { settings, levels, endless } = this.progress.save;
        this.store.$patch({ settings: { ...settings }, records: levels.slice(), endlessBest: endless, seed: randomSeed() });
        this.stage.quality = settings.quality;
        this.audio.settings(settings.volume, settings.muted);
    }

    /* Called by the component that holds the picture */
    async attach(parent: NidiumElement, first: number): Promise<void> {
        await this.stage.attach(parent, (dt) => this.frame(dt));
        if (first >= 0) this.start(first);
        else this.showMap(true);
        this.stage.kick();
    }

    private frame(dt: number): boolean {
        const store = this.store, screen = store.screen, v = this.stage.view;
        v.time += screen === "pause" ? 0 : dt * this.level.slow;
        if (screen === "title" || screen === "map") {
            this.stage.palette.towards(worldOf(store.selected), 1 - Math.exp(-dt * 2.5));
            this.menu.frame(dt, store.selected, store.records, screen === "title");
            v.theme = worldOf(store.selected);
        } else if (screen !== "loading") {
            const keys = this.keys;
            this.tilt.x = keys.size ? (keys.has(39) ? 1 : 0) - (keys.has(37) ? 1 : 0) : this.thumb.tx;
            this.tilt.z = keys.size ? (keys.has(40) ? 1 : 0) - (keys.has(38) ? 1 : 0) : this.thumb.tz;
            this.level.frame(dt, screen === "play", this.tilt);
            v.theme = store.theme;
        }
        // A paused game draws one picture and rests
        return store.screen !== "pause";
    }

    /* -------------------------------------------------------- screens */

    showMap(title = false): void {
        const done = this.store.records.filter((r) => r?.done).length;
        const back = this.store.screen !== "loading" && this.store.screen !== "title";
        const selected = back ? this.store.level : Math.min(done, ENDLESS - 1);
        this.map ??= buildMap();
        for (const s of this.map.world.solids) dress(s, s.look?.theme ?? 0);
        this.stage.renderer!.setWorld(this.map.world, this.map.deco);
        this.stage.palette.towards(worldOf(selected), 1);
        this.menu.cut(selected);
        this.level.run = null;
        this.audio.world(worldOf(selected), 0.3);
        this.store.$patch({ screen: title ? "title" : "map", selected, theme: worldOf(selected), hint: "", toast: "" });
        this.stage.kick();
    }

    select(level: number): void {
        const next = clamp(Math.round(level), 0, ENDLESS), store = this.store;
        if (next === store.selected) return;
        if (worldOf(next) !== worldOf(store.selected)) this.audio.world(worldOf(next), 0.3);
        store.$patch({ selected: next, theme: worldOf(next) });
        this.audio.click();
        window.haptic?.("selection");
    }

    start(level: number): void {
        const seed = this.store.seed;
        this.level.load(level, seed);
        this.stage.palette.towards(this.level.run!.world.theme, 1);
        this.audio.world(this.store.theme, level === ENDLESS ? 0.5 : 0.28);
        this.store.screen = "play";
        this.stage.kick();
    }

    restart(): void {
        if (!this.level.run) return;
        this.level.restart();
        this.store.screen = "play";
        this.stage.kick();
    }

    next(): void {
        this.start(Math.min(this.store.level + 1, ENDLESS - 1));
    }

    pause(): void {
        if (this.store.screen !== "play" || this.level.run?.sim.done) return;
        this.thumb.end(true);
        this.store.screen = "pause";
    }

    resume(): void {
        this.store.screen = "play";
        this.stage.kick();
    }

    jump(): void {
        if (this.store.screen === "play" && !this.level.run?.sim.done) this.level.run?.sim.jump();
    }

    reseed(): void {
        this.store.seed = randomSeed();
    }

    private endRun(): void {
        const distance = this.level.run!.distance, record = distance > this.progress.save.endless;
        if (record && !this.level.autoplay) {
            this.progress.save.endless = distance;
            this.progress.write();
        }
        this.thumb.end(true);
        this.store.$patch({ screen: "over", distance, newBest: record, endlessBest: this.progress.save.endless });
    }

    /* -------------------------------------------------------- settings */

    private settle(change: Partial<GameStore["settings"]>): void {
        const settings = { ...this.store.settings, ...change };
        this.store.settings = settings;
        Object.assign(this.progress.save.settings, settings);
        this.progress.write();
        this.audio.settings(settings.volume, settings.muted);
    }

    setSensitivity(value: number): void { this.settle({ sensitivity: value }); }
    setVolume(value: number): void { this.settle({ volume: value }); }
    toggleMute(): void { this.settle({ muted: !this.store.settings.muted }); }

    setQuality(quality: Quality): void {
        this.settle({ quality });
        this.stage.setQuality(quality);
    }
}

let session: Session | null = null;

export function useSession(): Session {
    // The self test has a storage of its own : it never touches what was played
    session ??= new Session(process.argv.includes("--selftest") ? "private://marble-selftest" : "private://marble");
    return session;
}
