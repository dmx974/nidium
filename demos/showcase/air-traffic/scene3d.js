/*
 * The 3D airspace of the air traffic room : a terrain with relief, a stick from the ground to each aircraft at its
 * altitude, the radar sweep and the range rings on the ground, a warning cone for each conflict.
 * Used by air.js (its own panel) and by the situation wall. One instance of the state per CRGL.Scene : AIR3.make().
 */
(function() {
"use strict";
const { C, rad, pad, text } = window.HUD;
const RW = [{ n: "27L", y: 0.9 }, { n: "27R", y: -0.9 }];
window.AIR3 = { make() {
let T3 = null, tmesh = null, lmesh = null, camA = 0.5;
/* ---- the 3D airspace : a terrain, a stick from the ground to each aircraft at its altitude, the sweep on the ground */
const TH = (x, y) => { const d = Math.hypot(x, y), k = Math.max(0, (d - 22) / 100); return 1100 * k * k * (0.55 + 0.45 * Math.sin(x * 0.09 + 1.3) * Math.cos(y * 0.07 - 0.4) + 0.25 * Math.sin(x * 0.23 + y * 0.19)); };
const VS = 0.000028, HS = 1 / 125;
const W3 = (x, y, alt) => [x * HS, alt * VS, -y * HS];
const TVS = 0.00012, G3W = (x, y) => [x * HS, TH(x, y) * TVS, -y * HS];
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
/* d : { acs, conflicts, sweep, sel }. v : the CRGL.Scene, ctx : the 2D overlay (cw x ch) for the labels */
function draw(v, ctx, cw, ch, d, now, dt) {
    const { acs, conflicts } = d, state = d;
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
    ctx.clearRect(0, 0, cw, ch);
    let nl = 0; for (const a of acs) { if (!hot.has(a.id) && a.id !== state.sel) continue; if (a.id !== state.sel && ++nl > 5) break; if (a.parked || a.landed) continue; const sp = CRGL.project(vp, (() => { const g = G3W(a.x, a.y); return [g[0], g[1] + a.alt * VS + 0.004, g[2]]; })(), v.w, v.h); if (sp[2] > 0) text(ctx, a.call + "  FL" + Math.round(a.alt / 30.48 / 10), sp[0] + 8, sp[1] - 8, 10, hot.has(a.id) ? C.red : C.cyan); }
    text(ctx, "SWEEP  " + pad(Math.round(state.sweep / rad) % 360, 3), 14, ch - 17, 10, C.dim);
    text(ctx, "VERTICAL SCALE x6   RINGS 30 KM", cw - 14, ch - 17, 10, C.dim, "right");
}
return { draw, G3W };
} };
})();
