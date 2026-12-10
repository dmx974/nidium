/*
 * Air traffic control : a radar over a busy airport. 200 aircraft (overflights, arrivals on the approach paths,
 * departures) simulated at 10x, a sweep that lights the blips as it passes, conflict detection with alerts that
 * a controller resolves, a strip board you can reorder by dragging, the weather, a close view of the terminal area.
 */
(function() {
"use strict";
const { C, rad, pad, clamp, hash, panel, text, loader, ring, frame, drawBg, makeStreams } = window.HUD;
const sfx = (n, d) => { if (window.sfx) window.sfx(n, d); };
const K = 10;                       // simulation speed
const RANGE = 120, SEP_KM = 4.5, SEP_ALT = 305;
const AIRLINES = ["NDM", "AFR", "DLH", "BAW", "UAL", "KLM", "IBE", "SWR", "EZY", "RYR", "QTR", "UAE"];
const TYPES = ["A320", "B738", "A359", "B77W", "E190", "A21N", "B789", "CRJ9"];
const RW = [{ n: "27L", y: 0.9 }, { n: "27R", y: -0.9 }];
const IAF = [[95, 50], [95, -50], [80, 2]];
const rnd = (a, b) => a + Math.random() * (b - a);
const norm = (a) => ((a % 360) + 360) % 360;
const angDiff = (a, b) => { let d = norm(b - a); return d > 180 ? d - 360 : d; };

/* ---- the aircraft */
let acs = [], nextId = 1, board = [], conflicts = new Map(), history = [], movements = 0;
function callsign() { return AIRLINES[Math.floor(Math.random() * AIRLINES.length)] + Math.floor(rnd(100, 999)); }
function base(kind) {
    return { id: nextId++, call: callsign(), type: TYPES[Math.floor(Math.random() * TYPES.length)], kind, x: 0, y: 0, hdg: 0, spd: 0, alt: 0, tAlt: 0, vr: 0,
             seen: 0, sx: 0, sy: 0, trail: [], wait: 0, rw: RW[Math.floor(Math.random() * 2)] };
}
function spawnOver(a, inside) {
    const ang = rnd(0, 6.2832), r = inside ? Math.sqrt(Math.random()) * 125 : 132;
    a.x = Math.sin(ang) * r; a.y = Math.cos(ang) * r;
    const tx = rnd(-70, 70), ty = rnd(-70, 70);
    a.hdg = norm(Math.atan2(tx - a.x, ty - a.y) / rad);
    a.spd = rnd(0.215, 0.26); a.alt = a.tAlt = 9400 + Math.floor(rnd(0, 10)) * 610; a.vr = 0;
}
function pathFor(a) {
    const f = IAF[Math.floor(Math.random() * IAF.length)], y0 = a.rw.y;
    a.path = [[f[0], f[1]], [48, y0 + (f[1] > 0 ? 3 : f[1] < 0 ? -3 : 0)], [22, y0], [3, y0], [-3, y0]];
}
function spawnArr(a, frac) {
    pathFor(a);
    a.pi = 1; a.alt0 = rnd(2800, 4400);
    a.x = a.path[0][0]; a.y = a.path[0][1];
    if (frac) { const q = a.path; const i = Math.floor(frac * 3.99), t = frac * 3.99 - i; a.x = q[i][0] + (q[i + 1][0] - q[i][0]) * t; a.y = q[i][1] + (q[i + 1][1] - q[i][1]) * t; a.pi = i + 1; }
    a.hdg = norm(Math.atan2(a.path[a.pi][0] - a.x, a.path[a.pi][1] - a.y) / rad);
    a.spd = 0.21; a.vr = 0; a.wait = 0;
}
function spawnDep(a, dist) {
    a.x = -3 - dist; a.y = a.rw.y; a.hdg = 270; a.exit = rnd(0, 360); a.spd = 0.07; a.alt = 0; a.wait = 0; a.turned = false;
    if (dist) { a.spd = 0.12; a.alt = Math.min(9000, dist * 70); }
}
function populate() {
    acs = [];
    for (let i = 0; i < 150; i++) { const a = base(0); spawnOver(a, true); acs.push(a); }
    for (let i = 0; i < 30; i++) { const a = base(1); spawnArr(a, Math.random() * 0.95); acs.push(a); board.push(a); }
    for (let i = 0; i < 20; i++) { const a = base(2); spawnDep(a, i < 8 ? rnd(0, 90) : -1e9); if (i >= 8) { a.wait = rnd(0, 40); a.x = 999; a.parked = true; } acs.push(a); board.push(a); }
    /* the scripted conflict */
    const p = base(0), q = base(0); p.call = "NDM101"; q.call = "NDM102";
    for (const [a, x, h] of [[p, -34, 90], [q, 34, 270]]) { a.x = x; a.y = 20 + (a === q ? 0.6 : 0); a.hdg = h; a.spd = 0.24; a.alt = a.tAlt = 350 * 30.48; acs.push(a); }
    acs.splice(0, 2);
}
function step(dt) {
    const s = dt * K;
    for (const a of acs) {
        if (a.parked) { a.wait -= s; if (a.wait < 0) { a.parked = false; spawnDep(a, 0); } continue; }
        if (a.kind === 1 && a.landed) { a.wait -= s; if (a.wait < 0) { a.landed = false; spawnArr(a, 0); movements++; } continue; }
        a.vx = Math.sin(a.hdg * rad) * a.spd; a.vy = Math.cos(a.hdg * rad) * a.spd;
        a.x += a.vx * s; a.y += a.vy * s;
        if (a.kind === 0) {
            if (Math.abs(a.alt - a.tAlt) > 5) { a.alt += clamp(a.tAlt - a.alt, -1, 1) * Math.min(15, Math.abs(a.tAlt - a.alt)) * s; } else a.vr = 0;
            a.vr = a.alt === a.tAlt ? 0 : clamp(a.tAlt - a.alt, -1, 1) * 15;
            if (a.x * a.x + a.y * a.y > 135 * 135) { spawnOver(a, false); a.trail.length = 0; }
        } else if (a.kind === 1) {
            const w = a.path[a.pi], dx = w[0] - a.x, dy = w[1] - a.y, d = Math.hypot(dx, dy);
            const want = norm(Math.atan2(dx, dy) / rad);
            a.hdg = norm(a.hdg + clamp(angDiff(a.hdg, want), -5 * s, 5 * s));
            if (d < 1.5) { a.pi++; if (a.pi >= a.path.length) { a.landed = true; a.wait = rnd(4, 40); a.x = 999; a.trail.length = 0; continue; } }
            let rem = Math.hypot(a.path[a.pi][0] - a.x, a.path[a.pi][1] - a.y);
            for (let i = a.pi; i < a.path.length - 1; i++) rem += Math.hypot(a.path[i + 1][0] - a.path[i][0], a.path[i + 1][1] - a.path[i][1]);
            const ta = Math.min(a.alt0, Math.max(0, (rem - 3) * 55)); a.vr = (ta - a.alt) / Math.max(s, 0.01) > 0 ? 0 : -4; a.alt = ta;
            a.spd = 0.07 + 0.14 * clamp(rem / 60, 0, 1);
        } else {
            const dist = -3 - a.x;
            if (dist < 3) { a.spd = Math.min(0.12, a.spd + 0.004 * s); a.alt = 0; }
            else { a.alt = Math.min(11000, a.alt + 12 * s); a.vr = 12; a.spd = Math.min(0.235, a.spd + 0.0012 * s); }
            if (dist > 8 && !a.turned) { a.hdg = norm(a.hdg + clamp(angDiff(a.hdg, a.exit), -3 * s, 3 * s)); }
            if (a.x * a.x + a.y * a.y > 135 * 135) { a.parked = true; a.wait = rnd(3, 30); a.x = 999; a.trail.length = 0; movements++; }
        }
    }
}

/* ---- conflict detection */
function detect(now) {
    const found = new Map();
    for (let i = 0; i < acs.length; i++) {
        const a = acs[i]; if (a.parked || a.landed || a.alt < 150 || a.kind) continue;
        for (let j = i + 1; j < acs.length; j++) {
            const b = acs[j]; if (b.parked || b.landed || b.alt < 150 || (b.kind && a.kind)) continue;
            const dx = b.x - a.x, dy = b.y - a.y;
            if (Math.abs(dx) > 70 || Math.abs(dy) > 70 || Math.abs(a.alt - b.alt) > 900) continue;
            const vx = b.vx - a.vx, vy = b.vy - a.vy, vv = vx * vx + vy * vy;
            let tc = vv > 1e-9 ? -(dx * vx + dy * vy) / vv : 0; tc = clamp(tc, 0, 60);
            const dmin = Math.hypot(dx + vx * tc, dy + vy * tc);
            const dalt = Math.abs((a.alt + a.vr * tc) - (b.alt + b.vr * tc));
            if (dmin < SEP_KM && dalt < SEP_ALT) found.set(a.id + "-" + b.id, { a, b, tc, dmin });
        }
    }
    for (const [k, c] of found) { const o = conflicts.get(k); c.since = o ? o.since : now; conflicts.set(k, c); if (!o) { sfx("conflict", { a: c.a.call, b: c.b.call, tc: c.tc }); c.fresh = now; if (P.radar.s) flyMsg(radarPt((c.a.x + c.b.x) / 2, (c.a.y + c.b.y) / 2), alertPt(), "CONFLICT " + c.a.call + " / " + c.b.call, C.red); } }
    for (const k of [...conflicts.keys()]) if (!found.has(k)) conflicts.delete(k);
    /* the controller gives the higher one a new level after a moment */
    for (const c of conflicts.values()) if (now - c.since > 6) {
        const up = c.a.alt >= c.b.alt ? c.a : c.b;
        sfx("clear", { call: up.call }); if (P.radar.s) flyMsg(alertPt(), radarPt(up.x, up.y), "CLIMB " + up.call, C.green);
        up.tAlt = up.alt > 14500 ? up.alt - 610 : up.alt + 610; history.unshift({ t: now, s: c.a.call + " / " + c.b.call + "  " + up.call + " CLIMB FL" + pad((up.tAlt) / 30.48 / 1, 3).slice(0, 3) }); history.length = Math.min(history.length, 6);
        conflicts.delete(c.a.id + "-" + c.b.id);
    }
}

/* ---- the panels */
let P = {}, state = { sel: null, drag: null, fps: 0, sweep: 0, prevSweep: 0, wind: [250, 12], streams: null, bars: Array.from({ length: 60 }, (_, i) => 0.25 + 0.3 * hash(i + 5)) };
const fl = (a) => pad(a.alt * 3.2808 / 100, 3);
const kt = (a) => Math.round(a.spd * 1000 * 1.944);
function build() {
    const W = window.innerWidth, H = window.innerHeight, m = 16, gap = 10, top = 62, bottom = H - m, lw = 330, rw = 420;
    P.bg = panel(document.canvas, 0, 0, W, H);
    state.streams = makeStreams(W, H, 60);
    const root = document.canvas;
    P.top = panel(root, m, 10, W - 2 * m, 44);
    P.wx = panel(root, m, top, lw, 250, "WEATHER", "KNDM METAR");
    P.term = panel(root, m, top + 260, lw, 290, "TERMINAL AREA", "RWY 27L / 27R");
    P.alerts = panel(root, m, top + 560, lw, bottom - top - 560, "CONFLICT ALERTS", "5 NM / 1000 FT");
    const cx = m + lw + gap, cw = W - m - rw - gap - cx;
    const rh = Math.floor((bottom - top) * 0.6);
    P.radar = panel(root, cx, top, cw, rh, "RADAR  120 KM", "SSR MODE S");
    const ay = top + rh + gap, ah = bottom - ay;
    P.air3 = panel(root, cx, ay, cw, ah, "AIRSPACE  3D", "ALT x6");
    P.v3 = new CRGL.Scene(root, cx + 4, ay + 30, cw - 8, ah - 34, { shadow: 2048, bloom: 0.8, threshold: 0.6, samples: 4 });
    P.g3 = panel(root, cx + 4, ay + 30, cw - 8, ah - 34);
    P.strips = panel(root, W - m - rw, top, rw, 480, "FLIGHT STRIPS", "DRAG TO REORDER");
    P.stats = panel(root, W - m - rw, top + 490, rw, bottom - top - 490, "TRAFFIC", "LIVE");
    P.fx = panel(root, 0, 0, W, H);
    P.fx.canvas.pointerEvents = false;
}

/* ---- the 3D airspace : a terrain, a stick from the ground to each aircraft at its altitude, the sweep on the ground */
const TH = (x, y) => { const d = Math.hypot(x, y), k = Math.max(0, (d - 22) / 100); return 1100 * k * k * (0.55 + 0.45 * Math.sin(x * 0.09 + 1.3) * Math.cos(y * 0.07 - 0.4) + 0.25 * Math.sin(x * 0.23 + y * 0.19)); };
const VS = 0.000028, HS = 1 / 125;
const W3 = (x, y, alt) => [x * HS, alt * VS, -y * HS];
const TVS = 0.00012, G3W = (x, y) => [x * HS, TH(x, y) * TVS, -y * HS];
let T3 = null, tmesh = null, lmesh = null, camA = 0.5;
const b3 = { L: null, P: null, T: null, sticks: null, heads: null };
function buildTerrain() {
    const N = 40, S = 124, T = new CRGL.Batch(N * N * 6), L = new CRGL.Batch(N * N * 4);
    const col = (h, a) => { const t = Math.min(1, h / 900); return [0.04 + 0.22 * t, 0.2 + 0.38 * t, 0.3 + 0.12 * t, a]; };
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const x0 = -S + 2 * S * i / N, x1 = -S + 2 * S * (i + 1) / N, y0 = -S + 2 * S * j / N, y1 = -S + 2 * S * (j + 1) / N;
        const h00 = TH(x0, y0), h10 = TH(x1, y0), h11 = TH(x1, y1), h01 = TH(x0, y1), sh = 0.8 + 0.4 * ((h10 - h00) - (h01 - h00)) / 200;
        const p = (x, y, h) => [x * HS, h * TVS, -y * HS];
        const c = (h) => { const q = col(h, 1); return [q[0] * 0.9, q[1] * 0.9, q[2] * 0.9, 1]; };
        T.tri(p(x0, y0, h00), p(x1, y0, h10), p(x1, y1, h11), c(h00), c(h10), c(h11));
        T.tri(p(x0, y0, h00), p(x1, y1, h11), p(x0, y1, h01), c(h00), c(h11), c(h01));
        const lc = [0.1, 0.5, 0.65, 0.3];
        L.line(p(x0, y0, h00), p(x1, y0, h10), lc); L.line(p(x0, y0, h00), p(x0, y1, h01), lc);
    }
    return [T, L];
}
function drawAir3(now, dt) {
    const v = P.v3, ctx = P.g3.ctx;
    if (!T3) { const [T, L] = buildTerrain(); T3 = true; v.begin(0, 0, 0, 1); tmesh = v.upload(T); lmesh = v.upload(L); b3.L = new CRGL.Batch(2400); b3.P = new CRGL.Batch(1200); b3.T = new CRGL.Batch(600); b3.sticks = new CRGL.Instances(256); b3.heads = new CRGL.Instances(256); }
    camA += dt * 0.07;
    const D = 2.3, eye = [Math.sin(camA) * D, 0.8, Math.cos(camA) * D];
    const vp = CRGL.mat.mul(CRGL.mat.perspective(0.62, v.w / v.h, 0.2, 14), CRGL.mat.lookAt(eye, [0, 0.12, 0], [0, 1, 0]));
    v.begin(0.01, 0.03, 0.045, 1); v.setVP(vp, eye);
    v.setLight([0.55, 0.62, 0.45], [0, 0.05, 0], 1.6);
    const L = b3.L, Pn = b3.P, T = b3.T; L.clear(); Pn.clear(); T.clear();
    /* range rings and the sweep, on the ground */
    for (let k = 1; k <= 4; k++) { let prev = null; for (let q = 0; q <= 48; q++) { const a = q / 48 * 6.2832, p = G3W(Math.sin(a) * 30 * k, Math.cos(a) * 30 * k).map((q, i) => i === 1 ? q + 0.002 : q); if (prev) L.line(prev, p, [0.3, 0.9, 1, 0.3]); prev = p; } }
    for (let i = 0; i < 12; i++) { const a0 = state.sweep - i * 0.06, a1 = a0 - 0.06, g = [0.2, 1, 0.6, 0.28 * (1 - i / 12)], q = (a, r) => { const g = G3W(Math.sin(a) * r, Math.cos(a) * r); return [g[0], g[1] + 0.003, g[2]]; }; T.tri(q(0, 0), q(a0, 124), q(a1, 124), g, g, g); }
    /* the runways */
    for (const rw of RW) L.line(W3(-3, rw.y, 80), W3(4, rw.y, 80), [1, 1, 1, 0.9]);
    /* the aircraft */
    const hot = new Set(); for (const c of conflicts.values()) { hot.add(c.a.id); hot.add(c.b.id); }
    const SI = b3.sticks, HI = b3.heads; SI.clear(); HI.clear();
    for (const a of acs) {
        if (a.parked || a.landed) continue;
        const foot = G3W(a.x, a.y), top = [foot[0], foot[1] + a.alt * VS + 0.004, foot[2]], c = hot.has(a.id) ? [1, 0.25, 0.25, 1] : a.id === state.sel ? [1, 1, 1, 1] : a.kind === 0 ? [0.31, 0.89, 1, 0.8] : a.kind === 1 ? [0.27, 0.94, 0.55, 0.9] : [1, 0.69, 0.23, 0.9];
        SI.add(foot[0], foot[1], foot[2], 0.0022, top[1] - foot[1], 0.0022, c[0], c[1], c[2], 1, 0.5);
        HI.add(top[0], top[1], top[2], hot.has(a.id) ? 0.016 : 0.009, hot.has(a.id) ? 0.016 : 0.009, hot.has(a.id) ? 0.016 : 0.009, c[0], c[1], c[2], 1, 1.2);
    }
    /* the conflicts : a link between the two aircraft, a warning cone from the ground to their closest point, a ring on the terrain */
    let nc = 0;
    for (const c of conflicts.values()) {
        if (++nc > 8 || c.a.parked || c.a.landed || c.b.parked || c.b.landed) continue;
        const fa = G3W(c.a.x, c.a.y), fb = G3W(c.b.x, c.b.y), ta = [fa[0], fa[1] + c.a.alt * VS + 0.004, fa[2]], tb = [fb[0], fb[1] + c.b.alt * VS + 0.004, fb[2]];
        const mid = [(ta[0] + tb[0]) / 2, (ta[1] + tb[1]) / 2, (ta[2] + tb[2]) / 2], gy = (fa[1] + fb[1]) / 2, pl = 0.5 + 0.5 * Math.sin(now * 8 + c.a.id), rad = 0.09 + 0.02 * pl;
        L.line(ta, tb, [1, 0.25, 0.25, 0.5 + 0.5 * pl]);
        const base = (q) => [mid[0] + Math.cos(q) * rad, mid[1], mid[2] + Math.sin(q) * rad], apex = [mid[0], gy, mid[2]], fill = [1, 0.2, 0.2, 0.18 + 0.2 * pl];
        for (let q = 0; q < 16; q++) { const q0 = q / 16 * 6.2832, q1 = (q + 1) / 16 * 6.2832; T.tri(apex, base(q0), base(q1), [1, 0.2, 0.2, 0], fill, fill); L.line(base(q0), base(q1), [1, 0.3, 0.25, 0.8]); if (q % 2 == 0) L.line(apex, base(q0), [1, 0.25, 0.2, 0.1], [1, 0.3, 0.25, 0.9]); }
        for (let q = 0; q < 24; q++) { const q0 = q / 24 * 6.2832, q1 = (q + 1) / 24 * 6.2832, rr = 0.03 + 0.03 * ((now * 1.2 + c.a.id * 0.3) % 1); L.line([mid[0] + Math.cos(q0) * rr, gy + 0.003, mid[2] + Math.sin(q0) * rr], [mid[0] + Math.cos(q1) * rr, gy + 0.003, mid[2] + Math.sin(q1) * rr], [1, 0.25, 0.2, 0.7]); }
    }
    v.shadow([["box", SI], ["sphere", HI]]);
    v.lit(tmesh);
    v.instances("box", SI); v.instances("sphere", HI);
    v.drawStatic(lmesh, "lines", true);
    v.draw(T, "tris", true); v.draw(L, "lines", true); v.draw(Pn, "points", true);
    v.end();
    ctx.clearRect(0, 0, P.g3.w, P.g3.h);
    let nl = 0; for (const a of acs) { if (!hot.has(a.id) && a.id !== state.sel) continue; if (a.id !== state.sel && ++nl > 5) break; if (a.parked || a.landed) continue; const sp = CRGL.project(vp, (() => { const g = G3W(a.x, a.y); return [g[0], g[1] + a.alt * VS + 0.004, g[2]]; })(), v.w, v.h); if (sp[2] > 0) text(ctx, a.call + "  FL" + Math.round(a.alt / 30.48 / 10), sp[0] + 8, sp[1] - 8, 10, hot.has(a.id) ? C.red : C.cyan); }
    text(ctx, "SWEEP  " + pad(Math.round(state.sweep / rad) % 360, 3), 14, P.g3.h - 17, 10, C.dim);
    text(ctx, "VERTICAL SCALE x6   RINGS 30 KM", P.g3.w - 14, P.g3.h - 17, 10, C.dim, "right");
}

/* ---- messages flying across the room : a conflict goes from the radar to the alert panel, the clearance back */
const fly = [];
function flyMsg(from, to, label, col, dur) { fly.push({ from, to, label, col, t0: Date.now() / 1000, dur: dur || 0.9 }); }
const radarPt = (x, y) => [P.radar.x + P.radar.cx + x * P.radar.s, P.radar.y + P.radar.cy - y * P.radar.s];
const alertPt = () => [P.alerts.x + P.alerts.w / 2, P.alerts.y + 70];
function drawFx(p, now) {
    const ctx = p.ctx;
    if (!fly.length && !p.dirty) return;
    ctx.clearRect(0, 0, p.w, p.h); p.dirty = fly.length > 0;
    for (let i = fly.length - 1; i >= 0; i--) {
        const f = fly[i], k = (now - f.t0) / f.dur;
        if (k > 1.5) { fly.splice(i, 1); continue; }
        const mx = (f.from[0] + f.to[0]) / 2, my = Math.min(f.from[1], f.to[1]) - 110;
        const at = (u) => { const a = 1 - u; return [a * a * f.from[0] + 2 * a * u * mx + u * u * f.to[0], a * a * f.from[1] + 2 * a * u * my + u * u * f.to[1]]; };
        if (k <= 1) {
            const e = k * k * (3 - 2 * k);
            for (let q = 0; q < 18; q++) { const u = clamp(e - q * 0.012, 0, 1), pt = at(u); ctx.fillStyle = f.col; ctx.globalAlpha = (1 - q / 18) * 0.8; ctx.fillRect(pt[0] - 2.5, pt[1] - 2.5, 5 - q * 0.18, 5 - q * 0.18); }
            ctx.globalAlpha = 1;
            const h = at(e); ctx.strokeStyle = f.col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(h[0], h[1], 9, 0, 6.2832); ctx.stroke();
            text(ctx, f.label, h[0] + 14, h[1] - 12, 11, f.col);
        } else {
            const pt = at(1), a = k - 1;
            ctx.strokeStyle = f.col; ctx.globalAlpha = 1 - a / 0.5; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(pt[0], pt[1], 8 + a * 80, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
        }
    }
}

function drawTop(p) {
    const ctx = p.ctx, now = Date.now();
    frame(p);
    loader(ctx, 26, 22, 11, now / 1000);
    text(ctx, "SKYWATCH // AIR TRAFFIC CONTROL", 48, 22, 20, C.hi);
    const d = new Date();
    text(ctx, "KNDM  " + pad(d.getUTCHours(), 2) + ":" + pad(d.getUTCMinutes(), 2) + ":" + pad(d.getUTCSeconds(), 2) + "Z", p.w / 2, 22, 16, C.cyan, "center");
    let air = 0; for (const a of acs) if (!a.parked && !a.landed) air++;
    text(ctx, "AIRBORNE " + air, 420, 22, 13, C.text);
    const nc = conflicts.size;
    text(ctx, "ALERTS " + nc, 580, 22, 13, nc ? C.red : C.green);
    for (let k = 0; k < 8; k++) { const h = 4 + 14 * Math.abs(Math.sin(now / 300 + k * 0.9)); ctx.fillStyle = k < 6 ? C.cyan : C.amber; ctx.fillRect(p.w - 230 + k * 7, 30 - h, 4, h); }
    text(ctx, state.fps + " FPS   SIM x" + K, p.w - 16, 22, 13, C.dim, "right");
}

const CELLS = [[-35, 40, 22, 0.004, 0.001], [55, -30, 28, -0.003, 0.002], [10, -75, 18, 0.002, 0.003], [-80, -20, 25, 0.003, -0.001]];
function drawRadar(p, now) {
    const ctx = p.ctx, w = p.w, h = p.h, R = Math.min(w / 2 - 40, (h - 70) / 2), cx = w / 2, cy = h / 2 + 12, s = R / RANGE;
    frame(p);
    p.R = R; p.cx = cx; p.cy = cy; p.s = s;
    ctx.fillStyle = "rgba(2,16,10,0.55)"; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
    /* weather cells drift */
    for (const c of CELLS) {
        const x = c[0] + c[3] * now / 8 % 60 - 0, y = c[1] + Math.sin(now / 40 + c[2]) * 6, r = c[2] * s;
        const px = cx + x * s, py = cy - y * s;
        if (Math.hypot(x, y) > RANGE) continue;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, "rgba(255,90,60,0.32)"); g.addColorStop(0.45, "rgba(255,190,50,0.22)"); g.addColorStop(1, "rgba(70,220,120,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
    }
    /* rings and bearings */
    ctx.strokeStyle = "rgba(79,227,255,0.2)"; ctx.lineWidth = 1;
    for (let k = 1; k <= 4; k++) { ctx.beginPath(); ctx.arc(cx, cy, R * k / 4, 0, 6.2832); ctx.stroke(); text(ctx, String(k * 30), cx + 4, cy - R * k / 4 + 8, 9, C.dim); }
    ctx.beginPath();
    for (let a = 0; a < 360; a += 5) { const r0 = R, r1 = R + (a % 30 ? 5 : 11), sn = Math.sin(a * rad), cs = -Math.cos(a * rad); ctx.moveTo(cx + sn * r0, cy + cs * r0); ctx.lineTo(cx + sn * r1, cy + cs * r1); }
    ctx.stroke();
    for (let a = 0; a < 360; a += 30) text(ctx, pad(a === 0 ? 360 : a, 3), cx + Math.sin(a * rad) * (R + 24), cy - Math.cos(a * rad) * (R + 24), 10, C.cyan, "center");
    ctx.strokeStyle = "rgba(79,227,255,0.12)"; ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    /* approach paths and the runways */
    ctx.strokeStyle = "rgba(255,177,59,0.5)"; ctx.setLineDash && ctx.setLineDash([6, 5]);
    for (const f of IAF) for (const r of RW) { if (f[1] * r.y < 0 && Math.abs(f[1]) > 5) continue; ctx.beginPath(); ctx.moveTo(cx + f[0] * s, cy - f[1] * s); ctx.lineTo(cx + 48 * s, cy - (r.y + (f[1] > 0 ? 3 : f[1] < 0 ? -3 : 0)) * s); ctx.lineTo(cx + 3 * s, cy - r.y * s); ctx.stroke(); }
    ctx.setLineDash && ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(79,227,255,0.35)";
    for (const r of RW) { ctx.beginPath(); ctx.moveTo(cx + 48 * s, cy - r.y * s); ctx.lineTo(cx - 3 * s, cy - r.y * s); ctx.stroke(); for (let k = 1; k <= 5; k++) { const x = cx + (3 + k * 9.26) * s; ctx.fillStyle = C.cyan; ctx.fillRect(x - 1, cy - r.y * s - 3, 2, 6); } }
    ctx.fillStyle = C.hi; for (const r of RW) ctx.fillRect(cx - 3 * s, cy - r.y * s - 1.5, 6 * s, 3);
    text(ctx, "KNDM", cx + 8, cy + 20, 10, C.hi);
    /* the sweep : a wedge that fades behind the beam */
    const th = state.sweep;
    for (let k = 0; k < 28; k++) {
        const a1 = th - k * 0.025, a0 = a1 - 0.03;
        ctx.fillStyle = "rgba(70,240,140," + (0.16 * (1 - k / 28)) + ")";
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0 - Math.PI / 2, a1 - Math.PI / 2); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = "rgba(160,255,200,0.8)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(th) * R, cy - Math.cos(th) * R); ctx.stroke();
    /* aircraft : the blip is where the beam saw it last */
    const inConf = new Set(); for (const c of conflicts.values()) { inConf.add(c.a.id); inConf.add(c.b.id); }
    for (const a of acs) {
        if (a.parked || a.landed || !a.seen) continue;
        const px = cx + a.sx * s, py = cy - a.sy * s;
        if (a.sx * a.sx + a.sy * a.sy > RANGE * RANGE) continue;
        const age = now - a.seen, al = Math.max(0.22, Math.exp(-age / 1.8)), conf = inConf.has(a.id), sel = state.sel === a.id;
        const col = conf ? "255,64,64" : a.kind === 1 ? "255,177,59" : a.kind === 2 ? "79,227,255" : "120,255,170";
        ctx.fillStyle = "rgba(" + col + "," + al * 0.5 + ")";
        for (let k = 0; k < a.trail.length; k++) ctx.fillRect(cx + a.trail[k][0] * s - 1, cy - a.trail[k][1] * s - 1, 2, 2);
        ctx.fillStyle = "rgba(" + col + "," + al + ")"; ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
        if (al > 0.2 && (a.kind || conf || sel || al > 0.55)) {
            ctx.strokeStyle = "rgba(" + col + "," + al * 0.6 + ")"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px + 3, py - 3); ctx.lineTo(px + 10, py - 11); ctx.stroke();
            text(ctx, a.call, px + 12, py - 15, 9, "rgba(" + col + "," + al + ")");
            text(ctx, fl(a) + " " + kt(a), px + 12, py - 6, 9, "rgba(" + col + "," + al * 0.8 + ")");
        }
        if (sel) { ctx.strokeStyle = C.hi; ctx.lineWidth = 1.5; ctx.strokeRect(px - 9, py - 9, 18, 18); }
    }
    /* conflicts : a ring and the line between the two */
    for (const c of conflicts.values()) {
        const ax = cx + c.a.x * s, ay = cy - c.a.y * s, bx = cx + c.b.x * s, by = cy - c.b.y * s, ph = (now * 1.5) % 1;
        ctx.strokeStyle = "rgba(255,64,64," + (0.9 - 0.5 * ph) + ")"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        for (const [qx, qy] of [[ax, ay], [bx, by]]) { ctx.beginPath(); ctx.arc(qx, qy, 12 + ph * 12, 0, 6.2832); ctx.stroke(); }
        text(ctx, "CONFLICT " + Math.round(c.tc) + "S", (ax + bx) / 2, (ay + by) / 2 - 12, 10, C.red, "center");
    }
    text(ctx, "N", cx, cy - R - 42, 12, C.hi, "center");
    text(ctx, acs.length + " TRACKS", 20, p.h - 18, 11, C.dim);
}

function drawTerminal(p, now) {
    const ctx = p.ctx, s = 9.5, cx = p.w * 0.58, cy = p.h / 2 + 12;
    frame(p);
    ctx.strokeStyle = "rgba(79,227,255,0.14)"; ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.arc(cx, cy, k * 5 * s, 0, 6.2832); ctx.stroke(); }
    ctx.strokeStyle = "rgba(255,177,59,0.5)"; ctx.setLineDash && ctx.setLineDash([5, 4]);
    for (const r of RW) { ctx.beginPath(); ctx.moveTo(cx + 22 * s, cy - r.y * s * 3); ctx.lineTo(cx + 3 * s, cy - r.y * s * 3); ctx.stroke(); }
    ctx.setLineDash && ctx.setLineDash([]);
    ctx.fillStyle = C.hi; for (const r of RW) ctx.fillRect(cx - 3 * s, cy - r.y * s * 3 - 3, 6 * s, 6);
    for (const r of RW) text(ctx, r.n, cx - 3 * s - 24, cy - r.y * s * 3, 10, C.cyan);
    for (const a of acs) {
        if (a.parked || a.landed || Math.abs(a.x) > 24 || Math.abs(a.y) > 14) continue;
        const px = cx + a.x * s, py = cy - a.y * s * (Math.abs(a.y) < 3 ? 3 : 1) * 1;
        const col = a.kind === 1 ? C.amber : a.kind === 2 ? C.cyan : C.green;
        ctx.save(); ctx.translate(px, py); ctx.rotate(a.hdg * rad); ctx.fillStyle = col;
        ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 3); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.restore();
        text(ctx, a.call, px + 7, py - 6, 8, col);
    }
    text(ctx, "WIND " + pad(state.wind[0], 3) + "/" + Math.round(state.wind[1]) + " KT", 14, p.h - 16, 10, C.dim);
}

function drawWeather(p, now) {
    const ctx = p.ctx, wd = 250 + 20 * Math.sin(now / 20), ws = 12 + 6 * Math.sin(now / 7) + 2 * Math.sin(now * 2.3);
    state.wind = [Math.round(wd), ws];
    frame(p);
    const gust = ws + 6;
    text(ctx, "KNDM " + pad(new Date().getUTCDate(), 2) + pad(new Date().getUTCHours(), 2) + pad(new Date().getUTCMinutes(), 2) + "Z " + pad(wd, 3) + pad(ws, 2) + "G" + pad(gust, 2) + "KT", 14, 42, 11, C.text);
    text(ctx, "9999 FEW024 SCT040 14/08 Q1017 NOSIG", 14, 58, 11, C.dim);
    /* the compass with the wind and the runway */
    const cx = 80, cy = 142, r = 52;
    ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); for (let a = 0; a < 360; a += 10) { ctx.moveTo(cx + Math.sin(a * rad) * r, cy - Math.cos(a * rad) * r); ctx.lineTo(cx + Math.sin(a * rad) * (r - (a % 90 ? 4 : 8)), cy - Math.cos(a * rad) * (r - (a % 90 ? 4 : 8))); } ctx.stroke();
    ["N", "E", "S", "W"].forEach((l, i) => text(ctx, l, cx + Math.sin(i * 1.5708) * (r + 12), cy - Math.cos(i * 1.5708) * (r + 12), 10, C.cyan, "center"));
    ctx.strokeStyle = "rgba(255,255,255,0.5)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx + 38, cy); ctx.lineTo(cx - 38, cy); ctx.stroke();
    const a = wd * rad, len = 20 + ws * 1.2;
    ctx.strokeStyle = C.amber; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len); ctx.lineTo(cx, cy); ctx.stroke();
    ctx.fillStyle = C.amber; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, 6.2832); ctx.fill();
    for (let k = 0; k < 3; k++) { const ph = (now * 0.8 + k / 3) % 1; ctx.fillStyle = "rgba(255,177,59," + (1 - ph) * 0.6 + ")"; ctx.fillRect(cx + Math.sin(a) * len * (1 - ph) - 1.5, cy - Math.cos(a) * len * (1 - ph) - 1.5, 3, 3); }
    ring(ctx, 200, 112, 24, ws / 30, Math.round(ws) + "", "WIND KT", C.amber);
    ring(ctx, 270, 112, 24, 0.9, "9.0", "VIS KM", C.green);
    ring(ctx, 200, 200, 24, 0.55, "2400", "CEIL FT", C.cyan);
    ring(ctx, 270, 200, 24, 0.5 + 0.02 * Math.sin(now), "14", "TEMP C", C.hi);
}

function drawAlerts(p, now) {
    const ctx = p.ctx;
    frame(p, conflicts.size ? "rgba(255,64,64,0.6)" : undefined);
    let y = 46;
    for (const c of conflicts.values()) {
        const ph = 0.2 + 0.18 * Math.sin(now * 12);
        ctx.fillStyle = "rgba(255,64,64," + ph + ")"; ctx.fillRect(10, y - 14, p.w - 20, 40);
        ctx.strokeStyle = C.red; ctx.strokeRect(10.5, y - 13.5, p.w - 21, 39);
        text(ctx, "CONFLICT  " + c.a.call + " / " + c.b.call, 18, y - 2, 12, C.hi);
        text(ctx, "CPA " + c.dmin.toFixed(1) + " KM IN " + Math.round(c.tc) + " S   FL" + fl(c.a), 18, y + 14, 10, C.red);
        y += 46; if (y > p.h - 70) break;
    }
    for (const hh of history) { if (y > p.h - 16) break; text(ctx, hh.s, 14, y, 10, C.dim); y += 17; }
    if (!conflicts.size && !history.length) text(ctx, "NO CONFLICTS", p.w / 2, p.h / 2 + 10, 13, C.green, "center");
}

function stripState(a) { return a.parked ? "HOLDING" : a.landed ? "LANDED" : a.kind === 1 ? (a.pi >= 3 ? "FINAL" : "APPROACH") : (a.alt < 100 ? "TAKEOFF" : "CLIMB"); }
const SH = 44;
function drawStrips(p, now) {
    const ctx = p.ctx, conf = new Set(); for (const c of conflicts.values()) { conf.add(c.a.id); conf.add(c.b.id); }
    frame(p);
    const order = board.slice(), dg = state.drag;
    let dragged = null;
    if (dg) { dragged = order.splice(dg.idx, 1)[0]; const j = clamp(Math.floor((dg.y - 44) / SH + 0.5), 0, order.length); order.splice(j, 0, null); dg.target = j; }
    const draw = (a, y, lift) => {
        const c = conf.has(a.id) ? C.red : a.kind === 1 ? C.amber : C.cyan;
        ctx.fillStyle = lift ? "rgba(20,70,90,0.95)" : "rgba(79,227,255,0.07)"; ctx.fillRect(10, y, p.w - 20, SH - 6);
        ctx.fillStyle = c; ctx.fillRect(10, y, 4, SH - 6);
        ctx.strokeStyle = lift ? C.hi : C.dimLine; ctx.strokeRect(10.5, y + 0.5, p.w - 21, SH - 7);
        text(ctx, a.call, 24, y + 12, 14, state.sel === a.id ? C.hi : C.text); text(ctx, a.type, 24, y + 28, 10, C.dim);
        text(ctx, (a.kind === 1 ? "ARR " : "DEP ") + a.rw.n, 120, y + 12, 11, c); text(ctx, stripState(a), 120, y + 28, 10, C.dim);
        text(ctx, a.parked || a.landed ? "---" : "FL" + fl(a), 230, y + 12, 12, C.text); text(ctx, a.parked || a.landed ? "" : kt(a) + " KT", 230, y + 28, 10, C.dim);
        const open = !(a.parked || a.landed);
        text(ctx, open ? (a.kind === 1 ? "ETA " + pad(a.eta || 0, 2) + "S" : "") : "", p.w - 20, y + 12, 11, C.amber, "right");
        if (conf.has(a.id) && Math.floor(now * 4) % 2) text(ctx, "ALERT", p.w - 20, y + 28, 10, C.red, "right");
    };
    order.forEach((a, i) => { if (a) draw(a, 44 + i * SH, false); });
    if (dragged) draw(dragged, clamp(dg.y - 18, 40, p.h - SH), true);
}

function drawStats(p, now) {
    const ctx = p.ctx;
    frame(p);
    /* movements per minute : bars scrolling */
    const x0 = 14, y0 = 40, gw = p.w - 28, gh = 120;
    ctx.strokeStyle = C.dimLine; ctx.beginPath(); for (let k = 0; k <= 4; k++) { ctx.moveTo(x0, y0 + gh * k / 4 + 0.5); ctx.lineTo(x0 + gw, y0 + gh * k / 4 + 0.5); } ctx.stroke();
    const bw = gw / 60;
    for (let i = 0; i < 60; i++) { const v = state.bars[i]; ctx.fillStyle = i === 59 ? C.amber : "rgba(79,227,255," + (0.3 + 0.5 * i / 60) + ")"; ctx.fillRect(x0 + i * bw, y0 + gh - v * gh, bw - 1.5, v * gh); }
    text(ctx, "MOVEMENTS PER MINUTE", x0, y0 + gh + 14, 10, C.dim); text(ctx, String(movements) + " TOTAL", x0 + gw, y0 + gh + 14, 10, C.text, "right");
    let ar = 0, de = 0, ov = 0; for (const a of acs) { if (a.parked || a.landed) continue; a.kind === 1 ? ar++ : a.kind === 2 ? de++ : ov++; }
    ring(ctx, 70, p.h - 70, 30, ar / 30, String(ar), "ARRIVALS", C.amber);
    ring(ctx, 210, p.h - 70, 30, de / 20, String(de), "DEPARTURES", C.cyan);
    ring(ctx, 350, p.h - 70, 30, ov / 150, String(ov), "OVERFLIGHTS", C.green);
}

/* ---- the loop and the mouse */
window.addEventListener("ready", () => {
    const root = document.canvas;
    root.style.backgroundColor = "#03080c";
    populate(); build();
    for (let i = 0; i < 20; i++) step(0.05);
    const pos = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    const inP = (p, x, y) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h;
    root.addEventListener("mousedown", (e) => {
        const [x, y] = pos(e);
        if (inP(P.strips, x, y)) {
            const i = Math.floor((y - P.strips.y - 44) / SH);
            if (i >= 0 && i < board.length) { sfx("ui", { name: "grab" }); state.drag = { idx: i, y: y - P.strips.y }; state.sel = board[i].id; }
        } else if (inP(P.radar, x, y)) {
            let best = null, bd = 14;
            for (const a of acs) { if (!a.seen || a.parked || a.landed) continue; const d = Math.hypot(P.radar.x + P.radar.cx + a.sx * P.radar.s - x, P.radar.y + P.radar.cy - a.sy * P.radar.s - y); if (d < bd) { bd = d; best = a; } }
            state.sel = best ? best.id : null; sfx("ui", { name: "select" });
        }
    });
    root.addEventListener("mousemove", (e) => { if (state.drag) state.drag.y = pos(e)[1] - P.strips.y; });
    root.addEventListener("mouseup", () => {
        const dg = state.drag; if (!dg) return;
        const a = board.splice(dg.idx, 1)[0]; board.splice(clamp(dg.target, 0, board.length), 0, a); state.drag = null; sfx("ui", { name: "drop" });
    });
    window.ATC = { acs: () => acs, state, board: () => board, conflicts: () => conflicts, P };
    let last = Date.now(), frames = 0, fpsT = last, detT = 0, barT = 0, evBase = 0;
    const loop = () => {
        requestAnimationFrame(loop);
        const nowMs = Date.now(), dt = Math.min(0.05, (nowMs - last) / 1000), now = nowMs / 1000;
        last = nowMs; frames++;
        if (nowMs - fpsT >= 1000) { state.fps = frames; frames = 0; fpsT = nowMs; console.log("[atc] fps " + state.fps); }
        step(dt);
        /* the beam sees what it passes */
        state.prevSweep = state.sweep; state.sweep = (now * 1.5) % 6.2832;
        if (state.sweep < state.prevSweep) sfx("sweep", { period: 6.2832 / 1.5 });
        const th0 = state.prevSweep, th1 = state.sweep;
        for (const a of acs) {
            if (a.parked || a.landed) continue;
            const b = Math.atan2(a.x, a.y), bb = (b + 6.2832) % 6.2832;
            const d = (bb - th0 + 6.2832) % 6.2832, dth = (th1 - th0 + 6.2832) % 6.2832;
            if (d <= dth || !a.seen) { if (a.seen) { a.trail.push([a.sx, a.sy]); if (a.trail.length > 5) a.trail.shift(); } a.sx = a.x; a.sy = a.y; a.seen = now; sfx("blip", { bearing: Math.atan2(a.x, a.y), range: Math.hypot(a.x, a.y) / RANGE, kind: a.kind, id: a.id }); }
            if (a.kind === 1 && a.path) { let rem = Math.hypot(a.path[a.pi][0] - a.x, a.path[a.pi][1] - a.y); for (let i = a.pi; i < a.path.length - 1; i++) rem += Math.hypot(a.path[i + 1][0] - a.path[i][0], a.path[i + 1][1] - a.path[i][1]); a.eta = Math.round(rem / (a.spd * K)); }
        }
        if (nowMs - detT > 250) { detT = nowMs; detect(now); }
        if (nowMs - barT > 500) { barT = nowMs; state.bars.shift(); const mv = movements - evBase; evBase = movements; state.bars.push(clamp(0.2 + mv * 0.25 + 0.12 * Math.abs(Math.sin(now * 0.7)), 0, 1)); }
        drawBg(P.bg, state.streams); drawTop(P.top); drawWeather(P.wx, now); drawTerminal(P.term, now); drawAlerts(P.alerts, now);
        drawRadar(P.radar, now); frame(P.air3); drawAir3(now, dt); drawStrips(P.strips, now); drawStats(P.stats, now); drawFx(P.fx, now);
    };
    requestAnimationFrame(loop);
});
})();
