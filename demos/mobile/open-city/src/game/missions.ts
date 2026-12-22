/*
 * Plays a job: its markers in the streets, its clock, its rivals, and how it ends.
 */
import { clamp } from "../core/math.ts";
import type { Random } from "../core/random.ts";
import { BEACONS } from "../gpu/limits.ts";
import type { Scene } from "../gpu/scene.ts";
import { Shape } from "../physics/car-types.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import { PLAN, nodeX, nodeZ, standHeight } from "../world/plan.ts";
import { Autopilot } from "./autopilot.ts";
import type { Fleet } from "./fleet.ts";
import type { Game } from "./game.ts";
import { JOBS, JobKind } from "./jobs.ts";
import type { Job, Place } from "./jobs.ts";
import type { Player } from "./player/player.ts";
import { DROWNS } from "./roads.ts";

export enum Outcome { None, Started, Step, Won, Lost }

/* What the interface says of the job, read a few times a second */
export interface JobStatus {
    title: string;
    objective: string;
    seconds: number;
    /* 0 to 1; under 0 there is none */
    progress: number;
    place: number;
}

interface Rival { readonly car: Car; readonly pilot: Autopilot; next: number }

const REACH = 7.5, GATE = 11, WIDE_GATE = 15;
/* Markers further than that aren't lit */
const LIT = 420;
/* A chase: how close is close, how long it takes, how far is lost */
const CLOSE = 22, NERVE = 14, LOST = 230;
/* Who races drives in the middle of the road, the others make way */
const MIDDLE = 0.4;
const AMBER = [1.0, 0.55, 0.12], CORAL = [1.0, 0.22, 0.16], TEAL = [0.10, 0.85, 0.75];

export class Missions {
    job: Job | null = null;
    /* Why it ended, for who tells it */
    reason = "";
    step = 0;
    seconds = 0;
    private nerve = 0;
    private rivals: Rival[] = [];
    private target: Rival | null = null;
    /* The marker it just left: it doesn't start again before one walks out of it */
    private left: Job | null = null;

    constructor(private readonly scene: Scene, private readonly fleet: Fleet, private readonly random: Random) {}

    /* Where the player should go now */
    get goal(): Place | null {
        const { job, target } = this;
        if (!job) return null;
        if (target) return { name: "The ledger", x: target.car.x, z: target.car.z };
        return job.stops[this.step] || null;
    }

    get bonus(): number {
        return this.job && this.job.kind != JobKind.Chase ? Math.round(this.seconds * 4) : 0;
    }

    begin(job: Job, player: Player): Outcome {
        this.job = job; this.step = 0; this.nerve = 0; this.reason = "";
        this.seconds = job.time;
        if (job.kind == JobKind.Race && !job.craft) this.lineUp(player);
        if (job.kind == JobKind.Chase && !this.release(player)) { this.job = null; return Outcome.None; }
        return Outcome.Started;
    }

    abandon(reason: string): Outcome {
        this.reason = reason;
        return this.finish(Outcome.Lost);
    }

    update(dt: number, player: Player): Outcome {
        const { job } = this;
        if (!job) return this.waitAtMarkers(player);
        this.seconds -= dt;
        if (this.seconds <= 0) return this.abandon(job.kind == JobKind.Race ? job.craft ? "Too slow. The gulls overtook you." : "Too slow for the Strand." : "Out of time.");
        for (const rival of this.rivals) this.drive(rival, job, dt);
        if (this.target) return this.chase(this.target, dt, player);
        const stop = job.stops[this.step], reach = job.kind == JobKind.Race ? job.craft ? WIDE_GATE : GATE : REACH;
        if ((stop.x - player.x) ** 2 + (stop.z - player.z) ** 2 > reach * reach) return Outcome.None;
        /* A delivery is handed over standing still */
        if (job.kind != JobKind.Race && ((player.car?.speed ?? player.speed) > 3.5 || player.aloft)) return Outcome.None;
        if (++this.step < job.stops.length) {
            if (job.kind != JobKind.Race) this.seconds = Math.min(this.seconds, 25) + job.time;
            return Outcome.Step;
        }
        if (job.kind == JobKind.Race && this.place > 1) return this.abandon(`You finished ${this.place == 2 ? "second" : "third"}. Teo only pays the first.`);
        return this.finish(Outcome.Won);
    }

    get place(): number {
        let ahead = 1;
        const stop = this.job?.stops[this.step], { player } = this.scene;
        for (const { car, next } of this.rivals) {
            if (next > this.step || (stop && next == this.step && (car.x - stop.x) ** 2 + (car.z - stop.z) ** 2 < (player.x - stop.x) ** 2 + (player.z - stop.z) ** 2)) ahead++;
        }
        return ahead;
    }

    describe(status: JobStatus): void {
        const { job } = this;
        if (!job) return;
        status.title = job.title;
        status.seconds = Math.max(0, Math.ceil(this.seconds));
        status.place = job.kind == JobKind.Race ? this.place : 0;
        status.progress = job.kind == JobKind.Chase ? this.nerve : job.kind == JobKind.Race ? this.step / job.stops.length : -1;
        status.objective = job.kind == JobKind.Chase ? "Stay close to the gray Mistral"
            : job.kind == JobKind.Race ? `Checkpoint ${this.step + 1} of ${job.stops.length}` : `Go to ${job.stops[this.step].name}`;
    }

    /* The columns of light: the story, a letter in a bottle, the starts of the jobs, or the next stop */
    light({ story, cab, finds, player }: Game): void {
        const { scene, job } = this;
        scene.beaconCount = 0;
        if (story.inScene) return;
        const { goal } = story;
        if (goal) this.beacon(goal, 2, CORAL, 1.3);
        if (cab.goal) this.beacon(cab.goal, 2.6, TEAL, 1.2);
        if (story.runs || cab.runs) return;
        if (!job) {
            const find = finds.near(player.x, player.z);
            if (story.marker) this.beacon(story.marker, 1.3, CORAL, 1.4);
            if (find) this.beacon(find, 0.35, TEAL, 1);
            for (const { start } of JOBS) if (scene.beaconCount < BEACONS && Math.hypot(start.x - player.x, start.z - player.z) < LIT) this.beacon(start, 2.4, AMBER, 1);
            return;
        }
        if (this.target) return;
        const race = job.kind == JobKind.Race;
        this.beacon(job.stops[this.step], race ? job.craft ? 9 : 7 : 3.4, race ? TEAL : CORAL, 1.4);
        const next = job.stops[this.step + 1];
        if (race && next) this.beacon(next, 5, TEAL, 0.4);
    }

    private beacon(place: { x: number; z: number }, radius: number, color: readonly number[], strength: number): void {
        const { beacons, player } = this.scene, o = this.scene.beaconCount++ * 8, d = Math.hypot(place.x - player.x, place.z - player.z);
        beacons[o] = place.x; beacons[o + 1] = Math.max(standHeight(place.x, place.z), PLAN.SEA); beacons[o + 2] = place.z; beacons[o + 3] = radius;
        beacons[o + 4] = color[0]; beacons[o + 5] = color[1]; beacons[o + 6] = color[2]; /* It steps back for who is there */
        beacons[o + 7] = strength * clamp((d - radius) / 9, 0.12, 1);
    }

    private waitAtMarkers(player: Player): Outcome {
        for (const job of JOBS) {
            const inside = (job.start.x - player.x) ** 2 + (job.start.z - player.z) ** 2 < (job.craft ? 60 : 14);
            if (!inside) { if (this.left == job) this.left = null; continue; }
            if (this.left == job || !fits(job, player)) continue;
            return this.begin(job, player);
        }
        return Outcome.None;
    }

    private finish(outcome: Outcome): Outcome {
        this.left = this.job;
        for (const { car } of this.rivals) this.dismiss(car);
        if (this.target) this.dismiss(this.target.car);
        this.rivals = []; this.target = null; this.job = null;
        return outcome;
    }

    private dismiss(car: Car): void {
        car.driver = Driver.Nobody;
        car.release();
        car.pedals.brake = 0.6;
    }

    /* The rivals start next to the player, a little ahead */
    private lineUp(player: Player): void {
        const paints = [[0.42, 0.03, 0.025], [0.55, 0.30, 0.05]];
        for (let k = 0; k < 2; k++) {
            const car = this.fleet.add(0, player.x + 3.6 + k * 3.4, player.z - 1 - k * 5, Math.PI, Driver.Rival, CarMode.Physical, paints[k]);
            if (!car) continue;
            const pilot = new Autopilot(car);
            pilot.reach = 20;
            pilot.lane = MIDDLE;
            this.rivals.push({ car, pilot, next: 0 });
        }
    }

    private drive(rival: Rival, job: Job, dt: number): void {
        const { car, pilot } = rival, stop = job.stops[Math.min(rival.next, job.stops.length - 1)];
        if (car.driver != Driver.Rival) return;
        if ((stop.x - car.x) ** 2 + (stop.z - car.z) ** 2 < 15 * 15) rival.next++;
        const goal = job.stops[Math.min(rival.next, job.stops.length - 1)];
        pilot.goalX = goal.x; pilot.goalZ = goal.z;
        /* They wait a little for who is behind: a race that is lost at the first corner is no fun */
        pilot.pace = rival.next >= job.stops.length ? 0 : clamp(21 + (this.step - rival.next) * 3.5 + car.index % 3, 13, 29);
        pilot.step(dt);
    }

    private release(player: Player): boolean {
        const car = this.fleet.add(0, player.x - 3.4, player.z - 34, Math.PI, Driver.Rival, CarMode.Physical, [0.22, 0.23, 0.24]);
        if (!car) return false;
        const pilot = new Autopilot(car);
        pilot.lane = MIDDLE;
        this.target = { car, pilot, next: 0 };
        this.flee(this.target);
        return true;
    }

    private flee(target: Rival): void {
        const { pilot, car } = target;
        for (let k = 0; k < 12; k++) {
            pilot.goalX = nodeX(this.random.int(0, PLAN.NX)); pilot.goalZ = nodeZ(this.random.int(1, PLAN.NZ - 1));
            if (Math.hypot(pilot.goalX - car.x, pilot.goalZ - car.z) > 260) return;
        }
    }

    private chase(target: Rival, dt: number, player: Player): Outcome {
        const { car, pilot } = target, d = Math.hypot(car.x - player.x, car.z - player.z);
        if (car.driver == Driver.Player) return this.finish(Outcome.Won);
        if (car.burnt > 0) return this.abandon("The ledger burned with the car.");
        if (car.y < DROWNS) return this.abandon("The ledger is at the bottom of the bay.");
        /* Somebody is at its door: it doesn't leave */
        if (car.driver != Driver.Rival) return Outcome.None;
        if (Math.hypot(pilot.goalX - car.x, pilot.goalZ - car.z) < 40) this.flee(target);
        pilot.pace = clamp(27 - d * 0.07, 15, 25) * (1 - this.nerve * 0.25);
        pilot.step(dt);
        this.nerve = clamp(this.nerve + (d < CLOSE ? dt / NERVE : -dt / 60), 0, 1);
        if (d > LOST) return this.abandon("You lost it.");
        return this.nerve >= 1 ? this.finish(Outcome.Won) : Outcome.None;
    }
}

/* Slow enough, and with what the job is done with */
function fits(job: Job, player: Player): boolean {
    const { car } = player;
    if (job.craft) return car != null && car.type.shape == job.craft && car.speed < 9 && !player.aloft;
    return car ? car.rolls && car.speed < 6 : job.kind == JobKind.Delivery;
}
