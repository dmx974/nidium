/*
 * Neon Bay: the traffic. Cars that follow their lane (Route of world.js), slow down in the turns, keep their
 * distance, stop at the red lights (Signals) and drive with their lights on. They move along their route (no
 * physics); the player's car bumps into them. The ones that get too far from the player come back elsewhere,
 * out of sight.
 */
"use strict";

const TRAFFIC = { COUNT: 18, SPAWN_MIN: 110, SPAWN_MAX: 260, FAR: 320, ACCEL: 2.6, BRAKE: 6.5, RADIUS: 0.384 };
const PAINTS = [[0.62, 0.62, 0.64], [0.015, 0.015, 0.018], [0.03, 0.08, 0.35], [0.4, 0.4, 0.42], [0.75, 0.45, 0.03],
    [0.02, 0.16, 0.08], [0.85, 0.85, 0.83], [0.3, 0.01, 0.015], [0.1, 0.25, 0.42], [0.55, 0.5, 0.4]];

class TrafficCar {
    constructor(id, route, rnd) {
        this.id = id;
        this.route = route;
        this.k = 0;                          // position on the route: index of its points (about 1 m apart)
        this.v = 0;
        this.vmax = 10 + rnd() * 5;
        this.paint = PAINTS[Math.floor(rnd() * PAINTS.length)];
        this.spin = [0, 0, 0, 0];
        this.steer = 0;
        this.braking = false;
        this.stunned = 0;                    // seconds left standing after a crash
        this.fx = 0; this.fz = 1;            // forward(), kept up to date by place()
        this.mat = new Float32Array(16);
        this.place();
    }
    // The point at |k| of the route, in |out| ([x, z])
    point(k, out) {
        const p = this.route.pts, i = Math.max(0, Math.min(p.length - 2, Math.floor(k))), f = Math.min(1, Math.max(0, k - i));
        out[0] = p[i][0] + (p[i + 1][0] - p[i][0]) * f; out[1] = p[i][1] + (p[i + 1][1] - p[i][1]) * f;
        return out;
    }
    place() {
        const a = this.point(this.k - 1.5, TrafficCar.A), b = this.point(this.k + 1.5, TrafficCar.B), c = this.point(this.k + 4, TrafficCar.C);
        const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]), ahead = Math.atan2(c[0] - b[0], c[1] - b[1]);
        this.point(this.k, a);
        this.x = a[0]; this.z = a[1];
        this.yaw = yaw; this.fx = Math.sin(yaw); this.fz = Math.cos(yaw);
        let d = ahead - yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.steer += (Math.max(-0.5, Math.min(0.5, -d * 2.2)) - this.steer) * 0.2;
    }
    forward() { return [Math.sin(this.yaw), Math.cos(this.yaw)]; }
    // In a matrix of the car, overwritten by the next call
    matrix() { return M4.basisXYZ(this.fz, 0, -this.fx, 0, 1, 0, this.fx, 0, this.fz, this.x, 0, this.z, this.mat); }
    // Moves |d| meters along the route
    advance(d) {
        const p = this.route.pts;
        while (d > 0) {
            const i = Math.floor(this.k), f = this.k - i;
            const len = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) || 1;
            const left = (1 - f) * len;
            if (d < left) { this.k += d / len; break; }
            d -= left; this.k = i + 1;
        }
        if (this.k > p.length - 150) this.route.extend();
        if (this.k > 220) { const i = Math.floor(this.k), f = this.k - i; this.k = this.route.trim(i) + f; }
    }
}

TrafficCar.A = [0, 0]; TrafficCar.B = [0, 0]; TrafficCar.C = [0, 0];

class Traffic {
    constructor(seed) {
        this.rnd = rng(seed);
        this.cars = [];
        this.next = 1;
    }
    // A car on a random road between SPAWN_MIN and SPAWN_MAX of the player, behind the camera if possible
    spawn(player, camFwd, others) {
        const P = CITY.PITCH;
        for (let attempt = 0; attempt < 60; attempt++) {
            const i = -CITY.COLS + Math.floor(this.rnd() * (2 * CITY.COLS + 1)), j = Math.floor(this.rnd() * (CITY.ROWS + 1));
            const d = Lanes.dirs[Math.floor(this.rnd() * 4)];
            if (!CITY.validNode(i, j) || !CITY.validNode(i - d[0], j - d[1])) continue;
            const n = CITY.node(i, j), w = Lanes.world(d);
            const sx = n[0] - w[0] * P / 2, sz = n[1] - w[1] * P / 2;
            const dx = sx - player.x, dz = sz - player.z, dist = Math.hypot(dx, dz);
            if (dist < TRAFFIC.SPAWN_MIN || dist > TRAFFIC.SPAWN_MAX) continue;
            if (camFwd && attempt < 40 && (dx * camFwd[0] + dz * camFwd[1]) / dist > 0.2) continue;
            const lane = CITY.LANE[this.rnd() < 0.5 ? 0 : 1];
            const route = new Route(i, j, d, lane, Math.floor(this.rnd() * 1e9), false);
            const car = new TrafficCar(this.next++, route, this.rnd);
            if (others.some((o) => Math.hypot(o.x - car.x, o.z - car.z) < 14)) continue;
            return car;
        }
        return null;
    }
    // camFwd: [x, z] of the camera (null: anywhere)
    update(dt, t, player, camFwd) {
        while (this.cars.length < TRAFFIC.COUNT) {
            const c = this.spawn(player, this.cars.length ? camFwd : null, this.cars);
            if (!c) break;
            this.cars.push(c);
        }
        for (let n = 0; n < this.cars.length; n++) {
            const c = this.cars[n];
            if (Math.hypot(c.x - player.x, c.z - player.z) > TRAFFIC.FAR) {
                const r = this.spawn(player, camFwd, this.cars);
                if (r) this.cars[n] = r;
                continue;
            }
            this.drive(c, dt, t, player);
        }
    }
    // The speed not to exceed for a car at |k| on |route|: the signal of the next crossing (stop before the line
    // when it's red, or yellow and there is room) and the car ahead (of the traffic, or |player| unless it's self)
    limit(route, k, x, z, fx, fz, v, t, self, player) {
        let target = Infinity;
        const stops = route.stops;
        for (let i = 0; i < stops.length; i++) {
            const s = stops[i], d = s.k - k;
            if (d < -0.5 || d > 60) continue;
            const st = Signals.state(s.i, s.j, s.ew, t);
            if (st == 0 || (st == 1 && d > v * v / (2 * TRAFFIC.BRAKE) + 1.5)) target = Math.min(target, Math.sqrt(Math.max(0, 2 * 2.8 * (d - 0.5))));
            break;
        }
        // Only the cars that go the same way: two cars face to face in a crossing would wait for each other forever
        for (let i = 0; i < this.cars.length; i++) if (this.cars[i] !== self) target = Math.min(target, this.ahead(this.cars[i], x, z, fx, fz));
        if (player && player !== self) target = Math.min(target, this.ahead(player, x, z, fx, fz));
        return target;
    }
    // The speed not to exceed behind |o| (Infinity if it isn't ahead, in the lane, the same way)
    ahead(o, x, z, fx, fz) {
        const rx = o.x - x, rz = o.z - z, along = rx * fx + rz * fz, lat = Math.abs(rx * fz - rz * fx);
        if (along <= 0 || along > 35 || lat > 2.2) return Infinity;
        if (Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz < 0.3) return Infinity;
        return Math.max(0, along - 7) * 0.7 + Math.max(0, o.v) * 0.5;
    }
    drive(c, dt, t, player) {
        let target = c.vmax;
        // Slower in the turns
        const turns = c.route.turns;
        for (let i = 0; i < turns.length; i++) {
            const d = turns[i] - c.k;
            if (d > -8 && d < 32) target = Math.min(target, 6 + Math.max(0, d - 12) * 0.45);
        }
        target = Math.min(target, this.limit(c.route, c.k, c.x, c.z, c.fx, c.fz, c.v, t, c, player));
        if (c.stunned > 0) { c.stunned -= dt; target = 0; }
        c.v = c.v < target ? Math.min(target, c.v + TRAFFIC.ACCEL * dt) : Math.max(target, c.v - TRAFFIC.BRAKE * dt);
        c.braking = target < c.v - 0.2 || c.v < 0.3;
        c.advance(c.v * dt);
        for (let i = 0; i < 4; i++) c.spin[i] += c.v * dt / TRAFFIC.RADIUS;
        c.place();
    }
    // The player's car against the traffic: two circles per car (front and back), the player pushed out and
    // slowed, the other car stopped for a while. Returns the impulse of the hardest hit (0 if none)
    collide(player) {
        let hardest = 0;
        const pfx = Math.sin(player.yaw) * 1.3, pfz = Math.cos(player.yaw) * 1.3;
        for (let n = 0; n < this.cars.length; n++) {
            const c = this.cars[n];
            if (Math.abs(c.x - player.x) > 6 || Math.abs(c.z - player.z) > 6) continue;
            // Two circles each, at 1.3 m in front of and behind the center
            for (let q = 0; q < 4; q++) {
                const sa = q & 1 ? -1 : 1, sb = q & 2 ? -1 : 1;
                const dx = (player.x + sa * pfx) - (c.x + sb * c.fx * 1.3), dz = (player.z + sa * pfz) - (c.z + sb * c.fz * 1.3);
                const d = Math.hypot(dx, dz), min = 2.0;
                if (d >= min || d < 1e-4) continue;
                const nx = dx / d, nz = dz / d, push = min - d;
                player.x += nx * push; player.z += nz * push;
                const rel = (player.vx - c.fx * c.v) * nx + (player.vz - c.fz * c.v) * nz;
                if (rel < 0) {
                    const j = -rel * 1.3;
                    player.vx += nx * j; player.vz += nz * j;
                    player.r *= 0.6;
                    if (j * VEHICLE.mass > hardest) { hardest = j * VEHICLE.mass; this.hitCar = c; }
                }
                c.stunned = 2.5; c.v *= 0.3;
            }
        }
        return hardest;
    }
}
