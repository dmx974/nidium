/*
 * A car of a mission that drives by itself: to a place, or after somebody. Who chases rams, falls back, and comes again;
 * a car that stands is boxed in, not pushed.
 */
import { Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import type { Actor } from "../actor.ts";
import { Autopilot } from "../autopilot.ts";
import type { Eye } from "../camera.ts";

/* Meters between two bodies that count as a hit, and the seconds it falls back after one */
const TOUCH = 0.5, RESPITE = 3;
/* While it falls back: the part of the speed of the other it keeps */
const BEHIND = 0.7;
/* It stops this far from a car that stands, in m and m/s */
const BOXES = 9, STANDS = 3;
/* Seconds without getting anywhere, when nobody looks and when somebody does */
const LOST = 6, LOST_IN_SIGHT = 14;
/* What a chase takes from its pace, in m/s for each second, and the least it keeps of it */
const TIRES = 0.05, LEAST = 0.65;

export class Pursuit {
    readonly pilot: Autopilot;
    private respite = 0;
    private tired = 0;

    constructor(car: Car, private readonly target: (Actor & { readonly car: Car | null }) | null) {
        this.pilot = new Autopilot(car);
        this.pilot.lane = 0.4;
    }

    step(dt: number, eye: Eye): void {
        const { pilot, target } = this, { car } = pilot;
        if (target) { pilot.goalX = target.x; pilot.goalZ = target.z; }
        if (car.driver != Driver.Rival) return;
        if (target?.car) this.chase(dt, target.car);
        else pilot.step(dt);
        if (pilot.lost > LOST && (pilot.lost > LOST_IN_SIGHT || !eye.sees(car.x, car.z))) pilot.recover();
    }

    private chase(dt: number, other: Car): void {
        const { pilot } = this, { car, pace } = pilot, gap = Math.hypot(other.x - car.x, other.z - car.z) - (other.type.L + car.type.L) / 2;
        this.tired += dt * TIRES;
        this.respite = gap < TOUCH ? RESPITE : this.respite - dt;
        pilot.pace = Math.max(pace * LEAST, pace - this.tired);
        if (this.respite > 0) pilot.pace = Math.min(pilot.pace, other.speed * BEHIND);
        pilot.step(dt);
        pilot.pace = pace;
        if (gap < BOXES && other.speed < STANDS) { car.pedals.throttle = 0; car.pedals.brake = car.forwardSpeed > 0.5 ? 1 : 0; car.pedals.handBrake = car.speed < 1; }
    }
}
