/*
 * The patrols: they come around a corner, chase, box in, and their officers get out.
 */
import { clamp } from "../../core/math.ts";
import type { Scene } from "../../gpu/scene.ts";
import { PATROL } from "../../physics/car-types.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import { PLAN, nodeX, nodeZ } from "../../world/plan.ts";
import { DX, DZ, HEADINGS, canLeave, nearestI, nearestJ, rightX, rightZ } from "../../world/roads.ts";
import { SLOTS } from "../actor.ts";
import { Autopilot } from "../autopilot.ts";
import type { Eye } from "../camera.ts";
import type { Arena } from "../combat/fighter.ts";
import type { Fleet } from "../fleet.ts";
import type { Player } from "../player/player.ts";
import type { Heat } from "./heat.ts";
import { Officer } from "./officer.ts";

/* They drive between those who made way for them */
export const MIDDLE = 0.35;
/* Shorter than that, a patrol stops and its officers walk */
const ON_FOOT = 13, FIRES = 26;
/* Seconds without getting closer to somebody on foot (the beach, a pier): the officers go on without the car */
const STUCK = 2.5, FARTHEST = 80;
/* Seconds a patrol gets nowhere before it's put back on its road */
const LOST = 2.5;

interface Patrol { readonly car: Car; readonly pilot: Autopilot; sees: boolean; readonly crew: Officer[]; sent: boolean; best: number; stuck: number }

export class Patrols {
    seen = false;
    /* Meters to the closest one */
    nearest = Infinity;
    readonly officers: Officer[] = Array.from({ length: SLOTS.OFFICER_COUNT }, (_, k) => new Officer(SLOTS.OFFICERS + k, 500 + k * 3));
    private readonly list: Patrol[] = [];
    private wait = 0;
    private frame = 0;

    constructor(private readonly heat: Heat, private readonly scene: Scene, private readonly fleet: Fleet, private readonly arena: Arena) {}

    get count(): number { return this.list.length; }

    dismiss(): void {
        for (const patrol of this.list) {
            this.recall(patrol);
            patrol.car.strobe = 0;
            this.fleet.remove(patrol.car);
        }
        this.list.length = 0;
        this.seen = false;
        this.nearest = Infinity;
    }

    /* Those on the ground when it was over */
    linger(dt: number, player: Player): void {
        for (const officer of this.officers) if (officer.alive && officer.out) officer.rests(dt, this.scene, player);
    }

    /* An officer who isn't anywhere */
    recruit(): Officer | null {
        return this.officers.find((officer) => !officer.alive) ?? null;
    }

    release(officer: Officer): void {
        officer.alive = officer.sees = false;
        officer.hide(this.scene.people);
    }

    /* Gives how close the closest of them is */
    step(dt: number, player: Player, eye: Eye): number {
        const { list, heat } = this;
        this.frame++;
        this.wait -= dt;
        if (list.length < Math.min(heat.stars, 5) && this.wait <= 0) {
            let sent = false;
            for (let k = 0; k < 6 && !sent; k++) sent = this.send(eye);
            this.wait = sent ? 1.5 : 0.1;
        }
        this.seen = false;
        this.nearest = Infinity;
        let closest = Infinity;
        for (let k = list.length - 1; k >= 0; k--) {
            const patrol = list[k], { car } = patrol, d = Math.hypot(car.x - player.x, car.z - player.z);
            if (car.driver != Driver.Officer || d > 300 || car.burnt > 0) {
                if (car.driver == Driver.Officer && !car.burnt) { this.recall(patrol); this.fleet.remove(car); }
                /* Somebody took the car: they go on without it */
                else if (patrol.crew.some((officer) => officer.alive && !officer.out) && d < 150) { this.lead(patrol, dt, player); continue; }
                list.splice(k, 1);
                continue;
            }
            if ((this.frame + k * 3) % 10 == 0) patrol.sees = d < 85 && this.inSight(car.x, 1.4, car.z, player);
            this.nearest = Math.min(this.nearest, d);
            this.seen = this.seen || patrol.sees || patrol.crew.some((officer) => officer.sees && !officer.out);
            if (patrol.pilot.lost > LOST && d > 30 && !eye.sees(car.x, car.z)) patrol.pilot.recover();
            closest = Math.min(closest, this.chase(patrol, d, dt, player));
        }
        for (const officer of this.officers) if (officer.alive && officer.out) officer.rests(dt, this.scene, player);
        return closest;
    }

    write(): void {
        for (const officer of this.officers) if (officer.alive) officer.write(this.scene.people);
    }

    private inSight(x: number, y: number, z: number, player: Player): boolean {
        return this.arena.range.clear(x, y, z, player.x, y, player.z);
    }

    /* Drives, or walks once it's there; gives how far from the player it still is */
    private chase(patrol: Patrol, d: number, dt: number, player: Player): number {
        const { car, pilot } = patrol, { heat } = this;
        car.strobe = 1;
        if (patrol.sent) return this.lead(patrol, dt, player);
        const known = heat.seen || patrol.sees, goalX = known ? player.x : heat.lastX, goalZ = known ? player.z : heat.lastZ, target = player.car;
        /* It aims ahead of a car that runs */
        const lead = target ? clamp(d / 30, 0, 1.2) : 0;
        pilot.goalX = goalX + (target ? target.vx * lead : 0); pilot.goalZ = goalZ + (target ? target.vz * lead : 0);
        pilot.reach = patrol.sees ? 34 : 14;
        pilot.pace = target ? clamp(target.speed + 4 + d * 0.22, 9, 24 + heat.stars * 3.5) : clamp(d * 0.6, 0, 20);
        if (d < patrol.best - 1) { patrol.best = d; patrol.stuck = 0; }
        else patrol.stuck += dt;
        if (target) patrol.best = Infinity;
        if (!target && (d < (heat.stars > 1 && patrol.sees ? FIRES : ON_FOOT) || (patrol.stuck > STUCK && d < FARTHEST))) {
            hold(car);
            if (car.speed < 1.5) this.sendOut(patrol);
            return d;
        }
        pilot.step(dt);
        /* Who stopped is boxed in, not pushed down the street */
        if (target && target.speed < 4 && d < 7.5) hold(car);
        return d - 1;
    }

    private sendOut(patrol: Patrol): void {
        const { stars } = this.heat;
        for (const side of stars > 1 ? [1, -1] : [1]) {
            const officer = this.recruit();
            if (!officer) break;
            officer.comeOut(patrol.car, side, stars);
            patrol.crew.push(officer);
        }
        patrol.sent = patrol.crew.length > 0;
    }

    /* The officers of a patrol who are on their feet */
    private lead(patrol: Patrol, dt: number, player: Player): number {
        const { car, crew } = patrol, { heat } = this, back = player.car != null && car.driver == Driver.Officer && player.car.speed > 3;
        if (car.driver == Driver.Officer) { car.pedals.handBrake = true; car.pedals.throttle = 0; }
        let closest = Infinity, home = 0, standing = 0;
        for (const officer of crew) {
            if (!officer.alive || officer.out) continue;
            standing++;
            if (back) { if (officer.chase(dt, car.x, car.z, this.arena.colliders) < 2.4) home++; }
            else if (heat.stars > 1 && !player.vitals.out) officer.fight(dt, player, this.arena);
            else {
                const known = heat.seen;
                officer.sees = Math.hypot(officer.x - player.x, officer.z - player.z) < 60 && this.inSight(officer.x, officer.y + 1.5, officer.z, player);
                officer.chase(dt, known ? player.x : heat.lastX, known ? player.z : heat.lastZ, this.arena.colliders);
            }
            closest = Math.min(closest, Math.hypot(player.x - officer.x, player.z - officer.z));
        }
        if (back && (home == standing) && standing > 0) { this.recall(patrol); patrol.pilot.locate(); }
        return closest;
    }

    private recall(patrol: Patrol): void {
        for (const officer of patrol.crew) {
            if (officer.alive && !officer.out) this.release(officer);
        }
        patrol.crew.length = 0;
        patrol.sent = false;
        patrol.best = Infinity; patrol.stuck = 0;
    }

    /* A patrol appears around a corner, on its way to where the player was */
    private send(eye: Eye): boolean {
        const { random } = this.arena, { lastX, lastZ } = this.heat, i = nearestI(lastX) + random.int(-2, 2), j = nearestJ(lastZ) + random.int(-2, 2), h = random.pick(HEADINGS);
        if (i < 0 || j < 0 || i > PLAN.NX || j > PLAN.NZ || !canLeave(i, j, h)) return false;
        const x = nodeX(i) + DX[h] * 24 + rightX(h) * MIDDLE, z = nodeZ(j) + DZ[h] * 24 + rightZ(h) * MIDDLE, d = Math.hypot(x - lastX, z - lastZ);
        if (d < 55 || d > 170 || (d < 130 && eye.sees(x, z)) || (lastX - x) * DX[h] + (lastZ - z) * DZ[h] < d * 0.3) return false;
        if (!this.fleet.isFree(x, z, 9)) return false;
        const car = this.fleet.add(PATROL, x, z, h * Math.PI / 2, Driver.Officer, CarMode.Physical);
        if (!car) return false;
        const pilot = new Autopilot(car);
        pilot.lane = MIDDLE;
        this.list.push({ car, pilot, sees: false, crew: [], sent: false, best: Infinity, stuck: 0 });
        return true;
    }
}

function hold(car: Car): void {
    car.pedals.throttle = 0;
    car.pedals.brake = car.forwardSpeed > 0.4 ? 1 : 0;
    car.pedals.handBrake = car.speed < 4;
}
