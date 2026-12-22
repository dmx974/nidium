/*
 * The cars of the citizens: some are always around the player, they come and go where nobody looks.
 */
import type { Random } from "../core/random.ts";
import { BIKE, CIVIL_MIX } from "../physics/car-types.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import { PLAN, nodeX, nodeZ } from "../world/plan.ts";
import { DX, DZ, HEADINGS, canLeave, lengthOf, nearestI, nearestJ, opposite, rightX, rightZ } from "../world/roads.ts";
import { Autopilot } from "./autopilot.ts";
import type { Eye } from "./camera.ts";
import type { Fleet } from "./fleet.ts";
import { LaneDriver } from "./lanes.ts";
import type { Player } from "./player/player.ts";

const FAR = 210, NEAR = 70, MOST = 24;
/* One in as many is a motorbike */
const BIKES = 0.07;
/* Each car looks ahead once in as many frames */
const TURNS = 4;

/* What was hit drives on at that pace, in m/s, and after as many seconds behind something it goes round it */
const PACE = 12, CREEP = 4, PATIENCE = 3;

interface Citizen { readonly lane: LaneDriver; pilot: Autopilot | null; shaken: number; waits: number }

export class Traffic {
    /* How many there should be, 0 to MOST */
    wanted = MOST;
    private readonly citizens = new Map<Car, Citizen>();
    private frame = 0;

    constructor(private readonly fleet: Fleet, private readonly random: Random) {}

    get count(): number { return this.citizens.size; }

    /* Fills the streets at once, also close to the player */
    fill(x: number, z: number): void {
        for (let k = 0; k < 160 && this.citizens.size < this.wanted; k++) this.spawn(x, z, 26);
    }

    step(dt: number, time: number, player: Player, eye: Eye): void {
        this.frame++;
        for (const [car, citizen] of this.citizens) {
            if (car.driver != Driver.Citizen || car.mode == CarMode.None) { this.citizens.delete(car); continue; }
            const dx = car.x - player.x, dz = car.z - player.z, d2 = dx * dx + dz * dz;
            if (d2 > FAR * FAR || (d2 > NEAR * NEAR * 2.2 && !eye.sees(car.x, car.z) && car.mode == CarMode.Physical)) {
                this.fleet.remove(car);
                this.citizens.delete(car);
                continue;
            }
            if (car.mode == CarMode.Lane) {
                if ((this.frame + car.index) % TURNS == 0) {
                    citizen.lane.free = this.lookAhead(car, player);
                    citizen.lane.holds = this.mustWait(citizen.lane);
                    citizen.lane.yields = this.hurries(car);
                }
                citizen.lane.step(dt, time, this.random);
            } else this.recover(car, citizen, dt, player);
        }
        if (this.citizens.size < this.wanted && this.frame % 6 == 0) this.spawn(player.x, player.z, NEAR, eye);
    }

    /* The driver leaves: somebody else has the car now */
    forget(car: Car): void {
        this.citizens.delete(car);
    }

    /* Shots, or worse: some leave their car there and run, the others drive away as fast as they can */
    scare(x: number, z: number, radius: number, runs: (car: Car) => void): void {
        for (const [car, { lane }] of this.citizens) {
            if (car.mode != CarMode.Lane || Math.hypot(car.x - x, car.z - z) > radius) continue;
            if (lane.speed < 6 && this.random.chance(0.3)) {
                car.mode = CarMode.Physical;
                car.driver = Driver.Nobody;
                car.release();
                car.pedals.handBrake = true;
                this.citizens.delete(car);
                runs(car);
            } else lane.hurry();
        }
    }

    /* At a crossing: not while somebody who comes another way is in it, nor to the left when others come straight on */
    private mustWait(lane: LaneDriver): boolean {
        const { ahead } = lane;
        if (ahead < -1.5 || ahead > 9) return false;
        for (const { lane: other } of this.citizens.values()) {
            if (other == lane || other.car.mode != CarMode.Lane || other.heading == lane.heading) continue;
            if (!other.isAt(lane)) continue;
            const faces = other.heading == opposite(lane.heading);
            if (other.ahead < -1.5) {
                /* Two who go straight on pass each other */
                if (!faces || lane.turnsLeft || other.turnsLeft) return true;
            } else if (faces && lane.turnsLeft && other.ahead < 26 && other.speed > 1 && (!other.turnsLeft || other.car.index < lane.car.index)) return true;
        }
        return false;
    }

    /* Hit: it stops, thinks about it, then drives away, not through what is in front of it */
    private recover(car: Car, citizen: Citizen, dt: number, player: Player): void {
        citizen.shaken += dt;
        const { pedals } = car;
        if (citizen.shaken < 3.2) {
            pedals.throttle = 0; pedals.steer *= 0.95;
            pedals.brake = car.forwardSpeed > 0.5 ? 0.8 : 0;
            pedals.handBrake = Math.abs(car.forwardSpeed) < 1;
            return;
        }
        if (!citizen.pilot) {
            citizen.pilot = new Autopilot(car);
            citizen.pilot.goalX = nodeX(this.random.int(0, PLAN.NX)); citizen.pilot.goalZ = nodeZ(this.random.int(0, PLAN.NZ));
        }
        const { pilot } = citizen, free = this.lookAhead(car, player);
        pilot.pace = Math.min(pilot.goesRound ? CREEP : PACE, free * 0.7);
        citizen.waits = free < 1 ? citizen.waits + dt : 0;
        if (citizen.waits > PATIENCE) { citizen.waits = 0; pilot.goRound(); }
        pilot.step(dt);
    }

    /* Is somebody around who won't wait: a patrol, a racer? */
    private hurries(car: Car): boolean {
        const { moving } = this.fleet;
        for (let k = 0; k < moving.length; k++) {
            const other = moving[k];
            if ((other.driver == Driver.Officer || other.driver == Driver.Rival) && (other.x - car.x) ** 2 + (other.z - car.z) ** 2 < 45 * 45) return true;
        }
        return false;
    }

    /* The meters that are free in front of a car, up to 40 */
    private lookAhead(car: Car, player: Player): number {
        const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw), half = car.type.L / 2;
        let free = 40;
        const { moving } = this.fleet;
        for (let k = 0; k < moving.length; k++) {
            const other = moving[k];
            if (other == car || other.mode == CarMode.None) continue;
            const dx = other.x - car.x, dz = other.z - car.z, along = dx * fx + dz * fz;
            if (along < 0.5 || along > 40) continue;
            const across = Math.abs(dx * fz - dz * fx), facing = Math.abs(Math.sin(other.yaw) * fx + Math.cos(other.yaw) * fz);
            const wide = 1.05 + (facing * other.type.W + (1 - facing) * other.type.L) / 2 * 0.86;
            if (across < wide) free = Math.min(free, along - half - (facing * other.type.L + (1 - facing) * other.type.W) / 2 - 1.6);
        }
        if (!player.car) {
            const dx = player.x - car.x, dz = player.z - car.z, along = dx * fx + dz * fz;
            if (along > 0 && along < 30 && Math.abs(dx * fz - dz * fx) < 1.7) free = Math.min(free, along - half - 1.8);
        }
        return Math.max(0, free);
    }

    private spawn(x: number, z: number, least: number, eye?: Eye): void {
        const { random } = this, i = nearestI(x) + random.int(-2, 2), j = nearestJ(z) + random.int(-2, 2);
        if (i < 0 || j < 0 || i > PLAN.NX || j > PLAN.NZ) return;
        const h = random.pick(HEADINGS);
        if (!canLeave(i, j, h)) return;
        const along = random.range(16, lengthOf(h) - 22), px = nodeX(i) + DX[h] * along + rightX(h) * PLAN.LANE, pz = nodeZ(j) + DZ[h] * along + rightZ(h) * PLAN.LANE;
        const d = Math.hypot(px - x, pz - z);
        if (d < least || d > FAR - 25 || (eye && d < 170 && eye.sees(px, pz))) return;
        for (const other of this.fleet.moving) if (other.mode != CarMode.None && Math.hypot(other.x - px, other.z - pz) < 11) return;
        const car = this.fleet.add(random.chance(BIKES) ? BIKE : random.pick(CIVIL_MIX), px, pz, h * Math.PI / 2, Driver.Citizen, CarMode.Lane);
        if (!car) return;
        const lane = new LaneDriver(car);
        lane.start(i, j, h, along, random);
        this.citizens.set(car, { lane, pilot: null, shaken: 0, waits: 0 });
    }
}
