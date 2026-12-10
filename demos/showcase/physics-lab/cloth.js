/*
 * Cloth: Verlet integration on a grid of points, distance constraints relaxed a few times per step.
 * The top row hangs from a bar that moves; a link stretched past TEAR times its length breaks, so a pull of the
 * mouse tears the cloth. Cut mode breaks every link the pointer touches. Wind blows in gusts.
 */
"use strict";

(() => {
    const COLS = 92, ROWS = 54, GAP = 11, TEAR = 2.1, ITER = 9;
    const N = COLS * ROWS;
    const px = new Float32Array(N), py = new Float32Array(N), ox = new Float32Array(N), oy = new Float32Array(N);
    const im = new Float32Array(N);               // inverse mass: 0 for pinned points
    const ca = new Int32Array(N * 2), cb = new Int32Array(N * 2), rest = new Float32Array(N * 2), alive = new Uint8Array(N * 2);
    let nc = 0, living = 0, torn = 0;
    const st = { tornSeen: 0, tornAt: 0,  w: 0, h: 0, barX: 0, barY: 90, barW: 0, wind: 0.6, windOn: true, cut: false, move: true, grab: -1, mx: 0, my: 0, pmx: 0, pmy: 0, down: false, t: 0, hook: [] };
    const pinned = [];

    function build(w, h) {
        st.w = w; st.h = h;
        const width = (COLS - 1) * GAP;
        st.barW = width + 60;
        st.barX = w / 2;
        st.barY = 96;
        nc = 0; living = 0; torn = 0; st.tornSeen = 0;
        for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
            const k = j * COLS + i;
            px[k] = ox[k] = st.barX - width / 2 + i * GAP;
            py[k] = oy[k] = st.barY + 10 + j * GAP;
            im[k] = j == 0 && (i % 6 == 0 || i == COLS - 1) ? 0 : 1;   // the pinned points: the hooks of the bar
        }
        // The hooks: points pinned to the bar. In between, the top row hangs from them
        st.hook = [];
        for (let i = 0; i < COLS; i++) if (im[i] == 0) st.hook.push(i);
        const link = (a, b) => {
            ca[nc] = a; cb[nc] = b;
            rest[nc] = Math.hypot(px[a] - px[b], py[a] - py[b]);
            alive[nc] = 1; nc++;
        };
        for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
            const k = j * COLS + i;
            if (i < COLS - 1) link(k, k + 1);
            if (j < ROWS - 1) link(k, k + COLS);
        }
        living = nc;
        st.grab = -1;
        st.t = 0;
    }

    // The hooks follow the bar
    function placeBar(t) {
        const width = (COLS - 1) * GAP;
        const bx = st.w / 2 + (st.move ? Math.sin(t * 0.9) * 150 + Math.sin(t * 2.3) * 30 : 0);
        const by = st.barY + (st.move ? Math.sin(t * 1.7) * 12 : 0);
        st.bx = bx; st.by = by;
        for (const k of st.hook) {
            const i = k % COLS;
            px[k] = ox[k] = bx - width / 2 + i * GAP;
            py[k] = oy[k] = by + 10;
        }
    }

    function step(dt) {
        st.t += dt;
        placeBar(st.t);
        const g = 900 * dt * dt;
        const t = st.t;
        const wind = st.windOn ? st.wind : 0;
        // Gusts: a travelling wave, stronger from time to time
        const gust = wind * (0.55 + 0.45 * Math.sin(t * 0.7)) * 650;
        for (let k = 0; k < N; k++) {
            if (im[k] == 0) continue;
            const x = px[k], y = py[k];
            let ax = 0;
            if (wind > 0) ax = gust * (0.5 + 0.5 * Math.sin(x * 0.012 - t * 3 + y * 0.01)) * dt * dt;
            const vx = (x - ox[k]) * 0.9985, vy = (y - oy[k]) * 0.9985;
            ox[k] = x; oy[k] = y;
            px[k] = x + vx + ax;
            py[k] = y + vy + g + (wind > 0 ? Math.sin(x * 0.02 + t * 4) * 0.015 * wind : 0);
        }
        // The grabbed point follows the pointer
        const gk = st.grab;
        if (gk >= 0) { px[gk] = st.mx; py[gk] = st.my; ox[gk] = st.mx; oy[gk] = st.my; }
        for (let it = 0; it < ITER; it++) {
            const last = it == ITER - 1;
            for (let c = 0; c < nc; c++) {
                if (!alive[c]) continue;
                const a = ca[c], b = cb[c];
                const dx = px[b] - px[a], dy = py[b] - py[a];
                const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
                if (last && d > rest[c] * TEAR) { alive[c] = 0; living--; torn++; st.tx = px[a]; st.ty = py[a]; continue; }
                const diff = (d - rest[c]) / d;
                const wa = im[a], wb = im[b], ws = wa + wb;
                if (ws == 0) continue;
                const fa = diff * wa / ws, fb = diff * wb / ws;
                px[a] += dx * fa; py[a] += dy * fa;
                px[b] -= dx * fb; py[b] -= dy * fb;
            }
            if (gk >= 0) { px[gk] = st.mx; py[gk] = st.my; }
        }
        if (torn > st.tornSeen) {
            // The sound: the links that broke in this step, where the middle one was
            const n = torn - st.tornSeen; st.tornSeen = torn;
            if (t - st.tornAt > 0.08) { st.tornAt = t; Lab.emit("tear", { x: st.tx, y: st.ty, count: n }); }
        }
        // Cut: every link with an end near the pointer (and near its last position)
        if (st.cut && st.down) cutAlong(st.pmx, st.pmy, st.mx, st.my);
        st.pmx = st.mx; st.pmy = st.my;
        // The floor
        for (let k = 0; k < N; k++) if (py[k] > st.h - 6) py[k] = st.h - 6;
    }

    function cutAlong(x0, y0, x1, y1) {
        const R = 9;
        const minx = Math.min(x0, x1) - R, maxx = Math.max(x0, x1) + R, miny = Math.min(y0, y1) - R, maxy = Math.max(y0, y1) + R;
        const sx = x1 - x0, sy = y1 - y0, sl = sx * sx + sy * sy;
        for (let c = 0; c < nc; c++) {
            if (!alive[c]) continue;
            const a = ca[c];
            const x = (px[a] + px[cb[c]]) * 0.5, y = (py[a] + py[cb[c]]) * 0.5;
            if (x < minx || x > maxx || y < miny || y > maxy) continue;
            let t = sl > 0 ? ((x - x0) * sx + (y - y0) * sy) / sl : 0;
            t = Math.max(0, Math.min(1, t));
            if (Math.hypot(x0 + sx * t - x, y0 + sy * t - y) < R) { alive[c] = 0; living--; torn++; st.tx = x; st.ty = y; }
        }
    }

    // The nearest point to (x, y)
    function nearest(x, y, r) {
        let best = -1, bd = r * r;
        for (let k = 0; k < N; k++) {
            if (im[k] == 0) continue;
            const d = (px[k] - x) * (px[k] - x) + (py[k] - y) * (py[k] - y);
            if (d < bd) { bd = d; best = k; }
        }
        return best;
    }

    // Quads of the stripes (3 colors, like a flag), drawn as one path each. A quad is drawn when its four links live.
    const STRIPES = [["#e8505b", "#d6444f"], ["#f4f1de", "#e4dfc6"], ["#3d5a80", "#34507a"]];
    function draw(ctx, w, h) {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, "#161a2b"); bg.addColorStop(1, "#0b0b12");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        // Each row of quads is a strip: a run of living quads is one polygon (top edge, then bottom edge back).
        // Six paths (3 stripes, 2 shades): the rasterizer likes a few simple polygons, not thousands of quads
        for (let col = 0; col < 6; col++) {
            ctx.fillStyle = STRIPES[col >> 1][col & 1];
            ctx.beginPath();
            const s0 = col >> 1;
            const j0 = Math.floor(s0 * (ROWS - 1) / 3), j1 = Math.floor((s0 + 1) * (ROWS - 1) / 3);
            for (let j = j0; j < j1; j++) {
                if ((j & 1) != (col & 1)) continue;
                let i = 0;
                while (i < COLS - 1) {
                    if (!quadAlive(i, j)) { i++; continue; }
                    let e = i;
                    while (e + 1 < COLS - 1 && quadAlive(e + 1, j)) e++;
                    const k0 = j * COLS;
                    ctx.moveTo(px[k0 + i], py[k0 + i]);
                    for (let x = i + 1; x <= e + 1; x++) ctx.lineTo(px[k0 + x], py[k0 + x]);
                    for (let x = e + 1; x >= i; x--) ctx.lineTo(px[k0 + COLS + x], py[k0 + COLS + x]);
                    ctx.closePath();
                    i = e + 1;
                }
            }
            ctx.fill();
        }
        // The bar and its hooks
        const bx = st.bx, by = st.by;
        ctx.fillStyle = "#8d99ae";
        ctx.fillRect(bx - st.barW / 2, by - 4, st.barW, 14, 7);
        ctx.fillStyle = "#edf2f4";
        ctx.fillRect(bx - st.barW / 2, by - 4, st.barW, 5, 3);
        ctx.fillStyle = "#2b2d42";
        for (const k of st.hook) { ctx.beginPath(); ctx.arc(px[k], by + 10, 2.5, 0, Math.PI * 2); ctx.fill(); }
        // The grabbed point
        if (st.grab >= 0) {
            ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(st.mx, st.my, 10, 0, Math.PI * 2); ctx.stroke();
        }
        if (st.cut && st.down) {
            ctx.strokeStyle = "#ff6b6b"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(st.mx, st.my, 9, 0, Math.PI * 2); ctx.stroke();
        }
        // The cursor of the scripted demo
        if (Lab.auto && st.demoPtr) {
            ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
            ctx.beginPath(); ctx.arc(st.demoPtr.x, st.demoPtr.y, 6, 0, Math.PI * 2); ctx.fill();
        }
    }
    // Links are made in build() in this order: for each point, the horizontal one (if i < COLS-1), then the vertical (if j < ROWS-1)
    const lh = new Int32Array(N), lv = new Int32Array(N);
    (() => {
        let c = 0;
        for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
            const k = j * COLS + i;
            lh[k] = i < COLS - 1 ? c++ : N * 2 - 1;
            lv[k] = j < ROWS - 1 ? c++ : N * 2 - 1;
        }
    })();
    const quadAlive = (i, j) => alive[lh[j * COLS + i]] && alive[lv[j * COLS + i]] && alive[lh[(j + 1) * COLS + i]] && alive[lv[j * COLS + i + 1]];
    const linkH = (i, j) => lh[j * COLS + i];
    const linkV = (i, j) => lv[j * COLS + i];

    // The scripted demo: the bar sways, wind blows, after 7 s a pull tears the cloth, then a cut crosses it
    function auto(t) {
        const T = t % 24;
        st.windOn = true; st.wind = T < 8 ? 0.5 : 0.75;
        st.move = true;
        if (T < 0.05 && st.living_lost) st.living_lost = 0;
        const ptr = (x, y) => { st.mx = x; st.my = y; st.demoPtr = { x, y }; };
        const bx = st.w / 2, y0 = st.barY + 10;
        if (T >= 9 && T < 13) {
            // Grab the lower right corner and pull it far down and right
            if (st.grab < 0) {
                const k = nearest(bx + (COLS * GAP) / 2 - 20, y0 + ROWS * GAP - 20, 60);
                if (k >= 0) st.grab = k;
                st.demoPtr = { x: px[k], y: py[k] };
            }
            const p = (T - 9) / 4;
            ptr(bx + 380 * p + 250 * p * p, y0 + (ROWS * GAP) - 20 + 190 * p);
        } else if (T >= 13 && st.grab >= 0 && T < 15) {
            st.grab = -1; st.demoPtr = null;
        }
        if (T >= 16 && T < 20) {
            // Cut: a slash across the cloth from left to right
            const p = (T - 16) / 4;
            st.cut = true; st.down = true;
            const x = bx - 330 + 660 * p, y = y0 + 140 + Math.sin(p * 5) * 60 + p * 120;
            ptr(x, y);
        } else if (T >= 20) {
            if (st.down) { st.down = false; st.cut = false; st.demoPtr = null; }
        }
        if (T < 0.05 && torn > 0) build(st.w, st.h);
    }

    Lab.register({
        id: "cloth", name: "Cloth",
        init: build, step, draw, auto,
        state: st, count: () => N,
        audio() {
            let sum = 0;
            for (let k = 0; k < N; k += 7) sum += Math.abs(px[k] - ox[k]) + Math.abs(py[k] - oy[k]);
            return { motion: Math.min(1, sum / (N / 7) * 120 / 400), x: st.bx || 0, torn };
        },
        info: () => "links " + living + "/" + nc + (torn ? " (" + torn + " torn)" : ""),
        down(x, y) {
            st.down = true; st.mx = x; st.my = y; st.pmx = x; st.pmy = y;
            if (!st.cut) st.grab = nearest(x, y, 36);
        },
        move(x, y) { st.mx = x; st.my = y; },
        up() { st.down = false; st.grab = -1; },
        controls(add) {
            const wind = UI.create("switch", { checked: st.windOn }, "Wind");
            wind.on("input", (e) => { st.windOn = e.checked; });
            const gust = UI.create("slider", { value: st.wind * 100, trackWidth: 120 });
            gust.on("input", (e) => { st.wind = e.value / 100; });
            const cut = UI.create("switch", { checked: st.cut }, "Cut mode");
            cut.on("input", (e) => { st.cut = e.checked; });
            const mv = UI.create("switch", { checked: st.move }, "Moving bar");
            mv.on("input", (e) => { st.move = e.checked; });
            const reset = UI.create("button", { variant: "secondary", size: "sm" }, "Reset");
            reset.on("press", () => build(st.w, st.h));
            [wind, gust, cut, mv, reset].forEach(add);
        }
    });
})();
