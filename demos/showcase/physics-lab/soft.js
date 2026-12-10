/*
 * Soft bodies: jelly blobs, each a ring of points held by springs (rim and bending) and inflated by a gas
 * pressure (force on every edge along its normal, from the ratio of the rest area to the current one), so they
 * squash and rebound. Points collide with the walls, the pegs and the other blobs (a point inside another body is
 * pushed to its nearest edge, the edge gives way the other way). Positions are corrected, velocities come from the
 * moves (position based). Drag a blob to throw it, click on an empty place to drop a new one.
 */
"use strict";

(() => {
    const NP = 26, SUB = 4, KS = 8500, KB = 2200, KD = 12, KP = 4200, MAXB = 34;
    const HUES = [345, 28, 48, 150, 188, 215, 265, 310];
    const st = { w: 0, h: 0, g: 900, gravityOn: true, pr: 1, grab: null, mx: 0, my: 0, t: 0, steps: 0, demoPtr: null, seed: 1, did: {} };
    let blobs = [], pegs = [], rings = [];
    const fx = new Float32Array(NP), fy = new Float32Array(NP);
    const rnd = () => { st.seed = (st.seed * 16807) % 2147483647; return st.seed / 2147483647; };

    function makeBlob(x, y, R, hue) {
        const b = { x: new Float32Array(NP), y: new Float32Array(NP), ox: new Float32Array(NP), oy: new Float32Array(NP), vx: new Float32Array(NP), vy: new Float32Array(NP),
            R, hue, cool: 0, hist: [], blink: rnd() * 4, minx: 0, maxx: 0, miny: 0, maxy: 0, cx: x, cy: y, speed: 0 };
        for (let i = 0; i < NP; i++) {
            const a = i / NP * Math.PI * 2;
            b.x[i] = b.ox[i] = x + Math.cos(a) * R; b.y[i] = b.oy[i] = y + Math.sin(a) * R;
        }
        b.L0 = Math.hypot(b.x[1] - b.x[0], b.y[1] - b.y[0]);
        b.Lb = Math.hypot(b.x[2] - b.x[0], b.y[2] - b.y[0]);
        b.A0 = Math.PI * R * R * 0.98;
        return b;
    }
    function spawn(x, y, R, hue) {
        if (blobs.length >= MAXB) blobs.shift();
        const b = makeBlob(x, y, R || 34 + rnd() * 30, hue === undefined ? HUES[Math.floor(rnd() * HUES.length)] + rnd() * 14 : hue);
        blobs.push(b);
        Lab.emit("spawn", { x, y, kind: "blob" });
        return b;
    }
    function build(w, h) {
        st.w = w; st.h = h; st.t = 0; st.grab = null; st.did = {}; st.seed = 7; rings = [];
        pegs = [{ x: w * 0.27, y: h - 130, r: 70 }, { x: w * 0.7, y: h - 170, r: 54 }, { x: w * 0.5, y: h * 0.38, r: 34 }];
        blobs = [];
        for (let i = 0; i < 9; i++) spawn(w * (0.15 + 0.7 * rnd()), 60 + i * 55 - 200 * 0 , 30 + rnd() * 28);
    }

    function area(b) {
        let a = 0;
        for (let i = 0, j = NP - 1; i < NP; j = i++) a += b.x[j] * b.y[i] - b.x[i] * b.y[j];
        return a * 0.5;
    }
    function bounds(b) {
        let a = 1e9, c = -1e9, d = 1e9, e = -1e9, sx = 0, sy = 0;
        for (let i = 0; i < NP; i++) { const x = b.x[i], y = b.y[i]; if (x < a) a = x; if (x > c) c = x; if (y < d) d = y; if (y > e) e = y; sx += x; sy += y; }
        b.minx = a; b.maxx = c; b.miny = d; b.maxy = e; b.cx = sx / NP; b.cy = sy / NP;
    }
    const inside = (b, x, y) => {
        let c = false;
        for (let i = 0, j = NP - 1; i < NP; j = i++) {
            const yi = b.y[i], yj = b.y[j];
            if ((yi > y) != (yj > y) && x < (b.x[j] - b.x[i]) * (y - yi) / (yj - yi) + b.x[i]) c = !c;
        }
        return c;
    };

    function impact(b, x, y, speed, kind) {
        if (speed < 180 || b.cool > 0) return;
        b.cool = 0.1;
        rings.push({ x, y, t: 0, s: Math.min(1, speed / 1200), hue: b.hue });
        if (rings.length > 40) rings.shift();
        Lab.emit("impact", { x, y, speed, kind });
    }

    function substep(h) {
        const floor = st.h - 22, left = 14, right = st.w - 14, G = st.gravityOn ? st.g : 0;
        for (const b of blobs) {
            const A = Math.max(area(b), b.A0 * 0.15);
            const P = KP * st.pr * Math.max(0, b.A0 / A - 0.8);
            fx.fill(0); fy.fill(0);
            for (let i = 0; i < NP; i++) {
                const j = (i + 1) % NP;
                let dx = b.x[j] - b.x[i], dy = b.y[j] - b.y[i];
                // Pressure: half of the force of the edge on each end, along its normal (outwards)
                const px = P * dy * 0.5, py = -P * dx * 0.5;
                fx[i] += px; fy[i] += py; fx[j] += px; fy[j] += py;
                // Rim spring
                let d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
                let f = KS * (d - b.L0) + KD * (((b.vx[j] - b.vx[i]) * dx + (b.vy[j] - b.vy[i]) * dy) / d);
                fx[i] += f * dx / d; fy[i] += f * dy / d; fx[j] -= f * dx / d; fy[j] -= f * dy / d;
                // Bending spring (to the second neighbour)
                const k = (i + 2) % NP;
                dx = b.x[k] - b.x[i]; dy = b.y[k] - b.y[i];
                d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
                f = KB * (d - b.Lb) + KD * 0.5 * (((b.vx[k] - b.vx[i]) * dx + (b.vy[k] - b.vy[i]) * dy) / d);
                fx[i] += f * dx / d; fy[i] += f * dy / d; fx[k] -= f * dx / d; fy[k] -= f * dy / d;
            }
            b.cool -= h;
            for (let i = 0; i < NP; i++) {
                let vx = (b.vx[i] + fx[i] * h) * 0.9996, vy = (b.vy[i] + (fy[i] + G) * h) * 0.9996;
                if (st.grab && st.grab.b === b && st.grab.i == i) {
                    vx += (st.mx - b.x[i]) * 260 * h; vy += (st.my - b.y[i]) * 260 * h;
                    vx *= 0.93; vy *= 0.93;
                }
                b.vx[i] = vx; b.vy[i] = vy;
                b.ox[i] = b.x[i]; b.oy[i] = b.y[i];
                b.x[i] += vx * h; b.y[i] += vy * h;
            }
        }
        // Walls and pegs
        for (const b of blobs) {
            for (let i = 0; i < NP; i++) {
                let x = b.x[i], y = b.y[i];
                if (y > floor) { impact(b, x, floor, b.vy[i], "floor"); y = floor; b.x[i] = x - (x - b.ox[i]) * 0.12; }
                if (y < 8) y = 8;
                if (x < left) { impact(b, left, y, -b.vx[i], "wall"); x = left; }
                if (x > right) { impact(b, right, y, b.vx[i], "wall"); x = right; }
                for (const p of pegs) {
                    const dx = x - p.x, dy = y - p.y, d2 = dx * dx + dy * dy;
                    if (d2 < p.r * p.r) {
                        const d = Math.sqrt(d2) || 1e-6;
                        impact(b, p.x + dx / d * p.r, p.y + dy / d * p.r, -(b.vx[i] * dx + b.vy[i] * dy) / d, "peg");
                        x = p.x + dx / d * p.r; y = p.y + dy / d * p.r;
                        b.x[i] = x - (x - b.ox[i]) * 0.1; b.y[i] = y;   // friction on the peg
                        continue;
                    }
                }
                b.x[i] = x; b.y[i] = y;
            }
        }
        // Blobs: the points of one inside another
        for (const b of blobs) bounds(b);
        for (let pass = 0; pass < 2; pass++) for (let a = 0; a < blobs.length; a++) for (let c = 0; c < blobs.length; c++) {
            if (a == c) continue;
            const A = blobs[a], B = blobs[c];
            if (A.maxx < B.minx || A.minx > B.maxx || A.maxy < B.miny || A.miny > B.maxy) continue;
            for (let i = 0; i < NP; i++) {
                const x = A.x[i], y = A.y[i];
                if (x < B.minx || x > B.maxx || y < B.miny || y > B.maxy || !inside(B, x, y)) continue;
                // Nearest edge of B
                let best = 1e18, bj = 0, bt = 0, qx = 0, qy = 0;
                for (let j = 0; j < NP; j++) {
                    const k = (j + 1) % NP, ex = B.x[k] - B.x[j], ey = B.y[k] - B.y[j];
                    let t = ((x - B.x[j]) * ex + (y - B.y[j]) * ey) / (ex * ex + ey * ey + 1e-9);
                    t = t < 0 ? 0 : t > 1 ? 1 : t;
                    const rx = B.x[j] + ex * t, ry = B.y[j] + ey * t, d = (rx - x) * (rx - x) + (ry - y) * (ry - y);
                    if (d < best) { best = d; bj = j; bt = t; qx = rx; qy = ry; }
                }
                const cx = qx - x, cy = qy - y, k = (bj + 1) % NP;
                const nl = Math.sqrt(cx * cx + cy * cy) || 1e-6;
                const rv = ((A.vx[i] - (B.vx[bj] * (1 - bt) + B.vx[k] * bt)) * cx + (A.vy[i] - (B.vy[bj] * (1 - bt) + B.vy[k] * bt)) * cy) / nl;
                impact(A, qx, qy, rv, "blob");
                A.x[i] += cx * 0.5; A.y[i] += cy * 0.5;
                B.x[bj] -= cx * 0.5 * (1 - bt); B.y[bj] -= cy * 0.5 * (1 - bt);
                B.x[k] -= cx * 0.5 * bt; B.y[k] -= cy * 0.5 * bt;
            }
        }
        // Velocities from the moves
        const inv = 1 / h;
        for (const b of blobs) for (let i = 0; i < NP; i++) { b.vx[i] = (b.x[i] - b.ox[i]) * inv; b.vy[i] = (b.y[i] - b.oy[i]) * inv; }
    }

    function step(dt) {
        st.t += dt; st.steps++;
        const h = dt / SUB;
        for (let s = 0; s < SUB; s++) substep(h);
        for (const r of rings) r.t += dt;
        while (rings.length && rings[0].t > 0.6) rings.shift();
        for (const b of blobs) {
            bounds(b);
            let sp = 0;
            for (let i = 0; i < NP; i++) sp += Math.hypot(b.vx[i], b.vy[i]);
            b.speed = sp / NP;
            if (st.steps % 2 == 0) {
                b.hist.push([b.x.slice(), b.y.slice()]);
                if (b.hist.length > 6) b.hist.shift();
            }
        }
    }

    // A smooth closed path through the middles of the edges
    function smooth(ctx, xs, ys) {
        ctx.beginPath();
        let mx = (xs[NP - 1] + xs[0]) / 2, my = (ys[NP - 1] + ys[0]) / 2;
        ctx.moveTo(mx, my);
        for (let i = 0; i < NP; i++) {
            const j = (i + 1) % NP;
            ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2);
        }
        ctx.closePath();
    }

    function draw(ctx, w, h) {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, "#1a1236"); bg.addColorStop(0.7, "#0e0b20"); bg.addColorStop(1, "#07060f");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        // A floor with a soft light
        const fl = ctx.createLinearGradient(0, h - 26, 0, h);
        fl.addColorStop(0, "#2a2150"); fl.addColorStop(1, "#120d2a");
        ctx.fillStyle = fl;
        ctx.fillRect(0, h - 22, w, 22);
        ctx.fillStyle = "rgba(150, 120, 255, 0.5)";
        ctx.fillRect(0, h - 23, w, 2);
        // Pegs: dark glass spheres
        for (const p of pegs) {
            const g = ctx.createRadialGradient(p.x - p.r * 0.35, p.y - p.r * 0.4, p.r * 0.1, p.x, p.y, p.r);
            g.addColorStop(0, "#5b4fa0"); g.addColorStop(0.6, "#2a2057"); g.addColorStop(1, "#150f33");
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = "rgba(190, 170, 255, 0.35)"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r - 1, 0, Math.PI * 2); ctx.stroke();
        }
        // Trails: the shape a few steps ago, fainter and fainter, for the fast ones
        for (const b of blobs) {
            const k = Math.min(1, Math.max(0, (b.speed - 200) / 700));
            if (k <= 0) continue;
            for (let n = 0; n < b.hist.length - 1; n++) {
                const a = (n + 1) / b.hist.length * 0.22 * k;
                ctx.fillStyle = "hsla(" + Math.round(b.hue) + ", 95, 62, " + a.toFixed(3) + ")";
                smooth(ctx, b.hist[n][0], b.hist[n][1]);
                ctx.fill();
            }
        }
        // Impact rings
        for (const r of rings) {
            const p = r.t / 0.6;
            ctx.strokeStyle = "hsla(" + Math.round(r.hue) + ", 100, 75, " + ((1 - p) * 0.7 * (0.4 + r.s)).toFixed(3) + ")";
            ctx.lineWidth = 3 * (1 - p) + 1;
            ctx.beginPath(); ctx.arc(r.x, r.y, 8 + p * (30 + 70 * r.s), 0, Math.PI * 2); ctx.stroke();
        }
        // The jellies: a glow, a lit gradient, a rim, a specular spot, eyes
        for (const b of blobs) {
            const hue = Math.round(b.hue), R = b.R;
            ctx.shadowColor = "hsla(" + hue + ", 100, 60, 0.6)"; ctx.shadowBlur = 26;
            const g = ctx.createRadialGradient(b.cx - R * 0.3, b.cy - R * 0.4, R * 0.1, b.cx, b.cy, R * 1.15);
            g.addColorStop(0, "hsla(" + hue + ", 95, 74, 0.95)");
            g.addColorStop(0.65, "hsla(" + hue + ", 90, 54, 0.93)");
            g.addColorStop(1, "hsla(" + ((hue + 25) % 360) + ", 90, 36, 0.95)");
            ctx.fillStyle = g;
            smooth(ctx, b.x, b.y);
            ctx.fill();
            ctx.shadowBlur = 0; ctx.shadowColor = "rgba(0, 0, 0, 0)";
            ctx.strokeStyle = "hsla(" + hue + ", 100, 88, 0.55)"; ctx.lineWidth = 2;
            ctx.stroke();
            // Specular spot
            const hl = ctx.createRadialGradient(b.cx - R * 0.35, b.cy - R * 0.45, 0, b.cx - R * 0.35, b.cy - R * 0.45, R * 0.42);
            hl.addColorStop(0, "rgba(255, 255, 255, 0.75)"); hl.addColorStop(1, "rgba(255, 255, 255, 0)");
            ctx.fillStyle = hl;
            ctx.beginPath(); ctx.arc(b.cx - R * 0.35, b.cy - R * 0.45, R * 0.42, 0, Math.PI * 2); ctx.fill();
            // Eyes, looking where it goes
            const vx = b.vx[0] * 0 + (b.cx - b.hist.length ? 0 : 0);
            let lx = 0, ly = 0;
            for (let i = 0; i < NP; i += 5) { lx += b.vx[i]; ly += b.vy[i]; }
            const lm = Math.hypot(lx, ly) || 1, k = Math.min(1, lm / 1500);
            const ex = lx / lm * k * R * 0.07, ey = ly / lm * k * R * 0.07;
            const blink = ((st.t + b.blink) % 4) < 0.12;
            for (const s of [-1, 1]) {
                const x = b.cx + s * R * 0.26, y = b.cy + R * 0.02;
                if (blink) { ctx.fillStyle = "rgba(20, 10, 40, 0.8)"; ctx.fillRect(x - R * 0.12, y, R * 0.24, 2.5, 1); continue; }
                ctx.fillStyle = "#ffffff";
                ctx.beginPath(); ctx.arc(x, y, R * 0.14, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = "#1b1033";
                ctx.beginPath(); ctx.arc(x + ex, y + ey, R * 0.075, 0, Math.PI * 2); ctx.fill();
            }
        }
        if (st.grab) {
            ctx.strokeStyle = "rgba(255, 255, 255, 0.7)"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(st.mx, st.my); ctx.lineTo(st.grab.b.x[st.grab.i], st.grab.b.y[st.grab.i]); ctx.stroke();
        }
        if (Lab.auto && st.demoPtr) {
            ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
            ctx.beginPath(); ctx.arc(st.demoPtr.x, st.demoPtr.y, 6, 0, Math.PI * 2); ctx.fill();
        }
    }

    function pick(x, y) {
        for (let n = blobs.length - 1; n >= 0; n--) {
            const b = blobs[n];
            if (x < b.minx || x > b.maxx || y < b.miny || y > b.maxy || !inside(b, x, y)) continue;
            let bi = 0, bd = 1e18;
            for (let i = 0; i < NP; i++) { const d = (b.x[i] - x) * (b.x[i] - x) + (b.y[i] - y) * (b.y[i] - y); if (d < bd) { bd = d; bi = i; } }
            return { b, i: bi };
        }
        return null;
    }

    // The demo: blobs rain, a big one lands, a throw, a burst of low gravity
    function auto(t) {
        const T = t % 28;
        if (T < 0.01 && st.did.cycle) { build(st.w, st.h); }
        if (T > 1 && T < 1.1) st.did.cycle = true;
        // Rain: a new blob from above every 1.1 s (the oldest ones go)
        const n = Math.floor((T - 1) / 1.1);
        if (T >= 1 && T < 22 && n > (st.did.rain === undefined ? -1 : st.did.rain)) { st.did.rain = n; spawn(st.w * (0.08 + 0.84 * rnd()), -50, n % 4 == 0 ? 60 + rnd() * 14 : 28 + rnd() * 26); }
        const once = (k, when, fn) => { if (T >= when && !st.did[k]) { st.did[k] = true; fn(); } };
        // Grab the biggest and throw it against the right wall
        if (T >= 14 && T < 16.5) {
            if (!st.grab) {
                let big = blobs[0];
                for (const b of blobs) if (b.R > big.R) big = b;
                st.grab = { b: big, i: 0 };
            }
            const p = (T - 14) / 2.5, b = st.grab.b;
            if (p < 0.4) { st.mx = b.cx - 60 * p; st.my = st.h - 330 - 0 * p; }
            else { st.mx = b.cx + (p - 0.4) * 3200; st.my = st.h - 340 - (p - 0.4) * 500; }
            st.demoPtr = { x: st.mx, y: st.my };
            st.grab.i = nearestIndex(b, st.mx, st.my);
        } else if (T >= 16.5 && st.grab && T < 18) { st.grab = null; st.demoPtr = null; }
        // Weightless for a moment: everything floats and bounces off the walls
        st.gravityOn = !(T >= 20 && T < 22.5);
        once("e", 23, () => { for (const b of blobs) for (let i = 0; i < NP; i++) { b.vy[i] -= 700; } });
    }
    function nearestIndex(b, x, y) {
        let bi = 0, bd = 1e18;
        for (let i = 0; i < NP; i++) { const d = (b.x[i] - x) * (b.x[i] - x) + (b.y[i] - y) * (b.y[i] - y); if (d < bd) { bd = d; bi = i; } }
        return bi;
    }

    Lab.register({
        id: "soft", name: "Soft bodies",
        init: build, step, draw, auto,
        state: st,
        audio() { let m = 0; for (const o of blobs) m += o.speed; return { motion: Math.min(1, m / Math.max(1, blobs.length) / 800) }; },
        count: () => blobs.length * NP,
        info: () => blobs.length + " blobs, " + NP + " points",
        down(x, y) {
            st.mx = x; st.my = y;
            const hit = pick(x, y);
            if (hit) st.grab = hit; else spawn(x, y, 30 + rnd() * 30);
        },
        move(x, y) { st.mx = x; st.my = y; },
        up() { st.grab = null; },
        controls(add) {
            const g = UI.create("switch", { checked: st.gravityOn }, "Gravity");
            g.on("input", (e) => { st.gravityOn = e.checked; });
            const pr = UI.create("slider", { value: 50, trackWidth: 120 });
            pr.on("input", (e) => { st.pr = 0.6 + e.value / 100 * 0.8; });
            const more = UI.create("button", { variant: "secondary", size: "sm" }, "Add blob");
            more.on("press", () => spawn(st.w * (0.2 + 0.6 * rnd()), 60, 30 + rnd() * 30));
            const reset = UI.create("button", { variant: "secondary", size: "sm" }, "Reset");
            reset.on("press", () => build(st.w, st.h));
            [g, pr, more, reset].forEach(add);
        }
    });
})();
