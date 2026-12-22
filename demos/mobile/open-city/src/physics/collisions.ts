/*
 * What happens when a car meets a wall, a post or another car. A car is two circles, one at each end.
 */
import type { Colliders } from "../world/colliders.ts";
import { CarMode } from "./car.ts";
import type { Car } from "./car.ts";

/* The part of the speed a wall gives back */
const BOUNCE = 0.25;

const radiusOf = (car: Car): number => car.type.W * 0.52;
const reachOf = (car: Car): number => car.type.L / 2 - radiusOf(car) + 0.05;

/* Takes a car out of the walls; gives the speed it hit them at */
export function hitWalls(car: Car, colliders: Colliders): number {
    const radius = radiusOf(car), reach = reachOf(car);
    let hardest = 0;
    for (let end = -1; end <= 1; end += 2) {
        const ox = Math.sin(car.yaw) * reach * end, oz = Math.cos(car.yaw) * reach * end;
        if (!colliders.touch(car.x + ox, car.z + oz, radius, car.y)) continue;
        const { depth, nx, nz } = colliders.contact;
        car.x += nx * depth;
        car.z += nz * depth;
        const vx = car.vx + car.yawRate * oz, vz = car.vz - car.yawRate * ox, into = -(vx * nx + vz * nz);
        if (into <= 0) continue;
        const dv = into * (1 + BOUNCE) * 0.72;
        car.push(nx * dv, nz * dv, ox, oz);
        if (into > 3) car.dent(into, ox - nx * radius, oz - nz * radius);
        /* It rubs along the wall */
        car.vx *= 0.985; car.vz *= 0.985;
        hardest = Math.max(hardest, into);
    }
    return hardest;
}

/* Two cars push each other, each by the weight of the other; gives the speed they met at */
export function hitCar(a: Car, b: Car): number {
    const dx = b.x - a.x, dz = b.z - a.z, near = (a.type.L + b.type.L) / 2;
    /* One is over the other */
    if (dx * dx + dz * dz > near * near || a.y > b.y + b.type.H || b.y > a.y + a.type.H) return 0;
    const ra = radiusOf(a), rb = radiusOf(b), la = reachOf(a), lb = reachOf(b);
    const share = b.type.mass / (a.type.mass + b.type.mass);
    let hardest = 0;
    for (let i = -1; i <= 1; i++) {
        const ax = Math.sin(a.yaw) * la * i, az = Math.cos(a.yaw) * la * i;
        for (let j = -1; j <= 1; j++) {
            const bx = Math.sin(b.yaw) * lb * j, bz = Math.cos(b.yaw) * lb * j;
            const px = b.x + bx - a.x - ax, pz = b.z + bz - a.z - az, d = Math.sqrt(px * px + pz * pz), depth = ra + rb - d;
            if (depth <= 0 || d < 1e-3) continue;
            const nx = px / d, nz = pz / d;
            a.x -= nx * depth * share; a.z -= nz * depth * share;
            b.x += nx * depth * (1 - share); b.z += nz * depth * (1 - share);
            const rvx = a.vx + a.yawRate * az - b.vx - b.yawRate * bz, rvz = a.vz - a.yawRate * ax - b.vz + b.yawRate * bx;
            const into = rvx * nx + rvz * nz;
            if (into <= 0) continue;
            const dv = into * 1.15;
            a.push(-nx * dv * share, -nz * dv * share, ax, az);
            b.push(nx * dv * (1 - share), nz * dv * (1 - share), bx, bz);
            if (into > 2.5) { a.dent(into * share * 1.6, ax + nx * ra, az + nz * ra); b.dent(into * (1 - share) * 1.6, bx - nx * rb, bz - nz * rb); }
            hardest = Math.max(hardest, into);
        }
    }
    if (hardest > 0.5 && b.mode == CarMode.Lane) b.mode = CarMode.Physical;
    if (hardest > 0.5 && a.mode == CarMode.Lane) a.mode = CarMode.Physical;
    return hardest;
}
