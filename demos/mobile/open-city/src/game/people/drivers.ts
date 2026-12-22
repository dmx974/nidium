/*
 * Who sits in the cars that are close enough to see them.
 */
import { Outfit } from "../../gpu/person-record.ts";
import type { Scene } from "../../gpu/scene.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import { Actor, SLOTS } from "../actor.ts";
import type { Fleet } from "../fleet.ts";
import { handsIn, seat, stanceIn } from "../seats.ts";

const SEEN = 48;

export class Drivers {
    private readonly seats: { actor: Actor; car: Car | null }[] = Array.from({ length: SLOTS.DRIVER_COUNT }, (_, k) => ({ actor: new Actor(SLOTS.DRIVERS + k, 900 + k), car: null }));
    private frame = 0;

    constructor(private readonly scene: Scene, private readonly fleet: Fleet) {}

    write(): void {
        const { scene, fleet } = this, { eye, people } = scene;
        const near = (car: Car): boolean => car.mode != CarMode.None && car.driver != Driver.Nobody && car.driver != Driver.Player && (car.x - eye.x) ** 2 + (car.z - eye.z) ** 2 < SEEN * SEEN;
        for (const seat of this.seats) if (seat.car && !near(seat.car)) { seat.car = null; seat.actor.hide(people); }
        if (this.frame++ % 6 == 0) {
            for (const car of fleet.moving) {
                if (!near(car) || this.seats.some((seat) => seat.car == car)) continue;
                const free = this.seats.find((seat) => !seat.car);
                if (!free) break;
                this.take(free.actor, car);
                free.car = car;
            }
        }
        for (const { actor, car } of this.seats) {
            if (!car) continue;
            seat(actor, car, 0);
            actor.lean = Math.max(-1, Math.min(1, car.steer * 1.6));
            actor.write(people);
        }
    }

    /* Always the same person in the same car */
    private take(actor: Actor, car: Car): void {
        const k = car.index * 31 + Math.floor(car.color[0] * 97);
        actor.appear(car.x, car.y, car.z, car.yaw);
        actor.seed = 900 + k;
        actor.body = k % 2;
        actor.outfit = car.driver == Driver.Officer ? Outfit.Officer : k % 3 == 0 ? Outfit.Business : Outfit.Casual;
        actor.costume = k % 8;
        actor.stance = stanceIn(car);
        actor.hands = handsIn(car, 0);
    }
}
