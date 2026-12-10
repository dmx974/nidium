/*
 * The four simulations of the situation wall, headless and light : each one produces the data its scene3d.js draws
 * (aircraft and conflicts, the grid model, attack arcs, the flight time) and tells the wall what is worth an alert.
 * A simulation is stepped at its own rate by the wall (10 to 20 Hz), not at every frame.
 *
 *   WallSims.air(emit), .grid(emit), .cyber(emit), .mission(emit)  ->  { period, step(dt, now), data }
 *   emit(text, level)   level 0 = information, 1 = warning, 2 = critical
 */
(function() {
"use strict";
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const AIRLINES = ["NDM", "AFR", "DLH", "BAW", "UAL", "KLM", "IBE", "SWR", "EZY", "RYR", "QTR", "UAE"];

/* ---- air traffic : 70 aircraft crossing a 120 km airspace, a pair is sent on a collision course every 9 s */
function air(emit) {
    const acs = [], conflicts = new Map(), d = { acs, conflicts, sweep: 0, sel: null };
    let id = 1, next = 4;
    const heading = (a, h) => { a.hdg = h; a.vx = Math.sin(h) * a.spd; a.vy = Math.cos(h) * a.spd; };
    const spawn = (edge) => {
        const a = { id: id++, call: pick(AIRLINES) + Math.floor(rnd(100, 999)), kind: Math.floor(rnd(0, 3)), alt: rnd(900, 11000), spd: rnd(1.1, 2.1), x: 0, y: 0, parked: false, landed: false };
        const th = rnd(0, 6.2832), R = edge ? 124 : rnd(10, 118);
        a.x = Math.sin(th) * R; a.y = Math.cos(th) * R;
        heading(a, edge ? th + 3.1416 + rnd(-0.6, 0.6) : rnd(0, 6.2832));
        return a;
    };
    for (let i = 0; i < 70; i++) acs.push(spawn(false));
    return {
        period: 0.05, data: d,
        step(dt, now) {
            d.sweep += 1.3 * dt;
            for (const a of acs) {
                a.x += a.vx * dt; a.y += a.vy * dt;
                if (Math.abs(a.x) > 128 || Math.abs(a.y) > 128) { const n = spawn(true); Object.assign(a, n, { id: a.id }); }
            }
            if (now > next && conflicts.size < 3) {
                next = now + 9;
                const a = pick(acs), b = pick(acs);
                if (a !== b) {
                    const T = 9, tx = a.x + a.vx * T, ty = a.y + a.vy * T, h = rnd(0, 6.2832);
                    heading(b, h); b.spd = a.spd; heading(b, h); b.x = tx - b.vx * T; b.y = ty - b.vy * T; b.alt = a.alt + rnd(-80, 80);
                }
            }
            for (let i = 0; i < acs.length; i++) for (let j = i + 1; j < acs.length; j++) {
                const a = acs[i], b = acs[j], key = a.id + "-" + b.id, dist = Math.hypot(a.x - b.x, a.y - b.y), has = conflicts.has(key);
                if (!has && dist < 6 && Math.abs(a.alt - b.alt) < 305) { conflicts.set(key, { a, b }); emit("CONFLICT " + a.call + " / " + b.call + "  CPA " + dist.toFixed(1) + " KM", 2); }
                else if (has && (dist > 9 || Math.abs(a.alt - b.alt) > 400)) { conflicts.delete(key); emit("CLEAR OF CONFLICT " + a.call + " / " + b.call, 0); }
            }
        },
        status: () => conflicts.size + " CONFLICT" + (conflicts.size === 1 ? "" : "S"),
    };
}

/* ---- grid : the real model of the grid operations room, an evening peak with a heat wave that trips lines, a generator trip, then a restoration */
function grid(emit) {
    const G = window.GridModel, m = G.create();
    m.scale = 1; m.hour = 18.4;
    const nuke = m.nodes.find((n) => n.t === "gen" && n.kind === "nuclear");
    let tripped = false, restored = false;
    const log = (s, lvl) => { emit(s.replace(/\s+/g, " "), lvl === 2 ? 2 : lvl === 1 ? 1 : 0); };
    G.solve(m, 0);
    return {
        period: 0.1, data: m,
        step(dt, now) {
            const c = now % 50;
            m.heat = c > 8 && c < 36 ? 1.38 : 0.9;
            if (c > 24 && !tripped) { tripped = true; nuke.tripped = true; emit(nuke.name + " TRIPPED  " + Math.round(nuke.gen) + " MW LOST", 2); }
            if (c > 38 && !restored) {
                restored = true; emit("RESTORATION ORDERED", 0);
                for (const l of m.lines) if (!l.closed) { l.closed = true; l.tripped = false; l.ot = 0; l.grace = 4; }
                for (const n of m.nodes) if (n.t === "gen") n.tripped = false;
            }
            if (c < 2) { tripped = false; restored = false; }
            G.solve(m, now);
            let n = 0; while (G.protect(m, dt, log) && n++ < 6) G.solve(m, now);
            m.freqDip *= Math.exp(-dt / 3);
        },
        status: () => Math.round(m.totals.gen) + " MW",
    };
}

/* ---- cyber : attack arcs between 21 cities, a breach of the HQ for 24 s every minute, with the kill chain */
function cyber(emit) {
    const Y = window.CYBER3, CITIES = Y.CITIES, HQ = Y.HQ, STEP = Y.STEP, sph = Y.sph, TYPE_RGB = Y.TYPE_RGB;
    const NAMES = ["RECON", "WEAPONIZE", "DELIVER", "EXPLOIT", "INSTALL", "COMMAND", "ACTIONS"];
    const TYPES = [
        { n: "DDOS", col: "#ffb13b", w: 3, t: ["SYN FLOOD", "UDP AMPLIFICATION", "HTTP FLOOD"] }, { n: "MALWARE", col: "#ff4040", w: 2, t: ["RANSOMWARE DROPPER", "TROJAN BEACON", "WORM PROPAGATION"] },
        { n: "PHISHING", col: "#c792ff", w: 2, t: ["CREDENTIAL HARVEST", "SPEAR PHISH", "FAKE LOGIN PAGE"] }, { n: "INTRUSION", col: "#4fe3ff", w: 2, t: ["SQL INJECTION", "SSH BRUTE FORCE", "RDP PROBE"] },
        { n: "SCAN", col: "#46f08c", w: 3, t: ["PORT SWEEP", "VULN SCAN", "BANNER GRAB"] },
    ];
    const d = { arcs: [], impacts: [], phase: 0, types: TYPES };
    let lastSpawn = 0, lastBreach = 0, lastAlert = 5, prev = 0;
    const spawn = (now, breach) => {
        let type = 0, tot = 0; for (const t of TYPES) tot += t.w;
        let r = Math.random() * tot; for (let i = 0; i < TYPES.length; i++) { r -= TYPES[i].w; if (r <= 0) { type = i; break; } }
        let a = pick(CITIES), b = pick(CITIES);
        if (breach) { a = CITIES[1 + Math.floor(Math.random() * 3)]; b = HQ; type = Math.random() < 0.6 ? 1 : 3; }
        if (a === b) return;
        d.arcs.push({ a, b, type, t0: now, dur: rnd(1.2, 2.4), breach });
        if (!breach && now > lastAlert && type !== 4 && b === HQ) { lastAlert = now + 6; emit(TYPES[type].n + " " + pick(TYPES[type].t) + "  " + a[0] + " > " + b[0], 1); }
    };
    return {
        period: 0.05, data: d,
        step(dt, now) {
            const ph = d.phase = now % 60;
            if (now - lastSpawn > 0.22) { lastSpawn = now; spawn(now, false); }
            if (ph > 8 && ph < 32 && now - lastBreach > 0.45) { lastBreach = now; spawn(now, true); }
            for (let i = d.arcs.length - 1; i >= 0; i--) {
                const a = d.arcs[i]; if ((now - a.t0) / a.dur < 1) continue;
                d.impacts.push({ t: now, big: a.breach, p: sph(a.b[1], a.b[2]), rgb: TYPE_RGB[a.type] });
                d.arcs.splice(i, 1);
            }
            for (let i = d.impacts.length - 1; i >= 0; i--) if (now - d.impacts[i].t > (d.impacts[i].big ? 1.4 : 0.9)) d.impacts.splice(i, 1);
            for (let i = 0; i < STEP.length; i++) if (prev < STEP[i] && ph >= STEP[i] && ph < 32) emit("KILL CHAIN  STAGE " + (i + 1) + "  " + NAMES[i], i >= 4 ? 2 : 1);
            if (prev < 8 && ph >= 8) emit("BREACH DETECTED  PATIENT ZERO WKS-118", 2);
            if (prev < 32 && ph >= 32) emit("BREACH CONTAINED  HOSTS ISOLATED", 0);
            prev = ph;
        },
        status: () => d.phase > 8 && d.phase < 32 ? "BREACH" : "MONITORING",
    };
}

/* ---- mission : the launch of the mission control room, replayed at x6 (88 s a loop) */
function mission(emit) {
    const d = { t: -30 }, T0 = -30, T1 = 500;
    const EV = [[-10, "IGNITION SEQUENCE START", 0], [0, "LIFTOFF", 1], [72, "MAX Q", 1], [150, "ENGINE 7 CHAMBER PRESSURE HIGH", 2], [162, "MAIN ENGINE CUTOFF", 0], [165, "STAGE SEPARATION", 1], [210, "FAIRING SEPARATION", 0], [215, "GUIDANCE DRIFT 0.4 DEG", 1], [480, "SECOND ENGINE CUTOFF", 0], [495, "PAYLOAD DEPLOY", 0]];
    let t0 = null, prev = T0;
    return {
        period: 0.1, data: d,
        step(dt, now) {
            if (t0 === null) t0 = now;
            const t = d.t = T0 + ((now - t0) * 6) % (T1 - T0 + 30);
            if (t < prev) { prev = T0 - 1; emit("VEGA-7 COUNTDOWN RESTARTED", 0); }
            for (const e of EV) if (prev < e[0] && t >= e[0]) emit("VEGA-7  " + e[1], e[2]);
            prev = t;
        },
        status: () => "T" + (d.t < 0 ? "-" : "+") + String(Math.floor(Math.abs(d.t))).padStart(3, "0"),
    };
}
window.WallSims = { air, grid, cyber, mission };
})();
