/*
 * What a mission is told with. A mission is a generator (src/game/story/missions): it asks something of the stage,
 * waits until it's done, and goes on. A mission that fails throws, from wherever it is.
 */
import type { Place } from "../jobs.ts";
import { clamp } from "../../core/math.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import { standHeight } from "../../world/plan.ts";
import { SLOTS, hideSlot } from "../actor.ts";
import type { Actor } from "../actor.ts";
import type { Autopilot } from "../autopilot.ts";
import type { Weapon } from "../combat/weapons.ts";
import type { Game } from "../game.ts";
import type { Player } from "../player/player.ts";
import { doorOf, spot } from "../seats.ts";
import { Cast, Foe, Guest } from "./cast.ts";
import { Pursuit } from "./pursuit.ts";
import { Shots } from "./shots.ts";

/* Called at each step until it says it's done */
export type Beat = (dt: number) => boolean;
export type Script = Generator<Beat, void, void>;

export interface Line { readonly who: Cast; readonly text: string }

export class Lost extends Error {}

interface Going { reach?: number; driving?: boolean; still?: boolean }

const PAUSE = 0.7, PER_LETTER = 0.052, SHORTEST = 1.7;

export class Stage {
    line: Line | null = null;
    objective = "";
    goal: Place | null = null;
    /* Seconds left; under 0: there is no hurry */
    seconds = -1;
    /* 0 to 1; under 0: none */
    progress = -1;
    /* A scene plays: black bars, and nothing answers */
    inScene = false;
    skips = false;
    readonly guests: Guest[] = [];
    readonly foes: Foe[] = [];
    readonly shots: Shots;
    /* Somebody of Crowe is up: nobody calls the Coast Watch for what happens to them */
    get isFight(): boolean { return this.truce || this.foes.some((foe) => !foe.out); }
    /* The Coast Watch looks elsewhere */
    truce = false;
    private readonly cars: Car[] = [];
    private readonly pursuits: Pursuit[] = [];
    /* Each says why the mission is lost, or null */
    private readonly rules: (() => string | null)[] = [];

    constructor(readonly game: Game) {
        this.shots = new Shots(game);
    }

    get player(): Player { return this.game.player; }

    /* ---- What is said, and shown ---- */

    *say(who: Cast, text: string): Script {
        this.line = { who, text };
        const speaker: Actor | undefined = who == Cast.Noa ? this.player : this.guests.find((guest) => guest.who == who);
        if (speaker) speaker.talk = 1;
        yield this.lasts(Math.max(SHORTEST, PAUSE + text.length * PER_LETTER));
        if (speaker) speaker.talk = 0;
        this.line = null;
    }

    *scene(body: () => Script): Script {
        const { game } = this;
        this.inScene = true;
        this.skips = false;
        this.objective = "";
        this.goal = null;
        yield* body();
        this.inScene = this.skips = this.truce = false;
        this.line = null;
        this.shots.end();
        game.camera.reset(this.player, this.player.yaw);
    }

    lasts(seconds: number): Beat {
        let left = seconds;
        return (dt) => (left -= dt) <= 0 || (this.inScene && this.skips);
    }

    /* Black, something is moved, and the light again */
    *meanwhile(what: () => void): Script {
        let done = false;
        this.game.leaveFor(() => { what(); done = true; });
        yield () => done;
    }

    /* How it's done, for who plays with fingers and for who has keys */
    how(fingers: string, keys: string): string { return this.game.byKeys ? keys : fingers; }

    /* ---- Who is there ---- */

    bring(who: Cast, x: number, z: number, yaw: number): Guest {
        const guest = new Guest(this.freeSlot(), who);
        guest.appear(x, standHeight(x, z), z, yaw);
        guest.looks = this.player;
        this.guests.push(guest);
        return guest;
    }

    foe(x: number, z: number, yaw: number, weapon: Weapon, alert = 0): Foe {
        const foe = new Foe(this.freeSlot(), 40 + this.foes.length * 7);
        foe.appear(x, standHeight(x, z), z, yaw);
        foe.arm(weapon);
        foe.alert = alert;
        this.foes.push(foe);
        return foe;
    }

    /* One of them steps out of a car */
    stepsOut(car: Car, side: number, weapon: Weapon): Foe {
        doorOf(car, side);
        return this.foe(spot.x, spot.z, car.yaw, weapon);
    }

    car(type: number, x: number, z: number, yaw: number, color?: readonly number[], driver = Driver.Nobody): Car {
        const { fleet } = this.game, car = fleet.add(type, x, z, yaw, driver, CarMode.Physical, color);
        if (!car) throw new Lost("The streets were too crowded.");
        car.age = -1e6;
        this.cars.push(car);
        return car;
    }

    /* It drives there, or after somebody */
    drive(car: Car, x: number, z: number, pace: number, target: Player | null = null): Autopilot {
        const pursuit = new Pursuit(car, target), { pilot } = pursuit;
        pilot.goalX = x; pilot.goalZ = z; pilot.pace = pace;
        this.pursuits.push(pursuit);
        return pilot;
    }

    /* ---- What the player has to do ---- */

    *goTo(place: Place, objective: string, { reach = 7, driving = false, still = true }: Going = {}): Script {
        this.objective = objective;
        this.goal = place;
        yield () => {
            const { player } = this;
            return !player.aloft && Math.hypot(player.x - place.x, player.z - place.z) < reach && (!still || player.speed < 3 || (player.car != null && player.car.speed < 3)) && (!driving || player.drives);
        };
        this.done();
    }

    *take(car: Car, objective: string): Script {
        this.objective = objective;
        yield () => {
            this.goal = { name: car.type.name, x: car.x, z: car.z };
            return this.player.car == car && this.player.drives;
        };
        this.done();
    }

    *defeat(foes: readonly Foe[], objective: string): Script {
        yield () => {
            const left = foes.filter((foe) => !foe.out), next = left[0];
            this.objective = left.length > 1 ? `${objective}: ${left.length} left` : objective;
            this.goal = next ? { name: "One of Crowe's men", x: next.x, z: next.z } : null;
            return !next;
        };
        this.done();
    }

    *loseHeat(objective = "Lose the Coast Watch"): Script {
        this.objective = objective;
        this.goal = null;
        yield () => this.game.heat.level == 0;
        this.done();
    }

    *hold(place: Place, objective: string, seconds: number, reach: number): Script {
        this.objective = objective;
        this.goal = place;
        let held = 0;
        yield (dt) => {
            held = clamp(held + (Math.hypot(this.player.x - place.x, this.player.z - place.z) < reach && this.player.speed < 1 ? dt : -dt), 0, seconds);
            this.progress = held / seconds;
            return held >= seconds;
        };
        this.done();
    }

    /* From now on the mission is lost when this says why */
    unless(rule: () => string | null): void { this.rules.push(rule); }

    keep(car: Car, name: string): void {
        this.unless(() => (car.burnt > 0 ? `${name} is a wreck.` : car.y < -2 ? `${name} is under water.` : null));
    }

    /* ---- Run by the story ---- */

    step(dt: number): void {
        const { game, player } = this;
        if (this.seconds > 0 && !this.inScene) {
            this.seconds = Math.max(0, this.seconds - dt);
            if (this.seconds == 0) throw new Lost("Out of time.");
        }
        for (const rule of this.rules) {
            const reason = rule();
            if (reason) throw new Lost(reason);
        }
        for (const guest of this.guests) guest.live(dt, game.city.colliders);
        for (const foe of this.foes) if (!this.inScene || foe.out) foe.live(dt, player, game.arena);
        for (const pursuit of this.pursuits) pursuit.step(dt, game.camera);
        if (this.inScene) this.shots.step(dt);
    }

    write(people: Float32Array): void {
        for (const guest of this.guests) guest.write(people);
        for (const foe of this.foes) foe.write(people);
    }

    /* Everybody goes; the cars stay where they are, for whoever wants them */
    clear(): void {
        const { people } = this.game.scene;
        for (let k = 0; k < SLOTS.CAST_COUNT; k++) hideSlot(people, SLOTS.CAST + k);
        for (const car of this.cars) {
            car.age = 0;
            if (car.driver == Driver.Rival) { car.driver = Driver.Nobody; car.release(); car.pedals.brake = 0.6; }
        }
        this.inScene = this.skips = this.truce = false;
        this.line = null;
        this.objective = ""; this.goal = null;
        this.seconds = this.progress = -1;
        this.guests.length = this.foes.length = this.cars.length = this.pursuits.length = this.rules.length = 0;
        this.shots.end();
        this.player.talk = 0;
    }

    /* Somebody isn't needed anymore */
    dismiss(...who: Guest[]): void {
        for (const guest of who) {
            guest.hide(this.game.scene.people);
            this.guests.splice(this.guests.indexOf(guest), 1);
        }
    }

    private done(): void {
        this.objective = "";
        this.goal = null;
        this.progress = -1;
    }

    private freeSlot(): number {
        const used = new Set<number>([...this.guests, ...this.foes].map((actor) => actor.slot));
        for (let k = 0; k < SLOTS.CAST_COUNT; k++) if (!used.has(SLOTS.CAST + k)) return SLOTS.CAST + k;
        /* Who lies there the longest makes room */
        const old = this.foes.findIndex((foe) => foe.out);
        if (old < 0) throw new Lost("Too many people in one place.");
        return this.foes.splice(old, 1)[0].slot;
    }
}
