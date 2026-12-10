/*
 * Mission control: a rocket launch. One scripted flight (T-30 s to T+500 s) played by a single
 * requestAnimationFrame loop. The telemetry is a function of the mission time, so the timeline can be
 * scrubbed at any moment: drag the playhead, click the speed or the play button.
 */
(function() {
"use strict";

const C = {
    cyan: "#4fe3ff", hi: "#b9f6ff", line: "rgba(79,227,255,0.38)", dimLine: "rgba(79,227,255,0.12)",
    amber: "#ffb13b", red: "#ff4040", green: "#46f08c", text: "rgba(185,236,248,0.9)", dim: "rgba(150,210,225,0.5)", font: "Consolas"
};
const T0 = -30, T1 = 500;
const sfx = (n, d) => { if (window.sfx) window.sfx(n, d); };
const thrustAt = (t) => t < -3 ? 0 : t < 0 ? (t + 3) / 3 : t < 70 ? 1 : t < 82 ? 0.72 : t < 162 ? 1 : t < 168 ? 0 : t < 480 ? 0.55 : 0;
const rad = Math.PI / 180;
const pad = (n, l) => { let s = String(Math.floor(Math.abs(n))); while (s.length < l) s = "0" + s; return s; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/* ---- the flight */
const Flight = {
    vel: (t) => t <= 0 ? 0 : 7800 * Math.pow(clamp(t, 0, 480) / 480, 1.4),
    alt: (t) => t <= 0 ? 0 : 200 * Math.pow(clamp(t, 0, 480) / 480, 2.2),
    range: (t) => t <= 0 ? 0 : 5600 * Math.pow(clamp(t, 0, 480) / 480, 2.3),
    qraw(t) { const v = this.vel(t), a = this.alt(t); return 0.5 * 1.225 * Math.exp(-a / 8.5) * v * v / 1000; },
    q(t) { return this.qraw(t) * this.qScale; },
    fuel(t) {
        if (t <= 0) return 100;
        if (t <= 165) return 100 - 96 * t / 165;
        if (t < 168) return 100;
        return 100 - 95 * (clamp(t, 168, 480) - 168) / 312;
    },
    /* The point at a distance from the pad, on a great circle */
    pos(km) {
        const lat0 = 28.5 * rad, lon0 = -80.6 * rad, b = 48 * rad, d = km / 6371;
        const lat = Math.asin(Math.sin(lat0) * Math.cos(d) + Math.cos(lat0) * Math.sin(d) * Math.cos(b));
        const lon = lon0 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat0), Math.cos(d) - Math.sin(lat0) * Math.sin(lat));
        return [lat / rad, lon / rad];
    }
};
{ let m = 0; for (let t = 0; t < 480; t++) m = Math.max(m, Flight.qraw(t)); Flight.qScale = 34 / m; }

const EVENTS = [
    { t: -10, n: "IGNITION SEQUENCE START" }, { t: 0, n: "LIFTOFF" }, { t: 72, n: "MAX Q" }, { t: 162, n: "MAIN ENGINE CUTOFF" },
    { t: 165, n: "STAGE SEPARATION" }, { t: 168, n: "SECOND ENGINE START" }, { t: 210, n: "FAIRING SEPARATION" },
    { t: 480, n: "SECOND ENGINE CUTOFF" }, { t: 495, n: "PAYLOAD DEPLOY" }
];
const ALARMS = [
    { a: -22, b: -14, lvl: 1, n: "RANGE SAFETY LINK DEGRADED" }, { a: -9, b: -3, lvl: 1, n: "PAD DELUGE FLOW LOW" },
    { a: 70, b: 82, lvl: 0, n: "MAX Q THROTTLE BUCKET" }, { a: 95, b: 135, lvl: 1, n: "S1 FUEL BIAS +1.8 PCT" },
    { a: 150, b: 164, lvl: 2, n: "ENGINE 7 CHAMBER PRESSURE HIGH" }, { a: 215, b: 262, lvl: 2, n: "GUIDANCE DRIFT 0.4 DEG" },
    { a: 300, b: 360, lvl: 1, n: "S2 THRUST VECTOR LAG" }, { a: 440, b: 458, lvl: 1, n: "BATTERY B TEMPERATURE" }
];
const POLLS = ["FLIGHT", "GUIDANCE", "PROPULSION", "RANGE SAFETY", "RECOVERY", "WEATHER", "PAYLOAD", "COMMS", "PAD SAFETY", "LAUNCH DIR"];
/* GO at the time of the poll, except the range : NO-GO until -16 */
const pollAt = (i) => -28 + i * 2.0;
function pollState(i, t) {
    if (t < pollAt(i)) return 0;                     // waiting
    if (i === 3 && t < -16) return 2;                // no go
    if (i === 5 && t < -20) return 3;                // go with a caution
    return 1;
}
const phase = (t) => t < -10 ? "PRE-LAUNCH" : t < 0 ? "IGNITION" : t < 72 ? "ASCENT" : t < 162 ? "MAX Q PASSED" : t < 168 ? "STAGE SEPARATION" : t < 480 ? "SECOND STAGE BURN" : "ORBIT INSERTION";

/* ---- the canvases */
const state = { t: T0, playing: true, speed: 1, hold: 0, fps: 0 };
const PANELS = [];
function panel(root, x, y, w, h, title, tag) {
    const c = new Canvas(w, h);
    c.position = "relative"; c.left = x; c.top = y;
    root.add(c);
    const ctx = c.getContext("2d");
    ctx.fontFamily = C.font;
    const p = { x, y, w, h, ctx, title, tag, canvas: c, phase: Math.random() };
    PANELS.push(p);
    return p;
}
function text(ctx, s, x, y, size, color, align) {
    ctx.fontSize = size; ctx.fillStyle = color; ctx.textAlign = align || "left"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y);
}
/* A small animated loader : three arcs turning */
function loader(ctx, x, y, r, a) {
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 3; k++) { ctx.strokeStyle = k === 0 ? C.hi : k === 1 ? C.cyan : C.line; ctx.beginPath(); ctx.arc(x, y, r + k * 0.01, a * (k % 2 ? -3 : 3) + k * 2.09, a * (k % 2 ? -3 : 3) + k * 2.09 + 1.1); ctx.stroke(); }
}
/* A ring gauge : a track, the value and the ticks around */
function ring(ctx, cx, cy, rr, frac, val, label, col) {
    const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
    ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,227,255,0.12)"; ctx.beginPath(); ctx.arc(cx, cy, rr, a0, a0 + sweep); ctx.stroke();
    ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(cx, cy, rr, a0, a0 + sweep * clamp(frac, 0.003, 1)); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = C.line; ctx.beginPath();
    for (let k = 0; k <= 20; k++) { const a = a0 + sweep * k / 20, c = Math.cos(a), s = Math.sin(a); ctx.moveTo(cx + c * (rr + 6), cy + s * (rr + 6)); ctx.lineTo(cx + c * (rr + (k % 5 ? 8 : 11)), cy + s * (rr + (k % 5 ? 8 : 11))); }
    ctx.stroke();
    const ha = a0 + sweep * clamp(frac, 0, 1);
    ctx.fillStyle = C.hi; ctx.beginPath(); ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 3, 0, 6.2832); ctx.fill();
    text(ctx, val, cx, cy - 2, 15, col, "center"); text(ctx, label, cx, cy + rr + 16, 10, C.dim, "center");
}
function frame(p, accent) {
    const ctx = p.ctx, w = p.w, h = p.h, k = 12;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(k + 0.5, 0.5); ctx.lineTo(w - 0.5, 0.5); ctx.lineTo(w - 0.5, h - k - 0.5); ctx.lineTo(w - k - 0.5, h - 0.5);
    ctx.lineTo(0.5, h - 0.5); ctx.lineTo(0.5, k + 0.5); ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(6,22,30,0.8)"); g.addColorStop(1, "rgba(2,8,12,0.74)");
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = accent || C.line; ctx.stroke();
    const now = Date.now() / 1000;
    /* a scan line sweeping the panel */
    const sy = ((now * 0.22 + p.phase) % 1) * (h + 40) - 20;
    const sg = ctx.createLinearGradient(0, sy - 36, 0, sy);
    sg.addColorStop(0, "rgba(79,227,255,0)"); sg.addColorStop(1, "rgba(79,227,255,0.09)");
    ctx.fillStyle = sg; ctx.fillRect(2, Math.max(2, sy - 36), w - 4, Math.min(36, sy - 2, h - 4 - (sy - 36)) > 0 ? 36 : 0);
    ctx.fillStyle = "rgba(185,246,255,0.18)"; if (sy > 2 && sy < h - 2) ctx.fillRect(2, sy, w - 4, 1);
    /* bracket frame on the square corners */
    ctx.strokeStyle = C.hi; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(w - 20, 3.5); ctx.lineTo(w - 3.5, 3.5); ctx.lineTo(w - 3.5, 20);
    ctx.moveTo(3.5, h - 20); ctx.lineTo(3.5, h - 3.5); ctx.lineTo(20, h - 3.5);
    ctx.moveTo(3.5, 20); ctx.lineTo(3.5, 14); ctx.moveTo(w - 3.5, h - 20); ctx.lineTo(w - 3.5, h - 14);
    ctx.stroke();
    if (p.title) {
        text(ctx, p.title, 14, 15, 12, C.cyan);
        loader(ctx, w - 18, 15, 5, now + p.phase * 7);
        if (p.tag) text(ctx, p.tag, w - 32, 15, 11, C.dim, "right");
        ctx.fillStyle = C.dimLine; ctx.fillRect(10, 27, w - 20, 1);
    }
}

/* ---- the globe : the land is baked once as dots, the flight is drawn over it */
const GLOBE = { lat: 34, lon: -48, R: 280 };
function project(lat, lon, cx, cy) {
    const la = lat * rad, lo = lon * rad, la0 = GLOBE.lat * rad, lo0 = GLOBE.lon * rad;
    const x = Math.cos(la) * Math.sin(lo - lo0);
    const y = Math.cos(la0) * Math.sin(la) - Math.sin(la0) * Math.cos(la) * Math.cos(lo - lo0);
    const z = Math.sin(la0) * Math.sin(la) + Math.cos(la0) * Math.cos(la) * Math.cos(lo - lo0);
    return [cx + x * GLOBE.R, cy - y * GLOBE.R, z];
}
function noise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
    const u = (f) => f * f * (3 - 2 * f), ux = u(fx), uy = u(fy), uz = u(fz);
    const h = (a, b, c) => hash(a * 12.9898 + b * 78.233 + c * 37.719);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(xi, yi, zi), h(xi + 1, yi, zi), ux), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), ux), uy),
             l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), ux), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), ux), uy), uz);
}
const land = (lat, lon) => {
    const la = lat * rad, lo = lon * rad, x = Math.cos(la) * Math.cos(lo), y = Math.cos(la) * Math.sin(lo), z = Math.sin(la);
    return noise3(x * 2.2, y * 2.2, z * 2.2) * 0.65 + noise3(x * 5, y * 5, z * 5) * 0.35 > 0.55;
};
const SITES = [["CAPE", 28.5, -80.6], ["BERMUDA", 32.3, -64.7], ["AZORES", 38.7, -27.2], ["CANARIES", 28.3, -15.4]];

function bakeGlobe(w, h, tw) {
    const c = new Canvas(w, h), ctx = c.getContext("2d");
    const cx = w / 2, cy = h / 2 + 8, R = GLOBE.R;
    const g = ctx.createRadialGradient(cx - 60, cy - 80, 20, cx, cy, R);
    g.addColorStop(0, "rgba(14,56,78,0.95)"); g.addColorStop(1, "rgba(3,14,22,0.95)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = "rgba(79,227,255,0.12)"; ctx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 15) {
        ctx.beginPath(); let on = false;
        for (let lon = -180; lon <= 180; lon += 4) { const q = project(lat, lon, cx, cy); if (q[2] > 0) { on ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); on = true; } else on = false; }
        ctx.stroke();
    }
    for (let lon = -180; lon < 180; lon += 15) {
        ctx.beginPath(); let on = false;
        for (let lat = -80; lat <= 80; lat += 4) { const q = project(lat, lon, cx, cy); if (q[2] > 0) { on ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); on = true; } else on = false; }
        ctx.stroke();
    }
    /* the land : points on a spiral over the sphere */
    const N = 9000, ga = Math.PI * (3 - Math.sqrt(5));
    ctx.fillStyle = "rgba(79,227,255,0.55)";
    for (let i = 0; i < N; i++) {
        const la = Math.asin(1 - 2 * (i + 0.5) / N) / rad, lo = ((i * ga) / rad) % 360 - 180;
        const q = project(la, lo, cx, cy);
        if (q[2] < 0.05 || !land(la, lo)) continue;
        const s = 1.2 + q[2] * 1.2;
        if (i % 9 === 0) tw.push([q[0], q[1], 1 + hash(i) * 3, hash(i + 7) * 6]);
        ctx.fillRect(q[0] - s / 2, q[1] - s / 2, s, s);
    }
    ctx.strokeStyle = C.line; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.stroke();
    return c;
}

/* ---- the scene */
let root, P = {};
function build() {
    const W = window.innerWidth, H = window.innerHeight, m = 16, gap = 10;
    P.bg = panel(root, 0, 0, W, H);
    P.streams = [];
    for (let i = 0; i < 70; i++) P.streams.push([hash(i) * W, hash(i + 40) * H, 40 + hash(i + 80) * 160, 6 + Math.floor(hash(i + 3) * 12)]);
    const lw = 360, rw = 480, top = 62, bottom = H - m;
    const cx = m + lw + gap, cw = W - m - rw - gap - cx;
    P.top = panel(root, m, 10, W - 2 * m, 44);
    P.count = panel(root, m, top, lw, 176, "COUNTDOWN", "T-CLOCK");
    P.events = panel(root, m, top + 186, lw, 290, "FLIGHT EVENTS", "SEQUENCE");
    P.polls = panel(root, m, top + 486, lw, bottom - top - 486, "GO / NO-GO POLL", "CONSOLES");
    const gh = 150;
    P.graphs = ["ALTITUDE", "VELOCITY", "DYNAMIC PRESSURE (Q)", "PROPELLANT"].map((n, i) => panel(root, W - m - rw, top + i * (gh + gap), rw, gh, n, ""));
    P.alarms = panel(root, W - m - rw, top + 4 * (gh + gap), rw, bottom - top - 4 * (gh + gap), "ALARMS", "");
    const tlh = 170;
    P.globe = panel(root, cx, top, cw, bottom - top - tlh - gap, "TRAJECTORY", "NORTH ATLANTIC");
    P.time = panel(root, cx, bottom - tlh, cw, tlh, "MISSION TIMELINE", "DRAG TO SCRUB");
    P.twinkle = [];
    P.globeBase = bakeGlobe(cw, bottom - top - tlh - gap, P.twinkle);
}

function drawBg(p) {
    const ctx = p.ctx, now = Date.now() / 1000;
    ctx.clearRect(0, 0, p.w, p.h);
    ctx.fillStyle = "#03080c"; ctx.fillRect(0, 0, p.w, p.h);
    ctx.fillStyle = "rgba(79,227,255,0.05)";
    for (let x = 0; x < p.w; x += 40) ctx.fillRect(x, 0, 1, p.h);
    for (let y = 0; y < p.h; y += 40) ctx.fillRect(0, y, p.w, 1);
    for (const st of P.streams) {
        const head = (st[1] + now * st[2]) % (p.h + 200) - 100;
        for (let k = 0; k < st[3]; k++) {
            ctx.fillStyle = "rgba(79,227,255," + (0.5 * (1 - k / st[3])) + ")";
            ctx.fillRect(st[0], head - k * 7, 3, 4);
        }
    }
    const vg = ctx.createRadialGradient(p.w / 2, p.h / 2, p.h * 0.3, p.w / 2, p.h / 2, p.w * 0.7);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, p.w, p.h);
}

function drawTop(p) {
    const ctx = p.ctx, t = state.t;
    frame(p);
    loader(ctx, 26, 22, 11, Date.now() / 1000);
    text(ctx, "ORBITAL // MISSION CONTROL", 48, 22, 20, C.hi);
    text(ctx, "VEGA-7 / DEMO FLIGHT 12", 380, 22, 13, C.dim);
    const ph = phase(t);
    text(ctx, ph, p.w / 2, 22, 16, t >= 0 ? C.green : C.amber, "center");
    for (let k = 0; k < 8; k++) { const hgt = 4 + 14 * Math.abs(Math.sin(Date.now() / 300 + k * 0.9)); ctx.fillStyle = k < 6 ? C.cyan : C.amber; ctx.fillRect(p.w - 230 + k * 7, 30 - hgt, 4, hgt); }
    text(ctx, state.fps + " FPS   x" + state.speed + (state.playing ? "" : "  PAUSED"), p.w - 16, 22, 13, C.dim, "right");
}

function drawCount(p) {
    const ctx = p.ctx, t = state.t;
    frame(p);
    const a = Math.abs(t), s = (t < 0 ? "T-" : "T+") + pad(a / 3600, 2) + ":" + pad((a % 3600) / 60, 2) + ":" + pad(a % 60, 2);
    const hot = t < 0 && t > -10;
    text(ctx, s, 20, 76, 44, hot ? C.amber : t >= 0 ? C.green : C.hi);
    text(ctx, "." + pad((a % 1) * 100, 2), p.w - 20, 80, 24, C.dim, "right");
    text(ctx, phase(t), 20, 124, 15, C.cyan);
    const nx = EVENTS.find((e) => e.t > t);
    text(ctx, nx ? "NEXT  " + nx.n + "  IN " + Math.ceil(nx.t - t) + " S" : "ALL EVENTS COMPLETE", 20, 148, 12, C.dim);
    /* progress to orbit */
    ctx.fillStyle = C.dimLine; ctx.fillRect(20, 164, p.w - 40, 3);
    ctx.fillStyle = C.cyan; ctx.fillRect(20, 164, (p.w - 40) * clamp((t - T0) / (T1 - T0), 0, 1), 3);
}

function drawEvents(p) {
    const ctx = p.ctx, t = state.t;
    frame(p);
    const next = EVENTS.findIndex((e) => e.t > t);
    EVENTS.forEach((e, i) => {
        const y = 48 + i * 27, done = t >= e.t, cur = i === next;
        if (cur) { ctx.fillStyle = "rgba(255,177,59,0.12)"; ctx.fillRect(10, y - 12, p.w - 20, 24); }
        ctx.strokeStyle = done ? C.green : cur ? C.amber : C.line; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(24, y, 6, 0, 6.2832); ctx.stroke();
        if (done) { ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(24, y, 3, 0, 6.2832); ctx.fill(); }
        text(ctx, "T" + (e.t < 0 ? "-" : "+") + pad(Math.abs(e.t), 3), 40, y, 12, done ? C.dim : C.cyan);
        text(ctx, e.n, 100, y, 12, done ? C.dim : cur ? C.amber : C.text);
    });
}

function drawPolls(p) {
    const ctx = p.ctx, t = state.t;
    frame(p);
    const colw = (p.w - 20) / 2;
    let allGo = t >= pollAt(POLLS.length - 1) && POLLS.every((_, i) => pollState(i, t) === 1 || pollState(i, t) === 3);
    POLLS.forEach((n, i) => {
        const x = 10 + (i % 2) * colw, y = 44 + Math.floor(i / 2) * 34;
        const st = t >= 0 ? 1 : pollState(i, t);
        const col = st === 0 ? C.dim : st === 2 ? C.red : st === 3 ? C.amber : C.green;
        const flash = st === 2 && Math.floor(Date.now() / 250) % 2 === 0;
        ctx.fillStyle = flash ? "rgba(255,64,64,0.3)" : "rgba(79,227,255,0.06)"; ctx.fillRect(x, y - 14, colw - 8, 28);
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y - 13.5, colw - 9, 27);
        text(ctx, n, x + 8, y, 11, C.text);
        text(ctx, t >= 0 ? "NOMINAL" : st === 0 ? "POLL..." : st === 2 ? "NO-GO" : st === 3 ? "GO*" : "GO", x + colw - 16, y, 11, col, "right");
    });
    const thrust = t < 0 ? (t > -3 ? 100 * (t + 3) / 3 : 0) : t < 70 ? 100 : t < 82 ? 72 : t < 162 ? 100 : t < 168 ? 0 : 100;
    const g = t <= 0 ? 1 : 1 + (Flight.vel(t + 1) - Flight.vel(t)) / 9.81;
    const pitch = t <= 0 ? 90 : 90 * (1 - Math.pow(clamp(t, 0, 480) / 480, 0.6));
    const jit = 1 + 0.01 * Math.sin(Date.now() / 90);
    ring(ctx, 56, p.h - 66, 30, thrust / 100, Math.round(thrust * jit) + "%", "THRUST", C.amber);
    ring(ctx, p.w / 2, p.h - 66, 30, (g - 1) / 5, g.toFixed(1) + "G", "G-LOAD", C.green);
    ring(ctx, p.w - 56, p.h - 66, 30, pitch / 90, Math.round(pitch) + "\u00b0", "PITCH", C.cyan);
    if (t < 0) text(ctx, allGo ? "ALL STATIONS GO FOR LAUNCH" : "POLLING STATIONS", p.w / 2, 40 + 5 * 34 + 6, 11, allGo ? C.green : C.amber, "center");
}

const RANGES = [[0, 200, "KM"], [0, 8000, "M/S"], [0, 40, "KPA"], [0, 100, "PCT"]];
function drawGraph(p, i) {
    const ctx = p.ctx, t = state.t, x0 = 14, y0 = 36, gw = p.w - 28, gh = p.h - 52, win = 90;
    frame(p);
    const fn = [Flight.alt.bind(Flight), Flight.vel.bind(Flight), Flight.q.bind(Flight), Flight.fuel.bind(Flight)][i];
    const r = RANGES[i].slice(), col = [C.cyan, C.green, C.amber, "#c792ff"][i];
    ctx.strokeStyle = C.dimLine; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 0; k <= 4; k++) { const y = y0 + gh * k / 4 + 0.5; ctx.moveTo(x0, y); ctx.lineTo(x0 + gw, y); }
    for (let k = 0; k <= 6; k++) { const x = x0 + gw * k / 6 + 0.5; ctx.moveTo(x, y0); ctx.lineTo(x, y0 + gh); }
    ctx.stroke();
    const N = 180;
    if (i < 2) { const mx = Math.max(1, fn(t)) * 1.1, e = Math.pow(10, Math.floor(Math.log10(mx))), f = mx / e; r[1] = e * (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10); }
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
        const ts = t - win + win * k / N;
        const v = ts < T0 ? 0 : fn(ts) * (1 + (hash(Math.floor(ts * 8) + i * 91) - 0.5) * 0.012);
        const x = x0 + gw * k / N, y = y0 + gh - clamp((v - r[0]) / (r[1] - r[0]), 0, 1) * gh;
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    const line = ctx; ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.lineTo(x0 + gw, y0 + gh); ctx.lineTo(x0, y0 + gh); ctx.closePath();
    const g = ctx.createLinearGradient(0, y0, 0, y0 + gh); g.addColorStop(0, col.replace("#", "#") + "44"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = i === 0 ? "rgba(79,227,255,0.12)" : i === 1 ? "rgba(70,240,140,0.12)" : i === 2 ? "rgba(255,177,59,0.12)" : "rgba(199,146,255,0.12)"; ctx.fill();
    const v = fn(t);
    text(ctx, "0 - " + r[1], 150, 15, 10, C.dim);
    text(ctx, (i === 1 ? Math.round(v) : v.toFixed(1)) + " " + r[2], p.w - 34, 15, 14, col, "right");
    if (i === 2 && t > 55 && t < 95) text(ctx, "MAX Q", x0 + gw - 60, y0 + 12, 11, C.amber);
    /* the cursor : now */
    { const cy2 = y0 + gh - clamp((v - r[0]) / (r[1] - r[0]), 0, 1) * gh, ph = (Date.now() / 700) % 1; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x0 + gw, cy2, 3.5, 0, 6.2832); ctx.fill(); ctx.strokeStyle = col; ctx.globalAlpha = 1 - ph; ctx.beginPath(); ctx.arc(x0 + gw, cy2, 4 + ph * 10, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1; }
    text(ctx, "T-90", x0, y0 + gh + 10, 10, C.dim); text(ctx, "NOW", x0 + gw, y0 + gh + 10, 10, C.dim, "right");
}

function drawAlarms(p) {
    const ctx = p.ctx, t = state.t, now = Date.now();
    frame(p);
    const active = ALARMS.filter((a) => t >= a.a && t < a.b);
    const past = ALARMS.filter((a) => t >= a.b).reverse();
    const warn = active.filter((a) => a.lvl === 2).length, caut = active.filter((a) => a.lvl === 1).length;
    text(ctx, "WARN " + warn + "   CAUT " + caut, p.w - 34, 15, 11, warn ? C.red : caut ? C.amber : C.dim, "right");
    let y = 46;
    for (const a of active) {
        const col = a.lvl === 2 ? C.red : a.lvl === 1 ? C.amber : C.cyan;
        const pulse = a.lvl === 2 ? 0.25 + 0.2 * Math.sin(now / 120) : 0.12;
        ctx.fillStyle = col.replace("#", "#"); ctx.globalAlpha = pulse; ctx.fillRect(10, y - 13, p.w - 20, 26); ctx.globalAlpha = 1;
        ctx.strokeStyle = col; ctx.strokeRect(10.5, y - 12.5, p.w - 21, 25);
        text(ctx, a.lvl === 2 ? "WARNING" : a.lvl === 1 ? "CAUTION" : "ADVISORY", 20, y, 11, col);
        text(ctx, a.n, 100, y, 12, C.text);
        y += 30;
    }
    for (const a of past.slice(0, Math.max(0, Math.floor((p.h - y - 10) / 22)))) {
        text(ctx, "T+" + pad(a.b, 3) + "  CLEARED  " + a.n, 16, y, 11, C.dim); y += 22;
    }
    for (let k = 0; k < 4; k++) { const hx = Math.floor(now / 90 + k * 977).toString(16).toUpperCase(); text(ctx, "RX " + hx + " " + Math.floor(hash(now / 0.4 + k) * 65535).toString(16).toUpperCase() + " OK", 16, p.h - 14 - k * 13, 9, "rgba(79,227,255,0.3)"); }
    if (!active.length && !past.length) text(ctx, "NO ALARMS", p.w / 2, p.h / 2 + 10, 13, C.dim, "center");
}

function drawGlobe(p) {
    const ctx = p.ctx, t = state.t, cx = p.w / 2, cy = p.h / 2 + 8;
    frame(p);
    ctx.drawImage(P.globeBase, 0, 0);
    const now = Date.now() / 1000, R = GLOBE.R;
    /* rotating rings, a sweep and a crosshair around the globe */
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(79,227,255,0.5)"; ctx.beginPath();
    for (let k = 0; k < 120; k++) { const a = now * 0.15 + k * 6.2832 / 120, l = k % 10 ? 5 : 11; ctx.moveTo(cx + Math.cos(a) * (R + 14), cy + Math.sin(a) * (R + 14)); ctx.lineTo(cx + Math.cos(a) * (R + 14 + l), cy + Math.sin(a) * (R + 14 + l)); }
    ctx.stroke();
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 2;
    for (let k = 0; k < 4; k++) { const a = -now * 0.4 + k * 1.5708; ctx.beginPath(); ctx.arc(cx, cy, R + 36, a, a + 0.6); ctx.stroke(); }
    ctx.strokeStyle = "rgba(255,177,59,0.6)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R + 50, now * 0.7, now * 0.7 + 2.2); ctx.stroke();
    const sw = now * 1.1;
    for (let k = 0; k < 14; k++) { ctx.strokeStyle = "rgba(79,227,255," + (0.22 * (1 - k / 14)) + ")"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sw - k * 0.03) * R, cy + Math.sin(sw - k * 0.03) * R); ctx.stroke(); }
    ctx.strokeStyle = "rgba(79,227,255,0.25)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - R - 60, cy); ctx.lineTo(cx + R + 60, cy); ctx.moveTo(cx, cy - R - 60); ctx.lineTo(cx, cy + R + 60); ctx.stroke();
    for (const tw of P.twinkle) { const al = 0.3 + 0.7 * Math.abs(Math.sin(now * tw[2] + tw[3])); ctx.fillStyle = "rgba(185,246,255," + al + ")"; ctx.fillRect(tw[0] - 1, tw[1] - 1, 2.5, 2.5); }
    for (const s of SITES) {
        const q = project(s[1], s[2], cx, cy);
        if (q[2] < 0.1) continue;
        ctx.fillStyle = C.amber; ctx.fillRect(q[0] - 2, q[1] - 2, 4, 4); const pp = (now * 0.8 + q[0]) % 1; ctx.strokeStyle = "rgba(255,177,59," + (1 - pp) + ")"; ctx.beginPath(); ctx.arc(q[0], q[1], 3 + pp * 9, 0, 6.2832); ctx.stroke();
        text(ctx, s[0], q[0] + 7, q[1], 10, C.amber);
    }
    /* the planned arc, dashed, and the part flown */
    const km = Flight.range(t);
    const pts = [];
    for (let i = 0; i <= 90; i++) pts.push(project.apply(null, Flight.pos(Flight.range(i / 90 * 480)).concat([cx, cy])));
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 90; i++) {
        const a = pts[i], b = pts[i + 1], fl = i / 90 * 480 < t;
        if (a[2] < 0 || b[2] < 0) continue;
        if (!fl && i % 2) continue;
        ctx.strokeStyle = fl ? C.hi : "rgba(255,177,59,0.7)"; ctx.lineWidth = fl ? 2.4 : 1.2;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    const [la, lo] = Flight.pos(km), q = project(la, lo, cx, cy);
    if (t > -2) {
        const r = 6 + 2 * Math.sin(Date.now() / 150);
        ctx.strokeStyle = C.green; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 6.2832); ctx.stroke();
        ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, 6.2832); ctx.fill();
        ctx.fillStyle = C.green; ctx.fillRect(q[0] + 12, q[1] - 14, 1, 14);
        text(ctx, "VEGA-7", q[0] + 16, q[1] - 14, 11, C.green);
    }
    const x = 20, y = p.h - 74;
    text(ctx, "LAT  " + la.toFixed(2), x, y, 12, C.text); text(ctx, "LON  " + lo.toFixed(2), x, y + 18, 12, C.text);
    text(ctx, "DOWNRANGE " + Math.round(km) + " KM", x, y + 36, 12, C.text); text(ctx, "ALT " + Flight.alt(t).toFixed(1) + " KM", x, y + 54, 12, C.text);
}

/* The timeline : the track and its tools, the hit areas are kept for the mouse */
const TL = { x: 24, y: 78, w: 0, h: 34, buttons: [] };
function tx(t, w) { return 24 + (t - T0) / (T1 - T0) * (w - 48); }
function drawTime(p) {
    const ctx = p.ctx, t = state.t;
    frame(p);
    TL.w = p.w - 48;
    ctx.fillStyle = "rgba(79,227,255,0.07)"; ctx.fillRect(TL.x, TL.y, TL.w, TL.h);
    ctx.fillStyle = "rgba(79,227,255,0.25)"; ctx.fillRect(TL.x, TL.y, tx(t, p.w) - TL.x, TL.h);
    for (const a of ALARMS) {
        ctx.fillStyle = a.lvl === 2 ? C.red : a.lvl === 1 ? C.amber : C.cyan;
        ctx.fillRect(tx(a.a, p.w), TL.y + TL.h + 4, Math.max(2, tx(a.b, p.w) - tx(a.a, p.w)), 4);
    }
    ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(TL.x + 0.5, TL.y + 0.5, TL.w, TL.h);
    EVENTS.forEach((e, i) => {
        const x = tx(e.t, p.w);
        ctx.fillStyle = t >= e.t ? C.green : C.cyan; ctx.fillRect(x - 1, TL.y - 6, 2, TL.h + 12);
        text(ctx, e.n.split(" ")[0] === "LIFTOFF" ? "LIFTOFF" : e.n.replace("SEPARATION", "SEP").replace("MAIN ENGINE CUTOFF", "MECO").replace("SECOND ENGINE START", "SES").replace("SECOND ENGINE CUTOFF", "SECO").replace("IGNITION SEQUENCE START", "IGN").replace("PAYLOAD DEPLOY", "DEPLOY"),
             x, TL.y - 16 - (i % 3) * 11, 10, t >= e.t ? C.green : C.dim, "center");
    });
    const x = tx(t, p.w);
    ctx.fillStyle = C.red; ctx.fillRect(x - 1, TL.y - 8, 2, TL.h + 16);
    ctx.beginPath(); ctx.moveTo(x - 7, TL.y - 8); ctx.lineTo(x + 7, TL.y - 8); ctx.lineTo(x, TL.y + 2); ctx.closePath(); ctx.fill();
    /* tools */
    TL.buttons = [];
    const btn = (label, bx, bw, on, fn) => {
        const by = p.h - 40;
        ctx.fillStyle = on ? "rgba(79,227,255,0.3)" : "rgba(79,227,255,0.08)"; ctx.fillRect(bx, by, bw, 26);
        ctx.strokeStyle = C.line; ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 25);
        text(ctx, label, bx + bw / 2, by + 13, 12, on ? C.hi : C.text, "center");
        TL.buttons.push({ x: bx, y: by, w: bw, h: 26, fn });
    };
    btn(state.playing ? "PAUSE" : "PLAY", 24, 80, !state.playing, () => { state.playing = !state.playing; });
    btn("RESTART", 112, 80, false, () => { state.t = T0; state.playing = true; });
    [1, 6, 20].forEach((s, i) => btn("x" + s, 210 + i * 60, 52, state.speed === s, () => { state.speed = s; state.auto = false; }));
    btn("AUTO", 400, 70, state.auto, () => { state.auto = true; });
    text(ctx, "T" + (t < 0 ? "-" : "+") + pad(Math.abs(t), 3) + " S", p.w - 24, p.h - 27, 14, C.hi, "right");
}

function mouse(root) {
    let dragging = false;
    const inTrack = (x, y) => x >= P.time.x + TL.x - 6 && x <= P.time.x + TL.x + TL.w + 6 && y >= P.time.y + TL.y - 14 && y <= P.time.y + TL.y + TL.h + 14;
    const set = (x) => { state.t = clamp(T0 + (x - P.time.x - TL.x) / TL.w * (T1 - T0), T0, T1); state.hold = 0; };
    const pos = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    root.addEventListener("mousedown", (e) => {
        const [x, y] = pos(e);
        if (inTrack(x, y)) { dragging = true; sfx("ui", { name: "grab" }); state.auto = false; set(x); return; }
        for (const b of TL.buttons) if (x >= P.time.x + b.x && x <= P.time.x + b.x + b.w && y >= P.time.y + b.y && y <= P.time.y + b.y + b.h) sfx("ui", { name: "click" }); b.fn();
    });
    root.addEventListener("mousemove", (e) => { if (dragging) set(pos(e)[0]); });
    root.addEventListener("mouseup", () => { dragging = false; });
}

window.addEventListener("ready", () => {
    root = document.canvas;
    root.style.backgroundColor = "#04090d";
    build();
    mouse(root);
    state.auto = true;
    let last = Date.now(), frames = 0, fpsT = last, prevT = state.t, prevAlarms = new Set(), prevPoll = POLLS.map(() => 0);
    /* the sound hooks : window.sfx(name, data) when it exists */
    const events = (a, b) => {
        if (Math.abs(b - a) > 2) { sfx("scrub", { t: b }); prevAlarms = new Set(ALARMS.filter((q) => b >= q.a && b < q.b)); prevPoll = POLLS.map((_, i) => b >= 0 ? 1 : pollState(i, b)); return; }
        if (b < -0.01 && Math.floor(b) !== Math.floor(a) && b >= -10) sfx("tick", { t: Math.ceil(b) });
        for (const e of EVENTS) if (a < e.t && b >= e.t) sfx(e.t === 0 ? "liftoff" : "event", { name: e.n, t: e.t });
        const act = new Set(ALARMS.filter((q) => b >= q.a && b < q.b));
        for (const q of act) if (!prevAlarms.has(q)) sfx("alarm", { severity: q.lvl, name: q.n });
        for (const q of prevAlarms) if (!act.has(q)) sfx("alarm-clear", { severity: q.lvl, name: q.n });
        prevAlarms = act;
        POLLS.forEach((_, i) => { const s = b >= 0 ? 1 : pollState(i, b); if (s !== prevPoll[i]) { sfx(s === 2 ? "nogo" : s === 0 ? "poll" : "go", { console: POLLS[i] }); prevPoll[i] = s; } });
        sfx("thrust", { level: thrustAt(b), t: b, speed: state.speed, q: Flight.q(b) });
    };
    window.MC = { state, Flight, T0, T1 };
    const loop = () => {
        requestAnimationFrame(loop);
        const now = Date.now(), dt = Math.min(0.1, (now - last) / 1000);
        last = now; frames++;
        if (now - fpsT >= 1000) { state.fps = frames; frames = 0; fpsT = now; console.log("[mission] fps " + state.fps); }
        if (state.playing) {
            if (state.auto) state.speed = state.t < 0 ? 1 : state.t < 165 ? 4 : 8;
            state.t += dt * state.speed;
            if (state.t >= T1) { state.hold += dt; state.t = T1; if (state.hold > 4) { state.t = T0; state.hold = 0; } }
        }
        events(prevT, state.t);
        prevT = state.t;
        drawBg(P.bg); drawTop(P.top); drawCount(P.count); drawEvents(P.events); drawPolls(P.polls);
        P.graphs.forEach((g, i) => drawGraph(g, i));
        drawAlarms(P.alarms); drawGlobe(P.globe); drawTime(P.time);
    };
    requestAnimationFrame(loop);
});

})();
