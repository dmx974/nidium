/*
 * The Earth of the mission control room : a procedural planet (WebGL 2, the shared control-rooms-gl.js), the planned arc
 * and the part flown, three orbits, the launch sites, the vehicle, and a 2D layer with the labels. Used by mission.js
 * (its own panel) and by the situation wall. One instance of the state per CRGL.Scene : MISSION3.make().
 */
(function() {
"use strict";
const C = { cyan: "#4fe3ff", amber: "#ffb13b", green: "#46f08c", text: "rgba(185,236,248,0.9)", dim: "rgba(150,210,225,0.5)" };
const rad = Math.PI / 180;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pad = (n, l) => { let s = String(Math.floor(Math.abs(n))); while (s.length < l) s = "0" + s; return s; };
function text(ctx, s, x, y, size, color, align) {
    ctx.fontSize = size; ctx.fillStyle = color; ctx.textAlign = align || "left"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y);
}
/* the flight */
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
/* ---- the globe : WebGL 2 (the shared control-rooms-gl.js), a procedural Earth with day and night, city lights and an atmosphere.
   The trajectory, the orbits, the launch sites and the vehicle are drawn in 3D on it, the labels and the rings in a 2D layer above */
const GLOBE = { lat: 34, lon: -48, D: 4.1, fov: 0.62, R: 280 };
const SITES = [["CAPE", 28.5, -80.6], ["BERMUDA", 32.3, -64.7], ["AZORES", 38.7, -27.2], ["CANARIES", 28.3, -15.4]];
const gb = { t0: Date.now() / 1000 };
/* the rows of the matrix body -> world : the view is centered on (lat, lon), the Earth turns slowly */
function earthMatrix(now) {
    const la0 = GLOBE.lat * rad, lo0 = (GLOBE.lon + (now - gb.t0) * 0.3) * rad, sl = Math.sin(la0), cl = Math.cos(la0), so = Math.sin(lo0), co = Math.cos(lo0);
    return [[-so, co, 0], [-sl * co, -sl * so, cl], [cl * co, cl * so, sl]];
}
function wv(M, lat, lon, r) {
    const la = lat * rad, lo = lon * rad, b0 = Math.cos(la) * Math.cos(lo), b1 = Math.cos(la) * Math.sin(lo), b2 = Math.sin(la);
    return [r * (M[0][0] * b0 + M[0][1] * b1 + M[0][2] * b2), r * (M[1][0] * b0 + M[1][1] * b1 + M[1][2] * b2), r * (M[2][0] * b0 + M[2][1] * b1 + M[2][2] * b2)];
}

window.MISSION3 = { Flight, make() {
const gb2 = {};
/* d : { t } (seconds from the launch). v : the CRGL.Scene, ctx : the 2D overlay (cw x ch). opt.compact : no rings, no readouts (a tile of the wall) */
function draw(v, ctx, cw, ch, d, now, opt) {
    const t = d.t, D = GLOBE.D;
    opt = opt || {};
    if (!gb.L) { gb.L = new CRGL.Batch(2000); gb.P = new CRGL.Batch(300); gb.I = new CRGL.Instances(32); }
    const eye = [0, 0, D], vp = CRGL.mat.mul(CRGL.mat.perspective(GLOBE.fov, v.w / v.h, 0.5, 12), CRGL.mat.lookAt(eye, [0, 0, 0], [0, 1, 0]));
    const R = GLOBE.R = (v.h / 2) * Math.tan(Math.asin(1 / D)) / Math.tan(GLOBE.fov / 2), cx = v.w / 2, cy = v.h / 2;
    const M = earthMatrix(now), mg = new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]);
    const sa = now * 0.04, sun = [0.85, 0.3, 0.45 + 0.3 * Math.sin((now - gb.t0) * 0.05)];
    v.begin(0.01, 0.03, 0.045, 1); v.setVP(vp, eye); v.setLight(sun, [0, 0, 0], 2);
    v.planet([0, 0, 0], 1, mg, sun, now - gb.t0);
    const L = gb.L, Pn = gb.P, I = gb.I; L.clear(); Pn.clear(); I.clear();
    const rk = (alt) => 1.004 + Math.min(0.3, alt / 6371 * 5);
    /* the planned arc, dashed, and the part flown */
    const km = Flight.range(t);
    let prev = null;
    for (let i = 0; i <= 90; i++) {
        const tt = i / 90 * 480, pp = Flight.pos(Flight.range(tt)), q = wv(M, pp[0], pp[1], rk(Flight.alt(tt)));
        if (prev) { const fl = tt < t; if (fl) L.line(prev, q, [0.4, 1, 0.8, 1]); else if (i % 2) L.line(prev, q, [1, 0.69, 0.23, 0.85]); }
        prev = q;
    }
    /* orbits : three inclined rings, a satellite on each */
    [[0.5, 0.3, 1.17, 0.35], [-0.9, 1.4, 1.26, -0.25], [1.2, 2.4, 1.36, 0.18]].forEach((o, k) => {
        const inc = o[0], node = o[1], r = o[2], sp = o[3], ci = Math.cos(inc), si = Math.sin(inc), cn = Math.cos(node), sn = Math.sin(node);
        const at = (a) => { const x = Math.cos(a) * r, y = Math.sin(a) * r, y2 = y * ci, z2 = y * si; return [x * cn - y2 * sn, x * sn + y2 * cn, z2]; };
        let pv = at(0);
        for (let i = 1; i <= 64; i++) { const q = at(i / 64 * 6.2832); L.line([pv[0], pv[2], pv[1]], [q[0], q[2], q[1]], [0.31, 0.89, 1, 0.22]); pv = q; }
        const a = now * sp + k * 2, q = at(a);
        I.add(q[0], q[2], q[1], 0.012, 0.012, 0.012, 0.8, 1, 1, 1, 1.4);
    });
    for (const s of SITES) { const q = wv(M, s[1], s[2], 1.004); I.add(q[0], q[1], q[2], 0.012, 0.012, 0.012, 1, 0.69, 0.23, 1, 1.6); }
    const [la, lo] = Flight.pos(km), ship = wv(M, la, lo, rk(Flight.alt(t)));
    if (t > -2) { I.add(ship[0], ship[1], ship[2], 0.02, 0.02, 0.02, 0.3, 1, 0.55, 1, 1.8); Pn.point(ship, [0.3, 1, 0.55, 0.8], 22); }
    v.instances("sphere", I);
    v.draw(L, "lines", true); v.draw(Pn, "points", true);
    v.end();
    /* the 2D layer : rotating rings, a sweep and a crosshair around the globe, the labels */
    ctx.clearRect(0, 0, cw, ch);
    ctx.lineWidth = 1;
    if (!opt.compact) {
    ctx.strokeStyle = "rgba(79,227,255,0.5)"; ctx.beginPath();
    for (let k = 0; k < 120; k++) { const a = now * 0.15 + k * 6.2832 / 120, l = k % 10 ? 5 : 11; ctx.moveTo(cx + Math.cos(a) * (R + 14), cy + Math.sin(a) * (R + 14)); ctx.lineTo(cx + Math.cos(a) * (R + 14 + l), cy + Math.sin(a) * (R + 14 + l)); }
    ctx.stroke();
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 2;
    for (let k = 0; k < 4; k++) { const a = -now * 0.4 + k * 1.5708; ctx.beginPath(); ctx.arc(cx, cy, R + 36, a, a + 0.6); ctx.stroke(); }
    ctx.strokeStyle = "rgba(255,177,59,0.6)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R + 50, now * 0.7, now * 0.7 + 2.2); ctx.stroke();
    ctx.strokeStyle = "rgba(79,227,255,0.25)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - R - 60, cy); ctx.lineTo(cx + R + 60, cy); ctx.moveTo(cx, cy - R - 60); ctx.lineTo(cx, cy + R + 60); ctx.stroke();
    }
    const front = (w) => w[2] > 1 / D + 0.02;
    for (const s of SITES) {
        const w = wv(M, s[1], s[2], 1.004);
        if (!front(w)) continue;
        const q = CRGL.project(vp, w, v.w, v.h), pp = (now * 0.8 + q[0]) % 1;
        ctx.strokeStyle = "rgba(255,177,59," + (1 - pp) + ")"; ctx.beginPath(); ctx.arc(q[0], q[1], 3 + pp * 9, 0, 6.2832); ctx.stroke();
        text(ctx, s[0], q[0] + 7, q[1], 10, C.amber);
    }
    if (t > -2 && front(ship)) {
        const q = CRGL.project(vp, ship, v.w, v.h), r = 8 + 2 * Math.sin(Date.now() / 150);
        ctx.strokeStyle = C.green; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 6.2832); ctx.stroke();
        ctx.fillStyle = C.green; ctx.fillRect(q[0] + 12, q[1] - 14, 1, 14);
        text(ctx, "VEGA-7", q[0] + 16, q[1] - 14, 11, C.green);
    }
    if (opt.compact) return;
    const x = 20, y = v.h - 74;
    text(ctx, "LAT  " + la.toFixed(2), x, y, 12, C.text); text(ctx, "LON  " + lo.toFixed(2), x, y + 18, 12, C.text);
    text(ctx, "DOWNRANGE " + Math.round(km) + " KM", x, y + 36, 12, C.text); text(ctx, "ALT " + Flight.alt(t).toFixed(1) + " KM", x, y + 54, 12, C.text);
}
return { draw };
} };
})();
