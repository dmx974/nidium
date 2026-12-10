/*
 * Grid operations room : a schematic network with animated flows and clickable breakers, a load forecast against
 * the actual demand, a heat map of the demand, the generation mix, the frequency. A scripted day (120 s) runs a
 * heat wave that overloads the lines until they trip one after the other, then the operators restore the grid.
 */
(function() {
"use strict";
const { C, pad, clamp, hash, panel, text, loader, ring, frame, drawBg, makeStreams } = window.HUD;
const G = window.GridModel;
const sfx = (n, d) => { if (window.sfx) window.sfx(n, d); };
const DAY = 120;                        // seconds of a simulated day
const m = G.create(); m.scale = 1;
const st = { auto: true, heatForce: false, fps: 0, freq: 50, freqHist: new Array(180).fill(50), actual: new Array(96).fill(null), hits: [], buttons: [], restoreT: 0, lastIdx: -1, sel: null, day: 1, load: [] };
const P = {};
const nowSec = () => Date.now() / 1000;
const KINDS = { nuclear: ["N", C.cyan], gas: ["G", C.amber], hydro: ["H", "#5aa9ff"], wind: ["W", C.green], solar: ["S", "#ffe066"] };
const CAP = { nuclear: 1200, gas: 900, hydro: 600, wind: 500, solar: 400 };
const peak = () => m.nodes.filter((n) => n.t === "load").reduce((a, n) => a + n.base, 0);

function log(s, lvl) { sfx(lvl === 2 ? "alarm" : "log", { severity: lvl || 0, text: s }); m.events.unshift({ h: m.hour, s, lvl: lvl || 0 }); if (m.events.length > 40) m.events.pop(); }
function reset() {
    for (const n of m.nodes) n.tripped = false;
    for (const l of m.lines) { l.closed = true; l.tripped = false; l.ot = 0; }
    st.actual.fill(null);
}

function build() {
    const W = window.innerWidth, H = window.innerHeight, mg = 16, gap = 10, top = 62, bottom = H - mg, lw = 330, rw = 420;
    const root = document.canvas;
    P.bg = panel(root, 0, 0, W, H);
    st.streams = makeStreams(W, H, 60);
    P.top = panel(root, mg, 10, W - 2 * mg, 44);
    P.freq = panel(root, mg, top, lw, 262, "FREQUENCY AND BALANCE", "50 HZ");
    P.mix = panel(root, mg, top + 272, lw, 270, "GENERATION MIX", "MERIT ORDER");
    P.log = panel(root, mg, top + 552, lw, bottom - top - 552, "EVENT LOG", "LIVE");
    const cx = mg + lw + gap, cw = W - mg - rw - gap - cx;
    P.net = panel(root, cx, top, cw, bottom - top, "TRANSMISSION NETWORK", "400 KV");
    P.fore = panel(root, W - mg - rw, top, rw, 220, "LOAD FORECAST VS ACTUAL", "24 H");
    P.heat = panel(root, W - mg - rw, top + 230, rw, 370, "GRID 3D", "HEIGHT = MW");
    P.v3 = new CRGL.Scene(root, W - mg - rw + 4, top + 260, rw - 8, 370 - 34, { shadow: 2048, bloom: 0.8, threshold: 0.6, samples: 4 });
    P.g3 = panel(root, W - mg - rw + 4, top + 260, rw - 8, 370 - 34);
    P.health = panel(root, W - mg - rw, top + 610, rw, bottom - top - 610, "SYSTEM HEALTH", "");
}
const fxs = [];

const state = () => m.totals.shed > 1 ? ["EMERGENCY", C.red] : (m.lines.some((l) => !l.closed) || m.lines.some((l) => l.u > 0.9)) ? ["ALERT", C.amber] : ["NORMAL", C.green];
const hh = (h) => pad(Math.floor(h) % 24, 2) + ":" + pad((h % 1) * 60, 2);

function drawTop(p, now) {
    const ctx = p.ctx;
    frame(p);
    loader(ctx, 26, 22, 11, now);
    text(ctx, "MERIDIAN // GRID OPERATIONS", 48, 22, 20, C.hi);
    text(ctx, "DAY " + st.day + "  " + hh(m.hour), 520, 22, 16, C.cyan);
    const s = state();
    text(ctx, s[0], p.w / 2 + 120, 22, 16, s[1], "center");
    for (let k = 0; k < 8; k++) { const h = 4 + 14 * Math.abs(Math.sin(now * 3.3 + k * 0.9)); ctx.fillStyle = k < 6 ? C.cyan : C.amber; ctx.fillRect(p.w - 230 + k * 7, 30 - h, 4, h); }
    text(ctx, st.fps + " FPS", p.w - 16, 22, 13, C.dim, "right");
}

const lerpCol = (u) => u > 1 ? C.red : u > 0.85 ? "#ff8a3d" : u > 0.65 ? C.amber : C.cyan;
function drawNet(p, now) {
    const ctx = p.ctx, X0 = 50, Y0 = 70, gw = p.w - 100, gh = p.h - 170;
    const gx = (n) => X0 + n.x * gw, gy = (n) => Y0 + n.y * gh;
    frame(p, state()[0] === "EMERGENCY" ? "rgba(255,64,64,0.55)" : undefined);
    /* a faint terrain grid */
    ctx.fillStyle = "rgba(79,227,255,0.05)";
    for (let x = X0 - 30; x < X0 + gw + 30; x += 30) ctx.fillRect(x, Y0 - 30, 1, gh + 60);
    for (let y = Y0 - 30; y < Y0 + gh + 30; y += 30) ctx.fillRect(X0 - 30, y, gw + 60, 1);
    st.hits = [];
    for (const l of m.lines) {
        const ax = gx(l.a), ay = gy(l.a), bx = gx(l.b), by = gy(l.b), len = Math.hypot(bx - ax, by - ay);
        if (!l.closed) {
            ctx.strokeStyle = "rgba(255,64,64,0.4)"; ctx.lineWidth = 1.5; ctx.setLineDash && ctx.setLineDash([4, 6]);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash && ctx.setLineDash([]);
        } else {
            const col = lerpCol(l.u), w = 1.5 + 4 * clamp(l.u, 0, 1.2);
            ctx.strokeStyle = col; ctx.globalAlpha = 0.18; ctx.lineWidth = w + 6; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
            ctx.globalAlpha = l.u > 1 ? 0.6 + 0.4 * Math.sin(now * 14) : 0.85; ctx.lineWidth = w; ctx.stroke(); ctx.globalAlpha = 1;
            if (Math.abs(l.flow) > 5) {
                const dirx = (bx - ax) / len, diry = (by - ay) / len, sgn = l.flow > 0 ? 1 : -1, sp = 30 + 90 * l.u, gap = 18;
                ctx.fillStyle = C.hi;
                for (let d = ((now * sp * sgn) % gap + gap) % gap; d < len; d += gap) ctx.fillRect(ax + dirx * d - 1.5, ay + diry * d - 1.5, 3, 3);
            }
        }
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        ctx.fillStyle = l.closed ? "rgba(70,240,140,0.9)" : "rgba(8,16,22,1)"; ctx.fillRect(mx - 5, my - 5, 10, 10);
        ctx.strokeStyle = l.closed ? C.green : C.red; ctx.lineWidth = 1.5; ctx.strokeRect(mx - 5, my - 5, 10, 10);
        if (!l.closed) { ctx.beginPath(); ctx.moveTo(mx - 3, my - 3); ctx.lineTo(mx + 3, my + 3); ctx.moveTo(mx + 3, my - 3); ctx.lineTo(mx - 3, my + 3); ctx.stroke(); }
        else if (l.u > 0.5) text(ctx, Math.round(Math.abs(l.flow)), mx + 9, my - 8, 9, "rgba(185,236,248,0.7)");
        st.hits.push({ x: mx, y: my, r: 11, line: l });
    }
    for (const n of m.nodes) {
        const x = gx(n), y = gy(n);
        if (n.t === "sub") {
            const pu = 0.5 + 0.5 * Math.sin(now * 2 + x);
            ctx.fillStyle = "rgba(10,30,40,1)"; ctx.fillRect(x - 8, y - 8, 16, 16); ctx.strokeStyle = C.cyan; ctx.lineWidth = 1.5; ctx.strokeRect(x - 8, y - 8, 16, 16);
            ctx.fillStyle = "rgba(79,227,255," + (0.3 + 0.5 * pu) + ")"; ctx.fillRect(x - 3, y - 3, 6, 6);
            text(ctx, n.name, x + 12, y - 12, 9, C.dim);
        } else if (n.t === "gen") {
            const k = KINDS[n.kind], dead = n.tripped, col = dead ? C.red : k[1];
            ctx.fillStyle = "rgba(6,20,28,1)"; ctx.beginPath(); ctx.arc(x, y, 17, 0, 6.2832); ctx.fill();
            ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 17, 0, 6.2832); ctx.stroke();
            if (!dead) for (let q = 0; q < 3; q++) { ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 23, now * (n.kind === "wind" ? 2.5 : 1) + q * 2.09, now * (n.kind === "wind" ? 2.5 : 1) + q * 2.09 + 1.1); ctx.stroke(); }
            text(ctx, dead ? "X" : k[0], x, y, 16, col, "center");
            text(ctx, n.name, x, y + 34, 10, C.text, "center");
            text(ctx, dead ? "TRIPPED" : Math.round(n.gen) + " MW", x, y + 47, 10, dead ? C.red : col, "center");
            st.hits.push({ x, y, r: 20, gen: n });
        } else {
            const f = n.f, dark = f < 0.05, col = dark ? C.red : f < 0.98 ? C.amber : C.green;
            const flick = dark && Math.floor(now * 6 + x) % 2;
            ctx.beginPath(); for (let q = 0; q < 6; q++) { const a = q * 1.0472 + 0.5236; ctx.lineTo(x + Math.cos(a) * 16, y + Math.sin(a) * 16); } ctx.closePath();
            ctx.fillStyle = dark ? (flick ? "rgba(255,64,64,0.3)" : "rgba(4,10,14,1)") : "rgba(8,36,30,1)"; ctx.fill();
            ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
            ctx.fillStyle = col; const bh = 14 * clamp(n.served / Math.max(1, n.base * 1.3), 0, 1); ctx.fillRect(x - 3, y + 7 - bh, 6, bh);
            text(ctx, n.name, x, y + 28, 10, dark ? C.red : C.text, "center");
            text(ctx, dark ? "NO POWER" : Math.round(n.served) + " MW", x, y + 41, 10, col, "center");
        }
    }
    /* effects : the line is energized by a wave, a trip bursts, a city that gets its power back flashes */
    for (let i = fxs.length - 1; i >= 0; i--) {
        const f = fxs[i], a = now - f.t;
        if (a > 2.2) { fxs.splice(i, 1); continue; }
        if (f.k === "wave") {
            const A = f.l.a, B = f.l.b, ax = gx(A), ay = gy(A), bx = gx(B), by = gy(B), k = a / 1.1;
            if (k < 1) for (let q = 0; q < 10; q++) { const u = clamp(k - q * 0.025, 0, 1); ctx.fillStyle = C.hi; ctx.globalAlpha = 1 - q / 10; ctx.fillRect(ax + (bx - ax) * u - 4, ay + (by - ay) * u - 4, 8 - q * 0.6, 8 - q * 0.6); }
            ctx.globalAlpha = 1;
            if (k > 0.9) { const g = (k - 0.9) / 1.1; ctx.strokeStyle = C.green; ctx.globalAlpha = 1 - g; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, by, 10 + g * 50, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1; }
        } else if (f.k === "burst") {
            const mx = (gx(f.l.a) + gx(f.l.b)) / 2, my = (gy(f.l.a) + gy(f.l.b)) / 2, g = a / 1.2;
            if (g < 1) { ctx.strokeStyle = C.red; ctx.globalAlpha = 1 - g; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(mx, my, 6 + g * 70, 0, 6.2832); ctx.stroke(); ctx.beginPath(); ctx.arc(mx, my, 6 + g * 40, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1; }
        } else {
            const x = gx(f.n), y = gy(f.n), g = a / 1.6;
            if (g < 1) { ctx.strokeStyle = C.green; ctx.globalAlpha = 1 - g; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 14 + g * 60, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1; text(ctx, "POWER RESTORED", x, y - 30 - g * 14, 10, C.green, "center"); }
        }
    }
    /* the buttons */
    st.buttons = [];
    const btn = (label, bx, bw, on, fn) => {
        const by = p.h - 46;
        ctx.fillStyle = on ? "rgba(79,227,255,0.3)" : "rgba(79,227,255,0.08)"; ctx.fillRect(bx, by, bw, 28);
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 27);
        text(ctx, label, bx + bw / 2, by + 14, 12, on ? C.hi : C.text, "center");
        st.buttons.push({ x: bx, y: by, w: bw, h: 28, fn });
    };
    btn("AUTO SCENARIO", 24, 140, st.auto, () => { st.auto = !st.auto; });
    btn("HEAT WAVE", 174, 110, st.heatForce, () => { st.heatForce = !st.heatForce; log(st.heatForce ? "HEAT WAVE FORCED" : "HEAT WAVE CLEARED", 1); });
    btn("RESTORE ALL", 294, 130, false, () => { st.restoreT = 0.01; log("RESTORATION ORDERED", 0); });
    text(ctx, "CLICK A BREAKER OR A GENERATOR", p.w - 24, p.h - 32, 10, C.dim, "right");
}

function drawFreq(p, now) {
    const ctx = p.ctx, t = m.totals;
    frame(p);
    const f = st.freq;
    ring(ctx, 60, 96, 34, (f - 49) / 2, f.toFixed(2), "HZ", Math.abs(f - 50) > 0.4 ? C.red : Math.abs(f - 50) > 0.15 ? C.amber : C.green);
    ring(ctx, 165, 96, 34, t.gen / 3600, String(Math.round(t.gen)), "GEN MW", C.cyan);
    ring(ctx, 270, 96, 34, t.demand / 3600, String(Math.round(t.demand)), "DEMAND MW", t.shed > 1 ? C.red : C.amber);
    /* the frequency trend */
    const x0 = 14, y0 = 160, gw = p.w - 28, gh = 70;
    ctx.strokeStyle = C.dimLine; ctx.beginPath(); ctx.moveTo(x0, y0 + gh / 2 + 0.5); ctx.lineTo(x0 + gw, y0 + gh / 2 + 0.5); ctx.moveTo(x0, y0 + 0.5); ctx.lineTo(x0 + gw, y0 + 0.5); ctx.moveTo(x0, y0 + gh + 0.5); ctx.lineTo(x0 + gw, y0 + gh + 0.5); ctx.stroke();
    ctx.strokeStyle = C.green; ctx.lineWidth = 1.5; ctx.beginPath();
    st.freqHist.forEach((v, i) => { const x = x0 + gw * i / 179, y = y0 + gh / 2 - clamp((v - 50) / 1.2, -1, 1) * gh / 2; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    text(ctx, "50.6", x0, y0 - 6, 9, C.dim); text(ctx, "49.4", x0, y0 + gh + 10, 9, C.dim);
    text(ctx, "SHED " + Math.round(t.shed) + " MW", x0 + gw, y0 + gh + 12, 11, t.shed > 1 ? C.red : C.dim, "right");
}

function drawMix(p, now) {
    const ctx = p.ctx, t = m.totals;
    frame(p);
    const kinds = ["nuclear", "hydro", "gas", "wind", "solar"], total = Math.max(1, t.gen);
    let x = 14; const bw = p.w - 28;
    for (const k of kinds) { const mw = m.nodes.filter((n) => n.kind === k).reduce((a, n) => a + n.gen, 0); ctx.fillStyle = KINDS[k][1]; ctx.globalAlpha = 0.85; ctx.fillRect(x, 40, bw * mw / total, 14); ctx.globalAlpha = 1; x += bw * mw / total; }
    kinds.forEach((k, i) => {
        const mw = m.nodes.filter((n) => n.kind === k).reduce((a, n) => a + n.gen, 0), y = 82 + i * 34, cap = k === "wind" ? t.wind : k === "solar" ? t.solar : CAP[k];
        text(ctx, k.toUpperCase(), 14, y, 11, KINDS[k][1]);
        ctx.fillStyle = C.dimLine; ctx.fillRect(100, y - 5, 150, 10); ctx.fillStyle = KINDS[k][1]; ctx.fillRect(100, y - 5, 150 * clamp(mw / Math.max(1, CAP[k]), 0, 1), 10);
        text(ctx, Math.round(mw) + " MW", p.w - 14, y, 12, C.text, "right");
    });
    const res = (m.nodes.filter((n) => n.t === "gen" && !n.tripped).reduce((a, n) => a + CAP[n.kind], 0) - t.demand);
    text(ctx, "RESERVE " + Math.round(res) + " MW", 14, p.h - 16, 11, res < 300 ? C.red : C.green);
}

function drawLog(p, now) {
    const ctx = p.ctx;
    frame(p);
    let y = 44;
    for (const e of m.events) {
        if (y > p.h - 14) break;
        const col = e.lvl === 2 ? C.red : e.lvl === 1 ? C.amber : C.dim;
        text(ctx, hh(e.h), 14, y, 10, C.cyan); text(ctx, e.s, 62, y, 10, col);
        y += 17;
    }
}

function drawFore(p, now) {
    const ctx = p.ctx, x0 = 38, y0 = 40, gw = p.w - 56, gh = p.h - 88, pk = peak() * 1.3;
    frame(p);
    ctx.strokeStyle = C.dimLine; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 0; k <= 4; k++) { ctx.moveTo(x0, y0 + gh * k / 4 + 0.5); ctx.lineTo(x0 + gw, y0 + gh * k / 4 + 0.5); }
    for (let k = 0; k <= 6; k++) { ctx.moveTo(x0 + gw * k / 6 + 0.5, y0); ctx.lineTo(x0 + gw * k / 6 + 0.5, y0 + gh); text(ctx, pad(k * 4, 2), x0 + gw * k / 6, y0 + gh + 12, 9, C.dim, "center"); }
    ctx.stroke();
    for (let k = 0; k <= 4; k++) text(ctx, String(Math.round(pk * (4 - k) / 4 / 100) * 100), x0 - 4, y0 + gh * k / 4, 9, C.dim, "right");
    const Y = (v) => y0 + gh - clamp(v / pk, 0, 1) * gh, Xh = (h) => x0 + gw * h / 24;
    /* the forecast and its band */
    ctx.fillStyle = "rgba(255,177,59,0.12)"; ctx.beginPath();
    for (let i = 0; i <= 48; i++) { const h = i / 2, v = G.profile(h) * peak() * 1.05; i ? ctx.lineTo(Xh(h), Y(v)) : ctx.moveTo(Xh(h), Y(v)); }
    for (let i = 48; i >= 0; i--) { const h = i / 2, v = G.profile(h) * peak() * 0.95; ctx.lineTo(Xh(h), Y(v)); }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let i = 0; i <= 48; i++) { const h = i / 2, v = G.profile(h) * peak(); i ? ctx.lineTo(Xh(h), Y(v)) : ctx.moveTo(Xh(h), Y(v)); }
    ctx.stroke();
    /* the actual demand served, and the unserved demand */
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 2; ctx.beginPath(); let first = true;
    st.actual.forEach((a, i) => { if (!a) return; const x = Xh(i / 4), y = Y(a[0]); first ? ctx.moveTo(x, y) : ctx.lineTo(x, y); first = false; });
    ctx.stroke();
    ctx.strokeStyle = C.red; ctx.lineWidth = 1.2; ctx.beginPath(); first = true;
    st.actual.forEach((a, i) => { if (!a || a[1] - a[0] < 20) { first = true; return; } const x = Xh(i / 4), y = Y(a[1]); first ? ctx.moveTo(x, y) : ctx.lineTo(x, y); first = false; });
    ctx.stroke();
    const nx = Xh(m.hour);
    ctx.fillStyle = C.red; ctx.fillRect(nx - 1, y0, 2, gh);
    text(ctx, "FORECAST", x0 + 6, y0 + 12, 10, C.amber); text(ctx, "ACTUAL", x0 + 70, y0 + 12, 10, C.cyan); text(ctx, "UNSERVED", x0 + 124, y0 + 12, 10, C.red);
    text(ctx, Math.round(m.totals.served) + " MW", p.w - 80, 15, 13, C.cyan, "right");
}

/* ---- the grid in 3D : a tower per node (height = MW), the lines as arcs colored by load, pulses along the flow */
const G3 = { kcol: { nuclear: [0.31, 0.89, 1], gas: [1, 0.69, 0.23], hydro: [0.35, 0.66, 1], wind: [0.27, 0.94, 0.55], solar: [1, 0.88, 0.4] }, T: null, L: null, P: null, yaw: 0 };
const w3 = (n, h) => [(n.x - 0.5) * 2.1, h, (n.y - 0.5) * 1.7];
function box(T, cx, cz, hw, h, c) {
    const x0 = cx - hw, x1 = cx + hw, z0 = cz - hw, z1 = cz + hw, sh = (k) => [c[0] * k, c[1] * k, c[2] * k, c[3]];
    const A = [x0, 0, z0], B = [x1, 0, z0], Cc = [x1, 0, z1], D = [x0, 0, z1], A2 = [x0, h, z0], B2 = [x1, h, z0], C2 = [x1, h, z1], D2 = [x0, h, z1];
    T.quad(A2, B2, C2, D2, sh(1.25)); T.quad(D, Cc, C2, D2, sh(0.85)); T.quad(B, A, A2, B2, sh(0.55)); T.quad(Cc, B, B2, C2, sh(0.7)); T.quad(A, D, D2, A2, sh(0.6));
}
function drawGrid3(now, dt) {
    const v = P.v3, ctx = P.g3.ctx;
    if (!G3.T) {
        G3.T = new CRGL.Batch(1800); G3.L = new CRGL.Batch(2400); G3.P = new CRGL.Batch(600); G3.I = new CRGL.Instances(64);
        const Q = new CRGL.Batch(6), gc = [0.07, 0.16, 0.22, 1], a = [-1.15, 0, -0.95], b = [1.15, 0, -0.95], c = [1.15, 0, 0.95], d = [-1.15, 0, 0.95];
        Q.quad(a, d, c, b, gc); G3.ground = v.upload(Q);
    }
    G3.I.clear();
    const T = G3.T, L = G3.L, Pn = G3.P; T.clear(); L.clear(); Pn.clear();
    G3.yaw = 0.5 * Math.sin(now * 0.12);
    const D = 3.1, el = 0.72, eye = [Math.sin(G3.yaw) * D * Math.cos(el), D * Math.sin(el), Math.cos(G3.yaw) * D * Math.cos(el)];
    const vp = CRGL.mat.mul(CRGL.mat.perspective(0.6, v.w / v.h, 0.3, 12), CRGL.mat.lookAt(eye, [0, 0.1, 0.05], [0, 1, 0]));
    v.begin(0.01, 0.03, 0.045, 1); v.setVP(vp, eye);
    v.setLight([-0.5, 0.9, 0.55], [0, 0, 0], 1.7);
    /* the ground : a lit grid, brighter around the towers */
    for (let i = 0; i <= 20; i++) { const x = (i / 20 - 0.5) * 2.1, z = (i / 20 - 0.5) * 1.7; L.line([x, 0, -0.85], [x, 0, 0.85], [0.1, 0.45, 0.6, 0.28]); L.line([-1.05, 0, z], [1.05, 0, z], [0.1, 0.45, 0.6, 0.28]); }
    /* a line that trips sends a wave through the ground : the towers it passes shake, flash red and jolt */
    G3.waves = G3.waves || [];
    for (const l of m.lines) {
        if (!l.closed && l.tripped && !l.wv) { l.wv = true; G3.waves.push({ x: ((l.a.x + l.b.x) / 2 - 0.5) * 2.1, z: ((l.a.y + l.b.y) / 2 - 0.5) * 1.7, t0: now }); }
        else if (l.closed && l.wv) l.wv = false;
    }
    G3.waves = G3.waves.filter((w) => now - w.t0 < 3);
    const hs = {};
    for (const n of m.nodes) {
        let h, c, hw;
        if (n.t === "gen") { h = 0.08 + 0.55 * n.gen / 1300; c = n.tripped ? [0.5, 0.1, 0.1, 1] : [...G3.kcol[n.kind], 1]; hw = 0.07; }
        else if (n.t === "load") { const dark = n.f < 0.05; h = 0.05 + 0.5 * n.served / 900; c = dark ? [0.12, 0.14, 0.18, 1] : [1, 0.62 + 0.2 * n.f, 0.2, 1]; if (!dark && n.served < n.demand - 1) c = [1, 0.35, 0.2, 1]; hw = 0.06; }
        else { let tp = 0; for (const l of m.lines) if (l.closed && (l.a === n || l.b === n)) tp += Math.abs(l.flow); h = 0.04 + 0.2 * Math.min(1, tp / 2400); c = [0.35, 0.85, 1, 1]; hw = 0.035; }
        /* the heights follow their target, so a tower that fails falls */
        n.h3 = n.h3 === undefined ? h : n.h3 + (h - n.h3) * Math.min(1, dt * 4); h = n.h3;
        let wk = 0; const px = (n.x - 0.5) * 2.1, pz = (n.y - 0.5) * 1.7;
        for (const w of G3.waves) { const d = Math.hypot(px - w.x, pz - w.z), r = (now - w.t0) * 1.1, e = (d - r) / 0.2; wk = Math.max(wk, Math.exp(-e * e) * Math.max(0, 1 - (now - w.t0) / 3)); }
        if (wk > 0.02) { c = [c[0] + (1 - c[0]) * wk, c[1] * (1 - 0.7 * wk), c[2] * (1 - 0.7 * wk), 1]; h *= 1 - 0.18 * wk; }
        hs[n.id] = h; G3.I.add(px + Math.sin(now * 70 + px * 9) * 0.014 * wk, 0, pz + Math.cos(now * 63 + pz * 9) * 0.014 * wk, hw, h, hw, c[0], c[1], c[2], 1, wk * 1.5 + n.t === "sub" ? 0.2 : (n.t === "load" && n.f < 0.05) || n.tripped ? 0 : 0.12);
        if (n.t === "load" && n.f < 0.05) { const a = 0.5 + 0.5 * Math.sin(now * 8); Pn.point(w3(n, h + 0.04), [1, 0.2, 0.2, a], 10); }
        else if (n.t === "gen" && n.tripped) Pn.point(w3(n, h + 0.04), [1, 0.2, 0.2, 0.5 + 0.5 * Math.sin(now * 8)], 10);
        else Pn.point(w3(n, h + 0.01), [c[0], c[1], c[2], 0.9], 5);
    }
    for (const l of m.lines) {
        const a = w3(l.a, 0), b = w3(l.b, 0), ha = hs[l.a.id] * 0.8, hb = hs[l.b.id] * 0.8, top = Math.max(ha, hb) + 0.05 + (l.a.t === "sub" && l.b.t === "sub" ? 0.1 : 0);
        const col = !l.closed ? [1, 0.15, 0.15, 0.55 + 0.45 * Math.sin(now * 9)] : l.u > 1 ? [1, 0.2, 0.2, 1] : l.u > 0.75 ? [1, 0.7, 0.2, 0.95] : [0.31, 0.89, 1, 0.8];
        let prev = null; const pts = [];
        for (let q = 0; q <= 12; q++) { const u = q / 12, y = ha + (hb - ha) * u + (top - Math.min(ha, hb)) * Math.sin(u * 3.1416) * 0.9, p = [a[0] + (b[0] - a[0]) * u, y, a[2] + (b[2] - a[2]) * u]; pts.push(p); if (prev) { L.line(prev, p, col); if (!l.closed) L.line([prev[0], prev[1] + 0.012, prev[2]], [p[0], p[1] + 0.012, p[2]], col); } prev = p; }
        if (l.closed && Math.abs(l.flow) > 5) {
            const dir = l.flow > 0 ? 1 : -1, np = 1 + Math.floor(l.u * 4);
            for (let k = 0; k < np; k++) { const u = (((now * (0.3 + l.u * 0.8) * dir + k / np) % 1) + 1) % 1, i = Math.min(11, Math.floor(u * 12)), f = u * 12 - i, p0 = pts[i], p1 = pts[i + 1]; Pn.point([p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f], [1, 1, 1, 0.9], 5); }
        }
    }
    for (const w of G3.waves) {
        const age = now - w.t0, r = age * 1.1, al = Math.max(0, 1 - age / 3);
        for (let k = 0; k < 2; k++) { const rr = r - k * 0.06; if (rr <= 0) continue; for (let q = 0; q < 48; q++) { const a0 = q / 48 * 6.2832, a1 = (q + 1) / 48 * 6.2832; L.line([w.x + Math.cos(a0) * rr, 0.004, w.z + Math.sin(a0) * rr], [w.x + Math.cos(a1) * rr, 0.004, w.z + Math.sin(a1) * rr], [1, 0.25, 0.2, al * (k ? 0.4 : 0.9)]); } }
        for (let q = 0; q < 24; q++) { const a0 = q / 24 * 6.2832; Pn.point([w.x + Math.cos(a0) * r, 0.01, w.z + Math.sin(a0) * r], [1, 0.4, 0.2, al], 7); }
    }
    v.shadow([["box", G3.I]]);
    v.lit(G3.ground);
    v.instances("box", G3.I);
    v.draw(L, "lines", true); v.draw(Pn, "points", true);
    v.end();
    ctx.clearRect(0, 0, P.g3.w, P.g3.h);
    for (const n of m.nodes) { if (n.t === "sub") continue; const sp = CRGL.project(vp, w3(n, hs[n.id] + 0.07), v.w, v.h); if (sp[2] > 0) text(ctx, n.t === "gen" ? n.name.split(" ")[0] : n.name, sp[0], sp[1] - 4, 9, n.tripped || n.f < 0.05 ? C.red : C.text, "center"); }
    text(ctx, "GEN " + Math.round(m.totals.gen) + " MW", 14, P.g3.h - 17, 10, C.amber);
    text(ctx, "LOAD " + Math.round(m.totals.served) + " MW", 120, P.g3.h - 17, 10, C.cyan);
    text(ctx, "SHED " + Math.round(m.totals.shed) + " MW", P.g3.w - 14, P.g3.h - 17, 10, m.totals.shed > 1 ? C.red : C.dim, "right");
}

function drawHeat(p, now) {
    const ctx = p.ctx, x0 = 14, y0 = 38, gw = p.w - 28, gh = p.h - 56, cols = 42, rows = 20, cw = gw / cols, ch = gh / rows;
    frame(p);
    const loads = m.nodes.filter((n) => n.t === "load");
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const px = (i + 0.5) / cols, py = (j + 0.5) / rows;
        let v = 0, f = 1, wsum = 0;
        for (const n of loads) { const d2 = (px - n.x) * (px - n.x) * 1.9 + (py - n.y) * (py - n.y); const w = Math.exp(-d2 / 0.018); v += n.demand * w / 900; f = (f * wsum + n.f * w) / (wsum + w || 1); wsum += w; }
        v = clamp(v * 0.9 + 0.04 * Math.sin(now * 3 + i * 0.7 + j * 1.3), 0, 1);
        if (f < 0.05) { ctx.fillStyle = "rgba(4,10,14,1)"; v = 0; if (v === 0 && Math.floor(now * 4 + i + j) % 9 === 0) ctx.fillStyle = "rgba(255,64,64,0.25)"; }
        else ctx.fillStyle = "hsl(" + Math.round(230 - 230 * v) + ", 85, " + Math.round(18 + 36 * v * f) + ")";
        ctx.fillRect(x0 + i * cw, y0 + j * ch, cw - 1, ch - 1);
    }
    for (const n of loads) { const x = x0 + n.x * gw, y = y0 + n.y * gh; ctx.strokeStyle = "rgba(255,255,255,0.7)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 3, 0, 6.2832); ctx.stroke(); text(ctx, n.name, x + 6, y - 7, 8, "rgba(255,255,255,0.8)"); }
}

function drawHealth(p, now) {
    const ctx = p.ctx, t = m.totals;
    frame(p);
    const mu = m.lines.reduce((a, l) => Math.max(a, l.u), 0), ren = (t.wind + t.solar) > 0 ? m.nodes.filter((n) => n.kind === "wind" || n.kind === "solar").reduce((a, n) => a + n.gen, 0) / Math.max(1, t.gen) : 0;
    const res = m.nodes.filter((n) => n.t === "gen" && !n.tripped).reduce((a, n) => a + CAP[n.kind], 0) - t.demand;
    ring(ctx, 62, p.h / 2 - 4, 30, clamp(res / 1200, 0, 1), String(Math.round(res)), "RESERVE MW", res < 300 ? C.red : C.green);
    ring(ctx, 160, p.h / 2 - 4, 30, mu / 1.2, Math.round(mu * 100) + "%", "MAX LINE", mu > 1 ? C.red : mu > 0.85 ? C.amber : C.cyan);
    ring(ctx, 258, p.h / 2 - 4, 30, ren, Math.round(ren * 100) + "%", "RENEWABLE", C.green);
    const open = m.lines.filter((l) => !l.closed).length;
    text(ctx, open + " OPEN", 346, p.h / 2 - 12, 14, open ? C.red : C.green, "center");
    text(ctx, m.trips + " TRIPS", 346, p.h / 2 + 8, 11, C.dim, "center");
}

window.addEventListener("ready", () => {
    const root = document.canvas;
    root.style.backgroundColor = "#03080c";
    build();
    log("GRID OPERATIONS ONLINE", 0);
    const pos = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    root.addEventListener("mousedown", (e) => {
        const [x, y] = pos(e), p = P.net, lx = x - p.x, ly = y - p.y;
        for (const b of st.buttons) if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h) { sfx("ui", { name: "click" }); b.fn(); return; }
        for (const h of st.hits) if (Math.hypot(lx - h.x, ly - h.y) < h.r) {
            sfx("breaker", { closed: !(h.line ? h.line.closed : h.gen.tripped === false) });
            if (h.line) { h.line.closed = !h.line.closed; if (h.line.closed) fxs.push({ k: "wave", l: h.line, t: nowSec() }); h.line.tripped = false; h.line.ot = 0; log("BREAKER " + h.line.a.id + "-" + h.line.b.id + (h.line.closed ? " CLOSED" : " OPENED") + " BY OPERATOR", 1); }
            else { h.gen.tripped = !h.gen.tripped; log(h.gen.name + (h.gen.tripped ? " TRIPPED BY OPERATOR" : " RESTARTED"), 1); }
            return;
        }
    });
    window.GRID = { m, st, G };
    m.hour = 6;
    let last = Date.now(), frames = 0, fpsT = last, hist = 0;
    const loop = () => {
        requestAnimationFrame(loop);
        const nowMs = Date.now(), dt = Math.min(0.05, (nowMs - last) / 1000), now = nowMs / 1000; last = nowMs; frames++;
        if (nowMs - fpsT >= 1000) { st.fps = frames; frames = 0; fpsT = nowMs; console.log("[grid] fps " + st.fps); }
        const prev = m.hour;
        m.hour += dt * 24 / DAY;
        if (m.hour >= 24) { m.hour -= 24; st.day++; reset(); log("NEW DAY", 0); }
        const h = m.hour;
        m.heat = st.heatForce ? 1.3 : st.auto ? 1 + 0.3 * Math.exp(-Math.pow((h - 18.4) / 1.5, 2)) : 1;
        if (st.auto && prev < 20.4 && h >= 20.4) { st.restoreT = 0.01; log("RESTORATION ORDERED", 0); }
        G.solve(m, now);
        let n = 0; while (G.protect(m, dt, log) && n++ < 6) G.solve(m, now);
        const openN = m.lines.filter((q) => !q.closed).length;
        if (st.restoreT > 0) {
            if (!st.openAtStart) st.openAtStart = Math.max(1, openN);
            m.scale = 0.5 + 0.5 * (1 - openN / st.openAtStart);
        } else { st.openAtStart = 0; m.scale += (1 - m.scale) * Math.min(1, dt * 0.8); }
        if (st.restoreT > 0) {
            st.restoreT += dt;
            if (st.restoreT > 0.9) { st.restoreT = 0.01; let l = null, best = 1e9;
            for (const q of m.lines) if (!q.closed) {   // the operators close the line that keeps every other one the least loaded
                q.closed = true; G.solve(m, now); const mu = m.lines.reduce((x, y) => Math.max(x, y.u), 0); q.closed = false;
                if (mu < best) { best = mu; l = q; }
            }
            G.solve(m, now); const g = m.nodes.find((q) => q.t === "gen" && q.tripped); if (l) { l.closed = true; l.tripped = false; l.ot = 0; l.grace = 2.5; fxs.push({ k: "wave", l, t: now }); sfx("close", { line: l.a.id + "-" + l.b.id }); log("BREAKER " + l.a.id + "-" + l.b.id + " CLOSED", 0); } else if (g) { g.tripped = false; log(g.name + " RESTARTED", 0); } else { st.restoreT = 0; log("GRID RESTORED", 0); } }
        }
        for (const l of m.lines) { if (!l.closed && l.tripped && !l.fxDone) { l.fxDone = true; fxs.push({ k: "burst", l, t: now }); sfx("trip", { line: l.a.id + "-" + l.b.id, mw: Math.abs(l.flow) }); } if (l.closed) l.fxDone = false; }
        for (const n of m.nodes) if (n.t === "load") { const dark = n.f < 0.05; if (n.wasDark && !dark) { fxs.push({ k: "lit", n, t: now }); sfx("restored", { city: n.name }); } if (!n.wasDark && dark && n.wasDark !== undefined) sfx("blackout", { city: n.name }); n.wasDark = dark; }
        sfx("grid", { freq: st.freq, gen: m.totals.gen, demand: m.totals.demand, shed: m.totals.shed, hour: m.hour });
        m.freqDip *= Math.exp(-dt / 3);
        const shedF = m.totals.demand > 0 ? m.totals.shed / m.totals.demand : 0;
        const target = 50 - 2.4 * shedF - m.freqDip + 0.03 * Math.sin(now * 3.1) + 0.02 * Math.sin(now * 7.7);
        st.freq += (target - st.freq) * Math.min(1, dt * 6);
        if (nowMs - hist > 60) { hist = nowMs; st.freqHist.shift(); st.freqHist.push(st.freq); }
        const idx = Math.floor(h * 4); if (idx !== st.lastIdx) { st.lastIdx = idx; st.actual[idx] = [m.totals.served, m.totals.demand]; if (idx === 0) st.actual.fill(null), st.actual[0] = [m.totals.served, m.totals.demand]; }
        else if (st.actual[idx]) st.actual[idx] = [m.totals.served, m.totals.demand];
        drawBg(P.bg, st.streams); drawTop(P.top, now); drawFreq(P.freq, now); drawMix(P.mix, now); drawLog(P.log, now);
        drawNet(P.net, now); drawFore(P.fore, now); frame(P.heat); drawGrid3(now, dt); drawHealth(P.health, now);
    };
    /* the day already started : fill the actual curve before 6 h from the profile */
    for (let i = 0; i < 24; i++) { const v = G.profile(i / 4) * peak(); st.actual[i] = [v, v]; }
    requestAnimationFrame(loop);
});
})();
