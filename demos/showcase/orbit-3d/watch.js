/*
 * Kessler Watch: the 2D layers over the scene, with the panels, cards and overlay of Helios Command (hud.js).
 *   - left: the alerts, the catalog by kind (a click on a kind hides it), the risk gauges;
 *   - right: the conjunctions (a click on one watches it), a panel that depends on the station (altitude
 *     profile, occupancy of the belt, geometry of the encounter, Gabbard plot of the last breakup), the controls
 *     (rate of the time, break up, cascade);
 *   - over the scene: what is selected and its card, the conjunctions, the breakups.
 * It also decides what happens by itself: a first breakup after a quarter of a minute, then one from time to time.
 */
"use strict";

const KIND_COL = ["#40d9ff", "#ffb840", "#f24d57", "#ff7a2a"];
const kmText = (x) => x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : Math.round(x).toLocaleString("en-US");
const count = (n) => Math.round(n).toLocaleString("en-US");

class Watch {
    constructor(root, room) {
        this.root = root;
        this.room = room;
        const W = room.cam.w, H = room.cam.h;
        this.overlay = new Overlay(root, W, H);
        this.top = new TopBar(root, W, ["KESSLER", "WATCH"]);
        this.alerts = new GlassPanel(root, 340, 170, { title: "ALERTS", tag: "LIVE" });
        this.kinds = new GlassPanel(root, 340, 186, { title: "CATALOG" });
        this.risk = new GlassPanel(root, 340, 128, { title: "RISK" });
        this.list = new GlassPanel(root, 340, 236, { title: "CONJUNCTIONS" });
        this.side = new GlassPanel(root, 340, 236, {});
        this.controls = new GlassPanel(root, 340, 96, { title: "TIME  //  EVENTS" });
        this.bar = new StationBar(root, room.stations);
        this.cards = [];
        this.log = [];
        this.sel = -1;
        this.pair = null;
        this.pinned = 0;
        this.held = 0;
        this.hover = -1;
        this.mouse = null;
        this.offset = [0, 0, 0];
        this.followed = -1;
        this.tick5 = 0;
        this.n5 = 0;
        this.slide = 0;
        this.shown = "";
        this.traced = "";
        this.nextTrace = 0;
        this.nextAuto = 14;
        this.told = 0;
        this.userEvent = -100;
        this.broke = null;
        this.buttons = [];
        this.buildCards();
        this.layout(W, H);

        Helios.on("conjunction", (e) => {
            if (room.time - this.told < (room.catalog.warp >= 60 ? 8 : 2.5) && e.miss > HIT) return;
            this.told = room.time;
            this.alert(e.miss < 0.5 ? "critical" : "warn", "CONJUNCTION  " + e.a + " x " + e.b + "  " + kmText(e.miss) + " KM");
            this.list.hot = 1;
        });
        Helios.on("breakup", (e) => this.onBreakup(e));
        Helios.on("collision", (e) => this.alert("critical", "COLLISION  " + e.a + " x " + e.b));
        window.addEventListener("keydown", (e) => {
            const C = room.catalog, w = WARPS.indexOf(C.warp);
            if (e.keyCode == 37 && w > 0) this.setWarp(WARPS[w - 1], true);
            else if (e.keyCode == 39 && w < WARPS.length - 1) this.setWarp(WARPS[w + 1], true);
            else if (e.keyCode == 66) this.breakSelected();
            else if (e.keyCode == 75) this.arm(!C.armed);
        });
    }

    layout(W, H) {
        this.W = W;
        this.H = H;
        this.overlay.resize(W, H);
        this.top.resize(W);
        this.alerts.moveTo(16, 80);
        this.kinds.moveTo(16, 260);
        this.risk.moveTo(16, 456);
        this.list.moveTo(W - 356, 80);
        this.side.moveTo(W - 356, 326);
        this.controls.moveTo(W - 356, 572);
        this.bar.layout(W, H);
    }

    /* ------------------------------------------------------------------------------------------ Actions */
    alert(level, text) {
        this.log.unshift({ t: this.room.time, level, text });
        if (this.log.length > 6) this.log.pop();
        this.alerts.hot = level == "info" ? 0.4 : 1;
        this.paintAlerts();
        Helios.emit("alert", { level, station: this.room.view.station.id, text });
    }
    setWarp(w, user) {
        const C = this.room.catalog;
        if (user) this.userEvent = this.room.time;
        if (C.warp == w) return;
        C.warp = w;
        this.paintControls();
        Helios.emit("warp", { rate: w });
        this.alert("info", "TIME RATE  x" + w);
    }
    arm(on) {
        const C = this.room.catalog;
        this.userEvent = this.room.time;
        C.armed = on;
        this.paintControls();
        Helios.emit("cascade", { armed: on });
        this.alert(on ? "critical" : "info", on ? "CASCADE ARMED  PASSES UNDER " + HIT * 1000 + " M COLLIDE" : "CASCADE SAFE");
    }
    select(i, user) {
        const C = this.room.catalog;
        this.sel = i;
        if (i < 0) return;
        if (user) this.pinned = this.room.time + 30;
        Helios.emit("select", { station: this.room.view.station.id, kind: KINDS[C.kind(i)].toLowerCase(), name: C.name(i), user: !!user });
    }
    watchPair(c, user) {
        this.pair = c;
        if (user) this.pinned = this.room.time + 30;
        // Said once: the same pair can be taken again when the list changes
        if (c && (user || c.id != this.saidPair)) Helios.emit("select", { station: this.room.view.station.id, kind: "conjunction", name: this.room.catalog.name(c.a) + " x " + this.room.catalog.name(c.b), user: !!user });
        if (c) this.saidPair = c.id;
        this.held = this.room.time + 1.5;
    }
    // The selected object breaks up, or something big of the crowded orbits when nothing is selected
    breakSelected(auto) {
        const C = this.room.catalog;
        let i = this.sel >= 0 && C.alive(this.sel) && !auto ? this.sel : C.candidate();
        if (i < 0) return null;
        if (!auto) this.userEvent = this.room.time;
        if (C.full && !auto) this.alert("warn", "CATALOG FULL  " + count(C.tracked) + " TRACKED  NO BREAKUP");
        const e = C.breakup(i, auto ? "explosion" : "commanded");
        if (i == this.sel) this.sel = -1;
        return e;
    }
    onBreakup(e) {
        const R = this.room, b = R.catalog.lastBreakup;
        this.broke = b;
        R.field.burst(b.pos);
        R.post.tint = [1.0, 0.5, 0.2];
        R.post.flash = Math.max(R.post.flash, 0.35);
        this.alert("critical", (e.cause == "collision" ? "DEBRIS CLOUD  " : "BREAKUP  ") + e.name + "  " + count(e.fragments) + " FRAGMENTS" + (e.full ? "  CATALOG FULL" : ""));
        this.kinds.hot = 1;
        this.traced = "";
    }

    /* -------------------------------------------------------------------------------------------- Cards */
    buildCards() {
        const R = this.room, C = R.catalog;
        const add = (dx, dy, source) => this.cards.push(new Card(this.root, "", dx, dy, source));
        add(70, -130, () => {
            const i = this.sel;
            if (i < 0 || !C.alive(i)) return null;
            const d = C.describe(i), pos = C.exact(i).pos;
            return { pos, key: "o" + i, title: C.name(i), tag: KINDS[d.kind], hidden: this.behind(pos),
                rows: [["ORBIT", count(d.perigee) + " x " + count(d.apogee) + " KM"], ["INCLINATION", d.inclination.toFixed(1) + " DEG"],
                    ["PERIOD", d.period.toFixed(1) + " MIN"]], bar: clamp(1 - d.perigee / 2000, 0.03, 1), color: KIND_COL[d.kind] };
        });
        add(-300, 60, () => {
            const c = this.pair;
            if (!c || !C.alive(c.a) || !C.alive(c.b)) return null;
            const pos = C.exact(c.a).pos, eta = c.at - C.time;
            return { pos, key: "c" + c.id, title: "CONJUNCTION", tag: eta > 0 ? "T-" + eta.toFixed(eta < 10 ? 1 : 0) + " S" : "PASSED", hidden: this.behind(pos), hot: c.miss < 1,
                rows: [[C.name(c.a), KINDS[C.kind(c.a)], KIND_COL[C.kind(c.a)]], [C.name(c.b), KINDS[C.kind(c.b)], KIND_COL[C.kind(c.b)]],
                    ["MISS  " + kmText(c.miss) + " KM", c.speed.toFixed(1) + " KM/S", c.miss < 1 ? HC.red : HC.amber]],
                bar: clamp(1 - eta / AHEAD, 0, 1), color: c.miss < 1 ? HC.red : HC.amber };
        });
    }
    // Is a point of the scene behind the Earth?
    behind(p) {
        const e = this.room.cam.eye, d = V3.sub(p, e), l = V3.len(d), b = -V3.dot(e, d) / l;
        if (b < 0 || b > l) return false;
        const cx = e[0] + d[0] / l * b, cy = e[1] + d[1] / l * b, cz = e[2] + d[2] / l * b;
        return cx * cx + cy * cy + cz * cz < 100;
    }

    /* ------------------------------------------------------------------------------------------ Pointer */
    // The object nearest to a point of the window (within `reach` pixels), or -1. The snapshot of the catalog,
    // carried to now, is projected without allocating anything
    pick(x, y, reach) {
        const R = this.room, C = R.catalog, m = R.cam.viewProj, w = R.cam.w, h = R.cam.h, p = C.pos, v = C.vel, g = C.gpu, dt = C.time - C.snapTime;
        const show = R.field.show;
        let best = -1, bd = reach * reach;
        for (let i = 0, k = 0, o = 0; i < C.count; i++, k += 3, o += STRIDE) {
            if (!g[o] || !show[g[o + 9]]) continue;
            const X = (p[k] + v[k] * dt) * KM, Y = (p[k + 1] + v[k + 1] * dt) * KM, Z = (p[k + 2] + v[k + 2] * dt) * KM;
            const cw = m[3] * X + m[7] * Y + m[11] * Z + m[15];
            if (cw < 0.1) continue;
            const sx = (0.5 + 0.5 * (m[0] * X + m[4] * Y + m[8] * Z + m[12]) / cw) * w - x;
            if (sx > reach || sx < -reach) continue;
            const sy = (0.5 - 0.5 * (m[1] * X + m[5] * Y + m[9] * Z + m[13]) / cw) * h - y, d = sx * sx + sy * sy;
            if (d < bd && !this.behind([X, Y, Z])) { bd = d; best = i; }
        }
        return best;
    }
    // What of the panels is under the pointer: { kind, ... } or null
    widget(x, y) {
        const b = this.bar.at(x, y);
        if (b >= 0) return { kind: "station", index: b };
        const inside = (P, x0, y0, w, h) => x >= P.canvas.left + x0 && x < P.canvas.left + x0 + w && y >= P.canvas.top + y0 && y < P.canvas.top + y0 + h;
        for (const q of this.buttons) if (inside(this.controls, q.x, q.y, q.w, q.h)) return { kind: "button", button: q };
        for (let k = 0; k < 4; k++) if (inside(this.kinds, 8, 36 + k * 22, 324, 22)) return { kind: "kind", index: k };
        const n = Math.min(9, this.room.catalog.conjunctions.length);
        for (let k = 0; k < n; k++) if (inside(this.list, 8, 46 + k * 20, 324, 20)) return { kind: "row", index: k };
        for (const P of [this.alerts, this.kinds, this.risk, this.list, this.side, this.controls]) if (inside(P, 0, 0, P.w, P.h)) return { kind: "panel" };
        return null;
    }
    onMove(x, y) {
        const w = this.widget(x, y), b = w && w.kind == "station" ? w.index : -1;
        if (b != this.bar.hover) { this.bar.hover = b; this.bar.dirty = true; }
        // The object under the pointer is looked for once per frame, in update()
        this.mouse = w ? null : [x, y];
        if (w) this.hover = -1;
    }
    onClick(x, y) {
        const R = this.room, C = R.catalog, w = this.widget(x, y);
        if (w && w.kind == "station") {
            Helios.emit("click", { x, y, target: "station", name: R.stations[w.index].id });
            R.flyTo(R.stations[w.index].id);
        } else if (w && w.kind == "button") {
            Helios.emit("click", { x, y, target: "button", name: w.button.name });
            w.button.act();
        } else if (w && w.kind == "kind") {
            R.field.show[w.index] = R.field.show[w.index] ? 0 : 1;
            Helios.emit("click", { x, y, target: "filter", name: KINDS[w.index].toLowerCase() });
            this.paintKinds();
        } else if (w && w.kind == "row") {
            Helios.emit("click", { x, y, target: "conjunction", name: String(w.index) });
            this.watchPair(C.conjunctions[w.index], true);
            this.paintList();
        } else if (!w) {
            const i = this.pick(x, y, 14);
            Helios.emit("click", { x, y, target: i >= 0 ? "object" : "void", name: i >= 0 ? C.name(i) : undefined });
            if (i >= 0) this.select(i, true);
        }
    }

    /* ------------------------------------------------------------------------------------------- Panels */
    paintAlerts() {
        const now = this.room.time;
        this.alerts.paint((ctx, w) => {
            this.log.forEach((a, k) => {
                const y = 44 + k * 21, col = a.level == "critical" ? HC.red : a.level == "warn" ? HC.amber : HC.cyan, age = now - a.t;
                ctx.globalAlpha = clamp(1.15 - k * 0.15, 0.3, 1);
                ctx.fillStyle = col;
                ctx.fillRect(12, y - 6, 2, 12);
                htext(ctx, "T-" + pad2(age / 60) + ":" + pad2(age % 60), 21, y, 9, HC.dim);
                htext(ctx, a.text.length > 44 ? a.text.slice(0, 43) + "…" : a.text, 66, y, 10, a.level == "info" ? HC.text : col);
            });
            ctx.globalAlpha = 1;
            if (!this.log.length) htext(ctx, "NOTHING TO REPORT", 21, 44, 10, HC.dim);
        });
    }
    paintKinds() {
        const C = this.room.catalog, S = C.stats, show = this.room.field.show;
        this.kinds.tag = count(C.tracked) + " TRACKED";
        this.kinds.paint((ctx, w) => {
            const total = Math.max(1, C.tracked);
            for (let k = 0; k < 4; k++) {
                const y = 47 + k * 22, on = show[k];
                ctx.globalAlpha = on ? 1 : 0.35;
                ctx.fillStyle = KIND_COL[k];
                if (on) ctx.fillRect(14, y - 4, 8, 8); else ctx.strokeRect(14.5, y - 3.5, 7, 7);
                ctx.strokeStyle = KIND_COL[k];
                htext(ctx, KINDS[k], 32, y, 10, HC.text);
                hbar(ctx, 132, y - 2, 130, 3, C.kinds[k] / total, KIND_COL[k]);
                htext(ctx, count(C.kinds[k]), w - 14, y, 11, on ? HC.hi : HC.dim, "right");
            }
            ctx.globalAlpha = 1;
            ctx.fillStyle = HC.dimLine;
            ctx.fillRect(10, 130, w - 20, 1);
            const cell = (label, value, x, col) => { htext(ctx, label, x, 146, 9, HC.dim); htext(ctx, value, x, 164, 13, col || HC.text); };
            cell("BREAKUPS", String(S.breakups), 14, S.breakups ? HC.amber : HC.text);
            cell("COLLISIONS", String(S.collisions), 102, S.collisions ? HC.red : HC.text);
            cell("REENTERED", count(S.reentered), 200);
            cell("FREE", count(CAP - C.count), 284, C.count >= CAP ? HC.red : HC.text);
        });
    }
    paintRisk() {
        const C = this.room.catalog, S = C.stats, n = C.known.size, f = C.kinds[3];
        this.risk.tag = count(S.screened) + " SCREENED";
        this.risk.paint((ctx) => {
            const near = clamp(1 - S.nearest / NEAR, 0, 1);
            hring(ctx, 62, 72, 28, near, S.nearest < 90 ? kmText(S.nearest) : "--", "NEAREST KM", S.nearest < 1 ? HC.red : S.nearest < 3 ? HC.amber : HC.cyan);
            hring(ctx, 170, 72, 28, n / 60, String(n), "PASSES < " + NEAR + " KM", n > 40 ? HC.amber : HC.cyan);
            hring(ctx, 278, 72, 28, f / 20000, f > 9999 ? (f / 1000).toFixed(1) + "K" : String(f), "FRAGMENTS", f > 8000 ? HC.red : f ? HC.amber : HC.cyan);
        });
    }
    paintList() {
        const C = this.room.catalog, list = C.conjunctions;
        this.list.tag = "NEXT " + AHEAD + " S";
        this.list.paint((ctx, w) => {
            htext(ctx, "PRIMARY / SECONDARY", 14, 37, 8, HC.dim);
            htext(ctx, "MISS KM", 232, 37, 8, HC.dim, "right");
            htext(ctx, "TCA", 278, 37, 8, HC.dim, "right");
            htext(ctx, "KM/S", w - 14, 37, 8, HC.dim, "right");
            for (let k = 0; k < Math.min(9, list.length); k++) {
                const c = list[k], y = 56 + k * 20, eta = c.at - C.time, col = c.miss < 1 ? HC.red : c.miss < 3 ? HC.amber : HC.text;
                if (this.pair && c.id == this.pair.id) {
                    ctx.fillStyle = "rgba(255,177,59,0.13)";
                    ctx.fillRect(8, y - 10, w - 16, 20);
                }
                ctx.fillStyle = KIND_COL[C.kind(c.a)];
                ctx.fillRect(14, y - 7, 3, 6);
                ctx.fillStyle = KIND_COL[C.kind(c.b)];
                ctx.fillRect(14, y + 1, 3, 6);
                htext(ctx, C.name(c.a), 23, y - 4, 9, HC.hi);
                htext(ctx, C.name(c.b), 23, y + 5, 8, HC.dim);
                htext(ctx, kmText(c.miss), 232, y, 11, col, "right");
                htext(ctx, eta > 0 ? eta.toFixed(eta < 10 ? 1 : 0) + " S" : "NOW", 278, y, 10, eta < 5 ? HC.amber : HC.text, "right");
                htext(ctx, c.speed.toFixed(1), w - 14, y, 10, HC.dim, "right");
            }
            if (!list.length) htext(ctx, "NO CLOSE APPROACH IN SIGHT", 14, 60, 10, HC.dim);
        });
    }
    // Columns of a histogram: `over` is drawn on top of `values`, in another color
    columns(ctx, x, y, w, h, values, over, col) {
        let max = 1;
        for (const v of values) max = Math.max(max, v);
        const n = values.length, cw = w / n;
        for (let k = 0; k < n; k++) {
            const a = values[k] / max * h, b = over ? over[k] / max * h : 0;
            ctx.fillStyle = col;
            ctx.fillRect(x + k * cw, y + h - a, cw - 1, Math.max(1, a - b));
            if (b > 0.5) { ctx.fillStyle = KIND_COL[3]; ctx.fillRect(x + k * cw, y + h - b, cw - 1, b); }
        }
        return max;
    }
    paintSide(id) {
        const R = this.room, C = R.catalog, P = this.side, prof = C.profile;
        if (id == "leo") {
            P.title = "ALTITUDE PROFILE";
            P.tag = "OBJECTS PER 50 KM";
            P.paint((ctx, w, h) => {
                const max = this.columns(ctx, 14, 44, w - 28, 140, prof.all, prof.fragments, "rgba(64,217,255,0.75)");
                htext(ctx, "PEAK " + count(max), w - 14, 40, 9, HC.dim, "right");
                for (const [km, label] of [[200, "200"], [800, "800"], [1400, "1 400"], [2000, "2 000 KM"]]) {
                    const x = 14 + (km - 200) / 1800 * (w - 28);
                    ctx.fillStyle = HC.line;
                    ctx.fillRect(Math.min(x, w - 15), 186, 1, 5);
                    htext(ctx, label, x, 200, 9, HC.dim, km == 200 ? "left" : km == 2000 ? "right" : "center");
                }
                htext(ctx, "FRAGMENTS", 24, h - 14, 9, HC.dim);
                ctx.fillStyle = KIND_COL[3];
                ctx.fillRect(14, h - 17, 6, 6);
            });
        } else if (id == "geo") {
            let used = 0;
            for (const v of prof.belt) if (v) used++;
            P.title = "BELT OCCUPANCY";
            P.tag = used + " / 72 SECTORS";
            P.paint((ctx, w, h) => {
                this.columns(ctx, 14, 44, w - 28, 140, prof.belt, null, "rgba(255,184,64,0.8)");
                for (const [lon, label] of [[0, "0"], [90, "90 E"], [180, "180"], [270, "90 W"], [360, "0"]]) {
                    const x = 14 + lon / 360 * (w - 28);
                    ctx.fillStyle = HC.line;
                    ctx.fillRect(Math.min(x, w - 15), 186, 1, 5);
                    htext(ctx, label, x, 200, 9, HC.dim, lon == 0 ? "left" : lon == 360 ? "right" : "center");
                }
                htext(ctx, "OBJECTS PER 5 DEG OF LONGITUDE, WITHIN 600 KM OF THE BELT", 14, h - 14, 8, HC.dim);
            });
        } else if (id == "chase") {
            const c = this.pair;
            P.title = "ENCOUNTER";
            P.tag = c && C.alive(c.a) && C.alive(c.b) ? "TRACKING" : "IDLE";
            P.paint((ctx, w, h) => {
                if (!c || !C.alive(c.a) || !C.alive(c.b)) { htext(ctx, "NO CONJUNCTION WATCHED", 14, 60, 10, HC.dim); return; }
                const a = C.exact(c.a).km, b = C.exact(c.b).km, d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), eta = c.at - C.time;
                htext(ctx, kmText(d), 14, 58, 28, c.miss < 1 ? HC.red : HC.hi);
                htext(ctx, "KM APART", 14, 82, 9, HC.dim);
                htext(ctx, eta > 0 ? "T-" + eta.toFixed(1) + " S" : "T+" + (-eta).toFixed(1) + " S", w - 14, 54, 20, HC.amber, "right");
                htext(ctx, "MISS " + kmText(c.miss) + " KM  AT " + c.speed.toFixed(1) + " KM/S", w - 14, 82, 9, HC.dim, "right");
                // The distance around the closest approach: a V whose tip is the miss distance
                const x0 = 14, y0 = 100, pw = w - 28, ph = 96, span = 30, top = Math.hypot(c.miss, c.speed * span);
                ctx.strokeStyle = HC.dimLine;
                ctx.lineWidth = 1;
                ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
                ctx.beginPath();
                for (let k = 0; k <= 60; k++) {
                    const t = (k / 60 * 2 - 1) * span, v = Math.hypot(c.miss, c.speed * t) / top;
                    const px = x0 + k / 60 * pw, py = y0 + ph - v * (ph - 6) - 3;
                    if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
                }
                ctx.strokeStyle = c.miss < 1 ? HC.red : HC.amber;
                ctx.lineWidth = 1.5;
                ctx.stroke();
                const now = clamp(-eta / span, -1, 1), nx = x0 + (now * 0.5 + 0.5) * pw;
                ctx.fillStyle = HC.hi;
                ctx.fillRect(nx, y0, 1, ph);
                htext(ctx, "-" + span + " S", x0, y0 + ph + 12, 9, HC.dim);
                htext(ctx, "TCA", x0 + pw / 2, y0 + ph + 12, 9, HC.dim, "center");
                htext(ctx, "+" + span + " S", x0 + pw, y0 + ph + 12, 9, HC.dim, "right");
            });
        } else {
            const e = this.broke;
            P.title = "BREAKUP ANALYSIS";
            P.tag = e ? e.name : "NONE YET";
            P.paint((ctx, w, h) => {
                if (!e) {
                    htext(ctx, "NO BREAKUP ON RECORD", 14, 60, 10, HC.dim);
                    htext(ctx, "SELECT AN OBJECT, THEN BREAK UP  (B)", 14, 80, 9, HC.dim);
                    return;
                }
                // Gabbard: the apogee and the perigee of each fragment against its period. A cross: the parent is at the middle
                const pts = C.gabbard(e), x0 = 40, y0 = 40, pw = w - 54, ph = 150;
                let p0 = 1e9, p1 = 0, h0 = 1e9, h1 = 0;
                for (const q of pts) { p0 = Math.min(p0, q[0]); p1 = Math.max(p1, q[0]); h0 = Math.min(h0, q[1]); h1 = Math.max(h1, q[2]); }
                p0 = Math.max(p0, e.parent.period - 14); p1 = Math.min(p1, e.parent.period + 22); h1 = Math.min(h1, e.parent.apogee + 1800);
                ctx.strokeStyle = HC.dimLine;
                ctx.lineWidth = 1;
                ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
                const px = (p) => x0 + (p - p0) / (p1 - p0 + 1e-6) * pw, py = (a) => y0 + ph - (a - h0) / (h1 - h0 + 1e-6) * ph;
                const step = Math.max(1, Math.floor(pts.length / 500));
                for (let k = 0; k < pts.length; k += step) {
                    const q = pts[k], x = px(q[0]);
                    if (x < x0 || x > x0 + pw) continue;
                    ctx.fillStyle = "rgba(64,217,255,0.8)";
                    ctx.fillRect(x, py(q[1]), 2, 2);
                    ctx.fillStyle = "rgba(255,150,60,0.85)";
                    if (q[2] <= h1) ctx.fillRect(x, py(q[2]), 2, 2);
                }
                htext(ctx, count(h1), x0 - 4, y0 + 5, 8, HC.dim, "right");
                htext(ctx, count(h0), x0 - 4, y0 + ph - 4, 8, HC.dim, "right");
                htext(ctx, "KM", x0 - 4, y0 + ph / 2, 8, HC.dim, "right");
                htext(ctx, p0.toFixed(0), x0, y0 + ph + 11, 8, HC.dim);
                htext(ctx, "PERIOD, MIN", x0 + pw / 2, y0 + ph + 11, 8, HC.dim, "center");
                htext(ctx, p1.toFixed(0), x0 + pw, y0 + ph + 11, 8, HC.dim, "right");
                htext(ctx, count(e.fragments) + " FRAGMENTS  " + e.lost + " LOST  " + e.cause.toUpperCase() + " AT " + count(e.altitude) + " KM", 14, h - 12, 8, HC.dim);
            });
        }
    }
    paintControls() {
        const C = this.room.catalog, P = this.controls;
        this.buttons = [];
        const button = (name, label, x, y, w, on, col, act) => {
            this.buttons.push({ name, x, y, w, h: 22, act });
            return (ctx) => {
                ctx.fillStyle = on ? col : "rgba(79,227,255,0.07)";
                ctx.globalAlpha = on ? 0.22 : 1;
                ctx.fillRect(x, y, w, 22);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = on ? col : HC.line;
                ctx.lineWidth = 1;
                ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 21);
                htext(ctx, label, x + w / 2, y + 11, 10, on ? col : HC.text, "center");
            };
        };
        const draw = WARPS.map((r, k) => button("warp" + r, "x" + r, 14 + k * 63, 36, 60, C.warp == r, HC.amber, () => this.setWarp(r, true)));
        draw.push(button("breakup", "BREAK UP  (B)", 14, 64, 153, false, HC.red, () => this.breakSelected()));
        draw.push(button("cascade", C.armed ? "CASCADE ARMED  (K)" : "CASCADE SAFE  (K)", 172, 64, 154, C.armed, HC.red, () => this.arm(!C.armed)));
        P.tag = "RATE x" + C.warp;
        P.paint((ctx) => { for (const d of draw) d(ctx); });
    }

    /* --------------------------------------------------------------------------------------- Each frame */
    // What the camera of the conjunction station follows: the pair that is watched, else what is selected
    focus() {
        const C = this.room.catalog;
        const i = this.pair && C.alive(this.pair.a) ? this.pair.a : this.sel >= 0 && C.alive(this.sel) ? this.sel : -1;
        if (i < 0) return null;
        const p = C.exact(i).pos;
        if (i != this.followed) {
            // Another object: the camera keeps where it was looking and slides to the new one
            if (this.followed >= 0 && this.center) this.offset = V3.sub(this.center, p);
            this.followed = i;
        }
        return p;
    }
    update(t, dt) {
        const R = this.room, cam = R.cam, C = R.catalog, id = R.view.station.id, flying = !!R.view.flight, O = this.overlay;
        if (cam.w != this.W || cam.h != this.H) this.layout(cam.w, cam.h);

        // By itself: a breakup from time to time, unless somebody is at the controls
        if (t > this.nextAuto) {
            this.nextAuto = t + 70 + Math.random() * 40;
            if (t - this.userEvent > 60 && C.tracked < 42000 && this.breakSelected(true) && C.warp == 1) {
                // At the real rate a cloud takes hours to open along its orbit: the time runs 600 times faster for a while
                this.setWarp(600);
                this.backTo1 = t + 24;
            }
        }
        if (this.backTo1 && t > this.backTo1) {
            this.backTo1 = 0;
            if (C.warp == 600 && t - this.userEvent > 24) this.setWarp(1);
        }
        // The pair that is watched: the nearest one, unless somebody chose; a pair that passed is left after a while
        const late = Math.max(6, C.rate * 0.5);
        let top = null;
        for (const c of C.conjunctions) if (C.time - c.at <= late) { top = c; break; }
        if (this.pair && (!C.alive(this.pair.a) || !C.alive(this.pair.b) || C.time - this.pair.at > late)) {
            this.pair = null;
            this.pinned = 0;
        }
        // (at a high rate the list changes at every pass: the room doesn't jump from pair to pair)
        if (top && t > this.pinned && t > this.held && (!this.pair || (this.pair.id != top.id && (top.miss < this.pair.miss * 0.7 || C.time > this.pair.at)))) this.watchPair(top, false);
        if (this.pair) { const fresh = C.known.get(this.pair.id); if (fresh) this.pair = fresh; }
        if (this.sel >= 0 && !C.alive(this.sel)) this.sel = -1;

        // The station of the conjunctions is where the pair is
        const f = this.focus();
        if (f) {
            const k = Math.exp(-dt * 3);
            this.offset = [this.offset[0] * k, this.offset[1] * k, this.offset[2] * k];
            this.center = V3.add(f, this.offset);
            R.stations[2].center = this.center;
        }

        // The orbits of what is selected and watched; again from time to time, they turn slowly
        const key = this.sel + ":" + (this.pair ? this.pair.id : "") + ":" + (this.broke ? this.broke.time : "");
        if (key != this.traced || t > this.nextTrace) {
            this.traced = key;
            this.nextTrace = t + (C.rate > 100 ? 0.25 : 2);
            const list = [];
            if (this.pair) list.push([this.pair.a, [0.3, 0.85, 1.0, 0.5]], [this.pair.b, [1.0, 0.3, 0.3, 0.5]]);
            if (this.sel >= 0) list.push([this.sel, [1.0, 0.7, 0.2, 0.75]]);
            R.field.trace(list);
        }
        // The line between the two objects of the pair
        const M = R.field.marks;
        let pa = null, pb = null;
        if (this.pair && C.alive(this.pair.a) && C.alive(this.pair.b)) {
            pa = C.exact(this.pair.a).pos;
            pb = C.exact(this.pair.b).pos;
            M.add([pa, pb], this.pair.miss < 1 ? [1.0, 0.25, 0.2, -0.9] : [1.0, 0.7, 0.2, -0.8], 0, Math.max(2, V3.dist(pa, pb) * 14));
        }
        M.build();
        if (!pa) M.count = 0;

        // 5 times per second: the panels, in turn
        if (t - this.tick5 > 0.2) {
            this.tick5 = t;
            this.n5++;
            this.paintList();
            if (this.n5 % 2 == 0) this.paintKinds(); else this.paintRisk();
            if (this.n5 % 5 == 0) this.paintAlerts();
            if (!flying && this.shown && (this.shown == "chase" || this.n5 % 3 == 0)) this.paintSide(this.shown);
            for (const c of this.cards) if (c.info) c.paint();
        }
        if (!this.buttons.length) this.paintControls();
        const want = flying ? "" : id;
        if (want != this.shown && (this.slide < 0.02 || !this.shown)) {
            this.shown = want;
            if (want) this.paintSide(want);
        }
        const goal = want && want == this.shown ? 1 : 0;
        this.slide += (goal - this.slide) * (1 - Math.exp(-dt * 8));
        this.side.fadeGoal = goal;
        this.side.canvas.translateX = (1 - this.slide) * 80;
        for (const P of [this.alerts, this.kinds, this.risk, this.list, this.controls]) P.fadeGoal = 1;
        for (const P of [this.alerts, this.kinds, this.risk, this.list, this.side, this.controls]) P.tick(t, dt);
        this.bar.tick(t, dt, flying ? R.view.flight.to.id : id, flying);

        // What is under the pointer
        if (this.mouse && !flying && !R.view.drag) {
            const h = this.pick(this.mouse[0], this.mouse[1], 12);
            if (h != this.hover && h >= 0) Helios.emit("hover", { station: id, kind: KINDS[C.kind(h)].toLowerCase(), name: C.name(h) });
            this.hover = h;
            this.mouse = null;
        }

        O.begin();
        if (!flying) {
            // The conjunctions: a mark on each, a name on the one that is watched
            for (let k = 0; k < Math.min(8, C.conjunctions.length); k++) {
                const c = C.conjunctions[k];
                if (!C.alive(c.a) || !C.alive(c.b)) continue;
                const pos = this.pair && c.id == this.pair.id ? pa : C.where(c.a), p = pos && cam.project(pos);
                if (!p || this.behind(pos)) continue;
                const watched = this.pair && c.id == this.pair.id, col = c.miss < 1 ? HC.red : HC.amber;
                O.shape(SHAPES.brackets, p[0], p[1], watched ? 13 + 2 * Math.sin(t * 9) : 7, Math.PI / 4, col, 1.5, watched ? 1 : 0.6);
            }
            if (pa && pb && id == "chase") {
                const a = cam.project(pa), b = cam.project(pb);
                if (a) O.name(C.name(this.pair.a), a[0], a[1], HC.hi, 10, 16);
                if (b) { O.shape(SHAPES.brackets, b[0], b[1], 9, 0, HC.red, 1.5, 0.9); O.name(C.name(this.pair.b), b[0], b[1], "#ff8a80", 10, 14); }
                if (a && b) O.label(kmText(V3.dist(pa, pb) / KM) + " KM", (a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 30, HC.amber, 11, "center");
            }
            if (this.sel >= 0) {
                const pos = C.exact(this.sel).pos, p = cam.project(pos);
                if (p && !this.behind(pos)) O.shape(SHAPES.reticle, p[0], p[1], 15, t * 0.8, HC.amber, 1.5, 0.9);
            }
            if (this.hover >= 0 && C.alive(this.hover)) {
                const p = cam.project(C.where(this.hover));
                if (p) {
                    O.shape(SHAPES.brackets, p[0], p[1], 10 + Math.sin(t * 8), 0, HC.hi, 1.5, 1);
                    O.label(C.name(this.hover), p[0] + 16, p[1] - 12, HC.hi, 11);
                }
            }
            // The last breakup, for a few seconds
            const e = this.broke;
            if (e && t - e.clock < 7) {
                const p = cam.project(e.pos), a = clamp((7 - (t - e.clock)) * 0.6, 0, 1);
                if (p && !this.behind(e.pos)) {
                    O.shape(SHAPES.reticle, p[0], p[1], 20 + 30 * smooth(0, 1.5, t - e.clock), -t, HC.red, 1.5, a);
                    O.ctx.globalAlpha = a;
                    O.label("BREAKUP  " + e.name, p[0] + 30, p[1] - 22, HC.red, 12);
                    O.label(count(e.fragments) + " FRAGMENTS  " + count(e.altitude) + " KM", p[0] + 30, p[1] - 8, HC.amber, 9);
                    O.ctx.globalAlpha = 1;
                }
            }
            if (id == "geo" || id == "polar") {
                // On the side of the rings that faces the eye
                const e = V3.norm([cam.eye[0], 0, cam.eye[2]]), ring = (r) => cam.project([e[0] * r * KM, 0, e[2] * r * KM]);
                const g = ring(GEO_A), l = ring(RE + 2000);
                if (g) O.label("GEOSTATIONARY  35 786 KM", g[0], g[1] + 16, "rgba(255,184,64,0.8)", 9, "center");
                if (l) O.label("LOW ORBITS  2 000 KM", l[0], l[1] + 14, HC.dim, 9, "center");
            }
        }
        Card.followAll(this.cards, O, cam, t, dt, () => !flying, [372, 60, this.W - 372, this.H - 90]);

        const s = Math.floor(C.time), days = Math.floor(s / 86400);
        this.top.draw(t, { station: flying ? R.view.flight.to : R.view.station, fps: R.fps,
            status: "T+" + (days ? days + "D " : "") + pad2(s / 3600 % 24) + ":" + pad2(s / 60 % 60) + ":" + pad2(s % 60) + "   x" + Math.round(C.rate) + "   " + count(C.tracked) + " TRACKED" });
    }
}
