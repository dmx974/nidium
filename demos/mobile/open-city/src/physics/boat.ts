/*
 * A boat: pushed and turned by its outboard, held by the water, which gives way sideways. Too close to the shore it runs
 * aground.
 */
import { clamp, ease } from "../core/math.ts";
import { PLAN } from "../world/plan.ts";
import type { Car } from "./car.ts";
import { depthAt } from "./footing.ts";

/* The height of the water at a place, now */
export type Sea = (x: number, z: number) => number;

/* What it needs under it */
const DRAWS = 0.6;
/* The most its outboard turns, in radians */
const LOCK = 0.55;
const SLOWEST = -5;
/* m/s from which it rides on the water instead of in it */
const PLANES = 9;

/* Gives the speed it ran aground at */
export function sail(car: Car, dt: number, time: number, sea: Sea): number {
    const { pedals, type } = car, s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    let u = car.vx * s + car.vz * c, v = car.vx * c - car.vz * s;
    car.steer += (pedals.steer * LOCK - car.steer) * ease(5, dt);

    const power = type.power * (car.health < 0.25 ? 0.5 : 1), idles = pedals.throttle == 0;
    let push = pedals.throttle * 7.5 * power * clamp((type.top - u) / 5, 0, 1);
    if (pedals.brake > 0) push -= pedals.brake * 4 * clamp((u - SLOWEST) / 2, 0, 1);
    push -= u * (idles ? 0.30 : 0.05) + u * Math.abs(u) * 0.004;
    u += push * dt;
    /* A keel is no rail: it slides out of a turn */
    v *= Math.exp(-1.5 * dt);

    /* The outboard turns it more when it pushes */
    const fast = Math.abs(u), turn = car.steer / LOCK * (0.35 + 0.65 * pedals.throttle) * clamp(fast / 5 + pedals.throttle * 0.4, 0, 1) * 1.25 / (1 + fast / 26) * (u < -0.5 ? -1 : 1);
    car.yawRate += (turn - car.yawRate) * ease(2.4, dt);
    v -= car.yawRate * u * dt * 0.55;
    car.yaw += car.yawRate * dt;
    car.vx = s * u + c * v; car.vz = c * u - s * v;
    car.x += car.vx * dt; car.z += car.vz * dt;
    car.forwardSpeed = u;

    /* The waves carry it: the water under its two ends and its two sides */
    const end = type.L * 0.4, side = type.W * 0.45, bow = sea(car.x + s * end, car.z + c * end), stern = sea(car.x - s * end, car.z - c * end);
    const left = sea(car.x + c * side, car.z - s * side), right = sea(car.x - c * side, car.z + s * side);
    /* It flies over the small ones when it's fast */
    const planing = clamp(u / 20, 0, 1), rides = 1 - 0.55 * planing;

    /* Its bow comes up, then comes down once it planes; it leans in (a roll over 0 is to the right) */
    const climbs = Math.exp(-(((u - PLANES * 0.75) / 4) ** 2)) * 0.09, slap = clamp(u / 24, 0, 1) * 0.018;
    const pitch = -climbs - clamp(u / PLANES, 0, 1) * 0.045 - Math.atan2(bow - stern, 2 * end) * rides + Math.sin(time * 7.3) * slap;
    car.pitch += (pitch - car.pitch) * ease(4, dt);
    car.roll += (clamp(-car.yawRate * u * 0.022, -0.32, 0.32) + Math.atan2(left - right, 2 * side) * rides * 0.8 - car.roll) * ease(3.5, dt);
    car.y += ((bow + stern + left + right) / 4 + planing * 0.14 - car.y) * ease(6, dt);

    car.rpm += (clamp(0.18 + pedals.throttle * 0.42 + fast / type.top * 0.36 + pedals.brake * 0.2, 0, 1) - car.rpm) * ease(4, dt);
    car.slip = 0; car.gear = 1;
    car.age += dt;
    return aground(car);
}

function aground(car: Car): number {
    const reach = car.type.L / 2 - 0.4;
    let hardest = 0;
    for (let end = -1; end <= 1; end += 2) {
        const x = car.x + Math.sin(car.yaw) * reach * end, z = car.z + Math.cos(car.yaw) * reach * end, lacks = DRAWS - depthAt(x, z);
        if (lacks <= 0) continue;
        /* To where it gets deeper */
        let nx = depthAt(x + 3, z) - depthAt(x - 3, z), nz = depthAt(x, z + 3) - depthAt(x, z - 3);
        const d = Math.hypot(nx, nz);
        if (d < 0.01) { nx = x < PLAN.X1 / 2 ? -1 : 1; nz = 0; } else { nx /= d; nz /= d; }
        const out = Math.min(0.5, lacks), into = -(car.vx * nx + car.vz * nz);
        car.x += nx * out; car.z += nz * out;
        if (into <= 0) continue;
        car.vx += nx * into * 1.15; car.vz += nz * into * 1.15;
        hardest = Math.max(hardest, into);
    }
    return hardest;
}
