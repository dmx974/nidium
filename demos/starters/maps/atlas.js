/*
    Atlas, a maps app without tiles: a procedurally generated world (coastlines
    from noise, roads as a graph of polylines, parks, lakes, 50 places), and the
    canvas that draws it with culling and levels of detail.
*/
{
    const Elements = require("Elements");

    const WW = 6400, WH = 4400;        /* the world, in units (1 unit = 30 m) */
    const KM = 0.03;
    const CELL = 40, NX = WW / CELL, NY = WH / CELL;

    let seed = 424242;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

    /* --------------------------------------------------------------- noise */

    const lat = (n) => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = rnd(); return a; };
    const LAT = lat(64);
    const smooth = (t) => t * t * (3 - 2 * t);
    function vnoise(x, y) {
        const xi = Math.floor(x), yi = Math.floor(y), tx = smooth(x - xi), ty = smooth(y - yi);
        const g = (i, j) => LAT[((j & 63) << 6) | (i & 63)];
        const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), d = g(xi + 1, yi + 1);
        return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
    const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < 5; o++) { s += a * vnoise(x * f, y * f); a *= 0.5; f *= 2; } return s / 0.97; };

    /* The height of the corners of the grid: 0.5 is the shore */
    const HN = (NX + 1) * (NY + 1);
    const H = new Float32Array(HN);
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
        const x = i / NX, y = j / NY;
        const dx = (x - 0.5) * 2, dy = (y - 0.5) * 2;
        const fall = Math.pow(Math.max(Math.abs(dx), Math.abs(dy)), 3) * 0.75 + (dx * dx + dy * dy) * 0.06;
        H[j * (NX + 1) + i] = Math.max(0, Math.min(1, fbm(x * 5.2 + 3.1, y * 3.8 + 7.7) * 1.25 - fall + 0.11));
    }
    const SHORE = 0.5;
    const hAt = (x, y) => {
        const gx = Math.max(0, Math.min(NX - 0.001, x / CELL)), gy = Math.max(0, Math.min(NY - 0.001, y / CELL));
        const i = Math.floor(gx), j = Math.floor(gy), tx = gx - i, ty = gy - j, W = NX + 1;
        const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i], d = H[(j + 1) * W + i + 1];
        return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };
    const isLandCell = (i, j) => i >= 0 && j >= 0 && i < NX && j < NY &&
        (H[j * (NX + 1) + i] + H[j * (NX + 1) + i + 1] + H[(j + 1) * (NX + 1) + i] + H[(j + 1) * (NX + 1) + i + 1]) / 4 > SHORE + 0.015;

    /* ----------------------------------------------------------- coastlines */

    function contours() {
        const W = NX + 1;
        const link = new Map(), pos = new Map();
        const eh = (i, j) => 2 * (j * NX + i), ev = (i, j) => 2 * (j * W + i) + 1;
        const lerp = (h1, h2) => (SHORE - h1) / (h2 - h1);
        const setPos = (id, x, y) => pos.set(id, [x, y]);
        const add = (a, b) => { (link.get(a) || link.set(a, []).get(a)).push(b); (link.get(b) || link.set(b, []).get(b)).push(a); };
        for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
            const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i + 1], d = H[(j + 1) * W + i];
            const idx = (a >= SHORE ? 1 : 0) | (b >= SHORE ? 2 : 0) | (c >= SHORE ? 4 : 0) | (d >= SHORE ? 8 : 0);
            if (idx == 0 || idx == 15) continue;
            const top = eh(i, j), bottom = eh(i, j + 1), left = ev(i, j), right = ev(i + 1, j);
            setPos(top, (i + lerp(a, b)) * CELL, j * CELL);
            setPos(bottom, (i + lerp(d, c)) * CELL, (j + 1) * CELL);
            setPos(left, i * CELL, (j + lerp(a, d)) * CELL);
            setPos(right, (i + 1) * CELL, (j + lerp(b, c)) * CELL);
            const T = { 1: [left, top], 2: [top, right], 3: [left, right], 4: [right, bottom], 6: [top, bottom], 7: [left, bottom], 8: [left, bottom],
                9: [top, bottom], 11: [right, bottom], 12: [left, right], 13: [top, right], 14: [left, top] };
            if (idx == 5) { add(left, top); add(right, bottom); } else if (idx == 10) { add(top, right); add(left, bottom); } else add(T[idx][0], T[idx][1]);
        }
        const used = new Set(), loops = [];
        for (const start of link.keys()) {
            if (used.has(start)) continue;
            const ids = [start];
            used.add(start);
            let prev = -1, cur = start;
            for (;;) {
                const nb = link.get(cur);
                const nx = nb.find((n) => n !== prev && !used.has(n));
                if (nx === undefined) break;
                used.add(nx); ids.push(nx); prev = cur; cur = nx;
            }
            if (ids.length > 8) loops.push(ids.map((id) => pos.get(id)));
        }
        return loops;
    }

    function chaikin(pts, closed, rounds) {
        for (let k = 0; k < rounds; k++) {
            const out = [], n = pts.length;
            for (let i = 0; i < (closed ? n : n - 1); i++) {
                const a = pts[i], b = pts[(i + 1) % n];
                out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
            }
            if (!closed) { out.unshift(pts[0]); out.push(pts[n - 1]); }
            pts = out;
        }
        return pts;
    }
    const bboxOf = (pts) => {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
        return [x0, y0, x1, y1];
    };
    function inside(pts, x, y) {
        let c = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const a = pts[i], b = pts[j];
            if ((a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
        }
        return c;
    }

    const land = [], lakes = [];
    for (const loop of contours()) {
        const bb = bboxOf(loop);
        if ((bb[2] - bb[0]) < 60 && (bb[3] - bb[1]) < 60) continue;
        /* Island or lake: is the land on the inside ? */
        const a = loop[0], b = loop[1], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const nx = -(b[1] - a[1]), ny = b[0] - a[0], nl = Math.hypot(nx, ny) || 1;
        let px = mx + nx / nl * 3, py = my + ny / nl * 3;
        if (!inside(loop, px, py)) { px = mx - nx / nl * 3; py = my - ny / nl * 3; }
        const poly = chaikin(loop, true, 2);
        const item = { pts: poly, bb: bboxOf(poly) };
        (hAt(px, py) >= SHORE ? land : lakes).push(item);
    }

    /* --------------------------------------------------------------- places */

    const P1 = ["Ash", "Bright", "Cedar", "Dun", "Elm", "Fair", "Glen", "Haven", "Iron", "Kings", "Lake", "Mill", "North", "Oak", "Pine", "Quarry", "Raven", "Stone", "Thorn", "West", "Amber", "Birch", "Copper", "Falcon", "Marsh"];
    const P2 = ["ton", "ford", "ville", "bury", "mouth", "field", "port", "wick", "dale", "haven", "bridge", "stead", "mere", "crest"];
    const usedNames = new Set();
    function placeName() {
        for (;;) {
            const n = P1[Math.floor(rnd() * P1.length)] + P2[Math.floor(rnd() * P2.length)];
            if (!usedNames.has(n)) { usedNames.add(n); return n; }
        }
    }

    const places = [];
    {
        const want = [["city", 8], ["town", 17], ["village", 25]];
        for (const [kind, count] of want) {
            const sep = kind == "city" ? 520 : kind == "town" ? 340 : 200;
            let tries = 0;
            for (let n = 0; n < count && tries < 8000; tries++) {
                const x = 120 + rnd() * (WW - 240), y = 120 + rnd() * (WH - 240);
                const h = hAt(x, y);
                if (h < SHORE + 0.05 || h > 0.9) continue;
                if (places.some((p) => Math.hypot(p.x - x, p.y - y) < sep)) continue;
                const rank = kind == "city" ? 3 : kind == "town" ? 2 : 1;
                const pop = Math.round((kind == "city" ? 90000 + rnd() * 600000 : kind == "town" ? 8000 + rnd() * 60000 : 300 + rnd() * 5000) / 10) * 10;
                places.push({ id: places.length, name: placeName(), kind, rank, x, y, pop, elev: Math.round((h - SHORE) * 2400) });
                n++;
            }
        }
        places.sort((a, b) => b.rank - a.rank || b.pop - a.pop);
        places.forEach((p, i) => { p.id = i; });
    }

    /* ---------------------------------------------------------------- roads */

    class Heap {
        constructor() { this.a = []; }
        push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
        pop() {
            const a = this.a, top = a[0], last = a.pop();
            if (a.length) { a[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m == i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
            return top;
        }
        get size() { return this.a.length; }
    }

    /* A* over the cells of the land: the polyline of a road between two places */
    function gridPath(p, q) {
        const si = Math.floor(p.x / CELL), sj = Math.floor(p.y / CELL), ti = Math.floor(q.x / CELL), tj = Math.floor(q.y / CELL);
        const key = (i, j) => j * NX + i;
        const g = new Map(), from = new Map(), heap = new Heap();
        g.set(key(si, sj), 0);
        heap.push(0, [si, sj]);
        while (heap.size) {
            const [, [i, j]] = heap.pop();
            if (i == ti && j == tj) break;
            const gc = g.get(key(i, j));
            for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
                if (!di && !dj) continue;
                const ni = i + di, nj = j + dj;
                if (!isLandCell(ni, nj)) continue;
                const slope = Math.abs(H[nj * (NX + 1) + ni] - H[j * (NX + 1) + i]);
                const near = H[nj * (NX + 1) + ni] < SHORE + 0.06 ? 0.6 : 0;
                const cost = gc + (di && dj ? 1.41 : 1) * (1 + slope * 40 + near);
                const k = key(ni, nj);
                if (!g.has(k) || cost < g.get(k)) {
                    g.set(k, cost); from.set(k, [i, j]);
                    heap.push(cost + Math.hypot(ti - ni, tj - nj), [ni, nj]);
                }
            }
        }
        if (!from.has(key(ti, tj)) && !(si == ti && sj == tj)) return null;
        const cells = [[ti, tj]];
        let cur = [ti, tj];
        while (from.has(key(cur[0], cur[1]))) { cur = from.get(key(cur[0], cur[1])); cells.push(cur); }
        cells.reverse();
        let pts = cells.map(([i, j]) => [(i + 0.5) * CELL + (rnd() - 0.5) * 8, (j + 0.5) * CELL + (rnd() - 0.5) * 8]);
        pts[0] = [p.x, p.y]; pts[pts.length - 1] = [q.x, q.y];
        /* Drop the points that keep the direction */
        const out = [pts[0]];
        for (let k = 1; k < pts.length - 1; k++) {
            const a = out[out.length - 1], b = pts[k], c = pts[k + 1];
            const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            if (Math.abs(cross) > 40 || k % 4 == 0) out.push(b);
        }
        out.push(pts[pts.length - 1]);
        return chaikin(out, false, 2);
    }

    /* The land is cut in islands: a road only goes where a car can */
    const comp = new Int32Array(NX * NY).fill(-1);
    {
        let n = 0;
        for (let j0 = 0; j0 < NY; j0++) for (let i0 = 0; i0 < NX; i0++) {
            if (comp[j0 * NX + i0] >= 0 || !isLandCell(i0, j0)) continue;
            const stack = [[i0, j0]];
            comp[j0 * NX + i0] = n;
            while (stack.length) {
                const [i, j] = stack.pop();
                for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
                    const a = i + di, b = j + dj;
                    if ((di || dj) && isLandCell(a, b) && comp[b * NX + a] < 0) { comp[b * NX + a] = n; stack.push([a, b]); }
                }
            }
            n++;
        }
    }
    const compOf = (p) => comp[Math.floor(p.y / CELL) * NX + Math.floor(p.x / CELL)];
    const roads = [];          /* { a, b, pts, bb, len, major } */
    const adj = places.map(() => []);
    {
        const seen = new Set();
        for (const p of places) {
            const near = places.filter((q) => q !== p && compOf(q) === compOf(p)).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y)).slice(0, 3);
            for (const q of near) {
                const k = Math.min(p.id, q.id) + "-" + Math.max(p.id, q.id);
                if (seen.has(k)) continue;
                seen.add(k);
                const pts = gridPath(p, q);
                if (!pts) continue;
                let len = 0;
                for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
                const major = p.rank >= 2 && q.rank >= 2;
                const road = { a: p.id, b: q.id, pts, bb: bboxOf(pts), len, major };
                roads.push(road);
                adj[p.id].push({ to: q.id, road, forward: true });
                adj[q.id].push({ to: p.id, road, forward: false });
            }
        }
    }

    /* The streets around the cities and towns: short grids, only on the land */
    const streets = [];
    for (const p of places) {
        if (p.rank < 2) continue;
        const ext = p.rank == 3 ? 90 : 55, step = p.rank == 3 ? 16 : 14, ang = rnd() * 1.2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        for (let dir = 0; dir < 2; dir++) for (let o = -ext; o <= ext; o += step) {
            if (rnd() < 0.18) continue;
            const e = ext * (0.55 + rnd() * 0.45);
            const pts = [];
            for (const t of [-e, e]) {
                const lx = dir ? o : t, ly = dir ? t : o;
                pts.push([p.x + lx * ca - ly * sa, p.y + lx * sa + ly * ca]);
            }
            if (pts.every((q) => hAt(q[0], q[1]) > SHORE + 0.02)) streets.push({ pts, bb: bboxOf(pts) });
        }
    }

    /* Parks */
    const parks = [];
    for (let n = 0, tries = 0; n < 16 && tries < 400; tries++) {
        const x = 150 + rnd() * (WW - 300), y = 150 + rnd() * (WH - 300);
        if (hAt(x, y) < SHORE + 0.1) continue;
        const r = 40 + rnd() * 60;
        const pts = [];
        for (let k = 0; k < 24; k++) {
            const a = k / 24 * Math.PI * 2, rr = r * (0.7 + 0.5 * vnoise(Math.cos(a) * 2 + x, Math.sin(a) * 2 + y));
            pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
        }
        if (pts.some((q) => hAt(q[0], q[1]) < SHORE + 0.03)) continue;
        parks.push({ pts, bb: bboxOf(pts), x, y, name: places[Math.floor(rnd() * places.length)].name + " Park" });
        n++;
    }

    /* ---------------------------------------------------------------- route */

    function route(a, b) {
        const open = new Heap(), g = { [a]: 0 }, from = {};
        open.push(0, a);
        const done = new Set();
        while (open.size) {
            const [, u] = open.pop();
            if (done.has(u)) continue;
            done.add(u);
            if (u == b) break;
            for (const e of adj[u]) {
                const cost = g[u] + e.road.len / (e.road.major ? 80 : 50);
                if (g[e.to] === undefined || cost < g[e.to]) {
                    g[e.to] = cost; from[e.to] = { u, e };
                    open.push(cost + Math.hypot(places[e.to].x - places[b].x, places[e.to].y - places[b].y) / 80, e.to);
                }
            }
        }
        if (a != b && g[b] === undefined) return null;
        const legs = [];
        for (let v = b; v != a; v = from[v].u) legs.push(from[v]);
        legs.reverse();
        let pts = [], dist = 0, minutes = 0;
        for (const { e } of legs) {
            const seg = e.forward ? e.road.pts : e.road.pts.slice().reverse();
            pts = pts.concat(pts.length ? seg.slice(1) : seg);
            dist += e.road.len * KM;
            minutes += e.road.len * KM / (e.road.major ? 80 : 50) * 60;
        }
        return { pts, dist, minutes, via: legs.length };
    }

    const search = (q) => {
        q = q.trim().toLowerCase();
        if (!q) return [];
        const starts = places.filter((p) => p.name.toLowerCase().startsWith(q));
        const has = places.filter((p) => !p.name.toLowerCase().startsWith(q) && p.name.toLowerCase().includes(q));
        return starts.concat(has).slice(0, 6);
    };

    window.Atlas = { places, roads, streets, parks, land, lakes, route, search, KM, WW, WH, hAt };

    /* ------------------------------------------------------------------ map */

    const STYLES = {
        light: { water: "#a8cfe8", land: "#f0ece2", coast: "#8fb4cf", lake: "#a8cfe8", park: "#cfe5c0", majorCase: "#d6a63c", major: "#fbd36b", minorCase: "#cfcac0", minor: "#ffffff", street: "#e2ddd2", text: "#2b2b2b", halo: "#f0ece2", route: "#2563eb", routeCase: "#ffffff" },
        dark: { water: "#0c1a2b", land: "#1c1d22", coast: "#26405c", lake: "#0c1a2b", park: "#1d3225", majorCase: "#3d3828", major: "#7a6a35", minorCase: "#15161a", minor: "#3a3b42", street: "#27282e", text: "#d6d6dc", halo: "#1c1d22", route: "#60a5fa", routeCase: "#0b1220" }
    };
    const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    class MapView extends UI.Component {
        get interactive() { return true; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.style.flexGrow = 1; this.style.flexShrink = 1; this.style.flexBasis = 0;
            this.mapStyle = "light";
            this.w = 1000; this.h = 700;
            this.cam = { x: WW / 2, y: WH / 2 };
            this.z = 0.2; this.zt = 0.2; this.za = null;
            this.vx = 0; this.vy = 0;
            this.fly = null;
            this.selected = null; this.from = null; this.to = null;
            this.route = null; this.dot = null;
            this._t = 0; this._mx = 500; this._my = 350;
            this._downAt = 0; this._lastClick = 0;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.fly = null;
                this.zoomBy(Math.exp(-(e.relY || 0) * 0.0016), this._mx, this._my);
            });
            this.on("mousemove", (e) => { this._mx = e.layerX; this._my = e.layerY; });
        }

        get minZoom() { return Math.max(this.w / WW, this.h / WH) * 0.85; }

        zoomBy(f, ax, ay) {
            this.zt = Math.max(this.minZoom, Math.min(8, this.zt * f));
            this.za = [ax, ay];
            this.requestPaint();
        }

        toScreen(x, y) { return [(x - this.cam.x) * this.z + this.w / 2, (y - this.cam.y) * this.z + this.h / 2]; }
        toWorld(sx, sy) { return [(sx - this.w / 2) / this.z + this.cam.x, (sy - this.h / 2) / this.z + this.cam.y]; }

        /* Camera flight: zoom out, pan, zoom in */
        flyTo(x, y, z, ms) {
            const dist = Math.hypot(x - this.cam.x, y - this.cam.y);
            const dip = Math.min(2.2, 0.55 * Math.log(1 + dist * Math.max(this.z, z) / this.w * 3));
            this.fly = { t0: Date.now(), dur: ms || 900 + dip * 450, x0: this.cam.x, y0: this.cam.y, z0: this.z, x1: x, y1: y, z1: Math.max(this.minZoom, Math.min(8, z)), dip };
            this.vx = this.vy = 0;
            this.requestPaint();
        }

        fit(bb, pad = 120) {
            const z = Math.min((this.w - pad * 2) / (bb[2] - bb[0] + 1), (this.h - pad * 2) / (bb[3] - bb[1] + 1));
            this.flyTo((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2, Math.min(z, 3));
        }

        select(p, fly) {
            this.selected = p;
            if (p && fly) this.flyTo(p.x, p.y, 2.6);
            this.emit("select", { place: p });
            this.requestPaint();
        }

        setRoute(r) { this.route = r; this.dot = null; this.requestPaint(); }

        startDot() {
            if (!this.route || this.route.pts.length < 2) return;
            const pts = this.route.pts, cum = [0];
            for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
            const total = cum[cum.length - 1];
            this.dot = { cum, d: 0, total, speed: total / Math.max(6, Math.min(16, total / 90)) };
            this.flyTo(pts[0][0], pts[0][1], 1.6, 700);
            this.dot.wait = Date.now() + 750;
            this.requestPaint();
        }

        dotPos() {
            const d = this.dot, pts = this.route.pts;
            let i = 1;
            while (i < d.cum.length - 1 && d.cum[i] < d.d) i++;
            const t = (d.d - d.cum[i - 1]) / Math.max(1e-6, d.cum[i] - d.cum[i - 1]);
            return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
        }

        /* Advances the animations, true while one runs */
        step(dt) {
            let busy = false;
            const c = this.cam;
            if (this.fly) {
                const f = this.fly, t = Math.min(1, (Date.now() - f.t0) / f.dur), e = easeInOut(t);
                c.x = f.x0 + (f.x1 - f.x0) * e; c.y = f.y0 + (f.y1 - f.y0) * e;
                this.z = Math.exp(Math.log(f.z0) + (Math.log(f.z1) - Math.log(f.z0)) * e - f.dip * Math.sin(Math.PI * e));
                this.zt = this.z;
                if (t >= 1) { this.fly = null; this.z = this.zt = f.z1; }
                busy = true;
            } else {
                if (this.dot && Date.now() > this.dot.wait && this.dot.d < this.dot.total) {
                    this.dot.d = Math.min(this.dot.total, this.dot.d + this.dot.speed * dt);
                    const [dx, dy] = this.dotPos();
                    const k = 1 - Math.exp(-dt * 5);
                    c.x += (dx - c.x) * k; c.y += (dy - c.y) * k;
                    busy = true;
                } else if (this.dot && this.dot.d >= this.dot.total) {
                    this.dot.done = true;
                }
                if (Math.abs(Math.log(this.zt / this.z)) > 0.0008) {
                    const before = this.za ? this.toWorld(this.za[0], this.za[1]) : null;
                    this.z *= Math.exp(Math.log(this.zt / this.z) * (1 - Math.exp(-dt * 12)));
                    if (before) {
                        const after = this.toWorld(this.za[0], this.za[1]);
                        c.x += before[0] - after[0]; c.y += before[1] - after[1];
                    }
                    busy = true;
                }
                if (Math.hypot(this.vx, this.vy) > 8 && !this._dragging) {
                    c.x -= this.vx * dt / this.z; c.y -= this.vy * dt / this.z;
                    const k = Math.exp(-dt * 3.2);
                    this.vx *= k; this.vy *= k;
                    busy = true;
                }
            }
            c.x = Math.max(0, Math.min(WW, c.x)); c.y = Math.max(0, Math.min(WH, c.y));
            return busy || this.dot && !this.dot.done;
        }

        /* ---- pointer */

        onPointerDown(e) {
            this._dragging = true;
            this._px = this._lx = e.layerX; this._py = this._ly = e.layerY;
            this._moved = 0;
            this.vx = this.vy = 0;
            this._samples = [];
            this.fly = null;
            const now = Date.now();
            this._dbl = now - this._lastClick < 380 && Math.hypot(e.layerX - this._cx, e.layerY - this._cy) < 8;
            this._lastClick = now; this._cx = e.layerX; this._cy = e.layerY;
            if (this._dbl) { this.zoomBy(2, e.layerX, e.layerY); this._lastClick = 0; }
        }
        onPointerMove(dx, dy, e) {
            const x = this._px + dx, y = this._py + dy;
            const ddx = x - this._lx, ddy = y - this._ly;
            this._lx = x; this._ly = y;
            this._moved = Math.max(this._moved, Math.hypot(dx, dy));
            if (this._moved < 4) return;
            this.cam.x -= ddx / this.z; this.cam.y -= ddy / this.z;
            this._mx = x; this._my = y;
            const now = Date.now();
            this._samples.push([now, ddx, ddy]);
            this._samples = this._samples.filter((s) => now - s[0] < 90);
            this.requestPaint();
        }
        onPointerUp(dx, dy, e) {
            this._dragging = false;
            if (this._moved >= 4) {
                const now = Date.now(), s = this._samples.filter((q) => now - q[0] < 90);
                if (s.length) {
                    const span = Math.max(30, now - s[0][0]);
                    this.vx = s.reduce((a, q) => a + q[1], 0) / span * 1000;
                    this.vy = s.reduce((a, q) => a + q[2], 0) / span * 1000;
                    this.requestPaint();
                }
            } else if (!this._dbl) {
                /* A click: the nearest place under the pointer */
                let best = null, bd = 18;
                for (const p of places) {
                    const [sx, sy] = this.toScreen(p.x, p.y);
                    const d = Math.hypot(sx - this._px, sy - this._py);
                    if (d < bd && this.placeVisible(p)) { bd = d; best = p; }
                }
                this.select(best, false);
            }
        }

        placeVisible(p) { return p.rank == 3 || (p.rank == 2 && this.z > 0.13) || (p.rank == 1 && this.z > 0.5) || p === this.selected || p === this.from || p === this.to; }

        /* ---- painting */

        paint(ctx, w, h) {
            this.w = w; this.h = h;
            const now = Date.now(), dt = Math.min(0.05, (now - this._t) / 1000 || 0.016);
            this._t = now;
            if (!this._inited) { this._inited = true; this.z = this.zt = Math.max(this.minZoom, 0.2); }
            const busy = this.step(dt);
            const S = STYLES[this.mapStyle], z = this.z;
            const cx = this.cam.x, cy = this.cam.y;
            const X = (x) => (x - cx) * z + w / 2, Y = (y) => (y - cy) * z + h / 2;
            /* The visible part of the world */
            const vx0 = cx - w / 2 / z, vx1 = cx + w / 2 / z, vy0 = cy - h / 2 / z, vy1 = cy + h / 2 / z;
            const vis = (bb) => bb[2] >= vx0 && bb[0] <= vx1 && bb[3] >= vy0 && bb[1] <= vy1;

            ctx.fillStyle = S.water;
            ctx.fillRect(0, 0, w, h);
            const stride = z < 0.3 ? 2 : 1;
            const trace = (pts, closed) => {
                ctx.moveTo(X(pts[0][0]), Y(pts[0][1]));
                let i = stride;
                for (; i < pts.length; i += stride) ctx.lineTo(X(pts[i][0]), Y(pts[i][1]));
                if (i - stride < pts.length - 1) ctx.lineTo(X(pts[pts.length - 1][0]), Y(pts[pts.length - 1][1]));
                if (closed) ctx.closePath();
            };

            /* Land */
            ctx.fillStyle = S.land;
            for (const l of land) {
                if (!vis(l.bb)) continue;
                ctx.beginPath(); trace(l.pts, true); ctx.fill();
            }
            ctx.strokeStyle = S.coast;
            ctx.lineWidth = Math.max(1.2, Math.min(3, z * 3));
            ctx.beginPath();
            for (const l of land) if (vis(l.bb)) trace(l.pts, true);
            ctx.stroke();
            ctx.fillStyle = S.lake;
            for (const l of lakes) {
                if (!vis(l.bb) || (l.bb[2] - l.bb[0]) * z < 3) continue;
                ctx.beginPath(); trace(l.pts, true); ctx.fill();
                ctx.strokeStyle = S.coast; ctx.lineWidth = 1; ctx.stroke();
            }
            /* Parks */
            if (z > 0.3) {
                ctx.fillStyle = S.park;
                for (const p of parks) {
                    if (!vis(p.bb)) continue;
                    ctx.beginPath(); trace(p.pts, true); ctx.fill();
                }
            }
            /* Streets, then the roads, with their casing */
            const lineClass = (list, width, color, minPx) => {
                ctx.strokeStyle = color; ctx.lineWidth = width;
                ctx.beginPath();
                for (const r of list) if (vis(r.bb)) trace(r.pts, false);
                ctx.stroke();
            };
            ctx.lineJoin = "round"; ctx.lineCap = "round";
            if (z > 1.5) lineClass(streets, Math.min(5, 1 + z * 0.9), S.street);
            const minor = roads.filter((r) => !r.major), major = roads.filter((r) => r.major);
            const wm = Math.min(9, 1.6 + z * 2.2), wM = Math.min(12, 2.4 + z * 3);
            if (z > 0.4) { lineClass(minor, wm + 2, S.minorCase); lineClass(minor, wm, S.minor); }
            lineClass(major, wM + 2, S.majorCase);
            lineClass(major, wM, S.major);

            /* The route */
            if (this.route && this.route.pts.length > 1) {
                ctx.strokeStyle = S.routeCase; ctx.lineWidth = 10;
                ctx.beginPath(); ctx.moveTo(X(this.route.pts[0][0]), Y(this.route.pts[0][1]));
                for (const p of this.route.pts) ctx.lineTo(X(p[0]), Y(p[1]));
                ctx.stroke();
                ctx.strokeStyle = S.route; ctx.lineWidth = 6;
                ctx.stroke();
            }

            /* Places, most important first; labels that would overlap are left out */
            UI.setFont(ctx, { fontSize: 13, fontFamily: UI.theme.fontFamilyStrong });
            ctx.textBaseline = "middle";
            const boxes = [];
            const fits = (b) => { for (const o of boxes) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return false; boxes.push(b); return true; };
            let lastSize = 0;
            for (const p of places) {
                if (!this.placeVisible(p)) continue;
                const sx = X(p.x), sy = Y(p.y);
                if (sx < -80 || sy < -30 || sx > w + 80 || sy > h + 30) continue;
                const r = p.rank == 3 ? 5.5 : p.rank == 2 ? 4.2 : 3.2;
                const special = p === this.selected || p === this.from || p === this.to;
                ctx.fillStyle = special ? S.route : S.text;
                ctx.beginPath(); ctx.arc(sx, sy, special ? r + 2 : r, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = S.halo;
                ctx.beginPath(); ctx.arc(sx, sy, (special ? r + 2 : r) - 1.8, 0, Math.PI * 2); ctx.fill();
                const size = p.rank == 3 ? 15 : p.rank == 2 ? 13 : 12;
                if (size != lastSize) { UI.setFont(ctx, { fontSize: size, fontFamily: p.rank >= 2 ? UI.theme.fontFamilyStrong : UI.theme.fontFamily }); lastSize = size; }
                const tw = ctx.measureText(p.name).width;
                if (special || fits([sx + r + 4, sy - 9, sx + r + 8 + tw, sy + 9])) {
                    ctx.fillStyle = S.halo;
                    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) ctx.fillText(p.name, sx + r + 6 + ox, sy + oy);
                    ctx.fillStyle = S.text;
                    ctx.fillText(p.name, sx + r + 6, sy);
                }
            }
            if (z > 1.2) {
                UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamily });
                lastSize = 0;
                ctx.fillStyle = this.mapStyle == "light" ? "#4d7c3a" : "#6fae83";
                for (const p of parks) {
                    const sx = X(p.x), sy = Y(p.y);
                    if (sx < -60 || sy < -20 || sx > w + 60 || sy > h + 20) continue;
                    const tw = ctx.measureText(p.name).width;
                    if (fits([sx - tw / 2, sy - 8, sx + tw / 2, sy + 8])) ctx.fillText(p.name, sx - tw / 2, sy);
                }
            }
            /* A and B of the route, and the moving dot */
            for (const [p, tag] of [[this.from, "A"], [this.to, "B"]]) {
                if (!p) continue;
                const sx = X(p.x), sy = Y(p.y);
                ctx.fillStyle = S.route;
                ctx.beginPath(); ctx.arc(sx, sy - 22, 11, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.moveTo(sx - 5, sy - 14); ctx.lineTo(sx + 5, sy - 14); ctx.lineTo(sx, sy - 4); ctx.fill();
                UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamilyStrong });
                lastSize = 0;
                ctx.fillStyle = "#ffffff";
                ctx.fillText(tag, sx - ctx.measureText(tag).width / 2, sy - 22);
            }
            if (this.dot && this.route) {
                const [dx, dy] = this.dotPos();
                const pulse = 0.5 + 0.5 * Math.sin(now / 160);
                ctx.fillStyle = UI.alpha(S.route, 0.25 + pulse * 0.2);
                ctx.beginPath(); ctx.arc(X(dx), Y(dy), 14 + pulse * 4, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = "#ffffff";
                ctx.beginPath(); ctx.arc(X(dx), Y(dy), 8, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = S.route;
                ctx.beginPath(); ctx.arc(X(dx), Y(dy), 5.5, 0, Math.PI * 2); ctx.fill();
            }

            /* Scale bar */
            const nice = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
            let km = nice[0];
            for (const n of nice) if (n / KM * z <= 140) km = n;
            const bw = km / KM * z;
            ctx.fillStyle = UI.alpha(this.mapStyle == "light" ? "#ffffff" : "#000000", 0.7);
            ctx.fillRect(16, h - 40, bw + 20, 24, 6);
            ctx.fillStyle = S.text;
            ctx.fillRect(26, h - 22, bw, 2);
            ctx.fillRect(26, h - 27, 2, 7); ctx.fillRect(26 + bw - 2, h - 27, 2, 7);
            UI.setFont(ctx, { fontSize: 11, fontFamily: UI.theme.fontFamily });
            lastSize = 0;
            ctx.fillText(km + " km", 30, h - 31);

            if (busy) this._uiRepaintSoon && this._uiRepaintSoon();
        }
    }

    /* The autocomplete list under the search box */
    class Suggest extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.items = [];
            this.index = 0;
            this.style.width = 360;
            this.style.height = 0;
            this.style.display = "none";
        }
        setItems(items) {
            this.items = items;
            this.index = 0;
            this.style.display = items.length ? "flex" : "none";
            this.style.height = items.length * 44 + 8;
            this.requestPaint();
        }
        move(d) { if (this.items.length) { this.index = (this.index + d + this.items.length) % this.items.length; this.requestPaint(); } }
        onPointerDown(e) {
            const i = Math.floor((e.layerY - 4) / 44);
            if (i >= 0 && i < this.items.length) this.emit("pick", { place: this.items[i] });
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = "#18181b";
            ctx.fillRect(0, 0, w, h, 12);
            ctx.strokeStyle = "#2e2e33"; ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
            this.items.forEach((p, i) => {
                const y = 4 + i * 44;
                if (i == this.index) { ctx.fillStyle = t.accent; ctx.fillRect(6, y, w - 12, 40, 8); }
                UI.drawIcon(ctx, p.rank == 3 ? "ion-ios-location" : "ion-location", 28, y + 20, 18, t.mutedForeground);
                ctx.textBaseline = "middle";
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText(p.name, 50, y + 14);
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(p.kind[0].toUpperCase() + p.kind.slice(1) + " - " + p.pop.toLocaleString("en-US"), 50, y + 30);
            });
        }
    }

    UI.define("atlas-map", MapView);
    UI.define("atlas-suggest", Suggest);
}
