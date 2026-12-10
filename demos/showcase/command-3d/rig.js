/*
 * Helios Command: the camera rig. An orbit around the current station (yaw, pitch, distance: drag and wheel,
 * eased, with a slow drift when nobody touches it), and the flights between stations: the eye follows an eased
 * path that rises in the middle, the target leaves first so the camera turns towards where it goes, the field of
 * view opens, and the frame gets its streak (Post.warp). The plane in focus follows the station.
 * A station: { id, name, sub, center, dist, min, max, yaw, pitch, range, fall } (range and fall: depth of field),
 * and optionally drift (radians per second when idle), sway, minPitch.
 */
"use strict";

class Rig {
    // hooks: { move(x, y), click(x, y) } get what the pointer does when it isn't dragging the camera
    constructor(root, cam, post, stations, hooks) {
        this.cam = cam;
        this.post = post;
        this.stations = stations;
        this.station = stations[0];
        this.yaw = this.station.yaw;
        this.pitch = this.station.pitch;
        this.dist = this.station.dist;
        this.goal = { yaw: this.yaw, pitch: this.pitch, dist: this.dist };
        this.anchor = this.yaw;
        this.swayTime = 0;
        this.flight = null;
        this.idle = 0;
        this.drag = null;
        this.fov = 42;
        hooks = hooks || {};

        root.addEventListener("mousedown", (e) => { this.drag = { x: e.x, y: e.y, moved: 0 }; });
        root.addEventListener("mousemove", (e) => {
            const d = this.drag;
            if (!d && hooks.move) hooks.move(e.x, e.y);
            if (!d || this.flight) return;
            const dx = e.x - d.x, dy = e.y - d.y;
            d.x = e.x;
            d.y = e.y;
            d.moved += Math.abs(dx) + Math.abs(dy);
            this.goal.yaw -= dx * 0.006;
            this.anchor = this.goal.yaw;
            this.swayTime = 0;
            this.goal.pitch = clamp(this.goal.pitch + dy * 0.005, this.station.minPitch === undefined ? -0.2 : this.station.minPitch, 1.35);
            this.idle = 0;
        });
        root.addEventListener("mouseup", (e) => {
            if (this.drag && this.drag.moved < 5 && hooks.click) hooks.click(e.x, e.y);
            this.drag = null;
        });
        window.addEventListener("wheel", (e) => {
            if (this.flight) return;
            const s = this.station;
            // yrel is in pixels (64 for a notch of the wheel on Windows, a positive one scrolls down): a notch is 13 %
            this.goal.dist = clamp(this.goal.dist * Math.exp(clamp(e.yrel || 0, -256, 256) * 0.0022), s.min, s.max);
            this.idle = 0;
            Helios.emit("zoom", { station: s.id, distance: this.goal.dist });
        });
        window.addEventListener("keydown", (e) => {
            const k = e.keyCode - 49;
            if (k >= 0 && k < stations.length) this.flyTo(stations[k].id);
        });
    }

    /*
     * What --selftest does to the camera, with simulated events: a drag, the wheel in and out, the window made
     * smaller then as it was. Prints what each one changed, with "ok" or "FAILED". sizes() gives what must follow the
     * window ([[name, width, height], ...]), done() is called at the end (after 3.2 s).
     */
    exercise(tag, sizes, done) {
        const say = (what, ok, text) => console.log("[" + tag + "] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
        const W = window.innerWidth, H = window.innerHeight, x = Math.round(W / 2), y = Math.round(H * 0.45), g = this.goal;
        const near = (a, b, e) => Math.abs(a - b) <= e;
        const from = { yaw: g.yaw, pitch: g.pitch, dist: g.dist };
        window.simulateMouse("move", x, y);
        window.simulateMouse("down", x, y, 0);
        for (let i = 1; i <= 6; i++) setTimeout(() => window.simulateMouse("move", x + i * 20, y + i * 10), i * 40);
        setTimeout(() => window.simulateMouse("up", x + 120, y + 60, 0), 300);
        setTimeout(() => {
            const dyaw = g.yaw - from.yaw, dpitch = g.pitch - from.pitch;
            say("drag", near(dyaw, -0.72, 0.02) && near(dpitch, 0.3, 0.02) && !this.drag, "120,60 pixels turned the camera by " + dyaw.toFixed(3) + ", " + dpitch.toFixed(3) + " radians");
            window.simulateMouse("wheel", x, y, 0, -128);
        }, 450);
        setTimeout(() => {
            say("wheel in", near(g.dist / from.dist, Math.exp(-128 * 0.0022), 0.01), "distance " + from.dist.toFixed(1) + " -> " + g.dist.toFixed(1));
            window.simulateMouse("wheel", x, y, 0, 128);
        }, 700);
        const sized = (what, w, h) => {
            const all = [["window", window.innerWidth, window.innerHeight]].concat(sizes());
            say(what, all.every((s) => s[1] == w && s[2] == h), all.map((s) => s[0] + " " + s[1] + "x" + s[2]).join(", "));
        };
        setTimeout(() => {
            say("wheel out", near(g.dist, from.dist, 0.01), "distance " + g.dist.toFixed(1));
            g.yaw = this.anchor = from.yaw;
            g.pitch = from.pitch;
            window.setSize(W - 320, H - 180);
        }, 950);
        setTimeout(() => { sized("resize", W - 320, H - 180); window.setSize(W, H); }, 2400);
        setTimeout(() => { sized("resize back", W, H); if (done) done(); }, 3200);
    }

    eyeOf(s, yaw, pitch, dist) {
        return [s.center[0] + Math.sin(yaw) * Math.cos(pitch) * dist, s.center[1] + Math.sin(pitch) * dist,
            s.center[2] + Math.cos(yaw) * Math.cos(pitch) * dist];
    }

    flyTo(id) {
        const to = this.stations.find((s) => s.id == id), from = this.station;
        if (!to || to == from || this.flight) return false;
        this.flight = { from, to, t: 0, duration: 2.6, eye0: this.cam.eye.slice(), target0: this.cam.target.slice(),
            lift: V3.dist(from.center, to.center) * 0.16 };
        Helios.emit("station:depart", { from: from.id, to: to.id, duration: this.flight.duration });
        return true;
    }

    update(dt) {
        const cam = this.cam, post = this.post, fl = this.flight;
        if (fl) {
            fl.t = Math.min(1, fl.t + dt / fl.duration);
            const k = easeInOut(fl.t), to = fl.to, bump = Math.sin(k * Math.PI);
            cam.eye = V3.lerp(fl.eye0, this.eyeOf(to, to.yaw, to.pitch, to.dist), k);
            cam.eye[1] += bump * fl.lift;
            cam.target = V3.lerp(fl.target0, to.center, easeInOut(clamp(fl.t * 1.35, 0, 1)));
            cam.fov = (this.fov + bump * 16) * Math.PI / 180;
            post.warp = bump * Math.min(1, Math.abs(Math.sin(fl.t * Math.PI)) * 1.6);
            if (fl.t >= 1) {
                this.flight = null;
                this.station = to;
                this.yaw = this.goal.yaw = this.anchor = to.yaw;
                this.swayTime = 0;
                this.pitch = this.goal.pitch = to.pitch;
                this.dist = this.goal.dist = to.dist;
                post.warp = 0;
                Helios.emit("station:arrive", { id: to.id });
            }
        } else {
            this.idle += dt;
            // Left alone, the camera drifts around the station, or sways (station.sway: radians) around where it was
            // left when the station has a front
            if (!this.drag && this.idle > 2) {
                const s = this.station;
                if (s.sway) {
                    this.swayTime += dt;
                    this.goal.yaw = this.anchor + Math.sin(this.swayTime * 0.22) * s.sway;
                } else {
                    this.goal.yaw += dt * (s.drift === undefined ? 0.035 : s.drift);
                }
            }
            const k = 1 - Math.exp(-dt * 7);
            this.yaw += (this.goal.yaw - this.yaw) * k;
            this.pitch += (this.goal.pitch - this.pitch) * k;
            this.dist += (this.goal.dist - this.dist) * k;
            cam.eye = this.eyeOf(this.station, this.yaw, this.pitch, this.dist);
            cam.target = this.station.center.slice();
            cam.fov = this.fov * Math.PI / 180;
        }
        cam.update();
        const s = this.flight ? this.flight.to : this.station, fk = 1 - Math.exp(-dt * 5);
        post.focus += (V3.dist(cam.eye, cam.target) - post.focus) * fk;
        post.range += (s.range - post.range) * fk;
        post.fall += (s.fall - post.fall) * fk;
    }
}
