/*
 * The 3D globe of the cyber operations room : a lit sphere with a rim light, graticule, land points, attack arcs
 * with their trail, impact rings, the HQ beam and the breach paths. Used by soc.js (its own panel) and by the
 * situation wall. One instance of the state per CRGL.Scene : CYBER3.make().
 */
(function() {
"use strict";
const { C, pad, clamp, text } = window.HUD;
const CITIES = [
    ["LDN", -0.1, 51.5], ["MOW", 37.6, 55.7], ["WAS", -77, 38.9], ["PEK", 116.4, 39.9], ["TYO", 139.7, 35.7], ["SYD", 151.2, -33.9], ["CAI", 31.2, 30],
    ["RIO", -43.2, -22.9], ["SIN", 103.8, 1.35], ["REK", -21.9, 64.1], ["LOS", 3.4, 6.5], ["BOM", 72.9, 19.1], ["LAX", -118.2, 34], ["JNB", 28, -26.2],
    ["MEX", -99.1, 19.4], ["DXB", 55.3, 25.2], ["SEL", 127, 37.5], ["BER", 13.4, 52.5], ["TOR", -79.4, 43.7], ["BUE", -58.4, -34.6], ["IST", 29, 41]
];
const HQ = CITIES[0];
function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}
const D2R = Math.PI / 180;
const sph = (lon, lat) => [Math.cos(lat * D2R) * Math.sin(lon * D2R), Math.sin(lat * D2R), Math.cos(lat * D2R) * Math.cos(lon * D2R)];
let LAND_PTS = [];
function makeLand() {
    LAND_PTS = [];
    for (let lat = -78; lat <= 80; lat += 2.4) { const step = 2.4 / Math.max(0.15, Math.cos(lat * D2R)); for (let lon = -180; lon < 180; lon += step) if (window.LAND.some((q) => inPoly(lon, lat, q))) LAND_PTS.push(sph(lon, lat)); }
}
const TYPE_RGB = [[1, 0.69, 0.23], [1, 0.25, 0.25], [0.78, 0.57, 1], [0.31, 0.89, 1], [0.27, 0.94, 0.55]];
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const slerp = (a, b, u) => { const d = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1), om = Math.acos(d), so = Math.sin(om) || 1, x = Math.sin((1 - u) * om) / so, y = Math.sin(u * om) / so; return [a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y]; };

const STEP = [2, 5, 8, 11, 15, 21, 27];       // start time of each stage in the cycle
window.CYBER3 = { CITIES, HQ, STEP, sph, slerp, norm3, TYPE_RGB, makeLand, make() {
const bat = { pts: null, lines: null, tris: null };
let yaw = 0, camVP = null;
/* d : { arcs, impacts, phase, types }. v : the CRGL.Scene, ctx : the 2D overlay (cw x ch) for the labels */
function draw(v, ctx, cw, ch, d, now, dt) {
    const st = d;
    if (!bat.pts) { bat.pts = new CRGL.Batch(9000); bat.lines = new CRGL.Batch(9000); bat.tris = new CRGL.Batch(2000); bat.inst = new CRGL.Instances(64); }
    const breach = st.phase > 8 && st.phase < 32;
    const target = breach ? 0.05 : now * 0.12;
    if (breach) yaw += (target - yaw) * Math.min(1, dt * 1.2); else { const d = ((target - yaw) % 6.2832 + 9.4248) % 6.2832 - 3.1416; yaw += d * Math.min(1, dt * 1.2); }
    const tilt = 0.62, D = d.D || 3.35;
    const eye = [Math.sin(yaw) * Math.cos(tilt) * D, Math.sin(tilt) * D, Math.cos(yaw) * Math.cos(tilt) * D];
    const c = norm3(eye);
    const proj = CRGL.mat.perspective(0.62, v.w / v.h, 0.5, 10), vm = CRGL.mat.lookAt(eye, [0, 0, 0], [0, 1, 0]);
    camVP = CRGL.mat.mul(proj, vm);
    v.begin(0.012, 0.045, 0.065, 1); v.setVP(camVP);
    const vis = (p) => { const d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2]; return d > 0 || (p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - d * d) > 1; };
    /* camera facing basis */
    const rt = norm3([c[2], 0, -c[0]]), up = [c[1] * rt[2] - c[2] * rt[1], c[2] * rt[0] - c[0] * rt[2], c[0] * rt[1] - c[1] * rt[0]];
    const ring = (r) => (a) => [(rt[0] * Math.cos(a) + up[0] * Math.sin(a)) * r, (rt[1] * Math.cos(a) + up[1] * Math.sin(a)) * r, (rt[2] * Math.cos(a) + up[2] * Math.sin(a)) * r];
    /* the body : a lit sphere with a rim light, the cities as small emissive spheres, then the halo */
    const T = bat.tris, I = bat.inst; I.clear();
    const R1 = ring(0.992), R2 = ring(1.0), R3 = ring(1.16);
    I.add(0, 0, 0, 0.994, 0.994, 0.994, 0.03, 0.12, 0.18, 1, 0);
    for (const ct of CITIES) { const p = sph(ct[1], ct[2]); I.add(p[0] * 1.004, p[1] * 1.004, p[2] * 1.004, 0.012, 0.012, 0.012, 1, 0.85, 0.4, 1, 1.2); }
    v.setLight([c[0] - 0.5 * rt[0] + 0.5 * up[0] + 0.4 * c[0], c[1] - 0.5 * rt[1] + 0.5 * up[1] + 0.4 * c[1], c[2] - 0.5 * rt[2] + 0.5 * up[2] + 0.4 * c[2]], [0, 0, 0], 2);
    v.instances("sphere", I, { rim: [0.04, 0.26, 0.4] });
    T.clear();
    for (let i = 0; i < 64; i++) { const a = i / 64 * 6.2832, b = (i + 1) / 64 * 6.2832, p = R2(a), q = R2(b), pp = R3(a), qq = R3(b), In = [0.1, 0.55, 0.75, 0.5], Out = [0, 0, 0, 0]; T.tri(p, q, pp, In, In, Out); T.tri(q, qq, pp, In, Out, Out); }
    v.draw(T, "tris", true);
    /* the graticule */
    const L = bat.lines; L.clear();
    const gc = [0.1, 0.4, 0.55, 0.32];
    for (let lon = -180; lon < 180; lon += 20) { let prev = null; for (let lat = -80; lat <= 80; lat += 5) { const p = sph(lon, lat); if (prev && vis(p) && vis(prev)) L.line(prev, p, gc); prev = p; } }
    for (let lat = -60; lat <= 60; lat += 20) { let prev = null; for (let lon = -180; lon <= 180; lon += 5) { const p = sph(lon, lat); if (prev && vis(p) && vis(prev)) L.line(prev, p, gc); prev = p; } }
    v.draw(L, "lines", true);
    /* the land, a few points twinkling */
    const Pn = bat.pts; Pn.clear();
    for (let i = 0; i < LAND_PTS.length; i++) {
        const p = LAND_PTS[i], d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
        if (d < 0.02) continue;
        const tw = 0.7 + 0.3 * Math.sin(now * 2 + i * 1.7), a = (0.25 + 0.55 * d) * tw;
        Pn.point(p, [0.2, 0.75, 0.95, a], 2.4 + d * 1.6);
    }
    const hq = sph(HQ[1], HQ[2]);
    /* the arcs, with their trail and head */
    L.clear();
    for (const a of st.arcs) {
        const k = (now - a.t0) / a.dur; if (k >= 1) continue;
        const e = k * k * (3 - 2 * k), A = sph(a.a[1], a.a[2]), B = sph(a.b[1], a.b[2]), ang = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1)), h = 0.08 + 0.3 * ang / Math.PI, col = TYPE_RGB[a.type];
        let prev = null;
        for (let q = 0; q <= 40; q++) {
            const u = e * q / 40, p = slerp(A, B, u), r = 1.005 + h * Math.sin(u * Math.PI), P3 = [p[0] * r, p[1] * r, p[2] * r];
            if (prev && vis(P3) && vis(prev)) { const al = 0.15 + 0.7 * q / 40; L.line(prev, P3, [col[0], col[1], col[2], al]); }
            if (q === 40 && vis(P3)) { Pn.point(P3, [col[0], col[1], col[2], 0.7], 16); Pn.point(P3, [1, 1, 1, 1], 6); }
            prev = P3;
        }
        /* the full path, very faint */
        prev = null;
        for (let q = 0; q <= 24; q++) { const u = q / 24, p = slerp(A, B, u), r = 1.005 + h * Math.sin(u * Math.PI), P3 = [p[0] * r, p[1] * r, p[2] * r]; if (prev && vis(P3) && vis(prev)) L.line(prev, P3, [col[0], col[1], col[2], 0.07]); prev = P3; }
    }
    /* impacts : rings on the ground, and a beam for the breach */
    for (const im of st.impacts) {
        const a = (now - im.t) / (im.big ? 1.4 : 0.9), col = im.rgb || [1, 1, 1], p = im.p; if (!p) continue;
        const t1 = norm3([-p[2], 0, p[0]]), t2 = [p[1] * t1[2] - p[2] * t1[1], p[2] * t1[0] - p[0] * t1[2], p[0] * t1[1] - p[1] * t1[0]], rr = 0.01 + a * (im.big ? 0.22 : 0.09);
        for (let q = 0; q < 28; q++) { const th = q / 28 * 6.2832, pt = norm3([p[0] + (t1[0] * Math.cos(th) + t2[0] * Math.sin(th)) * rr, p[1] + (t1[1] * Math.cos(th) + t2[1] * Math.sin(th)) * rr, p[2] + (t1[2] * Math.cos(th) + t2[2] * Math.sin(th)) * rr]); if (vis(pt)) Pn.point([pt[0] * 1.004, pt[1] * 1.004, pt[2] * 1.004], [col[0], col[1], col[2], 1 - a], 3.5); }
        if (im.big && vis(p)) L.line([p[0], p[1], p[2]], [p[0] * (1 + 0.5 * (1 - a)), p[1] * (1 + 0.5 * (1 - a)), p[2] * (1 + 0.5 * (1 - a))], [1, 0.3, 0.3, 1 - a]);
    }
    /* the HQ : a beam and pulses */
    const ph = (now * 0.7) % 1;
    L.line(hq, [hq[0] * 1.35, hq[1] * 1.35, hq[2] * 1.35], [1, 0.7, 0.2, 0.9], [1, 0.7, 0.2, 0]);
    { const t1 = norm3([-hq[2], 0, hq[0]]), t2 = [hq[1] * t1[2] - hq[2] * t1[1], hq[2] * t1[0] - hq[0] * t1[2], hq[0] * t1[1] - hq[1] * t1[0]]; for (let q = 0; q < 32; q++) { const th = q / 32 * 6.2832, rr = 0.02 + ph * 0.12, pt = norm3([hq[0] + (t1[0] * Math.cos(th) + t2[0] * Math.sin(th)) * rr, hq[1] + (t1[1] * Math.cos(th) + t2[1] * Math.sin(th)) * rr, hq[2] + (t1[2] * Math.cos(th) + t2[2] * Math.sin(th)) * rr]); if (vis(pt)) Pn.point([pt[0] * 1.004, pt[1] * 1.004, pt[2] * 1.004], [1, 0.7, 0.2, 1 - ph], 3.5); } }
    /* the breach in 3D : a steady path from each source to the HQ, pulses running along it, and shock rings that grow with the kill chain */
    if (breach) {
        const stage = STEP.filter((q) => st.phase >= q).length, pulse = 0.55 + 0.4 * Math.sin(now * 9);
        for (let k = 1; k <= 3; k++) {
            const A = sph(CITIES[k][1], CITIES[k][2]), B = hq, ang = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1)), h = 0.1 + 0.3 * ang / Math.PI;
            const pts = [];
            for (let q = 0; q <= 40; q++) { const u = q / 40, p = slerp(A, B, u), r = 1.005 + h * Math.sin(u * Math.PI); pts.push([p[0] * r, p[1] * r, p[2] * r]); }
            for (let q = 1; q <= 40; q++) {
                if (vis(pts[q]) && vis(pts[q - 1])) {
                    L.line(pts[q - 1], pts[q], [1, 0.35, 0.25, 1]);
                    for (let j = 0; j < 4; j++) { const f = j / 4, p = [pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * f, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * f, pts[q - 1][2] + (pts[q][2] - pts[q - 1][2]) * f]; Pn.point(p, [1, 0.28, 0.18, 0.35 + 0.3 * pulse], 8); }
                }
            }
            for (let j = 0; j < 3; j++) { const u = ((now * (0.35 + 0.1 * stage) + j / 3 + k * 0.17) % 1), i = Math.min(39, Math.floor(u * 40)), f = u * 40 - i, p0 = pts[i], p1 = pts[i + 1], p = [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f]; if (vis(p)) { Pn.point(p, [1, 0.3, 0.2, 1], 30); Pn.point(p, [1, 0.8, 0.6, 1], 14); Pn.point(p, [1, 1, 1, 1], 7); } }
        }
        const t1 = norm3([-hq[2], 0, hq[0]]), t2 = [hq[1] * t1[2] - hq[2] * t1[1], hq[2] * t1[0] - hq[0] * t1[2], hq[0] * t1[1] - hq[1] * t1[0]];
        for (let k = 0; k < 3; k++) {
            const ph2 = (now * 0.6 + k / 3) % 1, rr = 0.03 + ph2 * (0.22 + 0.05 * stage);
            for (let q = 0; q < 48; q++) { const th = q / 48 * 6.2832, pt = norm3([hq[0] + (t1[0] * Math.cos(th) + t2[0] * Math.sin(th)) * rr, hq[1] + (t1[1] * Math.cos(th) + t2[1] * Math.sin(th)) * rr, hq[2] + (t1[2] * Math.cos(th) + t2[2] * Math.sin(th)) * rr]); if (vis(pt)) Pn.point([pt[0] * 1.004, pt[1] * 1.004, pt[2] * 1.004], [1, 0.25, 0.2, 1 - ph2], 4); }
        }
        const bl = 1.3 + 0.12 * stage; L.line(hq, [hq[0] * bl, hq[1] * bl, hq[2] * bl], [1, 0.2, 0.2, 1], [1, 0.2, 0.2, 0]);
    }
    v.draw(L, "lines", true); v.draw(Pn, "points", true);
    v.end();
    /* the labels */
    ctx.clearRect(0, 0, cw, ch);
    const sp = CRGL.project(camVP, [hq[0] * 1.36, hq[1] * 1.36, hq[2] * 1.36], v.w, v.h);
    if (sp[2] > 0 && vis(hq)) { text(ctx, "HQ  LONDON", sp[0] + 8, sp[1], 11, C.amber); }
    d.types.forEach((t, i) => { ctx.fillStyle = t.col; ctx.fillRect(14 + i * 100, ch - 22, 8, 8); text(ctx, t.n, 28 + i * 100, ch - 17, 10, C.dim); });
    text(ctx, "ORBIT  " + pad(((yaw / D2R) % 360 + 360) % 360, 3) + "  TILT 36", cw - 14, ch - 17, 10, C.dim, "right");
}
return { draw };
} };
})();
