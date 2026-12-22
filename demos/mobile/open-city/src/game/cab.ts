/*
 * A shift in a cab: somebody waits at a curb, gets in, wants to be somewhere, and pays for the time it didn't take.
 */
import type { Random } from "../core/random.ts";
import { Act, Outfit } from "../gpu/person-record.ts";
import type { Scene } from "../gpu/scene.ts";
import { CAB } from "../physics/car-types.ts";
import type { Colliders } from "../world/colliders.ts";
import { placeName } from "../world/names.ts";
import { PLAN, nodeX, nodeZ, standHeight } from "../world/plan.ts";
import { SLOTS } from "./actor.ts";
import type { Place } from "./jobs.ts";
import type { Player } from "./player/player.ts";
import { Cast, Guest } from "./story/cast.ts";
import type { JobStatus } from "./missions.ts";

const STOPS = 8, PER_METER = 0.42, PACE = 11, SPARE = 14;

export enum Fare { None, Taken, Paid, Missed }

export class Cab {
    runs = false;
    goal: Place | null = null;
    seconds = 0;
    /* What the last one gave, and how many there were in a row */
    paid = 0;
    streak = 0;
    private aboard = false;
    private meters = 0;
    private readonly guest = new Guest(SLOTS.CAST + SLOTS.CAST_COUNT - 1, Cast.Noa);

    constructor(private readonly scene: Scene, private readonly colliders: Colliders, private readonly random: Random) {}

    canStart(player: Player): boolean { return player.drives && player.car?.typeIndex == CAB; }

    start(player: Player): void {
        this.runs = true;
        this.streak = 0;
        this.call(player);
    }

    stop(): void {
        this.runs = this.aboard = false;
        this.goal = null;
        this.guest.alive = false;
        this.guest.hide(this.scene.people);
    }

    step(dt: number, player: Player): Fare {
        if (!this.runs || !this.goal) return Fare.None;
        const { guest, goal } = this;
        if (guest.alive) { guest.live(dt, this.colliders); guest.write(this.scene.people); }
        if (!player.car) { this.stop(); return Fare.Missed; }
        const there = Math.hypot(player.x - goal.x, player.z - goal.z) < STOPS && player.car.speed < 2;
        if (!this.aboard) {
            if (!there) return Fare.None;
            guest.ride(player.car, 2);
            this.aboard = true;
            const from = goal;
            this.goal = this.curb(player, 180, 520);
            this.meters = Math.abs(this.goal.x - from.x) + Math.abs(this.goal.z - from.z);
            this.seconds = Math.round(this.meters / PACE + SPARE);
            return Fare.Taken;
        }
        this.seconds -= dt;
        if (this.seconds < 0) { this.leaves(player); this.streak = 0; this.call(player); return Fare.Missed; }
        if (!there) return Fare.None;
        this.streak++;
        this.paid = Math.round(this.meters * PER_METER + this.seconds * 2 + this.streak * 6);
        this.leaves(player);
        this.call(player);
        return Fare.Paid;
    }

    describe(status: JobStatus): void {
        status.title = "Coral Cabs";
        status.objective = this.goal ? (this.aboard ? `Take the guest to ${this.goal.name}` : `Pick somebody up on ${this.goal.name}`) : "";
        status.seconds = this.aboard ? Math.ceil(this.seconds) : 0;
        status.progress = -1;
        status.place = 0;
    }

    private leaves(player: Player): void {
        const { car } = player;
        this.aboard = false;
        if (car) { this.guest.x = car.x + Math.cos(car.yaw) * -1.6; this.guest.z = car.z + Math.sin(car.yaw) * 1.6; }
        this.guest.alive = false;
        this.guest.hide(this.scene.people);
    }

    private call(player: Player): void {
        const { guest, random } = this, goal = this.goal = this.curb(player, 60, 240);
        guest.seed = 300 + random.int(0, 90);
        guest.outfit = random.pick([Outfit.Casual, Outfit.Business, Outfit.Beach, Outfit.Night]);
        guest.costume = random.int(0, 7);
        guest.body = random.int(0, 1);
        guest.ride(null);
        const x = goal.x + (goal.x < nodeX(Math.round(goal.x / PLAN.PX)) ? -3.6 : 3.6);
        guest.appear(x, standHeight(x, goal.z), goal.z, Math.atan2(goal.x - x, 0));
        guest.looks = player;
        guest.pose = Act.Wave;
    }

    /* Along an avenue, between two crossings */
    private curb(from: { x: number; z: number }, least: number, most: number): Place {
        const { random } = this;
        for (let k = 0; ; k++) {
            const side = random.pick([-1, 1]), i = random.int(0, PLAN.NX), j = random.int(0, PLAN.NZ - 1);
            const x = nodeX(i) + side * (PLAN.RW - 2.4), z = nodeZ(j) + PLAN.PZ * random.range(0.3, 0.7), d = Math.hypot(x - from.x, z - from.z);
            if ((d > least && d < most) || k > 60) return { name: placeName(x, z), x, z };
        }
    }
}
