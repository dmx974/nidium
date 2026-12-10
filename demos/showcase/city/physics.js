/*
 * Neon Bay: the vehicle model. A rigid body with heave, pitch and roll on four raycast springs, planar motion
 * (x, z, yaw) driven by the tire forces: a slip angle curve with load sensitivity, a friction circle per tire,
 * rear wheel drive, brakes and a hand brake that lets the rear go (drift). Buildings are boxes the body bounces on.
 *
 * Local axes of the car: x to the left, y up, z forward. Units: meters, kilograms, seconds.
 * Sound hooks: car.events (an EventEmitter-like list of callbacks): "tick" {speed, rpm, gear, throttle, slip},
 * "skid" {amount}, "collision" {impulse, x, z}, "gear" {gear}.
 */
"use strict";

const VEHICLE = {
    mass: 1350, inertiaYaw: 2100, inertiaPitch: 1900, inertiaRoll: 520,
    cgHeight: 0.52,
    wheels: [       // x (left), z (forward), front
        [0.82, 1.38, true], [-0.82, 1.38, true], [0.82, -1.42, false], [-0.82, -1.42, false]
    ],
    radius: 0.36, rest: 0.42, stiffness: 52000, damping: 4200, travel: 0.22,
    mu: 1.15, corneringStiffness: 9.5,     // lateral force per unit of load per radian, before saturation
    maxSteer: 0.6, steerSpeed: 2.6,
    engine: { idle: 900, redline: 7200, torque: 320, gears: [3.4, 2.2, 1.6, 1.25, 1.0, 0.82], final: 3.6 },
    brake: 14000, handbrake: 9000,
    drag: 0.42, rolling: 14,
    halfWidth: 0.98, halfLength: 2.3
};

class Vehicle {
    constructor(x, z, yaw) {
        this.x = x; this.z = z; this.y = 0; this.yaw = yaw;     // y: the body origin, on the ground at rest
        this.vx = 0; this.vz = 0; this.vy = 0; this.r = 0;          // velocity, yaw rate
        this.pitch = 0; this.roll = 0; this.wp = 0; this.wr = 0;    // and their rates
        this.steer = 0; this.spin = [0, 0, 0, 0]; this.compression = [0, 0, 0, 0];
        this.hang = VEHICLE.wheels.map(() => VEHICLE.radius);
        this.gear = 1; this.rpm = VEHICLE.engine.idle; this.slip = 0; this.throttle = 0; this.braking = false;
        this.wheelbase = 2.8;
        this.listeners = {};
        this.lastHit = 0;
        // Reused every frame: no allocation in the loop
        this.loads = [0, 0, 0, 0];
        this.tick = { speed: 0, rpm: 0, gear: 1, throttle: 0, slip: 0 };
        this.skidEvent = { amount: 0 };
        this.mat = new Float32Array(16);
    }
    on(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
    emit(name, e) { const l = this.listeners[name]; if (l) for (let i = 0; i < l.length; i++) l[i](e); }

    get v() { return this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw); }
    forward() { return [Math.sin(this.yaw), Math.cos(this.yaw)]; }
    left() { return [Math.cos(this.yaw), -Math.sin(this.yaw)]; }

    // The frame of the body; in |out|, else in a matrix of the car that the next call overwrites
    matrix(out) {
        const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
        const cr = Math.cos(this.roll), sr = Math.sin(this.roll);
        const wx = fx * cp, wy = sp, wz = fz * cp, lx = fz, lz = -fx;          // forward, and the level left
        const ux = wy * lz, uy = wz * lx - wx * lz, uz = -wy * lx;             // up = forward x left
        return M4.basisXYZ(lx * cr + ux * sr, uy * sr, lz * cr + uz * sr, ux * cr - lx * sr, uy * cr, uz * cr - lz * sr,
            wx, wy, wz, this.x, this.y, this.z, out || this.mat);
    }
    // The wheels: local position of their center (it follows the suspension), steered or not
    wheels() {
        return VEHICLE.wheels.map(([x, z, front], i) => [x, this.hang[i], z, front]);
    }

    /* input: steer -1..1 (positive right), throttle 0..1, brake 0..1, handbrake bool, reverse bool */
    step(input, dt) {
        const n = Math.max(1, Math.ceil(dt / (1 / 240)));
        let skid = 0;
        for (let i = 0; i < n; i++) skid = Math.max(skid, this.substep(input, dt / n));
        this.slip = skid;
        // The events reuse their object: read it in the listener, don't keep it
        const e = this.tick;
        e.speed = Math.abs(this.v); e.rpm = this.rpm; e.gear = this.gear; e.throttle = this.throttle; e.slip = skid;
        this.emit("tick", e);
        if (skid > 0.25) { this.skidEvent.amount = Math.min(1, (skid - 0.25) * 2); this.emit("skid", this.skidEvent); }
    }

    substep(input, dt) {
        const V = VEHICLE, E = V.engine;
        const f0 = Math.sin(this.yaw), f1 = Math.cos(this.yaw), l0 = f1, l1 = -f0;
        // The steering follows the input at a finite speed, and less at speed
        const maxSteer = V.maxSteer / (1 + Math.abs(this.v) * 0.045);
        const want = -input.steer * maxSteer;      // positive steer input is to the right: negative angle around y
        this.steer += Math.max(-V.steerSpeed * dt, Math.min(V.steerSpeed * dt, want - this.steer));

        // Engine: automatic gearbox
        const vlong = this.vx * f0 + this.vz * f1;
        const ratio = E.gears[this.gear - 1] * E.final;
        const wheelRpm = Math.abs(vlong) / V.radius * 60 / (2 * Math.PI);
        this.rpm = Math.max(E.idle, wheelRpm * ratio);
        // Shifts up early when cruising, late at full throttle (the load smoothed over half a second), down when the
        // engine labors or for a kick down; 0.6 s at least between two shifts
        this.load = (this.load || 0) + (input.throttle - (this.load || 0)) * Math.min(1, dt * 2);
        this.shiftWait = Math.max(0, (this.shiftWait || 0) - dt);
        const up = Math.min(E.redline * 0.92, 2400 + 4000 * this.load), down = 1100 + 1800 * this.load * this.load;
        const lower = this.gear > 1 ? wheelRpm * E.gears[this.gear - 2] * E.final : Infinity;
        if (this.shiftWait == 0 && this.rpm > up && this.gear < E.gears.length) { this.gear++; this.shiftWait = 0.6; this.emit("gear", { gear: this.gear }); }
        else if (this.shiftWait == 0 && this.gear > 1 && (this.rpm < down || (input.throttle > 0.9 && lower < E.redline * 0.7))) {
            this.gear--; this.shiftWait = 0.6; this.emit("gear", { gear: this.gear });
        }
        this.rpm = Math.min(this.rpm, E.redline);
        const torqueCurve = 0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, this.rpm / E.redline));
        let drive = input.throttle * E.torque * torqueCurve * ratio / V.radius;     // at the rear axle, N
        if (input.reverse) drive = -input.throttle * E.torque * E.gears[0] * E.final / V.radius * 0.5;
        if (this.rpm >= E.redline) drive *= 0.2;
        this.throttle = input.throttle;
        this.braking = input.brake > 0.05; this.handbrakeOn = !!input.handbrake;

        // Suspension: a ray down from each corner
        let Fy = 0, Tp = 0, Tr = 0;
        const loads = this.loads, A = V.radius + V.rest;     // local height of the attachment points
        for (let i = 0; i < 4; i++) {
            const wx = V.wheels[i][0], wz = V.wheels[i][1];
            // Height of the attachment point (small angles)
            const ay = this.y + A + wz * Math.sin(this.pitch) + wx * Math.sin(this.roll);
            const pz = this.z + l1 * wx + f1 * wz;
            const ground = CITY.groundY(pz);
            const len = ay - ground - V.radius;          // spring length
            let comp = V.rest - len;
            const vel = this.vy + wz * this.wp * Math.cos(this.pitch) + wx * this.wr * Math.cos(this.roll);
            let F = 0;
            if (comp > 0) {
                comp = Math.min(comp, V.travel + 0.1);
                F = Math.max(0, V.stiffness * comp - V.damping * vel);
                if (comp > V.travel) F += (comp - V.travel) * V.stiffness * 8;    // bump stop
            }
            this.compression[i] = comp;
            this.hang[i] = A - Math.max(0.05, Math.min(len, V.rest));
            loads[i] = F;
            Fy += F; Tp += F * wz; Tr += F * wx;
        }
        // Anti-roll bars move some load from the inner to the outer wheels
        const arb = 9000;
        for (let a = 0; a < 4; a += 2) {
            const d = (this.compression[a] - this.compression[a + 1]) * arb;
            loads[a] += d; loads[a + 1] -= d; Tr += d * V.wheels[a][0] * 2;
        }

        // Tires: forces in the plane, from the velocity of each contact patch
        let Fx = 0, Fz = 0, Tyaw = 0, skid = 0;
        for (let i = 0; i < 4; i++) {
            const wx = V.wheels[i][0], wz = V.wheels[i][1], front = V.wheels[i][2];
            const load = Math.max(0, loads[i]);
            if (load <= 0) continue;
            // Velocity of the patch: v + r x p (yaw rate r around y)
            const ox = l0 * wx + f0 * wz, oz = l1 * wx + f1 * wz;
            const cvx = this.vx + this.r * oz, cvz = this.vz - this.r * ox;
            const a = front ? this.steer : 0;
            // Wheel axes: forward and left rotated by the steering (around y)
            const ca = Math.cos(a), sa = Math.sin(a);
            const wf0 = f0 * ca + l0 * sa, wf1 = f1 * ca + l1 * sa, wl0 = l0 * ca - f0 * sa, wl1 = l1 * ca - f1 * sa;
            const vf = cvx * wf0 + cvz * wf1, vl = cvx * wl0 + cvz * wl1;
            // Grip falls a little with the load, and the hand brake locks the rear
            let mu = V.mu * (1 - 0.08 * load / 4000);
            const hand = !front && input.handbrake;
            const slipAngle = Math.atan2(vl, Math.max(Math.abs(vf), 2.5));
            let lat = -Math.sin(1.4 * Math.atan(V.corneringStiffness / 1.4 * slipAngle * 1.6)) * mu * load;
            let lon = 0;
            if (!front) lon += drive / 2;
            const brake = input.brake * V.brake * (front ? 0.6 : 0.4) / 2 + (hand ? V.handbrake / 2 : 0);
            lon -= Math.sign(vf) * Math.min(brake, Math.abs(vf) * V.mass * 0.25 / dt / 4);
            lon -= vf * V.rolling;
            if (hand) lat *= 0.35;
            // Friction circle: what the tire can give
            const max = mu * load * (hand ? 0.6 : 1), total = Math.hypot(lat, lon);
            let s = 0;
            if (total > max) { lat *= max / total; lon *= max / total; s = Math.min(1, (total - max) / max + 0.3); }
            s = Math.max(s, Math.min(1, Math.abs(slipAngle) * 3 - 0.3));
            skid = Math.max(skid, s * Math.min(1, Math.abs(vf) / 5 + Math.abs(vl) / 3));
            const gx = wf0 * lon + wl0 * lat, gz = wf1 * lon + wl1 * lat;
            Fx += gx; Fz += gz;
            Tyaw += ox * gz - oz * gx;
            this.spin[i] += (hand && Math.abs(vf) > 1 ? 0 : vf / V.radius) * dt;
        }
        // Air drag
        const sp = Math.hypot(this.vx, this.vz);
        Fx -= this.vx * sp * V.drag; Fz -= this.vz * sp * V.drag;

        // Integrate the plane motion
        this.vx += Fx / V.mass * dt; this.vz += Fz / V.mass * dt;
        // r is the rate of yaw; a positive torque in x-z (ox * gz - oz * gx) turns toward -yaw
        this.r += -Tyaw / V.inertiaYaw * dt;
        this.r *= 1 - 0.5 * dt;
        this.yaw += this.r * dt;
        this.x += this.vx * dt; this.z += this.vz * dt;

        // Heave, pitch, roll. The accelerations move the load: the body pitches back when it speeds up
        const along = (Fx * f0 + Fz * f1) / V.mass, side = (Fx * l0 + Fz * l1) / V.mass;
        Tp += V.mass * along * V.cgHeight;
        Tr += V.mass * side * V.cgHeight;
        this.vy += (Fy / V.mass - 9.81) * dt;
        this.wp += Tp / V.inertiaPitch * dt; this.wr += Tr / V.inertiaRoll * dt;
        this.wp *= 1 - 2 * dt; this.wr *= 1 - 2 * dt;
        this.y += this.vy * dt; this.pitch += this.wp * dt; this.roll += this.wr * dt;
        this.pitch = Math.max(-0.3, Math.min(0.3, this.pitch)); this.roll = Math.max(-0.3, Math.min(0.3, this.roll));

        this.collide();
        return skid;
    }

    // The corners and the middle of the sides against the buildings: pushed out, bounced, turned
    collide() {
        const V = VEHICLE, f0 = Math.sin(this.yaw), f1 = Math.cos(this.yaw), l0 = f1, l1 = -f0;
        for (let q = 0; q < 9; q++) {
            if (q == 4) continue;
            const px = (q % 3 - 1) * V.halfWidth, pz = (Math.floor(q / 3) - 1) * V.halfLength;
            const ox = l0 * px + f0 * pz, oz = l1 * px + f1 * pz;
            const x = this.x + ox, z = this.z + oz;
            const b = World.hit(x, z, 0);
            if (!b) continue;
            // The shortest way out
            const d0 = x - b[0], d1 = b[2] - x, d2 = z - b[1], d3 = b[3] - z;
            const m = Math.min(d0, d1, d2, d3);
            const n0 = m == d0 ? -1 : m == d1 ? 1 : 0, n1 = m == d0 || m == d1 ? 0 : m == d2 ? -1 : 1;
            this.x += n0 * (m + 0.01); this.z += n1 * (m + 0.01);
            // Velocity of that point along the normal
            const vpx = this.vx + this.r * oz, vpz = this.vz - this.r * ox;
            const vn = vpx * n0 + vpz * n1;
            if (vn >= 0) continue;
            // Impulse with restitution 0.3, on a body that can turn
            const rxn = ox * n1 - oz * n0;
            const j = -(1.3 * vn) / (1 / V.mass + rxn * rxn / V.inertiaYaw);
            this.vx += j * n0 / V.mass; this.vz += j * n1 / V.mass;
            this.r -= j * rxn / V.inertiaYaw;
            // Friction along the wall
            const t0 = -n1, t1 = n0, vt = vpx * t0 + vpz * t1;
            const jt = Math.max(-Math.abs(j) * 0.4, Math.min(Math.abs(j) * 0.4, -vt * V.mass * 0.5));
            this.vx += jt * t0 / V.mass; this.vz += jt * t1 / V.mass;
            const now = Date.now();
            if (j > 1500 && now - this.lastHit > 150) {
                this.lastHit = now;
                this.emit("collision", { impulse: j, speed: j / VEHICLE.mass, intensity: Math.min(1, j / 25000), x, y: this.y + 0.5, z });
            }
        }
    }
}

/* Autopilot for a Vehicle: pure pursuit for the steering, a PI controller for the speed */
class Driver {
    constructor(car, route, cruise) {
        this.car = car; this.route = route; this.k = 0; this.cruise = cruise || 17; this.integral = 0;
        const p = route.pts[0], q = route.pts[3];
        car.x = p[0]; car.z = p[1]; car.yaw = Math.atan2(q[0] - p[0], q[1] - p[1]);
        this.limit = Infinity;     // set by the traffic (lights, the car ahead)
        this.out = { steer: 0, throttle: 0, brake: 0, handbrake: false, reverse: false, offTrack: 0 };
    }
    // The point of the route the car is at, and the route ahead
    track() {
        const car = this.car, r = this.route, pts = r.pts;
        let k = this.k, best = Infinity;
        for (let i = k; i < Math.min(pts.length, k + 40); i++) {
            const d = (pts[i][0] - car.x) ** 2 + (pts[i][1] - car.z) ** 2;
            if (d < best) { best = d; k = i; }
        }
        k = r.trim(k);
        while (r.pts.length - k < 200) r.extend();
        this.k = k;
        return Math.sqrt(best);
    }
    control(dt) {
        const car = this.car, r = this.route;
        const off = this.track(), k = this.k;
        const v = car.v;
        const look = Math.round(4 + Math.abs(v) * 0.4);
        const t = r.pts[Math.min(r.pts.length - 1, k + look)];
        const dx = t[0] - car.x, dz = t[1] - car.z;
        const lx = -dx * Math.cos(car.yaw) + dz * Math.sin(car.yaw);       // along the right of the car
        const L2 = dx * dx + dz * dz;
        const angle = Math.atan(2 * car.wheelbase * lx / Math.max(L2, 1));
        const maxSteer = VEHICLE.maxSteer / (1 + Math.abs(v) * 0.045);
        const steer = Math.max(-1, Math.min(1, angle / maxSteer));
        let speed = this.cruise;
        for (const tk of r.turns) {
            const d = tk - k;
            if (d > -12 && d < 50) speed = Math.min(speed, 8 + Math.max(0, d - 12) * 0.32);
        }
        speed = Math.min(speed, this.limit);
        this.target = speed;
        const e = speed - v;
        this.integral = Math.max(-3, Math.min(3, this.integral + e * dt));
        const u = e * 0.35 + this.integral * 0.1;
        const o = this.out;      // reused
        o.steer = steer; o.throttle = Math.max(0, Math.min(1, u)); o.brake = Math.max(0, Math.min(1, -u * 0.8 + (speed < 0.3 ? 1 : 0)));
        o.offTrack = off;
        return o;
    }
}
