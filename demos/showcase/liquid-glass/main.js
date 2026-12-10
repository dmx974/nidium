/*
 * Liquid Glass: the panels (their state, their text, the mouse), the shards, and the animation loop.
 * Drag a panel: it follows the mouse on a spring, the glass wobbles with its speed.
 * Double click a panel: it shatters into shards that fall with gravity, then forms again.
 * --selftest drives the mouse with window.simulateMouse() (drag, then shatter), for the screenshots.
 */
"use strict";

const FONT = "Segoe UI";
const FONT_LIGHT = "Segoe UI Light";

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
}

function label(ctx, s, x, y, size, color, family, align) {
    ctx.fontFamily = family || FONT;
    ctx.fontSize = size;
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.fillText(s, x, y);
}

/* What each panel shows: drawn on a transparent 2D canvas above the glass */
const CONTENT = {
    player(ctx, w, h, t) {
        // Album art: a small gradient tile
        const g = ctx.createLinearGradient(24, 24, 118, 118);
        g.addColorStop(0, "#ff6a3d");
        g.addColorStop(0.5, "#c2187a");
        g.addColorStop(1, "#3a1c8c");
        ctx.fillStyle = g;
        roundRect(ctx, 24, 24, 94, 94, 14);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(71, 71, 26, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(71, 71, 6, 0, Math.PI * 2); ctx.stroke();

        label(ctx, "NOW PLAYING", 138, 40, 11, "rgba(255, 255, 255, 0.6)");
        label(ctx, "Afterglow Protocol", 138, 68, 22, "#ffffff");
        label(ctx, "The Refraction Ensemble", 138, 92, 14, "rgba(255, 255, 255, 0.75)");

        const dur = 245, pos = (t * 1 + 102) % dur;
        const x0 = 138, x1 = w - 28, y = 116;
        ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
        ctx.fillRect(x0, y, x1 - x0, 4);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x0, y, (x1 - x0) * pos / dur, 4);
        ctx.beginPath(); ctx.arc(x0 + (x1 - x0) * pos / dur, y + 2, 6, 0, Math.PI * 2); ctx.fill();
        const fmt = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
        label(ctx, fmt(pos), x0, y + 24, 11, "rgba(255, 255, 255, 0.6)");
        label(ctx, "-" + fmt(dur - pos), x1, y + 24, 11, "rgba(255, 255, 255, 0.6)", FONT, "right");

        // Controls
        const cy = 172, cx = w / 2 + 60;
        ctx.fillStyle = "#ffffff";
        const tri = (x, dir, s) => { ctx.beginPath(); ctx.moveTo(x, cy - s); ctx.lineTo(x + dir * s * 1.5, cy); ctx.lineTo(x, cy + s); ctx.closePath(); ctx.fill(); };
        tri(cx - 70, -1, 8); tri(cx - 58, -1, 8);
        ctx.fillRect(cx - 9, cy - 11, 6, 22); ctx.fillRect(cx + 3, cy - 11, 6, 22);
        tri(cx + 58, 1, 8); tri(cx + 70, 1, 8);
    },
    clock(ctx, w, h) {
        const d = new Date();
        const hh = String(d.getHours()).padStart(2, "0"), mm = String(d.getMinutes()).padStart(2, "0");
        label(ctx, hh + ":" + mm, 28, 92, 72, "#ffffff", FONT_LIGHT);
        const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        label(ctx, days[d.getDay()] + ", " + months[d.getMonth()] + " " + d.getDate(), 32, 124, 16, "rgba(255, 255, 255, 0.8)");
        label(ctx, "Sunset 16:52   ·   22° clear", 32, 150, 13, "rgba(255, 255, 255, 0.6)");
    },
    stats(ctx, w, h, t, app) {
        label(ctx, "RENDERER", 26, 36, 11, "rgba(255, 255, 255, 0.6)");
        label(ctx, String(app.fps), 26, 86, 48, "#ffffff", FONT_LIGHT);
        label(ctx, "fps", 26 + 30 * String(app.fps).length, 86, 16, "rgba(255, 255, 255, 0.7)");
        const lines = ["scene: raymarched, to a texture", "glass: 27 taps / pixel, dispersion", "one WebGL context, no browser"];
        lines.forEach((s, i) => label(ctx, s, w - 24, 42 + i * 20, 12, "rgba(255, 255, 255, 0.75)", FONT, "right"));
    },
    hint(ctx, w, h) {
        label(ctx, "Drag the glass   ·   double click to shatter it", w / 2, h / 2 + 6, 16, "rgba(255, 255, 255, 0.92)", FONT, "center");
    }
};

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;
    const gl = new GlassScene(root, W, H);
    const app = { fps: 0 };

    const make = (kind, x, y, w, h, radius, live) => {
        const p = { kind, x, y, w, h, tx: x, ty: y, vx: 0, vy: 0, radius, vis: 1, live, broken: -1 };
        p.text = new Canvas(w, h);
        p.text.position = "relative";
        root.add(p.text);
        p.ctx = p.text.getContext("2d");
        p.dirty = true;
        return p;
    };
    const panels = [
        make("player", 90, 110, 440, 200, 34, true),
        make("clock", W - 420, 90, 330, 180, 34, true),
        make("stats", W - 520, H - 250, 430, 140, 30, true),
        make("hint", (W - 480) / 2, H - 96, 480, 58, 29, false)
    ];

    // Shards: up to 2 panels at once, 10 x 6 cells of 2 triangles each
    const shards = [];
    const shardData = new Float32Array(4 * 10 * 6 * 2 * 3 * 5);

    function shatter(p, mx, my, t) {
        p.broken = t;
        p.vis = 0;
        const cols = 10, rows = 6;
        const pts = [];
        for (let j = 0; j <= rows; j++) {
            for (let i = 0; i <= cols; i++) {
                const edge = i == 0 || j == 0 || i == cols || j == rows;
                const jx = edge ? 0 : (Math.random() - 0.5) * p.w / cols * 0.8, jy = edge ? 0 : (Math.random() - 0.5) * p.h / rows * 0.8;
                pts.push([p.x + i * p.w / cols + jx, p.y + j * p.h / rows + jy]);
            }
        }
        const at = (i, j) => pts[j * (cols + 1) + i];
        for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
                const flipDiag = Math.random() < 0.5;
                const tris = flipDiag ? [[at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]]
                    : [[at(i, j), at(i + 1, j), at(i, j + 1)], [at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]];
                for (const tri of tris) {
                    const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
                    const dx = cx - mx, dy = cy - my, dist = Math.max(20, Math.hypot(dx, dy));
                    const push = 90000 / (dist + 60) + Math.random() * 120;
                    shards.push({
                        cx, cy, local: tri.map((v) => [v[0] - cx, v[1] - cy]),
                        vx: dx / dist * push + (Math.random() - 0.5) * 80, vy: dy / dist * push - 250 - Math.random() * 250,
                        a: 0, va: (Math.random() - 0.5) * 9, f: 0, vf: (Math.random() - 0.5) * 12, born: t
                    });
                }
            }
        }
    }

    function updateShards(t, dt) {
        let n = 0;
        for (let i = shards.length - 1; i >= 0; i--) {
            const s = shards[i];
            const age = t - s.born;
            if (age > 2.6 || s.cy > H + 200) { shards.splice(i, 1); continue; }
            s.vy += 1500 * dt;
            s.vx *= 1 - dt * 0.4;
            s.cx += s.vx * dt; s.cy += s.vy * dt;
            s.a += s.va * dt; s.f += s.vf * dt;
        }
        for (const s of shards) {
            const age = t - s.born;
            const alpha = Math.min(1, Math.max(0, (2.6 - age) / 0.8)) * 0.92;
            const ca = Math.cos(s.a), sa = Math.sin(s.a), cf = Math.cos(s.f);
            const gx = Math.sin(s.f) * 1.4 + ca * 0.3, gy = Math.sin(s.a * 1.3) * 0.8;
            for (const v of s.local) {
                const lx = v[0] * cf;
                const o = n * 5;
                shardData[o] = s.cx + lx * ca - v[1] * sa;
                shardData[o + 1] = s.cy + lx * sa + v[1] * ca;
                shardData[o + 2] = gx; shardData[o + 3] = gy; shardData[o + 4] = alpha;
                n++;
                if (n * 5 >= shardData.length) return n;
            }
        }
        return n;
    }

    // Mouse: the root gets the events of every canvas (they go up to the parents)
    let drag = null;
    const hit = (x, y) => {
        for (let i = panels.length - 1; i >= 0; i--) {
            const p = panels[i];
            if (p.vis > 0.5 && x >= p.x && y >= p.y && x <= p.x + p.w && y <= p.y + p.h) return p;
        }
        return null;
    };
    const toFront = (p) => {
        panels.splice(panels.indexOf(p), 1);
        panels.push(p);
        p.text.bringToFront();
    };
    const pos = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    root.addEventListener("mousedown", (e) => {
        const [x, y] = pos(e), p = hit(x, y);
        if (!p) return;
        toFront(p);
        drag = { p, dx: x - p.tx, dy: y - p.ty };
    });
    root.addEventListener("mousemove", (e) => {
        if (!drag) return;
        const [x, y] = pos(e);
        drag.p.tx = x - drag.dx;
        drag.p.ty = y - drag.dy;
    });
    root.addEventListener("mouseup", () => { drag = null; });
    root.addEventListener("dblclick", (e) => {
        const [x, y] = pos(e), p = hit(x, y);
        drag = null;
        if (p) shatter(p, x, y, now());
    });

    const t0 = Date.now();
    const now = () => (Date.now() - t0) / 1000;
    let last = 0, frames = 0, fpsStart = 0;

    function loop() {
        requestAnimationFrame(loop);
        const t = now(), dt = last ? Math.min(0.05, t - last) : 1 / 60;
        last = t;
        frames++;
        if (t - fpsStart >= 1) {
            app.fps = Math.round(frames / (t - fpsStart));
            console.log("[liquid-glass] fps " + app.fps + "  shards " + shards.length);
            frames = 0; fpsStart = t;
            for (const p of panels) if (p.kind == "stats" || p.kind == "clock") p.dirty = true;
        }

        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth; H = window.innerHeight;
            gl.resize(W, H);
        }

        for (const p of panels) {
            // A spring towards where the mouse puts it: the glass lags and wobbles
            const k = 320, damp = 24;
            p.vx += ((p.tx - p.x) * k - p.vx * damp) * dt;
            p.vy += ((p.ty - p.y) * k - p.vy * damp) * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
            // A shattered panel forms again after 2.8 s
            if (p.broken >= 0) {
                const a = t - p.broken - 2.8;
                p.vis = a < 0 ? 0 : Math.min(1, a / 0.6);
                if (a > 0.6) p.broken = -1;
            }
            p.text.left = Math.round(p.x);
            p.text.top = Math.round(p.y);
            p.text.opacity = p.vis;
            if (p.live || p.dirty) {
                p.dirty = false;
                p.ctx.clearRect(0, 0, p.w, p.h);
                CONTENT[p.kind](p.ctx, p.w, p.h, t, app);
            }
        }

        const n = updateShards(t, dt);
        gl.frame(t, panels.map((p) => {
            // Forming again: the glass grows from 92 %
            const s = 0.92 + 0.08 * p.vis, w = p.w * s, h = p.h * s;
            return { x: p.x + (p.w - w) / 2, y: p.y + (p.h - h) / 2, w, h, radius: p.radius * s, vis: p.vis, vx: p.vx, vy: p.vy };
        }), shardData, n);
    }
    requestAnimationFrame(loop);

    // Drives the mouse for the screenshots: drag the player, then shatter the clock
    if (process.argv.indexOf("--selftest") != -1) {
        const steps = [];
        const at = (time, fn) => steps.push([time, fn]);
        at(2000, () => window.simulateMouse("move", 200, 160));
        at(2050, () => window.simulateMouse("down", 200, 160));
        for (let i = 1; i <= 12; i++) at(2050 + i * 50, () => window.simulateMouse("move", 200 + i * 30, 160 + i * 18));
        at(2700, () => window.simulateMouse("up", 560, 376));
        at(4200, () => window.simulateMouse("dblclick", W - 260, 170));
        for (const [time, fn] of steps) setTimeout(fn, time);
    }
});
