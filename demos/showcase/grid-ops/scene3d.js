/*
 * The 3D view of the grid operations room : a tower per node (height = MW), the lines as arcs colored by load, pulses
 * along the flow, a wave through the ground when a line trips. Used by grid.js (its own panel) and by the situation
 * wall. One instance of the state per CRGL.Scene : GRID3.make().
 */
(function() {
"use strict";
const { C, text } = window.HUD;
window.GRID3 = { make() {
/* ---- the grid in 3D : a tower per node (height = MW), the lines as arcs colored by load, pulses along the flow */
const G3 = { kcol: { nuclear: [0.31, 0.89, 1], gas: [1, 0.69, 0.23], hydro: [0.35, 0.66, 1], wind: [0.27, 0.94, 0.55], solar: [1, 0.88, 0.4] }, T: null, L: null, P: null, yaw: 0 };
const w3 = (n, h) => [(n.x - 0.5) * 2.1, h, (n.y - 0.5) * 1.7];
/* m : the GridModel, v : the CRGL.Scene, ctx : the 2D overlay (cw x ch) for the labels */
function draw(v, ctx, cw, ch, m, now, dt) {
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
    ctx.clearRect(0, 0, cw, ch);
    for (const n of m.nodes) { if (n.t === "sub") continue; const sp = CRGL.project(vp, w3(n, hs[n.id] + 0.07), v.w, v.h); if (sp[2] > 0) text(ctx, n.t === "gen" ? n.name.split(" ")[0] : n.name, sp[0], sp[1] - 4, 9, n.tripped || n.f < 0.05 ? C.red : C.text, "center"); }
    text(ctx, "GEN " + Math.round(m.totals.gen) + " MW", 14, ch - 17, 10, C.amber);
    text(ctx, "LOAD " + Math.round(m.totals.served) + " MW", 120, ch - 17, 10, C.cyan);
    text(ctx, "SHED " + Math.round(m.totals.shed) + " MW", cw - 14, ch - 17, 10, m.totals.shed > 1 ? C.red : C.dim, "right");
}
return { draw };
} };
})();
