/*
 * Helios Command: the deck, everything 2D that follows the scene.
 *   - the side panels of the current station (glass, live charts), swapped with a slide when the camera flies
 *   - the cards: small glass panels that float next to an object of the scene (a satellite, a unit, a cluster),
 *     tied to it by a leader line. They follow their anchor with a spring, scale with its distance and tilt
 *     with their own speed: translateX/Y, scale and rotate of the canvas, nothing else moves
 *   - the alerts, the labels and reticles of the overlay, and what the pointer is on (hover, select)
 */
"use strict";

class Card {
    constructor(parent, station, dx, dy, source) {
        this.panel = new GlassPanel(parent, 214, 86, { tone: 0.5 });
        this.station = station;
        this.dx = dx;
        this.dy = dy;
        this.source = source;       // () => { pos, title, tag, rows: [[label, value, color]], bar, color } or null
        this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
        this.placed = false;
        this.grow = 0;
        this.info = null;
        this.key = "";
    }
    paint() {
        const d = this.info;
        if (!d) return;
        this.panel.title = d.title;
        this.panel.tag = d.tag || "";
        this.panel.paint((ctx, w, h) => {
            let y = 41;
            for (const r of d.rows) {
                htext(ctx, r[0], 14, y, 9, HC.dim);
                htext(ctx, r[1], w - 14, y, 11, r[2] || HC.text, "right");
                y += 15;
            }
            if (d.bar !== undefined) hbar(ctx, 14, h - 11, w - 46, 3, d.bar, d.color || HC.cyan);
        });
    }
}

class Deck {
    constructor(root, room) {
        this.root = root;
        this.room = room;
        const W = room.cam.w, H = room.cam.h;
        this.W = W;
        this.H = H;
        this.overlay = new Overlay(root, W, H);
        this.top = new TopBar(root, W);
        this.side = [0, 1].map(() => new GlassPanel(root, 340, 236, {}));
        this.gauges = new GlassPanel(root, 340, 128, { title: "SYSTEM" });
        this.feed = new GlassPanel(root, 340, 176, { title: "ALERTS", tag: "LIVE" });
        this.cards = [];
        this.bar = new StationBar(root, room.stations);
        this.alerts = [];
        this.shownStation = "";
        this.slide = 0;
        this.tick10 = 0;
        this.hover = null;
        this.selected = { earth: null, city: null, terrain: null, graph: null, bridge: null };
        this.userPick = 0;
        this.nextAuto = 3;
        this.mouse = [-1, -1];
        this.traffic = [];
        this.mesh = [];
        this.events = [];
        this.eventCount = 0;
        this.coverage = { seen: 0, mapped: 0, grid: new Float32Array(256) };
        this.buildCards();
        this.layout(W, H);

        Helios.on("alert", (e) => this.pushAlert(e));
        Helios.on("*", () => { this.eventCount++; });
        Helios.on("link:open", (e) => {
            if (e.color == 2) Helios.emit("alert", { level: "warn", station: "earth", text: "ANOMALOUS FLOW  " + e.from + " > " + e.to });
        });
        Helios.on("cascade", (e) => {
            Helios.emit("alert", { level: e.user ? "warn" : "info", station: "graph", text: (e.user ? "MANUAL PROBE  " : "CASCADE  ") + e.cluster + "  " + e.size + " NODES" });
        });
        Helios.on("station:arrive", (e) => {
            Helios.emit("alert", { level: "info", station: e.id, text: "ON STATION  " + room.stations.find((s) => s.id == e.id).name });
        });
    }

    layout(W, H) {
        this.W = W;
        this.H = H;
        this.overlay.resize(W, H);
        this.top.resize(W);
        this.side[0].baseX = this.side[1].baseX = W - 356;
        this.side[0].moveTo(W - 356, 62);
        this.side[1].moveTo(W - 356, 308);
        this.feed.moveTo(16, 62);
        this.gauges.moveTo(16, 248);
        this.bar.layout(W, H);
    }

    pushAlert(e) {
        this.alerts.unshift({ level: e.level || "info", text: e.text, time: e.time, station: e.station });
        if (this.alerts.length > 7) this.alerts.pop();
        this.feed.hot = e.level == "info" ? 0.35 : 1;
        this.feedDirty = true;
        if (e.level == "critical") this.room.post.flash = 1;
    }

    /* ------------------------------------------------------------------------------------------ The cards */
    buildCards() {
        const R = this.room, root = this.root, sel = this.selected;
        const add = (station, dx, dy, source) => this.cards.push(new Card(root, station, dx, dy, source));
        add("earth", 70, -120, () => {
            const s = sel.earth && sel.earth.kind == "satellite" ? sel.earth.ref : null;
            if (!s) return null;
            const p = R.earth.satPos(s, R.time), d = V3.norm(V3.sub(p, R.earth.center));
            const lat = Math.asin(d[1]) * 180 / Math.PI;
            return { pos: p, key: s.name, title: s.name, tag: ["LEO", "MEO", "GEO"][s.shell], hidden: R.earth.hidden(p, R.cam.eye),
                rows: [["ALTITUDE", s.alt.toLocaleString("en-US") + " KM"], ["INCLINATION", s.inc + " DEG"],
                    ["GROUND TRACK", Math.abs(lat).toFixed(1) + (lat >= 0 ? " N" : " S")]], bar: 0.5 + 0.5 * Math.sin(R.time * 2 + s.id), color: HC.amber };
        });
        add("earth", -300, -70, () => {
            const a = this.featuredArc();
            if (!a) return null;
            const p = R.earth.toWorld(a.mid);
            return { pos: p, key: a.from.name + a.to.name, title: a.from.name, tag: "> " + a.to.name, hidden: R.earth.hidden(p, R.cam.eye),
                rows: [["THROUGHPUT", (a.rate * (0.9 + 0.1 * Math.sin(R.time * 3))).toFixed(0) + " GB/S", a.color == 2 ? HC.red : HC.text],
                    ["CLASS", ["ROUTINE", "PRIORITY", "ANOMALOUS"][a.color], [HC.cyan, HC.amber, HC.red][a.color]],
                    ["LATENCY", (18 + a.period * 4).toFixed(0) + " MS"]], bar: a.life, color: [HC.cyan, HC.amber, HC.red][a.color] };
        });
        add("earth", 60, 70, () => {
            const c = sel.city ? sel.city.ref : null;
            if (!c) return null;
            const p = R.earth.cityPos(c);
            const links = R.earth.arcs.filter((a) => (a.from == c || a.to == c) && a.life > 0.02 && a.life < 0.98).length;
            return { pos: p, key: c.name, title: c.name, tag: "HUB", hidden: R.earth.hidden(p, R.cam.eye),
                rows: [["POSITION", Math.abs(c.lat).toFixed(1) + (c.lat >= 0 ? " N  " : " S  ") + Math.abs(c.lon).toFixed(1) + (c.lon >= 0 ? " E" : " W")],
                    ["OPEN LINKS", String(links)], ["STATE", links > 2 ? "SATURATED" : "NOMINAL", links > 2 ? HC.amber : HC.green]] };
        });
        add("terrain", 80, -130, () => {
            const u = sel.terrain && sel.terrain.kind == "unit" ? sel.terrain.ref : null;
            if (!u) return null;
            const tracking = R.terrain.hostiles.filter((h) => h.by == u);
            const hd = (Math.atan2(u.look[0], -u.look[1]) * 180 / Math.PI + 360) % 360;
            return { pos: u.pos, key: u.name, title: u.name, tag: ["ROVER", "DRONE", "RADAR"][u.kind],
                rows: [["HEADING", hd.toFixed(0) + " DEG"], ["GRID", "K" + Math.floor(u.uv[0] * 20) + "-" + Math.floor(u.uv[1] * 20)],
                    ["STATE", tracking.length ? "TRACKING " + tracking[0].name : u.kind == 2 ? "SWEEPING" : "PATROL", tracking.length ? HC.red : HC.green]],
                bar: 0.4 + 0.3 * Math.sin(R.time * 0.2 + u.id), color: HC.cyan };
        });
        add("terrain", -310, -60, () => {
            const h = R.terrain.hostiles.find((o) => o.vis > 0.4);
            if (!h) return null;
            return { pos: h.pos, key: h.name, title: h.name, tag: "HOSTILE", hot: true,
                rows: [["SEEN BY", h.by ? h.by.name : "LOST", h.by ? HC.text : HC.amber], ["GRID", "K" + Math.floor(h.uv[0] * 20) + "-" + Math.floor(h.uv[1] * 20)],
                    ["CONFIDENCE", Math.round(h.vis * 100) + " %", HC.red]], bar: h.vis, color: HC.red };
        });
        add("terrain", 90, 60, () => {
            const c = this.peakColumn();
            if (!c) return null;
            const v = c.value * (0.62 + 0.38 * Math.sin(R.time * c.speed + c.phase));
            return { pos: [c.base[0], c.base[1] + 0.25 + v * 5.2, c.base[2]], key: "col", title: "SIGINT PEAK", tag: c.kind == 2 ? "ALARM" : "",
                rows: [["DENSITY", (v * 100).toFixed(0) + " DB", v > 0.6 ? HC.amber : HC.text], ["GRID", "K" + Math.floor(c.u * 20) + "-" + Math.floor(c.v * 20)],
                    ["EMITTERS", String(Math.round(4 + v * 30))]], bar: v, color: v > 0.6 ? HC.amber : HC.cyan };
        });
        add("graph", 90, -120, () => {
            const c = sel.graph ? sel.graph.ref : null;
            if (!c) return null;
            const heat = R.graph.heat[c.id];
            return { pos: V3.add(R.graph.center, c.home), key: c.name, title: c.name, tag: "CLUSTER " + pad2(c.id), hot: heat > 0.3,
                rows: [["NODES", String(c.size)], ["PEERS", String(c.links.length)],
                    ["LOAD", Math.round((0.25 + c.load * 0.4 + heat * 0.35) * 100) + " %", heat > 0.3 ? HC.amber : HC.text]], bar: 0.25 + c.load * 0.4 + heat * 0.35,
                color: heat > 0.3 ? HC.amber : HC.cyan };
        });
        add("graph", -310, 40, () => {
            const g = R.graph, c = g.clusters[0];
            return { pos: V3.add(g.center, c.home), key: "core", title: "CORE", tag: "BACKBONE",
                rows: [["NODES", String(c.size)], ["UPLINKS", String(c.links.length)], ["STATE", g.heat[0] > 0.3 ? "SURGE" : "STABLE", g.heat[0] > 0.3 ? HC.amber : HC.green]],
                bar: 0.5 + g.heat[0] * 0.5, color: HC.cyan };
        });
    }

    featuredArc() {
        // The longest lived arc that is flowing now; kept while it flows
        const E = this.room.earth;
        if (this.arc && this.arc.life > 0.05 && this.arc.life < 0.9 && !E.hidden(E.toWorld(this.arc.mid), this.room.cam.eye)) return this.arc;
        let best = null;
        for (const a of E.arcs) {
            if (a.life < 0.2 || a.life > 0.6 || E.hidden(E.toWorld(a.mid), this.room.cam.eye)) continue;
            if (!best || a.rate > best.rate) best = a;
        }
        if (best) this.arc = best;
        return best || null;
    }
    peakColumn() {
        const T = this.room.terrain, t = this.room.time;
        if (this.peak && t < this.peakUntil) return this.peak;
        let best = null, bv = 0;
        for (const c of T.columns) {
            const v = c.value * (0.62 + 0.38 * Math.sin(t * c.speed + c.phase));
            if (v > bv) { bv = v; best = c; }
        }
        this.peak = best;
        this.peakUntil = t + 5;
        return best;
    }

    /* -------------------------------------------------------------------------- Pointer: hover and select */
    targets(id) {
        const R = this.room;
        if (id == "bridge") return R.stations.filter((s) => s.id != "bridge").map((s) => ({ kind: "station", name: s.name, pos: s.at || s.center, ref: s, radius: 130 }));
        return id == "earth" ? R.earth.targets(R.time, R.cam.eye) : id == "terrain" ? R.terrain.targets() : id == "graph" ? R.graph.targets() : [];
    }
    pick(x, y) {
        const R = this.room, id = R.view.station.id;
        if (R.view.flight) return null;
        let best = null, bd = 1e9;
        for (const o of this.targets(id)) {
            const p = R.cam.project(o.pos);
            if (!p) continue;
            const d = Math.hypot(p[0] - x, p[1] - y);
            // Nearer objects win when two are under the pointer
            if (d < o.radius && d + p[2] * 0.2 < bd) { bd = d + p[2] * 0.2; best = o; }
        }
        return best;
    }
    onMove(x, y) {
        this.mouse = [x, y];
        const b = this.bar.at(x, y);
        if (b != this.bar.hover) { this.bar.hover = b; this.bar.dirty = true; }
        const o = b >= 0 ? null : this.pick(x, y);
        if ((o && o.name) != (this.hover && this.hover.name)) {
            this.hover = o;
            if (o) Helios.emit("hover", { station: this.room.view.station.id, kind: o.kind, name: o.name });
        } else if (o) {
            this.hover = o;
        }
    }
    // A click that didn't drag. Returns what it hit
    onClick(x, y) {
        const b = this.bar.at(x, y), R = this.room;
        if (b >= 0) {
            Helios.emit("click", { x, y, target: "station", name: R.stations[b].id });
            R.flyTo(R.stations[b].id);
            return "station";
        }
        const o = this.pick(x, y);
        if (!o) {
            Helios.emit("click", { x, y, target: "void" });
            return "void";
        }
        Helios.emit("click", { x, y, target: "object", name: o.name });
        if (o.kind == "station") {
            R.flyTo(o.ref.id);
            return "station";
        }
        this.select(o, true);
        return "object";
    }
    select(o, user) {
        const R = this.room, id = R.view.station.id;
        if (o.kind == "hostile" || o.kind == "station") return;
        this.selected[o.kind == "city" ? "city" : id] = o;
        if (user) this.userPick = R.time + 25;
        if (id == "earth") {
            if (o.kind == "satellite") R.earth.selSat = o.ref.id; else R.earth.selCity = o.ref.id;
        } else if (id == "terrain") {
            R.terrain.sel = o.ref.id;
        } else if (id == "graph") {
            R.graph.sel = o.ref.id;
            if (user) R.graph.burst(o.ref.id);
        }
        Helios.emit("select", { station: id, kind: o.kind, name: o.name, user: !!user });
    }
    // Nobody clicked for a while: the room picks by itself
    autoSelect() {
        const R = this.room, id = R.view.station.id, list = this.targets(id).filter((o) => o.kind != "hostile" && o.kind != "station");
        if (!list.length) return;
        if (id == "graph") {
            let best = list[1], bh = -1;
            for (const o of list) if (o.ref.id > 0 && R.graph.heat[o.ref.id] > bh) { bh = R.graph.heat[o.ref.id]; best = o; }
            this.select(best, false);
        } else if (id == "earth") {
            const sats = list.filter((o) => o.kind == "satellite"), cities = list.filter((o) => o.kind == "city");
            if (sats.length) this.select(sats[Math.floor(Math.random() * sats.length)], false);
            const a = this.featuredArc();
            const c = a && cities.find((o) => o.ref == a.from) || cities[Math.floor(Math.random() * cities.length)];
            if (c) this.select(c, false);
        } else {
            this.select(list[Math.floor(Math.random() * list.length)], false);
        }
    }

    /* ---------------------------------------------------------------------------------- The side panels */
    paintSide(id) {
        const R = this.room, t = R.time, [A, B] = this.side;
        const row = (ctx, y, on) => { if (on) { ctx.fillStyle = "rgba(255,177,59,0.10)"; ctx.fillRect(8, y - 10, 324, 20); } };
        if (id == "earth") {
            A.title = "ORBITAL ASSETS"; A.tag = R.earth.sats.length + " TRACKED";
            A.paint((ctx, w) => {
                const first = Math.floor(t / 6) % (R.earth.sats.length - 8);
                const list = R.earth.sats.slice(first, first + 8);
                const s0 = this.selected.earth && this.selected.earth.kind == "satellite" ? this.selected.earth.ref : null;
                if (s0 && list.indexOf(s0) < 0) list[0] = s0;
                list.forEach((s, i) => {
                    const y = 46 + i * 23, on = s == s0, sig = 0.55 + 0.45 * Math.sin(t * (0.6 + s.id * 0.07) + s.id);
                    row(ctx, y, on);
                    ctx.fillStyle = sig > 0.3 ? HC.green : HC.amber;
                    ctx.fillRect(14, y - 3, 6, 6);
                    htext(ctx, s.name, 28, y, 11, on ? HC.amber : HC.text);
                    htext(ctx, s.alt.toLocaleString("en-US") + " KM", 196, y, 10, HC.dim, "right");
                    htext(ctx, s.inc + "°", 232, y, 10, HC.dim, "right");
                    hbar(ctx, 244, y - 2, 82, 4, sig, on ? HC.amber : HC.cyan);
                });
            });
            B.title = "LINK TRAFFIC"; B.tag = "TB/S";
            B.paint((ctx, w, h) => {
                const live = R.earth.arcs.filter((a) => a.life > 0.05 && a.life < 0.9).sort((p, q) => q.rate - p.rate);
                const total = live.reduce((s, a) => s + a.rate, 0) / 1000;
                htext(ctx, total.toFixed(2), 14, 52, 30, HC.hi);
                htext(ctx, live.length + " LINKS OPEN", w - 14, 46, 10, HC.dim, "right");
                htext(ctx, live.filter((a) => a.color == 2).length + " ANOMALOUS", w - 14, 60, 10, HC.red, "right");
                hchart(ctx, 14, 74, w - 28, 62, this.traffic, HC.cyan, "rgba(79,227,255,0.28)");
                live.slice(0, 4).forEach((a, i) => {
                    const y = 154 + i * 20;
                    htext(ctx, a.from.name + " > " + a.to.name, 14, y, 10, [HC.text, HC.amber, HC.red][a.color]);
                    hbar(ctx, 226, y - 2, 100, 4, a.rate / 940, [HC.cyan, HC.amber, HC.red][a.color]);
                });
            });
        } else if (id == "terrain") {
            const T = R.terrain;
            A.title = "FIELD UNITS"; A.tag = T.units.length + " ACTIVE";
            A.paint((ctx, w) => {
                const s0 = this.selected.terrain ? this.selected.terrain.ref : null;
                T.units.forEach((u, i) => {
                    const y = 46 + i * 23, on = u == s0, tr = T.hostiles.find((h) => h.by == u);
                    row(ctx, y, on);
                    ctx.strokeStyle = tr ? HC.red : HC.cyan;
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    if (u.kind == 1) ctx.arc(17, y, 4, 0, 6.2832); else { ctx.moveTo(17, y - 5); ctx.lineTo(22, y); ctx.lineTo(17, y + 5); ctx.lineTo(12, y); ctx.closePath(); }
                    ctx.stroke();
                    htext(ctx, u.name, 30, y, 11, on ? HC.amber : HC.text);
                    htext(ctx, tr ? "TRACKING " + tr.name : u.kind == 2 ? "SWEEPING" : "PATROL", 232, y, 10, tr ? HC.red : HC.dim, "right");
                    hbar(ctx, 244, y - 2, 82, 4, 0.5 + 0.4 * Math.sin(t * 0.13 + i * 1.7), HC.cyan);
                });
                const y = 46 + 6 * 23 + 8;
                ctx.fillStyle = HC.dimLine;
                ctx.fillRect(10, y - 12, w - 20, 1);
                const seen = T.hostiles.filter((h) => h.vis > 0.4);
                htext(ctx, "CONTACTS", 14, y + 2, 10, HC.dim);
                htext(ctx, seen.length ? seen.map((h) => h.name.slice(-1)).join("  ") : "NONE IN SIGHT", 90, y + 2, 11, seen.length ? HC.red : HC.green);
                htext(ctx, seen.length + " / " + T.hostiles.length, w - 14, y + 2, 11, HC.text, "right");
            });
            B.title = "SIGINT DENSITY"; B.tag = T.columns.length + " CELLS";
            B.paint((ctx, w, h) => {
                // The live values of the columns, sorted: a histogram
                const v = T.columns.map((c) => c.value * (0.62 + 0.38 * Math.sin(t * c.speed + c.phase))).sort((a, b) => b - a);
                const n = 54, bw = (w - 28) / n;
                for (let i = 0; i < n; i++) {
                    const x = v[Math.floor(i * v.length / n)], bh = x * 92;
                    ctx.fillStyle = x > 0.62 ? HC.amber : "rgba(79,227,255," + (0.35 + x * 0.6).toFixed(2) + ")";
                    ctx.fillRect(14 + i * bw, 138 - bh, bw - 1.5, bh);
                }
                ctx.fillStyle = HC.dimLine;
                ctx.fillRect(14, 139, w - 28, 1);
                htext(ctx, "PEAK " + (v[0] * 100).toFixed(0) + " DB", 14, 158, 11, HC.amber);
                htext(ctx, "MEDIAN " + (v[v.length >> 1] * 100).toFixed(0) + " DB", 140, 158, 11, HC.text);
                htext(ctx, "LINE OF SIGHT", 14, 184, 10, HC.dim);
                hbar(ctx, 120, 182, w - 134, 4, this.coverage.seen, HC.cyan);
                htext(ctx, "MAPPED", 14, 204, 10, HC.dim);
                hbar(ctx, 120, 202, w - 134, 4, this.coverage.mapped, HC.green);
            });
        } else if (id == "graph") {
            const G = R.graph;
            A.title = "MESH TOPOLOGY"; A.tag = "GPU LAYOUT";
            A.paint((ctx, w) => {
                const kv = (k, v, x, y) => { htext(ctx, k, x, y, 9, HC.dim); htext(ctx, v, x, y + 16, 15, HC.hi); };
                kv("NODES", (SIM * SIM).toLocaleString("en-US"), 14, 44);
                kv("LINKS", G.edgeCount.toLocaleString("en-US"), 96, 44);
                kv("CLUSTERS", String(CLUSTERS), 178, 44);
                kv("PAIRS / STEP", "16.7 M", 250, 44);
                // The heat of each cluster
                const bw = (w - 28) / CLUSTERS;
                G.clusters.forEach((c, i) => {
                    const hgt = 8 + (0.2 + c.load * 0.3 + G.heat[i] * 0.5) * 96, x = 14 + i * bw;
                    const on = this.selected.graph && this.selected.graph.ref == c;
                    ctx.fillStyle = G.heat[i] > 0.3 ? HC.amber : on ? HC.hi : "rgba(79,227,255,0.55)";
                    ctx.fillRect(x, 196 - hgt, bw - 4, hgt);
                    htext(ctx, c.name.slice(0, 2), x + (bw - 4) / 2, 210, 8, on ? HC.amber : HC.dim, "center");
                });
            });
            B.title = "THROUGHPUT"; B.tag = "PKT/S";
            B.paint((ctx, w, h) => {
                const cur = this.mesh.length ? this.mesh[this.mesh.length - 1] : 0;
                htext(ctx, (cur * 9.4).toFixed(2) + " M", 14, 52, 30, HC.hi);
                htext(ctx, G.waves.length ? "CASCADE RUNNING" : "STEADY", w - 14, 52, 10, G.waves.length ? HC.amber : HC.green, "right");
                hchart(ctx, 14, 74, w - 28, 70, this.mesh, HC.cyan, "rgba(79,227,255,0.28)");
                const hot = G.clusters.slice().sort((a, b) => G.heat[b.id] - G.heat[a.id]).slice(0, 3);
                hot.forEach((c, i) => {
                    const y = 164 + i * 20;
                    htext(ctx, c.name, 14, y, 10, G.heat[c.id] > 0.3 ? HC.amber : HC.text);
                    htext(ctx, c.size + " NODES", 200, y, 10, HC.dim, "right");
                    hbar(ctx, 214, y - 2, 112, 4, 0.2 + c.load * 0.3 + G.heat[c.id] * 0.5, G.heat[c.id] > 0.3 ? HC.amber : HC.cyan);
                });
            });
        } else {
            A.title = "STATIONS"; A.tag = "3 ONLINE";
            A.paint((ctx, w) => {
                const T = R.terrain, G = R.graph;
                const rows = [["ORBITAL", R.earth.sats.length + " SATELLITES   " + R.earth.arcs.filter((a) => a.life > 0.05 && a.life < 0.9).length + " LINKS", HC.cyan],
                    ["TACTICAL", T.units.length + " UNITS   " + T.hostiles.filter((h) => h.vis > 0.4).length + " CONTACTS", T.hostiles.some((h) => h.vis > 0.4) ? HC.red : HC.cyan],
                    ["NETWORK", (SIM * SIM) + " NODES   " + (G.waves.length ? "CASCADE" : "STEADY"), G.waves.length ? HC.amber : HC.cyan]];
                rows.forEach((r, i) => {
                    const y = 56 + i * 58;
                    htext(ctx, "0" + (i + 1), 14, y + 6, 26, "rgba(79,227,255,0.4)");
                    htext(ctx, r[0], 62, y - 4, 14, HC.hi);
                    htext(ctx, r[1], 62, y + 15, 10, r[2]);
                    ctx.fillStyle = HC.dimLine;
                    ctx.fillRect(10, y + 32, w - 20, 1);
                });
            });
            B.title = "EVENT RATE"; B.tag = "BUS";
            B.paint((ctx, w, h) => {
                const cur = this.events.slice(-10).reduce((s, v) => s + v, 0) * 6;
                htext(ctx, cur.toFixed(0) + " /S", 14, 52, 30, HC.hi);
                hchart(ctx, 14, 74, w - 28, 80, this.events, HC.amber, "rgba(255,177,59,0.25)");
                htext(ctx, "KEYS 1-4 OR THE BAR BELOW: FLY TO A STATION", 14, 178, 10, HC.dim);
                htext(ctx, "DRAG: ORBIT    WHEEL: ZOOM    CLICK: SELECT", 14, 196, 10, HC.dim);
            });
        }
    }

    paintGauges(id) {
        const R = this.room, t = R.time, G = R.graph;
        const wob = (k) => 0.5 + 0.5 * Math.sin(t * 0.3 * k + k * 2.1);
        const sets = {
            earth: [[0.82 + 0.1 * wob(1), "COVERAGE"], [0.5 + 0.4 * (this.traffic[this.traffic.length - 1] || 0), "UPLINK"], [0.9 - 0.2 * wob(3), "POWER"]],
            terrain: [[this.coverage.seen, "IN SIGHT"], [this.coverage.mapped, "MAPPED"], [R.terrain.hostiles.filter((h) => h.vis > 0.4).length / 5, "THREAT"]],
            graph: [[0.3 + 0.6 * (this.mesh[this.mesh.length - 1] || 0), "LOAD"], [0.25 + 0.2 * wob(2), "LATENCY"], [0.97 - 0.3 * Math.max(...G.heat), "INTEGRITY"]],
            bridge: [[0.9, "ORBITAL"], [0.5 + 0.4 * this.coverage.mapped, "TACTICAL"], [0.95 - 0.3 * Math.max(...G.heat), "NETWORK"]]
        };
        this.gauges.paint((ctx, w, h) => {
            sets[id].forEach((g, i) => {
                const hot = g[1] == "THREAT" ? g[0] > 0.1 : false;
                hring(ctx, 62 + i * 108, 72, 26, g[0], Math.round(g[0] * 100) + "%", g[1], hot ? HC.red : i == 1 ? HC.amber : HC.cyan);
            });
        });
    }

    paintFeed() {
        const now = this.room.time;
        this.feed.paint((ctx, w, h) => {
            if (!this.alerts.length) htext(ctx, "NO ALERT", 14, 48, 11, HC.dim);
            this.alerts.slice(0, 6).forEach((a, i) => {
                const y = 44 + i * 22, col = a.level == "critical" ? HC.red : a.level == "warn" ? HC.amber : HC.cyan;
                ctx.globalAlpha = Math.max(0.35, 1 - i * 0.13);
                ctx.fillStyle = col;
                ctx.fillRect(12, y - 6, 3, 12);
                const age = Math.max(0, now - a.time);
                htext(ctx, "T-" + pad2(age / 60) + ":" + pad2(age % 60), 22, y, 10, HC.dim);
                htext(ctx, a.text.length > 34 ? a.text.slice(0, 33) + "…" : a.text, 78, y, 10.5, a.level == "info" ? HC.text : col);
            });
            ctx.globalAlpha = 1;
        });
    }

    // What the units see of the table, on a grid of 16x16 (the shader does it per texel, this is for the gauges)
    measureCoverage() {
        const T = this.room.terrain, g = this.coverage.grid, seer = {};
        let seen = 0, mapped = 0;
        for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
            const u = (i + 0.5) / 16, v = (j + 0.5) / 16;
            let s = false;
            for (const unit of T.units) {
                seer.uv = unit.uv; seer.range = unit.range; seer.half = unit.half; seer.dir = unit.look; seer.eyeH = unit.eyeH;
                if (T.sees(seer, u, v)) { s = true; break; }
            }
            const k = j * 16 + i;
            g[k] = s ? 1 : Math.max(0, g[k] - 0.006);
            if (s) seen++;
            if (g[k] > 0.02) mapped++;
        }
        this.coverage.seen = seen / 256;
        this.coverage.mapped = mapped / 256;
    }

    /* ------------------------------------------------------------------------------------- Each frame */
    update(t, dt) {
        const R = this.room, cam = R.cam, id = R.view.station.id, flying = !!R.view.flight;
        const O = this.overlay, W = this.W, H = this.H;
        if (cam.w != W || cam.h != H) this.layout(cam.w, cam.h);

        // 10 times per second: the histories, and the panels in turn
        if (t - this.tick10 > 0.1) {
            this.tick10 = t;
            this.n10 = (this.n10 || 0) + 1;
            const live = R.earth.arcs.filter((a) => a.life > 0.05 && a.life < 0.9);
            this.traffic.push(clamp(live.reduce((s, a) => s + a.rate, 0) / 26000 + 0.04 * Math.sin(t * 2.3), 0, 1));
            let heat = 0;
            for (let i = 0; i < CLUSTERS; i++) heat += R.graph.heat[i];
            this.mesh.push(clamp(0.3 + heat * 0.16 + 0.08 * Math.sin(t * 1.3) + 0.05 * Math.sin(t * 4.1), 0, 1));
            this.events.push(clamp(this.eventCount / 6, 0, 1));
            this.eventCount = 0;
            for (const h of [this.traffic, this.mesh, this.events]) if (h.length > 90) h.shift();
            if (this.n10 % 5 == 0) this.measureCoverage();
            if (!flying) {
                if (this.n10 % 2 == 0) this.paintSide(this.shownStation || id);
                else this.paintGauges(this.shownStation || id);
                for (const c of this.cards) if (c.station == id && c.info) c.paint();
            }
            if (this.feedDirty || this.n10 % 10 == 0) { this.feedDirty = false; this.paintFeed(); }
        }

        // The side panels slide out when the camera leaves, and come back with the content of the new station
        const want = flying ? "" : id;
        if (want != this.shownStation) {
            if (this.slide < 0.02 || !this.shownStation) {
                this.shownStation = want;
                if (want) { this.paintSide(want); this.paintGauges(want); }
            }
        }
        const goal = want && want == this.shownStation ? 1 : 0;
        this.slide += (goal - this.slide) * (1 - Math.exp(-dt * 8));
        this.side.forEach((p, i) => {
            p.fadeGoal = goal;
            p.canvas.translateX = (1 - this.slide) * (60 + i * 40);
            p.tick(t, dt);
        });
        this.gauges.fadeGoal = goal;
        this.gauges.canvas.translateX = -(1 - this.slide) * 60;
        this.gauges.tick(t, dt);
        this.feed.fadeGoal = 1;
        this.feed.tick(t, dt);
        this.bar.tick(t, dt, flying ? R.view.flight.to.id : id, flying);

        if (!flying && t > this.nextAuto && t > this.userPick) {
            this.nextAuto = t + 7;
            this.autoSelect();
        }
        if (flying) this.nextAuto = t + 0.6;

        // Now and then something serious happens: a cluster of the mesh is attacked
        if (t > (this.nextCrisis || 38)) {
            this.nextCrisis = t + 50 + Math.random() * 30;
            const c = R.graph.clusters[1 + Math.floor(Math.random() * (CLUSTERS - 1))];
            R.graph.burst(c.id);
            R.post.tint = [1.0, 0.25, 0.15];
            Helios.emit("alert", { level: "critical", station: "graph", text: "INTRUSION  " + c.name + "  ISOLATING" });
        }

        // The overlay: labels, reticles, leader lines
        O.begin();
        if (!flying) this.drawLabels(id, t);
        for (const c of this.cards) this.updateCard(c, t, dt, !flying && c.station == id);
        const s = this.selected[id];
        if (s && !flying) {
            const pos = s.kind == "satellite" ? R.earth.satPos(s.ref, t) : s.kind == "city" ? R.earth.cityPos(s.ref) : s.kind == "cluster" ? V3.add(R.graph.center, s.ref.home) : s.ref.pos;
            const p = pos && cam.project(pos);
            if (p && !(id == "earth" && R.earth.hidden(pos, cam.eye))) {
                const size = s.kind == "cluster" ? clamp(900 / p[2], 26, 80) : 17;
                O.shape(SHAPES.reticle, p[0], p[1], size, t * 0.8, HC.amber, 1.5, 0.9);
            }
        }
        const city = this.selected.city;
        if (city && id == "earth" && !flying) {
            const pos = R.earth.cityPos(city.ref), p = cam.project(pos);
            if (p && !R.earth.hidden(pos, cam.eye)) O.shape(SHAPES.brackets, p[0], p[1], 11, Math.PI / 4, HC.amber, 1.5, 0.9);
        }
        if (this.hover && !flying) {
            const p = this.hover.kind == "station" ? null : cam.project(this.hover.kind == "satellite" ? R.earth.satPos(this.hover.ref, t) : this.hover.kind == "city" ? R.earth.cityPos(this.hover.ref) : this.hover.pos);
            if (p) {
                const size = this.hover.kind == "cluster" ? clamp(1000 / p[2], 30, 90) : 14 + 2 * Math.sin(t * 8);
                O.shape(SHAPES.brackets, p[0], p[1], size, 0, HC.hi, 1.5, 1);
                O.label(this.hover.name, p[0] + size + 6, p[1] - size, HC.hi, 11);
            }
        }
        this.top.draw(t, { station: flying ? R.view.flight.to : R.view.station, fps: R.fps, status: this.status(id, flying) });
    }

    status(id, flying) {
        const R = this.room, c = R.cam;
        if (flying) return "TRANSIT  " + Math.round(R.view.flight.t * 100) + " %";
        const d = V3.dist(c.eye, c.target);
        return "RANGE " + (id == "earth" ? Math.round((d / 10 - 1) * 6371).toLocaleString("en-US") + " KM" : d.toFixed(1) + " U") +
            "   AZ " + ((R.view.yaw * 180 / Math.PI % 360 + 360) % 360).toFixed(1) + "   EL " + (R.view.pitch * 180 / Math.PI).toFixed(1);
    }

    drawLabels(id, t) {
        const R = this.room, cam = R.cam, O = this.overlay;
        if (id == "earth") {
            const E = R.earth;
            for (const c of E.cities) {
                if (!c.hub) continue;
                const pos = E.cityPos(c), n = V3.norm(V3.sub(pos, E.center)), facing = V3.dot(n, V3.norm(V3.sub(cam.eye, pos)));
                if (facing < 0.25) continue;
                const p = cam.project(pos);
                if (p) O.label(c.name, p[0] + 8, p[1] - 7, "rgba(185,246,255," + clamp((facing - 0.25) * 1.6, 0, 0.8).toFixed(2) + ")", 9);
            }
        } else if (id == "terrain") {
            const T = R.terrain;
            for (const u of T.units) {
                const p = cam.project(u.pos);
                if (p) O.label(u.name, p[0] + 13, p[1] - 11, "rgba(185,246,255,0.85)", 10);
            }
            for (const h of T.hostiles) {
                if (h.vis < 0.3) continue;
                const p = cam.project(h.pos);
                if (!p) continue;
                O.label(h.name, p[0] + 13, p[1] - 11, "rgba(255,90,80," + h.vis.toFixed(2) + ")", 10);
                O.shape(SHAPES.brackets, p[0], p[1], 15 + 3 * Math.sin(t * 10), 0, HC.red, 1.5, h.vis);
            }
        } else if (id == "bridge") {
            // The stations, seen from far: a reticle and a name on each
            R.stations.forEach((s, i) => {
                if (s.id == "bridge") return;
                const p = cam.project(s.at || s.center);
                if (!p) return;
                const size = clamp(15000 / p[2], 60, 160);
                O.shape(SHAPES.reticle, p[0], p[1], size, t * (i % 2 ? -0.25 : 0.25), HC.cyan, 1.5, 0.55);
                O.label("0" + (i + 1) + "  " + s.name, p[0], p[1] + size * 1.35 + 14, HC.hi, 13, "center");
                O.label(s.sub, p[0], p[1] + size * 1.35 + 30, HC.dim, 9, "center");
            });
        } else if (id == "graph") {
            const G = R.graph;
            for (const c of G.clusters) {
                const p = cam.project(V3.add(G.center, c.home));
                if (!p) continue;
                const hot = G.heat[c.id] > 0.25;
                O.label(c.name, p[0], p[1] - clamp(700 / p[2], 18, 60), hot ? HC.amber : "rgba(185,246,255,0.6)", hot ? 11 : 9, "center");
                if (hot) O.shape(SHAPES.chevron, p[0], p[1] - clamp(700 / p[2], 18, 60) + 12, 6, 0, HC.amber, 1.5, 1);
            }
        }
    }

    updateCard(c, t, dt, active) {
        const R = this.room, cam = R.cam, P = c.panel;
        let d = null, p = null;
        if (active) {
            d = c.source();
            p = d && cam.project(d.pos);
            if (p && (p[0] < -50 || p[0] > this.W + 50 || p[1] < -50 || p[1] > this.H + 50)) p = null;
        }
        if (!d || !p) {
            P.fadeGoal = 0;
            c.grow = Math.max(0, c.grow - dt * 4);
            P.tick(t, dt);
            if (P.fade < 0.02) c.placed = false;
            return;
        }
        if (d.key != c.key) {
            // Another object: the card goes there at once and its line grows again
            c.key = d.key;
            c.grow = 0;
            c.info = d;
            c.paint();
        }
        c.info = d;
        // Where the card wants to be: next to its anchor, inside the window, out of the side panels
        const w = P.w, h = P.h;
        const tx = clamp(p[0] + c.dx, 372, this.W - 372 - w), ty = clamp(p[1] + c.dy, 60, this.H - 90 - h);
        if (!c.placed) { c.x = tx; c.y = ty; c.vx = c.vy = 0; c.placed = true; }
        // A critically damped spring: the card lags behind its anchor, then settles
        const k = 60, damp = 15;
        c.vx += ((tx - c.x) * k - c.vx * damp) * dt;
        c.vy += ((ty - c.y) * k - c.vy * damp) * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        const cv = P.canvas;
        cv.translateX = c.x;
        cv.translateY = c.y;
        cv.scale = clamp(1.12 - p[2] * 0.0035, 0.86, 1.08) * (0.9 + 0.1 * smooth(0, 1, c.grow));
        cv.rotate = clamp(c.vx * 0.012, -5, 5);
        P.fadeGoal = d.hidden ? 0.35 : 1;
        if (d.hot) P.hot = Math.max(P.hot, 0.7);
        P.tick(t, dt);
        c.grow = Math.min(1, c.grow + dt * 2.2);
        // The leader goes to the nearest corner of the card
        const cx = c.x + (p[0] < c.x + w / 2 ? 0 : w), cy = c.y + (p[1] < c.y + h / 2 ? 0 : h);
        this.overlay.leader(p[0], p[1], cx, cy, c.grow, d.hot ? HC.amber : HC.cyan, P.fade * 0.85);
    }
}
