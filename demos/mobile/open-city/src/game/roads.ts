/*
 * What happens to the cars on the roads: their physics, the ground under them, the walls, and each other.
 */
import { clamp, ease } from "../core/math.ts";
import { sail } from "../physics/boat.ts";
import type { Sea } from "../physics/boat.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import { hitCar, hitWalls } from "../physics/collisions.ts";
import { floorAt, stayNear } from "../physics/footing.ts";
import { fly } from "../physics/heli.ts";
import type { Colliders } from "../world/colliders.ts";
import { PLAN, standHeight } from "../world/plan.ts";
import type { Effects } from "./effects.ts";
import { gripAt } from "./fleet.ts";
import type { Fleet } from "./fleet.ts";
import type { Player } from "./player/player.ts";

/* Seconds a car burns before it bursts */
const FUSE = 5;
/* The height of a car whose engine is under water */
export const DROWNS = PLAN.SEA - 0.75;

/* m/s a helicopter comes down at without a scratch */
const HARD_LANDING = 5;
/* How low it goes over the sea */
const SKIMS = PLAN.SEA + 1.3;

/* What the player feels of it */
export interface RoadsListener {
    /* The car of the player hit something: 0 to 1, and in m/s */
    crash(car: Car, strength: number, speed: number): void;
    curb(): void;
    /* A car ran into the player, who is on foot */
    knocked(car: Car): void;
    /* A car burst */
    blast(car: Car): void;
    crime(amount: number): void;
}

export class Roads {
    constructor(private readonly fleet: Fleet, private readonly player: Player, private readonly colliders: Colliders, private readonly effects: Effects, private readonly sea: Sea, private readonly listener: RoadsListener) {}

    step(dt: number, wet: number, time: number): void {
        this.move(dt, wet, time);
        this.collide();
    }

    private move(dt: number, wet: number, time: number): void {
        const { fleet, player } = this;
        for (let k = 0; k < fleet.moving.length; k++) {
            const car = fleet.moving[k];
            if (car.mode == CarMode.None) continue;
            if (car.mode == CarMode.Physical) {
                const still = car.driver == Driver.Nobody && car.speed < 0.05;
                if (car.floats) { const hard = sail(car, dt, time, this.sea); if (hard > 3) this.crash(car, hard, car == player.car); }
                else if (car.flies) this.fly(car, dt);
                else if (!still) {
                    car.step(dt, gripAt(car.x, wet));
                    /* Sand and water hold it back */
                    const drag = car.y < PLAN.SEA ? 1.6 : car.x < PLAN.SHORE ? 0.35 : 0;
                    if (drag) { const keep = Math.exp(-drag * dt); car.vx *= keep; car.vz *= keep; }
                }
                if (car.driver == Driver.Nobody && (car.x - player.x) ** 2 + (car.z - player.z) ** 2 > 260 * 260) { fleet.remove(car); continue; }
                if (car.rolls) this.settle(car, dt);
                this.age(car, dt);
                if (!car.rolls) stayNear(car, dt);
                if (car.y < DROWNS && !car.floats && car != player.car) this.drown(car);
            } else car.y += (standHeight(car.x, car.z) - car.y) * ease(12, dt);
        }
    }

    private fly(car: Car, dt: number): void {
        /* It stays over the water for as long as it runs */
        const under = floorAt(this.colliders, car.x, car.z, car.y), sea = car.driver != Driver.Nobody && car.health > 0 ? SKIMS : PLAN.SEA - 1.6;
        const floor = under < PLAN.SEA ? Math.max(under, sea) : under, landed = fly(car, dt, floor);
        if (landed < HARD_LANDING) return;
        car.wear((landed - HARD_LANDING) * 0.09);
        this.crash(car, landed, car == this.player.car);
    }

    /* An engine under water doesn't go on along the sea bed: who drove swims away */
    private drown(car: Car): void {
        if (car.driver != Driver.Nobody) car.driver = Driver.Nobody;
        car.strobe = 0;
        car.release();
    }

    /* Out of health it burns, then it bursts */
    private age(car: Car, dt: number): void {
        if (car.health > 0 || car.burnt > 0) return;
        car.fire += dt;
        if (car.fire < FUSE) return;
        car.burnt = 1;
        /* Nobody drives a wreck on. The player stays in it until the clinic */
        if (car.driver != Driver.Player) car.driver = Driver.Nobody;
        car.strobe = 0;
        car.release();
        this.effects.blast(car.x, car.y, car.z);
        for (const other of this.fleet.moving) {
            const d = Math.hypot(other.x - car.x, other.z - car.z);
            if (other == car || other.mode == CarMode.None || d > 8) continue;
            other.mode = CarMode.Physical;
            other.wear(0.6 * (1 - d / 8));
            other.push((other.x - car.x) / d * 4, (other.z - car.z) / d * 4, 0, 0);
        }
        this.listener.blast(car);
    }

    /* On the ground, tilted as it is */
    private settle(car: Car, dt: number): void {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw), front = standHeight(car.x + s * car.type.zf, car.z + c * car.type.zf), rear = standHeight(car.x + s * car.type.zr, car.z + c * car.type.zr);
        const before = car.y;
        car.y += ((front + rear) / 2 - car.y) * ease(13, dt);
        const slope = Math.atan2(rear - front, car.type.zf - car.type.zr);
        car.pitch += (slope - car.pitch) * ease(6, dt) * (Math.abs(slope) > 0.004 ? 1 : 0);
        /* A curb is felt */
        if (car == this.player.car && Math.abs(car.y - before) > 0.02 && car.speed > 5) this.listener.curb();
    }

    private collide(): void {
        const { fleet, player, listener } = this, { moving } = fleet;
        for (let a = 0; a < moving.length; a++) {
            const car = moving[a];
            if (car.mode != CarMode.Physical || (car.speed < 0.05 && car.driver == Driver.Nobody)) continue;
            const mine = car == player.car, wall = hitWalls(car, this.colliders);
            if (wall > 3) this.crash(car, wall, mine);
            const parked = car.y < 2 ? fleet.findParked(car.x, car.z, 5.2) : -1;
            if (parked >= 0) this.touchParked(car, parked);
            for (let b = 0; b < moving.length; b++) {
                const other = moving[b];
                if (b == a || other.mode == CarMode.None || (other.mode == CarMode.Physical && b < a && other.speed >= 0.05)) continue;
                const hard = hitCar(car, other);
                if (hard < 2) continue;
                this.crash(car, hard, mine || other == player.car);
                /* Who rams whom? */
                if (mine && other.driver == Driver.Officer && car.speed > other.speed) listener.crime(0.6);
                else if (mine && other.driver == Driver.Citizen && hard > 11 && car.speed > other.speed) listener.crime(0.3);
            }
        }
        if (player.car) return;
        for (let k = 0; k < moving.length; k++) {
            const car = moving[k];
            if (car.mode == CarMode.None || car.speed < 4 || player.isDown || player.boards || player.y + player.air > car.y + 1 || car.y > player.y + player.air + 1.7) continue;
            const dx = player.x - car.x, dz = player.z - car.z, s = Math.sin(car.yaw), c = Math.cos(car.yaw);
            if (Math.abs(dx * s + dz * c) < car.type.L / 2 + 0.4 && Math.abs(dx * c - dz * s) < car.type.W / 2 + 0.4) listener.knocked(car);
        }
    }

    private touchParked(car: Car, slot: number): void {
        const { fleet } = this, dx = fleet.parkedX(slot) - car.x, dz = fleet.parkedZ(slot) - car.z, yaw = fleet.parkedYaw(slot);
        /* Is it really touched? The boxes of both, seen from each one */
        const apart = (ux: number, uz: number): boolean => {
            const reach = (y: number, l: number, w: number): number => Math.abs(Math.sin(y) * ux + Math.cos(y) * uz) * l / 2 + Math.abs(Math.cos(y) * ux - Math.sin(y) * uz) * w / 2;
            return Math.abs(dx * ux + dz * uz) > reach(car.yaw, car.type.L, car.type.W) + reach(yaw, 4.7, 1.9);
        };
        if (apart(Math.sin(car.yaw), Math.cos(car.yaw)) || apart(Math.cos(car.yaw), -Math.sin(car.yaw)) || apart(Math.sin(yaw), Math.cos(yaw)) || apart(Math.cos(yaw), -Math.sin(yaw))) return;
        const woken = fleet.wake(slot, Driver.Nobody);
        if (woken) woken.pedals.handBrake = true;
    }

    private crash(car: Car, speed: number, mine: boolean): void {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
        car.dirt = Math.min(1, car.dirt + speed * 0.012);
        if (speed > 4) this.effects.sparks(car.x + s * car.type.L * 0.45, car.y + 0.6, car.z + c * car.type.L * 0.45, speed);
        if (mine) this.listener.crash(car, clamp(speed / 20, 0.1, 1), speed);
    }
}
