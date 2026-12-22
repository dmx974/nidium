/*
 * Where a shot goes: the first of a wall, a car or somebody on its way.
 */
import { Stance } from "../../gpu/person-record.ts";
import { CarMode } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import type { Colliders } from "../../world/colliders.ts";
import { standHeight } from "../../world/plan.ts";
import type { Actor } from "../actor.ts";
import type { Fleet } from "../fleet.ts";

export interface Shot {
    x: number; y: number; z: number;
    distance: number;
    actor: Actor | null;
    car: Car | null;
    /* It stopped on something, instead of going out of reach */
    hit: boolean;
}

const WIDE = 0.33;

export class Range {
    /* Given again at the next shot */
    readonly shot: Shot = { x: 0, y: 0, z: 0, distance: 0, actor: null, car: null, hit: false };

    /* actors: everybody who can be hit, whoever keeps them */
    constructor(private readonly colliders: Colliders, private readonly fleet: Fleet, private readonly actors: () => Iterable<Actor>) {}

    /* From a place, in a direction (a unit vector) */
    shoot(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number, from: Actor, ignored: Car | null = null): Shot {
        const { shot } = this;
        shot.actor = null; shot.car = null;
        let far = Math.min(reach, this.colliders.cast(x, y, z, dx, dy, dz, reach));
        /* The ground */
        if (dy < -0.001) {
            const down = (standHeight(x, z) - y) / dy;
            if (down > 0) far = Math.min(far, down);
        }
        for (const car of this.fleet.moving) {
            if (car.mode == CarMode.None || car == ignored) continue;
            const d = throughCar(car, x, y, z, dx, dy, dz, far);
            if (d < far) { far = d; shot.car = car; }
        }
        for (const actor of this.actors()) {
            if (!actor.alive || actor == from || actor.out || actor.stance == Stance.SeatCar || actor.stance == Stance.SeatBike) continue;
            const d = throughActor(actor, x, y, z, dx, dy, dz);
            if (d < far) { far = d; shot.actor = actor; shot.car = null; }
        }
        shot.distance = far;
        shot.hit = far < reach - 0.01;
        shot.x = x + dx * far; shot.y = y + dy * far; shot.z = z + dz * far;
        return shot;
    }

    /* Nothing solid between two places */
    clear(x: number, y: number, z: number, tx: number, ty: number, tz: number): boolean {
        const dx = tx - x, dy = ty - y, dz = tz - z, d = Math.hypot(dx, dy, dz) || 1;
        return this.colliders.cast(x, y, z, dx / d, dy / d, dz / d, d) >= d - 0.5;
    }
}

export const heightOf = (actor: Actor): number => actor.stance == Stance.Down ? 0.45 : actor.stance == Stance.Crouch || actor.stance == Stance.Cover ? 1.15 : 1.78;

/* Somebody is a cylinder on its feet */
function throughActor(actor: Actor, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const ox = actor.x - x, oz = actor.z - z, flat = dx * dx + dz * dz;
    if (flat < 1e-6) return Infinity;
    const t = (ox * dx + oz * dz) / flat, away = (ox - dx * t) ** 2 + (oz - dz * t) ** 2;
    if (t < 0 || away > WIDE * WIDE) return Infinity;
    const d = t - Math.sqrt((WIDE * WIDE - away) / flat), h = y + dy * d - actor.y - actor.air;
    return h > -0.1 && h < heightOf(actor) ? Math.max(0, d) : Infinity;
}

/* A car is a box that turns with it */
function throughCar(car: Car, x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): number {
    const rx = x - car.x, rz = z - car.z;
    if (rx * rx + rz * rz > (reach + 6) ** 2) return Infinity;
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), { L, W, H } = car.type;
    let from = 0, to = Infinity;
    const slab = (o: number, d: number, lo: number, hi: number): void => {
        if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) to = -1; return; }
        const a = (lo - o) / d, b = (hi - o) / d;
        from = Math.max(from, Math.min(a, b)); to = Math.min(to, Math.max(a, b));
    };
    slab(rx * s + rz * c, dx * s + dz * c, -L / 2, L / 2);
    slab(rx * c - rz * s, dx * c - dz * s, -W / 2, W / 2);
    slab(y - car.y, dy, 0.1, H);
    return from <= to ? from : Infinity;
}
