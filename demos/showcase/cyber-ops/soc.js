/*
 * Security operations center : live attacks as arcs on a world map, a threat feed, a packet waterfall, a node graph
 * of a breach that spreads through the network and is contained, and the kill chain with its timeline. A scripted
 * incident of 60 s loops : the attackers probe, deliver, exploit, the breach spreads, the analysts isolate the hosts.
 */
(function() {
"use strict";
const { C, rad, pad, clamp, hash, panel, text, loader, ring, frame, drawBg, makeStreams } = window.HUD;
const sfx = (n, d) => { if (window.sfx) window.sfx(n, d); };
const CYCLE = 60;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const CITIES = [
    ["LDN", -0.1, 51.5], ["MOW", 37.6, 55.7], ["WAS", -77, 38.9], ["PEK", 116.4, 39.9], ["TYO", 139.7, 35.7], ["SYD", 151.2, -33.9], ["CAI", 31.2, 30],
    ["RIO", -43.2, -22.9], ["SIN", 103.8, 1.35], ["REK", -21.9, 64.1], ["LOS", 3.4, 6.5], ["BOM", 72.9, 19.1], ["LAX", -118.2, 34], ["JNB", 28, -26.2],
    ["MEX", -99.1, 19.4], ["DXB", 55.3, 25.2], ["SEL", 127, 37.5], ["BER", 13.4, 52.5], ["TOR", -79.4, 43.7], ["BUE", -58.4, -34.6], ["IST", 29, 41]
];
const HQ = CITIES[0];
const TYPES = [
    { n: "DDOS", col: C.amber, w: 3, texts: ["SYN FLOOD", "UDP AMPLIFICATION", "HTTP FLOOD"] },
    { n: "MALWARE", col: C.red, w: 2, texts: ["RANSOMWARE DROPPER", "TROJAN BEACON", "WORM PROPAGATION"] },
    { n: "PHISHING", col: "#c792ff", w: 2, texts: ["CREDENTIAL HARVEST", "SPEAR PHISH", "FAKE LOGIN PAGE"] },
    { n: "INTRUSION", col: C.cyan, w: 2, texts: ["SQL INJECTION", "SSH BRUTE FORCE", "RDP PROBE", "PATH TRAVERSAL"] },
    { n: "SCAN", col: C.green, w: 3, texts: ["PORT SWEEP", "VULN SCAN", "BANNER GRAB"] }
];
const st = { fps: 0, arcs: [], feed: [], counts: [0, 0, 0, 0, 0], total: 1284332, cols: [], colT: 0, lastSpawn: 0, impacts: [], phase: 0 };
const P = {};
let land = null, M = {};

/* ---- the breach : a graph of hosts */
const G = { nodes: [], edges: [], lastSpread: 0, zero: 0 };
function makeGraph(w, h) {
    const groups = [["DMZ", 0.5, 0.18, 8], ["SRV", 0.2, 0.55, 10], ["WKS", 0.55, 0.62, 16], ["IOT", 0.84, 0.4, 8]];
    G.nodes = []; let id = 0;
    groups.forEach((g, gi) => { for (let i = 0; i < g[3]; i++) { const a = hash(id * 3.1) * 6.2832, r = 18 + hash(id * 7.7) * 70; G.nodes.push({ id, g: gi, name: g[0] + "-" + pad(id + 100, 3), bx: g[1] * w + Math.cos(a) * r * (gi === 2 ? 1.5 : 1), by: g[2] * h + Math.sin(a) * r * 0.8, st: 0, t: 0, nb: [] }); id++; } });
    G.edges = [];
    for (const n of G.nodes) {
        const d = G.nodes.filter((o) => o !== n).map((o) => [o, Math.hypot(o.bx - n.bx, o.by - n.by)]).sort((a, b) => a[1] - b[1]);
        for (let k = 0; k < 2; k++) { const o = d[k][0]; if (!n.nb.includes(o)) { n.nb.push(o); o.nb.push(n); G.edges.push({ a: n, b: o, cut: false }); } }
    }
    /* the hubs join the groups together */
    for (let gi = 1; gi < 4; gi++) { const a = G.nodes.find((n) => n.g === 0), b = G.nodes.find((n) => n.g === gi); if (!a.nb.includes(b)) { a.nb.push(b); b.nb.push(a); G.edges.push({ a, b, cut: false }); } }
    G.zero = G.nodes.find((n) => n.g === 2).id;
}
function resetGraph() { for (const n of G.nodes) { n.st = 0; n.t = 0; } for (const e of G.edges) e.cut = false; }

const FEED_LEVELS = [["LOW", C.green], ["MED", C.amber], ["HIGH", C.red]];
function addFeed(type, a, b, now) {
    const sev = type === 1 || (st.phase > 10 && st.phase < 40 && Math.random() < 0.4) ? 2 : Math.random() < 0.4 ? 1 : 0;
    st.feed.unshift({ type, text: pick(TYPES[type].texts), a: a[0], b: b[0], sev, t: now, ip: Math.floor(rnd(11, 223)) + "." + Math.floor(rnd(0, 255)) + "." + Math.floor(rnd(0, 255)) + "." + Math.floor(rnd(1, 254)) });
    if (st.feed.length > 40) st.feed.pop();
    st.counts[type]++; st.total++;
    sfx(sev === 2 ? "attack-high" : "attack", { type: TYPES[type].n, severity: sev });
}
function spawnArc(now, breach) {
    let type = 0, tot = 0; for (const t of TYPES) tot += t.w;
    let r = Math.random() * tot; for (let i = 0; i < TYPES.length; i++) { r -= TYPES[i].w; if (r <= 0) { type = i; break; } }
    let a = pick(CITIES), b = pick(CITIES);
    if (breach) { a = CITIES[1 + Math.floor(Math.random() * 3)]; b = HQ; type = Math.random() < 0.6 ? 1 : 3; }
    if (a === b) return;
    st.arcs.push({ a, b, type, t0: now, dur: rnd(1.2, 2.4), breach });
}

function build() {
    const W = window.innerWidth, H = window.innerHeight, m = 16, gap = 10, top = 62, bottom = H - m, lw = 330, rw = 420;
    const root = document.canvas;
    P.bg = panel(root, 0, 0, W, H);
    st.streams = makeStreams(W, H, 60);
    P.top = panel(root, m, 10, W - 2 * m, 44);
    P.types = panel(root, m, top, lw, 160, "THREAT TYPES", "LAST 60 S");
    P.feed = panel(root, m, top + 170, lw, bottom - top - 170, "THREAT FEED", "LIVE");
    const cx = m + lw + gap, cw = W - m - rw - gap - cx;
    P.map = panel(root, cx, top, cw, 430, "GLOBAL ATTACK MAP", "21 SENSORS");
    P.water = panel(root, cx, top + 440, cw, 170, "PACKET WATERFALL", "PORTS / TIME");
    P.chain = panel(root, cx, top + 620, cw, bottom - top - 620, "KILL CHAIN", "INCIDENT 2291");
    P.graph = panel(root, W - m - rw, top, rw, 430, "HOST GRAPH", "44 HOSTS");
    P.inc = panel(root, W - m - rw, top + 440, rw, 190, "INCIDENT RESPONSE", "");
    P.sens = panel(root, W - m - rw, top + 640, rw, bottom - top - 640, "SENSOR GRID", "");
    makeGraph(rw - 20, 430 - 40);
    /* the land, as dots, baked once */
    const mw = cw - 24, mh = 430 - 46, s = Math.min(mw / 360, mh / 138);
    M = { s, ox: 12 + (mw - 360 * s) / 2, oy: 38 + (mh - 138 * s) / 2 };
    land = new Canvas(cw, 430);
    const lc = land.getContext("2d");
    for (let py = 0; py < 138 * s; py += 5) for (let px = 0; px < 360 * s; px += 5) {
        const lon = px / s - 180, lat = 80 - py / s;
        if (window.LAND.some((p) => inPoly(lon, lat, p))) { lc.fillStyle = "rgba(79,227,255," + (0.2 + 0.25 * hash(px * 0.05 + py * 0.11)) + ")"; lc.fillRect(M.ox + px, M.oy + py, 1.8, 1.8); }
    }
}
function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}
const mp = (c) => [M.ox + (c[1] + 180) * M.s, M.oy + (80 - c[2]) * M.s];

const LEVELS = [["LOW", C.green], ["GUARDED", C.cyan], ["ELEVATED", C.amber], ["HIGH", "#ff8a3d"], ["CRITICAL", C.red]];
function level() { const inf = G.nodes.filter((n) => n.st === 1).length; return inf > 14 ? 4 : inf > 6 ? 3 : inf > 0 ? 2 : st.phase > 8 && st.phase < 40 ? 1 : 0; }

function drawTop(p, now) {
    const ctx = p.ctx; frame(p);
    loader(ctx, 26, 22, 11, now);
    text(ctx, "SENTINEL // SECURITY OPERATIONS CENTER", 48, 22, 20, C.hi);
    const lv = LEVELS[level()];
    text(ctx, "THREAT LEVEL", 640, 22, 12, C.dim); text(ctx, lv[0], 740, 22, 16, lv[1]);
    for (let k = 0; k < 5; k++) { ctx.fillStyle = k <= level() ? lv[1] : C.dimLine; ctx.fillRect(850 + k * 18, 14, 14, 16); }
    text(ctx, "EVENTS " + st.total.toLocaleString("en-US"), 1000, 22, 13, C.text);
    for (let k = 0; k < 8; k++) { const h = 4 + 14 * Math.abs(Math.sin(now * 3.3 + k * 0.9)); ctx.fillStyle = k < 6 ? C.cyan : C.amber; ctx.fillRect(p.w - 230 + k * 7, 30 - h, 4, h); }
    text(ctx, st.fps + " FPS", p.w - 16, 22, 13, C.dim, "right");
}

function drawTypes(p, now) {
    const ctx = p.ctx; frame(p);
    const max = Math.max(20, ...st.counts);
    TYPES.forEach((t, i) => ring(ctx, 40 + i * 62, 78, 22, st.counts[i] / (max * 1.1), String(st.counts[i]), t.n === "INTRUSION" ? "INTR" : t.n === "PHISHING" ? "PHISH" : t.n, t.col));
    text(ctx, "RATE " + (st.rate || 0).toFixed(1) + " / S", 14, p.h - 14, 11, C.dim);
}

function drawFeed(p, now) {
    const ctx = p.ctx; frame(p);
    let y = 44;
    st.feed.forEach((f, i) => {
        if (y > p.h - 20) return;
        const slide = clamp((now - f.t) / 0.25, 0, 1), yy = y - (1 - slide) * 18, col = TYPES[f.type].col, sv = FEED_LEVELS[f.sev];
        ctx.globalAlpha = slide;
        ctx.fillStyle = f.sev === 2 ? "rgba(255,64,64,0.1)" : "rgba(79,227,255,0.04)"; ctx.fillRect(10, yy - 11, p.w - 20, 36);
        ctx.fillStyle = col; ctx.fillRect(10, yy - 11, 3, 36);
        text(ctx, TYPES[f.type].n, 20, yy, 10, col); text(ctx, f.text, 90, yy, 11, C.text);
        text(ctx, f.a + " > " + f.b, 20, yy + 16, 10, C.dim); text(ctx, f.ip, 130, yy + 16, 10, C.dim);
        text(ctx, sv[0], p.w - 18, yy, 10, sv[1], "right");
        if (f.sev === 2 && now - f.t < 1.5) { ctx.strokeStyle = C.red; ctx.strokeRect(10.5, yy - 10.5, p.w - 21, 35); }
        ctx.globalAlpha = 1;
        y += 40;
    });
}

function drawMap(p, now) {
    const ctx = p.ctx; frame(p);
    ctx.drawImage(land, 0, 0);
    ctx.fillStyle = "rgba(79,227,255,0.35)";
    for (const c of CITIES) { const q = mp(c); ctx.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3); }
    const hq = mp(HQ), ph = (now * 0.7) % 1;
    ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; ctx.globalAlpha = 1 - ph; ctx.beginPath(); ctx.arc(hq[0], hq[1], 5 + ph * 24, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(hq[0], hq[1], 5, 0, 6.2832); ctx.stroke(); text(ctx, "HQ", hq[0] + 9, hq[1] - 8, 10, C.amber);
    for (let i = st.arcs.length - 1; i >= 0; i--) {
        const a = st.arcs[i], k = (now - a.t0) / a.dur;
        const A = mp(a.a), B = mp(a.b), mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2 - Math.hypot(B[0] - A[0], B[1] - A[1]) * 0.28, col = TYPES[a.type].col;
        const at = (u) => { const q = 1 - u; return [q * q * A[0] + 2 * q * u * mx + u * u * B[0], q * q * A[1] + 2 * q * u * my + u * u * B[1]]; };
        if (k >= 1) { addFeed(a.type, a.a, a.b, now); st.impacts.push({ x: B[0], y: B[1], t: now, col, big: a.breach }); st.arcs.splice(i, 1); continue; }
        const e = k * k * (3 - 2 * k);
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.globalAlpha = 0.28; ctx.beginPath();
        for (let q = 0; q <= 24; q++) { const pt = at(e * q / 24); q ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]); } ctx.stroke(); ctx.globalAlpha = 1;
        const h = at(e); ctx.fillStyle = C.hi; ctx.fillRect(h[0] - 2, h[1] - 2, 4, 4);
        ctx.fillStyle = col; ctx.globalAlpha = 0.5; ctx.fillRect(h[0] - 4, h[1] - 4, 8, 8); ctx.globalAlpha = 1;
    }
    for (let i = st.impacts.length - 1; i >= 0; i--) {
        const q = st.impacts[i], a = (now - q.t) / (q.big ? 1.4 : 0.9);
        if (a > 1) { st.impacts.splice(i, 1); continue; }
        ctx.strokeStyle = q.col; ctx.globalAlpha = 1 - a; ctx.lineWidth = q.big ? 2 : 1.2; ctx.beginPath(); ctx.arc(q.x, q.y, 3 + a * (q.big ? 40 : 18), 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
    }
    /* the legend */
    TYPES.forEach((t, i) => { ctx.fillStyle = t.col; ctx.fillRect(16 + i * 92, p.h - 22, 8, 8); text(ctx, t.n, 30 + i * 92, p.h - 17, 10, C.dim); });
}

const PORTS = [21, 22, 23, 25, 53, 80, 110, 123, 135, 139, 143, 161, 389, 443, 445, 1433, 3306, 3389, 5900, 8080];
function drawWater(p, now) {
    const ctx = p.ctx; frame(p);
    const x0 = 44, y0 = 36, gw = p.w - 60, gh = p.h - 50, cols = 110, cw = gw / cols, rh = gh / PORTS.length;
    st.cols.forEach((c, i) => {
        for (let r = 0; r < PORTS.length; r++) {
            const v = c[r]; if (v < 0.06) continue;
            ctx.fillStyle = v > 0.8 ? "rgb(255,90,60)" : "hsl(" + Math.round(200 - 150 * v) + ", 90, " + Math.round(20 + 38 * v) + ")";
            ctx.fillRect(x0 + (i + 110 - st.cols.length) * cw, y0 + r * rh, cw, rh - 0.5);
        }
    });
    PORTS.forEach((pt, r) => { if (r % 2 === 0) text(ctx, String(pt), x0 - 6, y0 + r * rh + rh / 2, 9, C.dim, "right"); });
    ctx.fillStyle = "rgba(185,246,255,0.5)"; ctx.fillRect(x0 + gw - 1, y0, 1.5, gh);
    text(ctx, (st.pps || 0).toFixed(0) + " KPPS", p.w - 14, 15, 12, C.cyan, "right");
}

const STAGES = ["RECON", "WEAPONIZE", "DELIVER", "EXPLOIT", "INSTALL", "COMMAND", "ACTIONS"];
const STEP = [2, 5, 8, 11, 15, 21, 27];       // start time of each stage in the cycle
const TL = [[2, "SCAN"], [8, "PHISH DELIVERED"], [11, "EXPLOIT"], [13, "ALERT RAISED"], [18, "ANALYST ASSIGNED"], [30, "HOSTS ISOLATED"], [38, "CREDENTIALS ROTATED"], [46, "ALL CLEAR"]];
function drawChain(p, now) {
    const ctx = p.ctx, t = st.phase; frame(p);
    const bw = (p.w - 40) / 7;
    STAGES.forEach((s, i) => {
        const x = 20 + i * bw, y = 44, h = 70, prog = clamp(((i >= 4 ? Math.min(t, 30) : t) - STEP[i]) / 4, 0, 1), blocked = t > 30 && prog < 1 && i >= 4, done = prog >= 1;
        const col = blocked ? C.red : done ? C.amber : prog > 0 ? C.cyan : C.dim;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + bw - 12, y); ctx.lineTo(x + bw - 2, y + h / 2); ctx.lineTo(x + bw - 12, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x + 10, y + h / 2); ctx.closePath();
        ctx.fillStyle = "rgba(79,227,255,0.06)"; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.stroke();
        ctx.fillStyle = col; ctx.globalAlpha = 0.35; ctx.fillRect(x + 12, y + h - 12, (bw - 34) * prog, 4); ctx.globalAlpha = 1;
        text(ctx, String(i + 1), x + 16, y + 16, 11, col); text(ctx, s, x + bw / 2 - 4, y + 32, 11, blocked ? C.red : C.text, "center");
        text(ctx, blocked ? "BLOCKED" : done ? "COMPLETE" : prog > 0 ? Math.round(prog * 100) + "%" : "WAITING", x + bw / 2 - 4, y + 50, 10, col, "center");
    });
    /* the timeline */
    const x0 = 24, gw = p.w - 48, y0 = 134;
    ctx.fillStyle = C.dimLine; ctx.fillRect(x0, y0, gw, 3);
    ctx.fillStyle = C.cyan; ctx.fillRect(x0, y0, gw * t / CYCLE, 3);
    TL.forEach(([tt, label], i) => {
        const x = x0 + gw * tt / CYCLE, past = t >= tt, col = past ? (i >= 5 ? C.green : i >= 3 ? C.amber : C.cyan) : C.dim;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y0 + 1.5, 4, 0, 6.2832); ctx.fill();
        text(ctx, label, x, y0 + 16 + (i % 3) * 13, 9, col, "center");
    });
    ctx.fillStyle = C.red; ctx.fillRect(x0 + gw * t / CYCLE - 1, y0 - 8, 2, 18);
    text(ctx, t > 46 ? "STATUS  ALL CLEAR" : t > 30 ? "STATUS  CONTAINED, RECOVERING" : t > 13 ? "STATUS  ACTIVE BREACH" : "STATUS  MONITORING", 24, p.h - 10, 12, t > 46 ? C.green : t > 30 ? C.amber : t > 13 ? C.red : C.cyan);
}

const NCOL = ["rgba(79,227,255,0.85)", C.red, C.amber, C.green];
function drawGraph(p, now) {
    const ctx = p.ctx; frame(p, G.nodes.some((n) => n.st === 1) ? "rgba(255,64,64,0.5)" : undefined);
    const ox = 10, oy = 34, pos = (n) => [ox + n.bx + Math.sin(now * 0.6 + n.id) * 3, oy + n.by + Math.cos(now * 0.5 + n.id * 1.7) * 3];
    for (const e of G.edges) {
        const A = pos(e.a), B = pos(e.b), hot = (e.a.st === 1 || e.b.st === 1) && !e.cut;
        ctx.strokeStyle = e.cut ? "rgba(255,177,59,0.25)" : hot ? "rgba(255,64,64,0.6)" : "rgba(79,227,255,0.18)"; ctx.lineWidth = hot ? 1.5 : 1;
        ctx.setLineDash && ctx.setLineDash(e.cut ? [3, 4] : []); ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); ctx.setLineDash && ctx.setLineDash([]);
        if (hot) { const u = (now * 0.9 + e.a.id * 0.13) % 1, from = e.a.st === 1 ? A : B, to = e.a.st === 1 ? B : A; ctx.fillStyle = C.red; ctx.fillRect(from[0] + (to[0] - from[0]) * u - 2, from[1] + (to[1] - from[1]) * u - 2, 4, 4); }
    }
    for (const n of G.nodes) {
        const q = pos(n), r = n.g === 0 ? 7 : n.g === 1 ? 6 : 4.5;
        if (n.st === 1) { const ph = ((now - n.t) * 0.8) % 1; ctx.strokeStyle = C.red; ctx.globalAlpha = 1 - ph; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q[0], q[1], r + ph * 16, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1; }
        if (n.st === 2) { ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q[0], q[1], r + 5, now * 2, now * 2 + 4); ctx.stroke(); }
        ctx.fillStyle = NCOL[n.st]; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 6.2832); ctx.fill();
        if (n.g === 0) text(ctx, n.name, q[0] + r + 3, q[1] - r - 3, 8, n.st === 1 ? C.red : C.dim);
    }
    const inf = G.nodes.filter((n) => n.st === 1).length, iso = G.nodes.filter((n) => n.st === 2).length;
    text(ctx, "INFECTED " + inf, 14, p.h - 14, 11, inf ? C.red : C.dim); text(ctx, "ISOLATED " + iso, 130, p.h - 14, 11, iso ? C.amber : C.dim);
    ["DMZ", "SERVERS", "WORKSTATIONS", "IOT"].forEach((n, i) => text(ctx, n, p.w - 14 - (3 - i) * 0 , 48 + i * 12, 8, C.dim, "right"));
}

function drawInc(p, now) {
    const ctx = p.ctx, t = st.phase; frame(p);
    const inf = G.nodes.filter((n) => n.st === 1).length, iso = G.nodes.filter((n) => n.st === 2).length;
    ring(ctx, 60, 84, 32, inf / 20, String(inf), "INFECTED", C.red);
    ring(ctx, 165, 84, 32, iso / 20, String(iso), "ISOLATED", C.amber);
    ring(ctx, 270, 84, 32, clamp((t - 13) / 17, 0, 1), t > 13 ? "T+" + Math.min(17, Math.round(t - 13)) : "--", "TIME TO CONTAIN", C.cyan);
    ring(ctx, 372, 84, 28, st.rate ? clamp(st.rate / 14, 0, 1) : 0, (st.rate || 0).toFixed(0), "EVENTS/S", C.green);
    text(ctx, "PATIENT ZERO  " + G.nodes[G.zero].name, 14, p.h - 34, 11, C.text);
    text(ctx, "OWNER  ANALYST TEAM 2", 14, p.h - 16, 11, C.dim);
}

function drawSens(p, now) {
    const ctx = p.ctx; frame(p);
    const cols = 28, rows = 6, cw = (p.w - 24) / cols, ch = (p.h - 50) / rows, breach = st.phase > 12 && st.phase < 32;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const v = hash(r * 31 + c * 7 + Math.floor(now * (1 + hash(r + c) * 3)));
        ctx.fillStyle = v > 0.93 ? (breach && c > 12 ? C.red : C.amber) : "rgba(79,227,255," + (0.06 + v * v * 0.5) + ")";
        ctx.fillRect(12 + c * cw, 38 + r * ch, cw - 1.5, ch - 1.5);
    }
}

window.addEventListener("ready", () => {
    const root = document.canvas;
    root.style.backgroundColor = "#03080c";
    build();
    for (let i = 0; i < 110; i++) st.cols.push(new Array(PORTS.length).fill(0));
    let last = Date.now(), frames = 0, fpsT = last, spreadT = 0, prevPhase = 0, rateN = 0, rateT = last;
    window.SOC = { st, G };
    const T0 = Date.now() / 1000;
    const loop = () => {
        requestAnimationFrame(loop);
        const nowMs = Date.now(), dt = Math.min(0.05, (nowMs - last) / 1000), now = nowMs / 1000; last = nowMs; frames++;
        if (nowMs - fpsT >= 1000) { st.fps = frames; frames = 0; fpsT = nowMs; console.log("[soc] fps " + st.fps); }
        st.phase = ((now - T0) % CYCLE);
        const t = st.phase;
        if (t < prevPhase) { resetGraph(); st.counts.fill(0); }
        for (let i = 0; i < STEP.length; i++) if (prevPhase < STEP[i] && t >= STEP[i]) sfx("stage", { index: i, name: STAGES[i] });
        for (const q of TL) if (prevPhase < q[0] && t >= q[0]) sfx("timeline", { name: q[1] });
        prevPhase = t;
        /* attacks : more of them during the breach */
        const breach = t > 8 && t < 32, rate = breach ? 11 : 3.5 + 1.5 * Math.sin(now * 0.4);
        st.rate = rate; sfx("level", { level: level(), rate });
        st.lastSpawn += dt * rate; while (st.lastSpawn >= 1) { st.lastSpawn -= 1; spawnArc(now, breach && Math.random() < 0.5); }
        /* the waterfall */
        st.colT += dt; while (st.colT >= 0.07) {
            st.colT -= 0.07; const c = [];
            for (let r = 0; r < PORTS.length; r++) { const hot = breach && (PORTS[r] === 445 || PORTS[r] === 3389 || PORTS[r] === 443) ? 0.5 : 0; c.push(clamp(Math.pow(hash(r * 13 + now * 20 + st.colT), 3) * 0.5 + hot * Math.random() * Math.random() + (Math.random() < 0.015 ? 0.7 : 0), 0, 1)); }
            st.cols.push(c); st.cols.shift();
        }
        st.pps = 180 + 120 * Math.sin(now) + (breach ? 400 : 0) + 40 * Math.random();
        /* the breach spreads, then the analysts isolate the infected hosts */
        if (t > 11 && t < 30) {
            if (!G.nodes.some((n) => n.st === 1)) { const z = G.nodes[G.zero]; z.st = 1; z.t = now; sfx("breach", { host: z.name }); }
            spreadT += dt; if (spreadT > 1.0) { spreadT = 0; for (const n of G.nodes.filter((q) => q.st === 1)) { const c = n.nb.filter((o) => o.st === 0); if (c.length && Math.random() < 0.22) { const o = pick(c); o.st = 1; o.t = now; sfx("infect", { host: o.name }); } } }
        } else if (t >= 30 && t < 44) {
            spreadT += dt; if (spreadT > 0.25) { spreadT = 0; const inf = G.nodes.filter((q) => q.st === 1).sort((a, b) => b.t - a.t); if (inf.length) { inf[0].st = 2; sfx("isolate", { host: inf[0].name }); for (const e of G.edges) if (e.a === inf[0] || e.b === inf[0]) e.cut = true; } }
        } else if (t >= 44) {
            spreadT += dt; if (spreadT > 0.15) { spreadT = 0; const iso = G.nodes.find((q) => q.st === 2); if (iso) { iso.st = 3; sfx("recover", { host: iso.name }); for (const e of G.edges) if (e.a === iso || e.b === iso) e.cut = false; } }
        }
        drawBg(P.bg, st.streams); drawTop(P.top, now); drawTypes(P.types, now); drawFeed(P.feed, now); drawMap(P.map, now);
        drawWater(P.water, now); drawChain(P.chain, now); drawGraph(P.graph, now); drawInc(P.inc, now); drawSens(P.sens, now);
    };
    requestAnimationFrame(loop);
});
})();
