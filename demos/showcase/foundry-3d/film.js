/*
 * Orbital Foundry: the camera. It is a film: a list of shots, each one a few seconds of a slow move (a function
 * of its time that gives the eye, the target, the lens and the focus), with a hard cut to the next one. A shot
 * chooses where it happens when it starts (the site it shows, where its front is at that time).
 * A drag takes the camera: it then orbits what the shot was looking at, the wheel moves it closer; 8 seconds
 * after the last touch the film goes on with the next shot. Keys 1 to 9: a shot. Space: stay on this one.
 */
"use strict";

class Film {
    constructor(root, cam, post, room, hooks) {
        this.cam = cam;
        this.post = post;
        this.room = room;
        this.index = -1;
        this.site = 0;
        this.start = 0;
        this.hold = false;
        this.free = null;
        this.idle = 0;
        this.drag = null;
        this.shots = this.script();
        hooks = hooks || {};
        root.addEventListener("mousedown", (e) => { this.drag = { x: e.x, y: e.y, moved: 0 }; });
        root.addEventListener("mousemove", (e) => {
            const d = this.drag;
            if (!d) { if (hooks.move) hooks.move(e.x, e.y); return; }
            const dx = e.x - d.x, dy = e.y - d.y;
            d.x = e.x; d.y = e.y;
            d.moved += Math.abs(dx) + Math.abs(dy);
            if (d.moved < 5) return;
            const f = this.take();
            f.goal.yaw -= dx * 0.006;
            f.goal.pitch = clamp(f.goal.pitch + dy * 0.005, -1.45, 1.45);
        });
        root.addEventListener("mouseup", (e) => {
            if (this.drag && this.drag.moved < 5 && hooks.click) hooks.click(e.x, e.y);
            this.drag = null;
        });
        window.addEventListener("wheel", (e) => {
            const f = this.take();
            // 64 pixels for a notch of the wheel: 13 % closer or further
            f.goal.dist = clamp(f.goal.dist * Math.exp(clamp(e.yrel || 0, -256, 256) * 0.0022), 3, 260);
            Helios.emit("zoom", { station: this.shot.id, distance: f.goal.dist });
        });
        window.addEventListener("keydown", (e) => {
            const k = e.keyCode - 49;
            if (k >= 0 && k < this.shots.length) this.cut(k, true);
            else if (e.keyCode == 32) { this.hold = !this.hold; Helios.emit("hold", { on: this.hold }); }
        });
    }

    script() {
        const Y = this.room.yard, S = this.room.sky, TAU = Math.PI * 2;
        const at = (theta, phi, radius) => Y.frame(theta, phi, radius).pos;
        // Where the sun rises over the planet: the first shot looks that way
        const rise = V3.norm(V3.add(V3.scale(S.dir, Math.cos(0.70)), V3.scale(S.side, Math.sin(0.70))));
        const right = V3.norm(V3.cross(rise, [0, 1, 0])), up = V3.cross(right, rise);
        const off = (k, a, b) => V3.add(V3.scale(rise, -k), V3.add(V3.scale(right, a), V3.scale(up, b)));
        return [
            { id: "wide", name: "THE YARD", sub: "ESTABLISHING", dur: 10, at: (u) => ({
                eye: off(205 - u * 22, 30 - u * 26, 34 + u * 6), target: [0, -4, 0], fov: 40, focus: 200, range: 400, fall: 400 }) },
            { id: "front", name: "BUILD FRONT", sub: "SITE", dur: 9, site: true, at: (u, p) => ({
                eye: at(p.theta - 0.16 + u * 0.06, 1.0, RING.r + 17 - u * 3), target: at(p.theta + 0.02, 0.6, RING.r),
                fov: 36, focus: -1, range: 4, fall: 55 }) },
            { id: "inside", name: "INSIDE THE HULL", sub: "ALONG THE SPINE", dur: 10, site: true, at: (u, p) => {
                const th = p.theta + 0.40 - u * 0.30;
                return { eye: V3.add(Y.spine(th), [0, 1.2, 0]), target: V3.add(Y.spine(th - 0.2), [0, -0.5, 0]), fov: 64, focus: 10, range: 30, fall: 60 };
            } },
            { id: "axis", name: "FROM THE AXIS", sub: "PROGRESS", dur: 9, at: (u) => ({
                eye: [Math.sin(u * 0.35) * 30, 172 - u * 14, Math.cos(u * 0.35) * 30], target: [0, 0, 0], up: [Math.sin(0.4 + u * 0.12), 0, -Math.cos(0.4 + u * 0.12)],
                fov: 42, focus: 170, range: 400, fall: 400 }) },
            { id: "port", name: "PORT", sub: "PLATES LEAVE THE HUB", dur: 9, site: true, at: (u, p) => {
                const a = (p.site + 0.5) / 4 * TAU, n = [Math.cos(a), 0, Math.sin(a)], x = [-Math.sin(a), 0, Math.cos(a)];
                return { eye: V3.add(V3.add(V3.scale(n, 2 + u * 3), V3.scale(x, 9 - u * 2)), [0, 5.5 - u, 0]), target: V3.add(V3.scale(n, 30), [0, 3, 0]),
                    fov: 50, focus: 20, range: 14, fall: 110 };
            } },
            { id: "rim", name: "THE RIM", sub: "OVER THE RINGS", dur: 10, site: true, at: (u, p) => {
                const th = p.theta - 0.45 + u * 0.10;
                return { eye: at(th, -0.75, RING.r + 13), target: V3.add(Y.spine(th + 0.62), [0, 2, 0]), fov: 38, focus: -1, range: 14, fall: 60 };
            } },
            // Behind the shuttle that docks next (skipped when none is about to)
            { id: "dock", name: "DOCKING", sub: "CARGO SHUTTLE", dur: 11, ready: () => { const s = this.room.shuttles.next(5); return !!s && s.eta < 16; },
                setup: (p) => { p.shuttle = this.room.shuttles.next(5); }, at: (u, p) => {
                    const s = p.shuttle, side = V3.cross(s.fwd, [0, s.sign, 0]);
                    const back = 15 - u * 4;
                    return { eye: V3.add(s.pos, V3.add(V3.scale(s.fwd, -back), V3.add([0, s.sign * (5 - u * 1.5), 0], V3.scale(side, 6 - u * 2)))),
                        target: V3.add(s.pos, V3.scale(s.fwd, 2)), fov: 44, focus: -1, range: 8, fall: 90 };
                } }
        ];
    }
    get shot() { return this.shots[Math.max(0, this.index)]; }

    // A cut to a shot
    cut(i, user) {
        let s = this.shots[i];
        const Y = this.room.yard, t = this.room.time;
        // A shot that has nothing to show now leaves its turn to the next one
        if (s.ready && !s.ready()) {
            if (user) return;
            i = (i + 1) % this.shots.length;
            s = this.shots[i];
        }
        this.index = i;
        this.start = t;
        this.free = null;
        this.idle = 0;
        this.params = {};
        if (s.site) {
            this.site = (this.site + 1) % RING.SITES;
            this.params = { site: this.site, theta: Y.theta(Y.front(this.site, t) + 0.5) };
        }
        if (s.setup) s.setup(this.params);
        Helios.emit("cut", { shot: i, id: s.id, name: s.name, duration: s.dur, user: !!user });
    }
    // The user takes the camera: an orbit around what it was looking at
    take() {
        this.idle = 0;
        if (this.free) return this.free;
        const c = this.cam, d = V3.sub(c.eye, c.target), dist = V3.len(d);
        const yaw = Math.atan2(d[0], d[2]), pitch = Math.asin(clamp(d[1] / dist, -1, 1));
        this.free = { target: c.target.slice(), yaw, pitch, dist, goal: { yaw, pitch, dist }, fov: c.fov };
        Helios.emit("camera", { free: true });
        return this.free;
    }

    update(t, dt) {
        const c = this.cam, P = this.post;
        if (this.index < 0) this.cut(0);
        let v;
        if (this.free) {
            const f = this.free, k = 1 - Math.exp(-dt * 9);
            this.idle += this.drag ? 0 : dt;
            for (const key of ["yaw", "pitch", "dist"]) f[key] += (f.goal[key] - f[key]) * k;
            const cp = Math.cos(f.pitch);
            v = { eye: V3.add(f.target, [Math.sin(f.yaw) * cp * f.dist, Math.sin(f.pitch) * f.dist, Math.cos(f.yaw) * cp * f.dist]), target: f.target,
                fov: f.fov * 180 / Math.PI, focus: -1, range: Math.max(4, f.dist * 0.5), fall: Math.max(30, f.dist * 2) };
            if (this.idle > 8 && !this.hold) { Helios.emit("camera", { free: false }); this.cut((this.index + 1) % this.shots.length); return this.update(t, dt); }
        } else {
            const s = this.shot;
            let u = (t - this.start) / s.dur;
            if (u >= 1 && !this.hold) { this.cut((this.index + 1) % this.shots.length); return this.update(t, dt); }
            // A shot that is held goes on, slower and slower
            if (u > 1) u = 1 + (1 - Math.exp(-(u - 1) * 0.5)) * 0.5;
            v = s.at(u, this.params);
        }
        c.eye = v.eye;
        c.target = v.target;
        c.up = v.up || [0, 1, 0];
        c.fov = v.fov * Math.PI / 180;
        c.update();
        P.focus = v.focus < 0 ? V3.dist(v.eye, v.target) : v.focus;
        P.range = v.range;
        P.fall = v.fall;
    }
}
