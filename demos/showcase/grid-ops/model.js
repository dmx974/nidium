/*
 * The power grid model : generators, substations and loads joined by lines with breakers. Each frame the
 * islands are found, the generation is dispatched by merit order (load is shed when it isn't enough) and a
 * DC power flow gives the flow in every line. A line that stays over its rating trips : this is the cascade.
 */
(function() {
"use strict";
const NODES = [
    { id: "G1", t: "gen", name: "ARGON NUCLEAR", kind: "nuclear", x: 0.1, y: 0.2 },
    { id: "G2", t: "gen", name: "HELIX GAS", kind: "gas", x: 0.09, y: 0.68 },
    { id: "G3", t: "gen", name: "CASCADE HYDRO", kind: "hydro", x: 0.34, y: 0.05 },
    { id: "G4", t: "gen", name: "NORTH WIND", kind: "wind", x: 0.9, y: 0.12 },
    { id: "G5", t: "gen", name: "SUNFIELD SOLAR", kind: "solar", x: 0.91, y: 0.86 },
    { id: "S1", t: "sub", name: "S1", x: 0.27, y: 0.3 }, { id: "S2", t: "sub", name: "S2", x: 0.26, y: 0.6 },
    { id: "S3", t: "sub", name: "S3", x: 0.5, y: 0.2 }, { id: "S4", t: "sub", name: "S4", x: 0.52, y: 0.5 },
    { id: "S5", t: "sub", name: "S5", x: 0.5, y: 0.8 }, { id: "S6", t: "sub", name: "S6", x: 0.75, y: 0.3 },
    { id: "S7", t: "sub", name: "S7", x: 0.76, y: 0.64 },
    { id: "L1", t: "load", name: "NORTHPORT", base: 380, x: 0.47, y: 0.07 }, { id: "L2", t: "load", name: "EASTFIELD", base: 480, x: 0.88, y: 0.47 },
    { id: "L3", t: "load", name: "CAPITAL", base: 900, x: 0.62, y: 0.6 }, { id: "L4", t: "load", name: "SOUTHBAY", base: 460, x: 0.34, y: 0.92 },
    { id: "L5", t: "load", name: "WESTHAVEN", base: 360, x: 0.12, y: 0.43 }, { id: "L6", t: "load", name: "MIDVALE", base: 320, x: 0.64, y: 0.3 }
];
const LINES = [
    ["G1", "S1", 1250], ["G2", "S2", 1000], ["G3", "S3", 640], ["G4", "S6", 650], ["G5", "S7", 500],
    ["S1", "S2", 450], ["S1", "S3", 600], ["S2", "S4", 600], ["S2", "S5", 520], ["S3", "S4", 600], ["S3", "S6", 550],
    ["S4", "S5", 600], ["S4", "S7", 650], ["S6", "S7", 450], ["S4", "S6", 500],
    ["S1", "L5", 450], ["S2", "L5", 350], ["S3", "L1", 500], ["S4", "L3", 1100], ["S5", "L4", 600], ["S7", "L2", 650], ["S6", "L6", 450], ["S4", "L6", 350]
];

function create() {
    const nodes = NODES.map((n) => Object.assign({ tripped: false, gen: 0, served: 0, demand: 0, f: 1, island: -1 }, n));
    const byId = {}; for (const n of nodes) byId[n.id] = n;
    const lines = LINES.map((l, i) => ({ i, a: byId[l[0]], b: byId[l[1]], rating: l[2], closed: true, tripped: false, ot: 0, flow: 0, u: 0 }));
    return { nodes, byId, lines, hour: 6, events: [], heat: 1, trips: 0, freqDip: 0 };
}
/* The daily profile of the demand, a fraction of the peak : a morning and an evening peak */
const profile = (h) => 0.55 + 0.17 * Math.exp(-Math.pow((h - 8.5) / 2.2, 2)) + 0.3 * Math.exp(-Math.pow((h - 19) / 2.6, 2));
const sun = (h) => Math.max(0, Math.sin(Math.PI * (h - 6) / 12));

function solve(m, now) {
    const { nodes, lines } = m;
    const wind = 500 * (0.45 + 0.4 * Math.sin(now / 9) + 0.1 * Math.sin(now / 2.3)), solar = 400 * sun(m.hour);
    const factor = profile(m.hour) * m.heat * (m.scale === undefined ? 1 : m.scale);
    for (const n of nodes) { n.gen = 0; n.island = -1; if (n.t === "load") { n.demand = n.base * factor; n.served = 0; } }
    for (const l of lines) l.flow = 0;
    /* the islands */
    let isl = 0; const adj = new Map(); for (const n of nodes) adj.set(n, []);
    for (const l of lines) if (l.closed) { adj.get(l.a).push([l.b, l]); adj.get(l.b).push([l.a, l]); }
    const comps = [];
    for (const n of nodes) {
        if (n.island >= 0) continue;
        const c = [n]; n.island = isl; const st = [n];
        while (st.length) { const u = st.pop(); for (const [v] of adj.get(u)) if (v.island < 0) { v.island = isl; c.push(v); st.push(v); } }
        comps.push(c); isl++;
    }
    let totalGen = 0, totalDemand = 0, totalServed = 0;
    const order = ["wind", "solar", "nuclear1", "hydro", "gas", "nuclear2"];
    for (const c of comps) {
        const gens = c.filter((n) => n.t === "gen" && !n.tripped), loads = c.filter((n) => n.t === "load");
        let D = 0; for (const n of loads) D += n.demand;
        totalDemand += D;
        const segs = [];
        for (const g of gens) {
            if (g.kind === "wind") segs.push([0, g, wind]); else if (g.kind === "solar") segs.push([1, g, solar]);
            else if (g.kind === "nuclear") { segs.push([2, g, 1000]); segs.push([5, g, 200]); }
            else if (g.kind === "hydro") segs.push([3, g, 600]); else if (g.kind === "gas") segs.push([4, g, 900]);
        }
        segs.sort((a, b) => a[0] - b[0]);
        let cap = 0; for (const s of segs) cap += s[2];
        const f = D > 0 ? Math.min(1, cap / D) : 1, need = D * f;
        let left = need;
        for (const s of segs) { const x = Math.min(s[2], left); s[1].gen += x; left -= x; }
        for (const n of loads) { n.served = n.demand * f; n.f = f; }
        totalServed += need; totalGen += need;
        if (c.length < 2) continue;
        /* the DC power flow : B theta = P, the first node is the reference */
        const idx = new Map(); c.forEach((n, i) => idx.set(n, i));
        const N = c.length, A = []; for (let i = 0; i < N; i++) A.push(new Array(N + 1).fill(0));
        for (const n of c) A[idx.get(n)][N] = n.t === "gen" ? n.gen : n.t === "load" ? -n.served : 0;
        for (const l of lines) if (l.closed && idx.has(l.a) && idx.has(l.b)) {
            const i = idx.get(l.a), j = idx.get(l.b), b = l.rating / 100;
            A[i][i] += b; A[j][j] += b; A[i][j] -= b; A[j][i] -= b;
        }
        const th = new Array(N).fill(0), M = N - 1;
        if (M > 0) {
            const R = []; for (let i = 1; i < N; i++) R.push(A[i].slice(1));
            for (let k = 0; k < M; k++) {
                let p = k; for (let i = k + 1; i < M; i++) if (Math.abs(R[i][k]) > Math.abs(R[p][k])) p = i;
                [R[k], R[p]] = [R[p], R[k]];
                if (Math.abs(R[k][k]) < 1e-9) continue;
                for (let i = k + 1; i < M; i++) { const q = R[i][k] / R[k][k]; for (let j = k; j <= M; j++) R[i][j] -= q * R[k][j]; }
            }
            for (let k = M - 1; k >= 0; k--) { let s = R[k][M]; for (let j = k + 1; j < M; j++) s -= R[k][j] * th[j + 1]; th[k + 1] = Math.abs(R[k][k]) < 1e-9 ? 0 : s / R[k][k]; }
        }
        for (const l of lines) if (l.closed && idx.has(l.a) && idx.has(l.b)) l.flow = (l.rating / 100) * (th[idx.get(l.a)] - th[idx.get(l.b)]);
    }
    for (const l of lines) l.u = l.closed ? Math.abs(l.flow) / l.rating : 0;
    m.totals = { gen: totalGen, demand: totalDemand, served: totalServed, shed: totalDemand - totalServed, wind, solar };
    return m;
}

/* The protection : a line over its rating for a while trips */
function protect(m, dt, log) {
    for (const l of m.lines) {
        if (!l.closed) continue;
        if (l.grace > 0) { l.grace -= dt; continue; }
        if (l.u > 1.04) l.ot += dt * Math.min(3, (l.u - 1) * 7); else l.ot = Math.max(0, l.ot - dt);
        if (l.ot > 1) { l.closed = false; l.tripped = true; l.ot = 0; m.trips++; l.seq = m.trips; m.freqDip += 0.12; log("LINE " + l.a.id + "-" + l.b.id + " TRIPPED  " + Math.round(Math.abs(l.flow)) + " MW / " + l.rating, 2); return true; }
    }
    return false;
}
window.GridModel = { create, solve, protect, profile, sun };
})();
