/*
 * Levels are written with "s", the distance forward (away from the camera, -z), x to the right and y up.
 */

import { solid } from "./physics.ts";
import type { Magnet, RoutePoint, Solid, SolidOptions, World } from "./world.ts";

export function emptyWorld(): World {
    return {
        t: 0, theme: 0, solids: [], dynamic: [], winds: [], magnets: [], portals: [], crystals: [],
        checkpoints: [], goal: null, start: [0, 1, 0], route: [], killY: -12, endless: null
    };
}

export class Builder {
    readonly world: World = emptyWorld();

    add(s: Solid): Solid {
        this.world.solids.push(s);
        if (s.dynamic) this.world.dynamic.push(s);
        return s;
    }

    /* A slab whose top is at height y, from s0 to s1, w wide around x */
    floor(x: number, s0: number, s1: number, w: number, y = 0, opts: SolidOptions = {}): Solid {
        const th = opts.th ?? 0.45;
        return this.add(solid(x, y - th, -(s0 + s1) / 2, w / 2, th, (s1 - s0) / 2, opts));
    }

    /* A slope from height y0 at s0 to y1 at s1 */
    ramp(x: number, s0: number, y0: number, s1: number, y1: number, w: number, opts: SolidOptions = {}): Solid {
        const th = opts.th ?? 0.4, len = Math.hypot(s1 - s0, y1 - y0), a = Math.atan2(y1 - y0, s1 - s0);
        const cy = (y0 + y1) / 2 - Math.cos(a) * th, cs = (s0 + s1) / 2 + Math.sin(a) * th;
        return this.add(solid(x, cy, -cs, w / 2, th, len / 2 + 0.05, { ...opts, pitch: a }));
    }

    /* A low border along x, from s0 to s1 */
    wall(x: number, s0: number, s1: number, y = 0, h = 0.5): Solid {
        return this.add(solid(x, y + h / 2, -(s0 + s1) / 2, 0.18, h / 2, (s1 - s0) / 2, { bevel: 0.16, tint: "trim" }));
    }

    /* A border across, around x */
    bar(x: number, s: number, w: number, y = 0, h = 0.5): Solid {
        return this.add(solid(x, y + h / 2, -s, w / 2, h / 2, 0.18, { bevel: 0.16, tint: "trim" }));
    }

    /* A rail from (x0, y0, s0) to (x1, y1, s1) : a long rounded bar */
    tube(x0: number, y0: number, s0: number, x1: number, y1: number, s1: number, r = 0.14): Solid {
        const dx = x1 - x0, dy = y1 - y0, dz = -(s1 - s0), flat = Math.hypot(dx, dz), len = Math.hypot(flat, dy);
        return this.add(solid((x0 + x1) / 2, (y0 + y1) / 2, -(s0 + s1) / 2, r, r, len / 2 + r * 0.6,
            { bevel: r, mat: "metal", yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, flat) }));
    }

    /* Two rails along a polyline of [x, s, y] : y is the height of the marble resting on them */
    rails(points: Array<[number, number, number?]>): void {
        const gap = 0.3, drop = Math.sqrt(0.54 * 0.54 - gap * gap);
        for (let i = 0; i + 1 < points.length; i++) {
            const [x0, s0, y0 = 0] = points[i], [x1, s1, y1 = 0] = points[i + 1];
            const d = Math.hypot(x1 - x0, s1 - s0) || 1, nx = (s1 - s0) / d, ns = -(x1 - x0) / d;
            for (const side of [-gap, gap]) {
                this.tube(x0 + nx * side, y0 + 0.4 - drop, s0 + ns * side, x1 + nx * side, y1 + 0.4 - drop, s1 + ns * side);
            }
        }
    }

    spring(x: number, s: number, y = 0, up = 13, fwd = 4.5): void {
        this.add(solid(x, y + 0.1, -s, 0.75, 0.12, 0.75, { mat: "spring", spring: { up, fwd }, bevel: 0.1 }));
    }

    crystal(x: number, s: number, y = 0): void { this.world.crystals.push({ x, y: y + 0.6, z: -s, got: false }); }
    crystals(list: Array<[number, number, number?]>): void { for (const c of list) this.crystal(...c); }
    checkpoint(x: number, s: number, y = 0): void { this.world.checkpoints.push({ x, y, z: -s, lit: false, route: 0 }); }
    goal(x: number, s: number, y = 0): void { this.world.goal = { x, y, z: -s }; }
    start(x: number, s: number, y = 0): void { this.world.start = [x, y + 0.6, -s]; }

    wind(x: number, s0: number, s1: number, w: number, fx: number, opts: { y?: number; gust?: number; phase?: number } = {}): void {
        this.world.winds.push({ x, y: (opts.y ?? 0) + 2, z: -(s0 + s1) / 2, hx: w / 2, hy: 2.5, hz: (s1 - s0) / 2, fx, fy: 0, fz: 0, gust: opts.gust ?? 0, phase: opts.phase ?? 0 });
    }

    magnet(x: number, s: number, y: number, power: number, radius: number, pulse = 0, phase = 0): Magnet {
        const m: Magnet = { x, y, z: -s, power, radius, pulse, phase };
        this.world.magnets.push(m);
        return m;
    }

    /* A gate at (x, s, y) that sends to (tx, ts, ty), where one leaves forward */
    portal(x: number, s: number, y: number, tx: number, ts: number, ty: number, outYaw = 0): void {
        this.world.portals.push({ x, y: y + 0.6, z: -s, tx, ty: ty + 0.6, tz: -ts, outYaw });
    }

    route(list: RoutePoint[]): void { this.world.route = list; }
}
