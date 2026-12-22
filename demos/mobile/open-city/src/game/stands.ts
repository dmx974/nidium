/*
 * What waits for whoever comes: motorbikes by a few curbs, boats along two piers, a helicopter over the bay. When one
 * was taken, another is there the next time.
 */
import { BIKE, BOAT, HELI } from "../physics/car-types.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import { floorAt } from "../physics/footing.ts";
import type { Colliders } from "../world/colliders.ts";
import { PLAN } from "../world/plan.ts";
import type { Eye } from "./camera.ts";
import type { Fleet } from "./fleet.ts";
import type { Player } from "./player/player.ts";

export interface Stand { readonly type: number; readonly x: number; readonly z: number; readonly yaw: number }

const EAST = Math.PI / 2, OUT = 16, CURB = PLAN.RW - 2.1;
/* Along a pier: a little further than its edge */
const pier = (z: number): Stand => ({ type: BOAT, x: PLAN.X1 + OUT, z: z - 2.95, yaw: EAST });
const bike = (x: number, z: number, yaw = Math.PI): Stand => ({ type: BIKE, x, z, yaw });

export const STANDS: readonly Stand[] = [
    bike(-CURB, 56), bike(-CURB, -52), bike(-CURB, 206), bike(PLAN.PX * 2 + CURB, -46, 0), bike(PLAN.PX * 6 + CURB, 88, 0), bike(PLAN.PX * 3 + CURB, 282, 0),
    pier(-182), pier(314),
    { type: HELI, x: 575.5, z: 97, yaw: EAST }
];

/* Made when somebody is closer than that, and not in front of the camera */
const NEAR = 230, UNSEEN = 70;
/* Paints as the light sees them: coral, white, night blue */
const PAINTS: Record<number, readonly (readonly [number, number, number])[]> = {
    [BIKE]: [[0.62, 0.10, 0.05], [0.03, 0.09, 0.26], [0.60, 0.42, 0.06]],
    [BOAT]: [[0.72, 0.72, 0.70], [0.04, 0.22, 0.26]],
    [HELI]: [[0.66, 0.24, 0.14]]
};

export class Stands {
    private readonly there: (Car | null)[] = STANDS.map(() => null);
    private next = 0;

    constructor(private readonly fleet: Fleet, private readonly colliders: Colliders) {}

    /* One of them at each step */
    step(player: Player, eye: Eye): void {
        const k = this.next = (this.next + 1) % STANDS.length, stand = STANDS[k], d = Math.hypot(player.x - stand.x, player.z - stand.z);
        if (this.waits(k)) return;
        if (d < NEAR && (d > UNSEEN || !eye.sees(stand.x, stand.z))) this.fill(k);
    }

    /* All those that are close, at once: the player was moved */
    settle(player: Player): void {
        STANDS.forEach((stand, k) => { if (!this.waits(k) && Math.hypot(player.x - stand.x, player.z - stand.z) < NEAR) this.fill(k); });
    }

    /* Whether what was put there still is: neither taken nor pushed away */
    private waits(k: number): boolean {
        const { type, x, z } = STANDS[k], car = this.there[k];
        if (car && car.mode != CarMode.None && car.typeIndex == type && Math.hypot(car.x - x, car.z - z) < 6) return true;
        this.there[k] = null;
        return false;
    }

    private fill(k: number): void {
        const { type, x, z, yaw } = STANDS[k];
        if (!this.fleet.isFree(x, z, 5)) return;
        const paints = PAINTS[type], car = this.fleet.add(type, x, z, yaw, Driver.Nobody, CarMode.Physical, paints[k % paints.length]);
        if (!car) return;
        car.pedals.handBrake = true;
        car.y = car.floats ? PLAN.SEA : floorAt(this.colliders, x, z, 0.5);
        this.there[k] = car;
    }
}
