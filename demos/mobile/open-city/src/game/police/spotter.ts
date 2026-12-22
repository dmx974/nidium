/*
 * The helicopter of the Coast Watch: from four stars on it stays over the player and says where it is, for as long as
 * nothing is between them. A roof, a bridge of palms, or a hole in its tank, and it says nothing anymore.
 */
import { angleTo, clamp } from "../../core/math.ts";
import { HELI } from "../../physics/car-types.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import type { Arena } from "../combat/fighter.ts";
import type { Fleet } from "../fleet.ts";
import type { Player } from "../player/player.ts";

const FROM_STARS = 4;
/* Seconds before it comes, and before another one does */
const CALLED = 5, REPLACED = 50;
/* Meters: how high it flies, over the roofs too, how close it stays, how far it sees */
const HIGH = 32, OVER = 12, CLOSE = 24, SIGHT = 95, COMES_FROM = 190;
const PAINT = [0.70, 0.72, 0.74];

export class Spotter {
    car: Car | null = null;
    sees = false;
    private wait = CALLED;
    private frame = 0;

    constructor(private readonly fleet: Fleet, private readonly arena: Arena) {}

    /* It's over: it goes home, which step() sees to */
    leave(): void { this.sees = false; }

    private dismiss(): void {
        if (this.car?.driver == Driver.Officer) this.fleet.remove(this.car);
        this.car = null;
        this.sees = false;
        this.wait = CALLED;
    }

    step(dt: number, stars: number, player: Player): void {
        const { car } = this;
        if (!car) {
            this.sees = false;
            if (stars >= FROM_STARS && (this.wait -= dt) <= 0) this.come(player);
            return;
        }
        if (car.mode == CarMode.None || car.driver != Driver.Officer || car.health <= 0) {
            /* It falls, or somebody else flies it */
            if (car.health <= 0) { car.driver = Driver.Nobody; car.strobe = 0; }
            this.car = null;
            this.wait = REPLACED;
            return;
        }
        const leaves = stars < FROM_STARS, away = Math.atan2(car.x - player.x, car.z - player.z), d = Math.hypot(car.x - player.x, car.z - player.z);
        if (leaves && d > 260) { this.dismiss(); return; }
        this.fly(car, leaves ? away : away + Math.PI, leaves ? 400 : d, player);
        if (++this.frame % 8 == 0) this.sees = !leaves && d < SIGHT && this.arena.range.clear(car.x, car.y, car.z, player.x, player.y + player.air + 1.2, player.z);
    }

    private come(player: Player): void {
        const from = this.arena.random.range(0, Math.PI * 2), x = player.x + Math.sin(from) * COMES_FROM, z = player.z + Math.cos(from) * COMES_FROM;
        const car = this.fleet.add(HELI, x, z, from + Math.PI, Driver.Officer, CarMode.Physical, PAINT);
        this.wait = 2;
        if (!car) return;
        car.y = 60;
        car.spool = 1;
        car.strobe = 1;
        this.car = car;
    }

    /* The same controls as the ones of the player */
    private fly(car: Car, heading: number, d: number, player: Player): void {
        const { colliders } = this.arena, { pedals } = car, s = Math.sin(car.yaw), c = Math.cos(car.yaw), turn = angleTo(car.yaw, heading);
        let roof = 0;
        /* What it would fly into in the next two seconds */
        for (let k = 0; k < 4; k++) {
            const ahead = k * (4 + Math.max(0, car.forwardSpeed) * 0.6);
            roof = Math.max(roof, colliders.top(car.x + s * ahead, car.z + c * ahead, 300));
        }
        const wanted = Math.max(HIGH + Math.max(0, player.y), roof + OVER) - car.y;
        pedals.steer = clamp(turn * 1.6, -1, 1);
        pedals.pitch = clamp((d - CLOSE) / 45, -0.6, 1) * (Math.abs(turn) < 0.9 ? 1 : 0.1) * (wanted > 9 ? 0.1 : 1);
        pedals.throttle = clamp(wanted / 6, 0, 1);
        pedals.brake = clamp(-wanted / 9, 0, 0.8);
    }
}
