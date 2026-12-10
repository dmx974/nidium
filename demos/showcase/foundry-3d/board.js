/*
 * Orbital Foundry: what is written over the picture. The glass panels, the cards and the overlay are the ones of
 * Helios Command (../command-3d/hud.js):
 *   - CONSTRUCTION: how much of the hull is there, the 192 sectors as a map (4 sites of 48), the log;
 *   - FLEET: what the drones do, the shuttles and when they dock;
 *   - ORBIT: where the yard is on its orbit, when the sun sets and rises;
 *   - the shots of the film, at the bottom: a click cuts to one.
 * A click on the hull selects a plate: the ray of the mouse is marched against the tube (a torus: its distance
 * is a formula), which gives the plate without reading anything back from the GPU. Its card follows it.
 */
"use strict";

const STAGES = ["PLANNED", "IN FLIGHT", "TACKED", "WELDING", "WELDED", "FINISHED"];

class ShotBar {
    constructor(parent, shots) {
        this.bw = 170;
        this.bh = 44;
        this.buttons = shots.map((s, i) => {
            const p = new GlassPanel(parent, this.bw, this.bh, { tone: 0.5 });
            p.fadeGoal = 1;
            p.index = i;
            p.shot = s;
            return p;
        });
        this.hover = -1;
        this.key = "";
    }
    layout(W, H) {
        const n = this.buttons.length, gap = 6, total = n * this.bw + (n - 1) * gap;
        this.buttons.forEach((b, i) => {
            b.x = Math.round((W - total) / 2 + i * (this.bw + gap));
            b.y = H - this.bh - 14;
            b.moveTo(b.x, b.y);
        });
    }
    at(x, y) {
        for (const b of this.buttons) if (x >= b.x && x < b.x + this.bw && y >= b.y && y < b.y + this.bh) return b.index;
        return -1;
    }
    tick(t, dt, current, hold) {
        const key = current + "/" + this.hover + "/" + hold;
        this.buttons.forEach((b, i) => {
            const on = i == current;
            if (key != this.key) {
                b.paint((ctx, w, h) => {
                    const col = on ? HC.amber : i == this.hover ? HC.hi : HC.cyan;
                    htext(ctx, String(i + 1), 13, h / 2, 18, on ? HC.amber : "rgba(79,227,255,0.5)");
                    htext(ctx, b.shot.name, 34, 16, 11, col);
                    htext(ctx, on ? (hold ? "HELD" : "ON AIR") : b.shot.sub, 34, 31, 8, on ? HC.amber : HC.dim);
                    if (on) { ctx.fillStyle = col; ctx.fillRect(10, h - 4, w - 30, 2); }
                });
            }
            b.canvas.translateY = on ? -4 : 0;
            if (on) b.hot = Math.max(b.hot, 0.6);
            b.tick(t, dt);
        });
        this.key = key;
    }
}

class Board {
    constructor(root, room) {
        this.root = root;
        this.room = room;
        this.sel = -1;
        this.log = [];
        this.rate = [];
        this.paintAt = 0;
        this.bar2 = new TopBar(root, 100, ["ORBITAL", "FOUNDRY"]);
        this.overlay = new Overlay(root, 100, 100);
        this.build = new GlassPanel(root, 330, 318, { title: "CONSTRUCTION", tag: "RING 01" });
        this.fleet = new GlassPanel(root, 330, 262, { title: "FLEET", tag: "2 000 DRONES  12 SHUTTLES" });
        this.orbit = new GlassPanel(root, 330, 100, { title: "ORBIT", tag: "" });
        for (const p of [this.build, this.fleet, this.orbit]) p.fadeGoal = 1;
        this.shots = new ShotBar(root, room.film.shots);
        this.cards = [new Card(root, "", 80, -130, () => this.plateCard())];
        Helios.on("dock", (e) => this.say(e.shuttle + " DOCKED  SITE " + (e.site + 1), HC.cyan));
        Helios.on("undock", (e) => this.say(e.shuttle + " LEAVES  SITE " + (e.site + 1), HC.dim));
        Helios.on("sector:done", (e) => this.say("SECTOR " + e.sector + " COMPLETE  SITE " + (e.site + 1), HC.amber));
        Helios.on("ring:done", (e) => this.say("RING " + pad2(e.ring) + " IS CLOSED", HC.amber));
        Helios.on("ring:new", (e) => { this.rate = []; this.sel = -1; this.say("RING " + pad2(e.ring) + "  FIRST PLATES", HC.cyan); });
        Helios.on("sunrise", () => this.say("SUNRISE", HC.amber));
        Helios.on("sunset", () => this.say("SUNSET  WORK LIGHTS", HC.dim));
    }
    layout(W, H) {
        this.W = W;
        this.H = H;
        this.bar2.resize(W);
        this.overlay.resize(W, H);
        this.build.moveTo(24, 62);
        this.fleet.moveTo(W - 354, 62);
        this.orbit.moveTo(W - 354, 336);
        this.shots.layout(W, H);
    }
    say(text, color) {
        this.log.unshift({ t: this.room.time, text, color });
        if (this.log.length > 4) this.log.pop();
        this.build.hot = 0.6;
    }

    /* ------------------------------------------------------------------------------------------- Picking */
    // The plate under a point of the window, or -1: the first one in place that the ray meets
    pick(x, y) {
        const [o, d] = this.room.cam.ray(x, y), Y = this.room.yard, t = this.room.time, TAU = Math.PI * 2;
        let s = 0;
        for (let k = 0; k < 160 && s < 600; k++) {
            const px = o[0] + d[0] * s, py = o[1] + d[1] * s, pz = o[2] + d[2] * s;
            const ring = Math.hypot(px, pz) - RING.R, dist = Math.hypot(ring, py) - RING.r;
            if (dist < 0.03) {
                const theta = (Math.atan2(pz, px) + TAU) % TAU, phi = (Math.atan2(py, ring) + TAU) % TAU;
                const i = Math.min(RING.S - 1, Math.floor(theta / TAU * RING.S)) * RING.M + Math.min(RING.M - 1, Math.floor(phi / TAU * RING.M));
                if (Y.stage(i, t) >= 2) return i;
                // Nothing there yet: through the tube, to its other side
                s += 0.4;
                continue;
            }
            s += Math.max(dist, 0.05);
        }
        return -1;
    }
    select(i, user) {
        this.sel = i;
        if (i >= 0) Helios.emit("select", { kind: "plate", name: this.plateName(i), stage: STAGES[this.room.yard.stage(i, this.room.time)].toLowerCase(), user: !!user });
    }
    plateName(i) { const s = Math.floor(i / RING.M), m = i % RING.M; return "P-" + String(s).padStart(3, "0") + "-" + String(m).padStart(2, "0"); }
    plateCard() {
        const i = this.sel, Y = this.room.yard, t = this.room.time;
        if (i < 0) return null;
        const T = Y.times, o = i * 8, st = Y.stage(i, t), f = Y.place(i);
        const seam = clamp((t - T[o + 1]) / T[o + 2], 0, 1), coat = clamp((t - T[o + 3]) / 3, 0, 1);
        const hidden = V3.dot(f.n, V3.sub(this.room.cam.eye, f.pos)) < 0;
        return { pos: f.pos, key: "p" + i, title: this.plateName(i), tag: STAGES[st], hidden, hot: st == 3,
            rows: [["SITE " + (T[o + 5] + 1), "SECTOR " + Math.floor(i / RING.M) + "  ROW " + (i % RING.M)],
                ["SEAM", Math.round(seam * 100) + " %", st == 3 ? HC.amber : HC.text], ["COATING", Math.round(coat * 100) + " %"]],
            bar: (Math.min(st, 2) / 2 + seam + coat) / 3, color: st == 5 ? HC.cyan : HC.amber };
    }
    onMove(x, y) { this.shots.hover = this.shots.at(x, y); }
    onClick(x, y) {
        const F = this.room.film, b = this.shots.at(x, y);
        if (b >= 0) {
            Helios.emit("click", { x, y, target: "shot", name: F.shots[b].id });
            F.cut(b, true);
            return;
        }
        const i = this.pick(x, y);
        Helios.emit("click", { x, y, target: i >= 0 ? "plate" : "void", name: i >= 0 ? this.plateName(i) : undefined });
        this.select(i, true);
    }

    /* -------------------------------------------------------------------------------------------- Panels */
    paintBuild() {
        const Y = this.room.yard, C = Y.count, t = this.room.time, per = this.rate.length > 1 ? (this.rate[this.rate.length - 1] - this.rate[0]) / (this.rate.length - 1) * 240 : 0;
        this.build.tag = "RING " + pad2(this.room.ring());
        this.build.paint((ctx, w, h) => {
            htext(ctx, (Y.progress * 100).toFixed(1), 14, 62, 40, HC.hi);
            htext(ctx, "% OF THE HULL", 14, 90, 9, HC.dim);
            htext(ctx, Math.round(per) + "", w - 14, 56, 22, HC.amber, "right");
            htext(ctx, "PLATES PER MINUTE", w - 14, 76, 9, HC.dim, "right");
            const rows = [["IN PLACE", C.placed, HC.text], ["WELDED", C.welded, HC.amber], ["FINISHED", C.finished, HC.cyan]];
            rows.forEach((r, k) => {
                const y = 112 + k * 20;
                htext(ctx, r[0], 14, y, 9, HC.dim);
                hbar(ctx, 86, y - 3, w - 160, 5, r[1] / RING.COUNT, r[2]);
                htext(ctx, r[1].toLocaleString("en-US"), w - 14, y, 10, HC.text, "right");
            });
            // The sectors: a line per site, the way it builds. Done, at work, or still a truss
            htext(ctx, "SECTORS", 14, 178, 9, HC.dim);
            htext(ctx, Y.sectors + " / " + RING.S, w - 14, 178, 9, HC.amber, "right");
            const cw = (w - 28 - 22) / RING.PER;
            for (let s = 0; s < RING.S; s++) {
                const site = Math.floor(s / RING.PER), j = s % RING.PER, x = 36 + j * cw, y = 188 + site * 12;
                ctx.fillStyle = Y.done[s] <= t ? "rgba(64,217,255,0.85)" : Y.begun[s] <= t ? "rgba(255,176,32,0.95)" : "rgba(79,227,255,0.13)";
                ctx.fillRect(x, y, cw - 1, 8);
                if (j == 0) htext(ctx, String(site + 1), 16, y + 5, 9, HC.dim);
            }
            this.log.forEach((l, k) => {
                const age = t - l.t;
                htext(ctx, "T-" + pad2(Math.floor(age / 60)) + ":" + pad2(Math.floor(age % 60)), 14, 254 + k * 16, 9, HC.dim);
                htext(ctx, l.text, 70, 254 + k * 16, 10, k == 0 ? l.color : HC.dim);
            });
            if (!this.log.length) htext(ctx, "NOTHING TO REPORT", 14, 254, 9, HC.dim);
        });
    }
    paintFleet() {
        const R = this.room, D = R.drones, C = R.yard.count;
        let carriers = 0, welders = 0;
        for (const p of D.free) { carriers += 110 - p.carriers.length; welders += 80 - p.welders.length; }
        this.fleet.paint((ctx, w) => {
            const cols = [["CARRIERS OUT", carriers, 440, HC.cyan], ["WELDERS AT WORK", welders, 320, HC.amber], ["ON SURVEY", 1240, 1240, HC.dim]];
            cols.forEach((c, k) => {
                const y = 48 + k * 20;
                htext(ctx, c[0], 14, y, 9, HC.dim);
                hbar(ctx, 122, y - 3, w - 190, 5, c[1] / c[2], c[3]);
                htext(ctx, String(c[1]), w - 14, y, 10, HC.text, "right");
            });
            htext(ctx, "SHUTTLE", 14, 116, 8, HC.dim);
            htext(ctx, "SITE", 92, 116, 8, HC.dim);
            htext(ctx, "STATE", 136, 116, 8, HC.dim);
            const list = R.shuttles.list.slice().sort((a, b) => a.eta - b.eta);
            list.slice(0, 7).forEach((s, k) => {
                const y = 134 + k * 17, docked = s.state == "docked", near = s.state == "approach";
                ctx.fillStyle = docked ? HC.amber : near ? HC.cyan : HC.dimLine;
                ctx.fillRect(14, y - 4, 3, 9);
                htext(ctx, s.name, 22, y, 10, docked || near ? HC.text : HC.dim);
                htext(ctx, (s.site + 1) + (s.sign > 0 ? " N" : " S"), 92, y, 10, HC.dim);
                htext(ctx, docked ? "UNLOADING" : near ? "ON APPROACH" : s.state == "leave" ? "OUTBOUND" : "AWAY", 136, y, 9, docked ? HC.amber : near ? HC.cyan : HC.dim);
                if (docked) hbar(ctx, 216, y - 3, 60, 5, 1 - s.cargo, HC.amber);
                htext(ctx, docked ? "" : "T-" + Math.round(s.eta) + " S", w - 14, y, 10, near && s.eta < 10 ? HC.amber : HC.dim, "right");
            });
        });
    }
    paintOrbit() {
        const S = this.room.sky, TAU = Math.PI * 2;
        // The phase of the orbit: the night is around 0
        const x = ((S.time / S.period * TAU + 0.25 + Math.PI) % TAU + TAU) % TAU - Math.PI, night = Math.abs(x) < 0.502;
        const left = (night ? 0.502 - x : x > 0 ? TAU - 0.502 - x : -0.502 - x) / TAU * S.period;
        this.orbit.tag = night ? "IN THE SHADOW" : "DAYLIGHT";
        this.orbit.paint((ctx, w) => {
            htext(ctx, night ? "SUNRISE IN" : "SUNSET IN", 14, 50, 9, HC.dim);
            htext(ctx, pad2(Math.floor(left / 60)) + ":" + pad2(Math.floor(left % 60)), 14, 74, 22, night ? HC.amber : HC.hi);
            // The orbit, unrolled: the night in the middle, the yard as a mark
            const x0 = 110, pw = w - x0 - 14, u = (x + Math.PI) / TAU;
            ctx.fillStyle = "rgba(79,227,255,0.18)";
            ctx.fillRect(x0, 66, pw, 5);
            ctx.fillStyle = "rgba(0,0,0,0.6)";
            ctx.fillRect(x0 + (0.5 - 0.502 / TAU) * pw, 66, 1.004 / TAU * pw, 5);
            ctx.fillStyle = night ? HC.amber : HC.hi;
            ctx.fillRect(x0 + u * pw - 1, 60, 2, 17);
            htext(ctx, "SHADOW OF THE PLANET", x0 + pw / 2, 50, 8, HC.dim, "center");
        });
        return night;
    }

    update(t, dt) {
        const R = this.room, cam = R.cam, O = this.overlay, Y = R.yard;
        if (t >= this.paintAt) {
            this.paintAt = t + 0.25;
            // A sample every quarter of a second, a minute of them
            this.rate.push(Y.count.finished);
            if (this.rate.length > 240) this.rate.shift();
            this.paintBuild();
            this.paintFleet();
            const night = this.paintOrbit();
            if (this.night !== undefined && night != this.night) Helios.emit(night ? "sunset" : "sunrise", {});
            this.night = night;
            const C = Y.count, s = R.film.shot;
            this.bar2.draw(t, { station: { name: R.film.free ? "FREE CAMERA" : s.name, sub: R.film.free ? "DRAG  //  WHEEL" : s.sub }, fps: R.fps,
                status: "HULL " + (Y.progress * 100).toFixed(1) + " %    " + C.flying + " IN FLIGHT    " + C.welding + " WELDS" });
            for (const c of this.cards) if (c.info) c.paint();
        }
        for (const p of [this.build, this.fleet, this.orbit]) p.tick(t, dt);
        this.shots.tick(t, dt, R.film.free ? -1 : R.film.index, R.film.hold);

        O.begin();
        for (const p of [this.build, this.fleet, this.orbit]) O.block(p.canvas.left, p.canvas.top, p.w, p.h);
        const ctx = O.ctx;
        // The plate that is selected: its outline
        if (this.sel >= 0) {
            const f = Y.place(this.sel), o = this.sel * 11, hw = Y.plates[o + 7] / 2, hh = Y.plates[o + 8] / 2, pts = [];
            for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                const p = cam.project(V3.add(f.pos, V3.add(V3.scale(f.x, a * hw), V3.add(V3.scale(f.y, b * hh), V3.scale(f.n, 0.05)))));
                if (p) pts.push(p);
            }
            if (pts.length == 4 && V3.dot(f.n, V3.sub(cam.eye, f.pos)) > 0) {
                ctx.strokeStyle = HC.amber;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
                ctx.closePath();
                ctx.stroke();
            }
        }
        // The shuttles that come, by their name
        for (const s of R.shuttles.list) {
            if (s.state != "approach" || s.eta > 24) continue;
            const p = cam.project(s.pos);
            if (!p || p[0] < 380 || p[0] > this.W - 380 || p[1] < 70 || p[1] > this.H - 80) continue;
            O.name(s.name + "  T-" + Math.round(s.eta), p[0], p[1], HC.cyan, 10, 14);
        }
        Card.followAll(this.cards, O, cam, t, dt, () => true, [372, 60, this.W - 372, this.H - 80]);
    }
}
