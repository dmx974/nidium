/*
 * The heat: how much the Coast Watch wants the player, 0 to 5. The patrols go to where they saw the player last; out of
 * the circle they search, or out of their sight for long enough, the player is forgotten.
 */
import { clamp } from "../../core/math.ts";
import type { Scene } from "../../gpu/scene.ts";
import type { Eye } from "../camera.ts";
import type { Arena } from "../combat/fighter.ts";
import type { Fleet } from "../fleet.ts";
import type { Player } from "../player/player.ts";
import { Blockade } from "./blockade.ts";
import { Patrols } from "./patrols.ts";
import { Spotter } from "./spotter.ts";

export const HOTTEST = 5;
/* Seconds next to a patrol before one is detained, and unseen before it's over */
const HELD = 2.6, FORGETS = 15;
/* Out of the circle one is forgotten faster than behind a corner of it */
const OUTSIDE = 2.4, INSIDE = 0.55;
/* What another car is worth, when nobody saw it being taken */
const DISGUISE = 7;

export class Heat {
    /* With decimals: it's shown rounded up */
    level = 0;
    /* Where the player was seen last */
    lastX = 0; lastZ = 0;
    seen = false;
    /* 0 to 1: how close it is to be over */
    fading = 0;
    readonly patrols: Patrols;
    readonly blockade: Blockade;
    readonly spotter: Spotter;
    private held = 0;
    private hidden = 0;

    constructor(scene: Scene, fleet: Fleet, arena: Arena) {
        this.patrols = new Patrols(this, scene, fleet, arena);
        this.blockade = new Blockade(this, fleet, arena);
        this.spotter = new Spotter(fleet, arena);
    }

    get stars(): number { return Math.ceil(this.level); }
    get radius(): number { return 70 + 24 * this.stars; }
    get patrolCount(): number { return this.patrols.count; }
    get nearest(): number { return this.patrols.nearest; }
    /* How close to being detained, 0 to 1 */
    get heldAmount(): number { return this.held / HELD; }

    add(amount: number, x: number, z: number): void {
        /* The first time it only counts for one: a dent isn't a crime */
        this.level = clamp(this.level == 0 ? Math.min(1, amount) : this.level + amount, 0, HOTTEST);
        this.hidden = 0;
        this.lastX = x; this.lastZ = z;
    }

    /* The player changed cars, or paint */
    disguise(): boolean {
        if (this.level == 0 || this.seen) return false;
        this.hidden += DISGUISE;
        return true;
    }

    clear(): void {
        this.level = this.hidden = this.fading = this.held = 0;
        this.seen = false;
        this.patrols.dismiss();
        this.blockade.dismiss();
        this.spotter.leave();
    }

    /* True when the player is detained */
    step(dt: number, player: Player, eye: Eye): boolean {
        const { patrols } = this;
        this.spotter.step(dt, this.stars, player);
        if (this.level == 0) { patrols.linger(dt, player); return false; }
        const closest = patrols.step(dt, player, eye);
        this.blockade.step(dt, player, eye);
        this.seen = patrols.seen || this.spotter.sees;
        if (this.seen) {
            this.hidden = 0;
            this.lastX = player.x; this.lastZ = player.z;
        } else this.hidden += dt * (Math.hypot(player.x - this.lastX, player.z - this.lastZ) > this.radius ? OUTSIDE : INSIDE);
        this.fading = clamp(this.hidden / FORGETS, 0, 1);
        if (this.fading >= 1) { this.clear(); return false; }
        /* Nobody reaches who is in the air or out at sea */
        const slow = player.aloft ? false : player.car ? player.car.speed < 2.2 && closest < 7 : closest < 1.7 && !player.vitals.out;
        this.held = clamp(this.held + (slow ? dt : -dt * 1.5), 0, HELD);
        return this.held >= HELD;
    }
}
