/*
 * The sound as the game knows it. Nothing is made before the player touched something: until then it remembers what
 * it was told.
 */
import { Weapon } from "../game/combat/weapons.ts";
import type { Volumes } from "../store.ts";
import type { Ambience, Command } from "./engine/protocol.ts";
import { Graph } from "./graph.ts";
import { makeSongs } from "./score.ts";

export type { Ambience } from "./engine/protocol.ts";

/* Milliseconds between two updates of what is heard all the time */
const PACE = 50;
/* What "100 %" is: a game over somebody's music, not a concert */
const LOUDEST = 0.8;

export class Sound {
    private graph: Graph | null = null;
    private failed = false;
    private volumes: Volumes = { master: 0.7, radio: 0.6, engine: 0.7, world: 0.7 };
    private muted = false;
    private station = 1;
    private told = 0;

    start(): void {
        if (this.graph || this.failed) return;
        try {
            this.graph = new Graph();
            this.send({ type: "songs", songs: makeSongs() });
            this.setVolumes(this.volumes, this.muted);
            this.tune(this.station);
        } catch (error) {
            /* A machine without an output plays in silence */
            this.failed = true;
            console.log("[open-city] no sound: " + error);
        }
    }

    follow(now: Ambience): void {
        const time = performance.now();
        if (time - this.told < PACE) return;
        this.told = time;
        this.send({ type: "follow", now });
    }

    setVolumes(volumes: Volumes, muted: boolean): void {
        this.volumes = volumes; this.muted = muted;
        this.graph?.setGain(muted ? 0 : volumes.master * LOUDEST);
        this.send({ type: "levels", levels: { ...volumes } });
    }

    /* 0 is off */
    tune(station: number): void {
        this.station = station;
        this.send({ type: "tune", song: station - 1 });
    }

    pause(paused: boolean, radio = false): void { this.send({ type: "pause", paused, radio }); }
    impact(strength: number): void { this.hit("impact", 0.25 + strength * 0.65, 1.25 - strength * 0.4, 0.2); }
    door(): void { this.hit("door", 0.6, 1, 0.1); }
    punch(strength: number): void { this.hit("punch", 0.25 + strength * 0.4, 1.15 - strength * 0.3, 0.1); }
    click(): void { this.hit("click", 0.3, 1, 0); }
    blast(distance: number): void { this.hit("blast", 0.75 / (1 + distance / 25), 1, 0.5); }

    /* Each weapon has its height; the further, the duller and the later */
    shot(weapon: Weapon, distance: number): void {
        const rate = weapon == Weapon.Shotgun ? 0.62 : weapon == Weapon.Smg ? 1.25 : 1, far = 1 / (1 + distance / 14);
        this.hit("shot", (weapon == Weapon.Shotgun ? 0.55 : 0.38) * far, rate * (0.8 + 0.2 * far), 0.25 + 0.3 * (1 - far));
    }

    thunder(): void { this.hit("thunder", 0.5, 1, 0.4); }

    /* Two notes up, or two down */
    chime(won: boolean): void {
        [won ? 1.5 : 1, won ? 2 : 0.75].forEach((rate, k) => setTimeout(() => this.hit("keys", 0.22, rate, 0.4), k * 130));
    }

    private hit(sound: string, gain: number, rate: number, space: number): void { this.send({ type: "hit", sound, gain, rate, space }); }
    private send(command: Command): void { this.graph?.send(command); }
}
