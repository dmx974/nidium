/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The GPU, in the panel of the hologram : the steps of the frames that are
    the GPU's (the wait for the frame before last, the drawing of the window,
    the flush of Skia) from the records of nidium, then one card per WebGL
    canvas : its time on the GPU (WebGL 2, timer queries), its draw calls,
    vertices, uploads and compilations. The agent counts them only while
    this view is shown (gpu(true), gpu(false) when it's left).
*/
(function() {
    const { C, STEPS, clamp, text, textWidth, hexA } = HUD;

    const WINDOW = 10000, FRAMES = 4000;
    const GPU_STEPS = ["wait", "draw", "flush"].map((k) => STEPS.find((s) => s.key == k)).filter(Boolean);
    const num = (v) => v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e4 ? (v / 1e3).toFixed(0) + "k" : v >= 1e3 ? (v / 1e3).toFixed(1) + "k" : String(Math.round(v));
    const bytes = (v) => v >= 1048576 ? (v / 1048576).toFixed(1) + " MB" : v >= 1024 ? (v / 1024).toFixed(0) + " kB" : Math.round(v) + " B";

    class GPUView {
        constructor(p) {
            this.p = p;
            this.info = null;
            this.ctxs = new Map();
            this.busy = false;
            this.on = false;
            this.cards = [];
            this.hover = null;
            this.onPick = null;
        }

        /* Every 250 ms while shown : the counts since the last call */
        poll(agent) {
            if (this.busy) return;
            this.busy = true;
            this.on = true;
            agent("gpu", true).then((g) => {
                this.busy = false;
                this.info = g;
                const t = g.now;
                for (const c of g.contexts) {
                    let e = this.ctxs.get(c.id);
                    if (!e) this.ctxs.set(c.id, e = { id: c.id, samples: [], gpu: [], compiles: 0, links: 0 });
                    Object.assign(e, { label: c.label, webgl2: c.webgl2, timer: c.timer, w: c.w, h: c.h, seen: t });
                    e.samples.push({ t, acc: c.acc });
                    e.gpu.push(...c.gpu);
                    e.compiles += c.acc.compiles;
                    e.links += c.acc.links;
                    while (e.samples.length && e.samples[0].t < t - WINDOW) e.samples.shift();
                    while (e.gpu.length && e.gpu[0][0] < t - WINDOW) e.gpu.shift();
                }
                for (const [id, e] of this.ctxs) if (e.seen < t - 3000) this.ctxs.delete(id);
            }).catch(() => { this.busy = false; });
        }

        /* The hooks of the agent are removed when the view is left */
        leave(agent) {
            if (!this.on) return;
            this.on = false;
            agent("gpu", false).catch(() => {});
        }

        reset() {
            this.ctxs.clear();
            this.info = null;
            this.on = false;
        }

        draw(now, tNow, frames) {
            const p = this.p, ctx = p.ctx, w = p.w, h = p.h, g = this.info;
            const r = g && g.renderer;
            const facts = [
                ["RENDERER", r ? r.renderer : "-"],
                ["VERSION", r ? r.version.replace(/^WebGL\s*/, "WebGL ") : "-"],
                ["WEBGL CANVASES", String(this.ctxs.size)],
                ["COUNTING", g && g.enabled ? "ON (THIS VIEW)" : "OFF"]
            ];
            let fx = 14;
            for (const [k, v] of facts) {
                let s = v;
                while (s.length > 4 && textWidth(ctx, s, 11) > 300) s = s.slice(0, -2);
                text(ctx, k, fx, 40, 8, C.dim);
                text(ctx, s, fx, 52, 11, C.text);
                fx += Math.max(80, textWidth(ctx, s, 11) + 22);
            }
            const top = 64, rowH = Math.max(110, Math.round((h - top - 16) * 0.36));
            this.drawFrameSteps(ctx, 14, top, w - 28, rowH, tNow, frames);
            const y2 = top + rowH + 12;
            this.drawCards(ctx, 14, y2, w - 28, h - y2 - 12, tNow);
        }

        box(ctx, x, y, w, h, title, tag, accent) {
            ctx.fillStyle = "rgba(79,227,255,0.025)";
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = accent ? hexA(accent, 0.5) : C.dimLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
            ctx.fillStyle = accent || C.cyan;
            ctx.fillRect(x, y, 2, 12);
            text(ctx, title, x + 8, y + 10, 9, accent || C.cyan);
            if (tag) text(ctx, tag, x + w - 6, y + 10, 9, C.dim, "right");
        }

        /* The GPU steps of each frame, stacked, over 4 s : what the whole window costs the GPU */
        drawFrameSteps(ctx, x, y, w, h, tNow, frames) {
            this.box(ctx, x, y, w, h, "FRAMES // GPU STEPS", "WAIT  DRAW  FLUSH  4 S");
            const gx = x + 40, gy = y + 22, gw = w - 220, gh = h - 34;
            const t0 = tNow - FRAMES, X = (t) => gx + (t - t0) / FRAMES * gw;
            const list = [];
            for (let i = frames.length - 1; i >= 0; i--) {
                const f = frames[i];
                if (f.t < t0) break;
                if (f.t <= tNow && f.native) list.push(f);
            }
            const total = (f) => GPU_STEPS.reduce((a, s) => a + (f[s.key] || 0), 0);
            const peak = list.reduce((a, f) => Math.max(a, total(f)), 0);
            const max = [0.5, 1, 2, 4.17, 8.33, 16.67, 33.3].find((v) => v >= peak * 1.15) || 33.3;
            const Y = (ms) => gy + gh - clamp(ms / max, 0, 1) * gh;
            for (const f of [0.5, 1]) {
                ctx.fillStyle = C.faint;
                ctx.fillRect(gx, Math.round(Y(max * f)), gw, 1);
                text(ctx, (max * f).toFixed(1), gx - 4, Y(max * f) + 3, 8, C.dim, "right");
            }
            /* Columns of 2 px : the highest frame of each */
            const cols = new Map(), interval = 2 * FRAMES / gw;
            for (const f of list) {
                const c = Math.floor(f.t / interval) * interval;
                const prev = cols.get(c);
                if (!prev || total(f) > total(prev)) cols.set(c, f);
            }
            for (const [c, f] of cols) {
                let base = gy + gh;
                for (const s of GPU_STEPS) {
                    const hh = clamp((f[s.key] || 0) / max, 0, 1) * gh;
                    if (hh < 0.4) continue;
                    ctx.fillStyle = s.color;
                    ctx.fillRect(X(c), base - hh, 2, hh);
                    base -= hh;
                }
            }
            if (!list.length) text(ctx, frames.length ? "SAMPLED FRAMES : NEEDS document.getFrameRecords()" : "NO FRAME YET", gx + gw / 2, gy + gh / 2, 10, C.dim, "center");
            /* The averages over the last second */
            const last = list.filter((f) => f.t > tNow - 1000);
            let ly = gy + 6;
            for (const s of GPU_STEPS) {
                const avg = last.length ? last.reduce((a, f) => a + (f[s.key] || 0), 0) / last.length : 0;
                const mx = last.reduce((a, f) => Math.max(a, f[s.key] || 0), 0);
                ctx.fillStyle = s.color;
                ctx.fillRect(x + w - 166, ly - 4, 8, 8);
                text(ctx, s.label, x + w - 152, ly + 3, 9, C.text);
                text(ctx, avg.toFixed(2), x + w - 50, ly + 3, 10, s.color, "right");
                text(ctx, mx.toFixed(2), x + w - 8, ly + 3, 9, C.dim, "right");
                ly += 18;
            }
            text(ctx, "AVG MS", x + w - 50, ly + 6, 8, C.dim, "right");
            text(ctx, "MAX", x + w - 8, ly + 6, 8, C.dim, "right");
            if (GPU_STEPS[0] && GPU_STEPS[0].key == "wait") {
                text(ctx, "WAIT : GPU STILL ON FRAME N-2", x + w - 166, y + h - 8, 8, C.dim);
            }
        }

        /* A card per WebGL canvas */
        drawCards(ctx, x, y, w, h, tNow) {
            this.cards = [];
            const list = Array.from(this.ctxs.values());
            if (!list.length) {
                this.box(ctx, x, y, w, h, "WEBGL CANVASES", "");
                text(ctx, "NO WEBGL CANVAS HAS DRAWN SINCE THIS VIEW OPENED", x + w / 2, y + h / 2 - 6, 12, C.dim, "center");
                text(ctx, "the 2D canvases are drawn by Skia : their GPU time is the DRAW and FLUSH steps above", x + w / 2, y + h / 2 + 12, 10, C.dim, "center");
                return;
            }
            const n = Math.min(list.length, 3), cw = (w - (n - 1) * 10) / n;
            list.slice(0, 3).forEach((e, i) => this.drawCard(ctx, x + i * (cw + 10), y, cw, h, e, tNow));
            if (list.length > 3) text(ctx, "+" + (list.length - 3) + " more", x + w - 6, y - 3, 9, C.dim, "right");
        }

        drawCard(ctx, x, y, w, h, e, tNow) {
            const hov = this.hover && this.hover.id == e.id;
            this.box(ctx, x, y, w, h, e.label.toUpperCase(), (e.webgl2 ? "WEBGL 2" : "WEBGL 1") + "  " + e.w + "×" + e.h, hov ? C.hi : null);
            this.cards.push({ x, y, w, h, id: e.id });
            /* Rates over the last second */
            const recent = e.samples.filter((s) => s.t > tNow - 1000);
            const span = recent.length > 1 ? (recent[recent.length - 1].t - recent[0].t) / 1000 : 0;
            const sum = (k) => recent.slice(1).reduce((a, s) => a + s.acc[k], 0);
            const rate = (k) => span > 0 ? sum(k) / span : 0;
            /* The GPU time per callback that drew (timer queries) */
            const g1 = e.gpu.filter((q) => q[0] > tNow - 1000);
            const avg = g1.length ? g1.reduce((a, q) => a + q[1], 0) / g1.length : 0;
            const mx = g1.reduce((a, q) => Math.max(a, q[1]), 0);
            if (e.timer) {
                text(ctx, avg.toFixed(3), x + 12, y + 42, 22, avg > 8 ? C.red : avg > 4 ? C.amber : C.green);
                text(ctx, "MS ON THE GPU PER FRAME   MAX " + mx.toFixed(3), x + 12, y + 56, 8, C.dim);
            } else {
                text(ctx, "NO TIMER", x + 12, y + 40, 16, C.dim);
                text(ctx, e.webgl2 ? "EXT_disjoint_timer_query_webgl2 unavailable" : "timer queries need WebGL 2", x + 12, y + 56, 8, C.dim);
            }
            /* Its GPU time over 10 s */
            const sx = x + 12, sy = y + 64, sw = w - 24, sh = Math.max(24, Math.min(70, h - 180));
            ctx.fillStyle = "rgba(79,227,255,0.04)";
            ctx.fillRect(sx, sy, sw, sh);
            if (e.timer && e.gpu.length) {
                const gmax = Math.max(0.5, ...e.gpu.map((q) => q[1])) * 1.15, t0 = tNow - WINDOW;
                ctx.fillStyle = hexA(C.green, 0.75);
                const colw = 2, cols = new Map(), interval = colw * WINDOW / sw;
                for (const [t, ms] of e.gpu) {
                    if (t < t0 || t > tNow) continue;
                    const c = Math.floor(t / interval) * interval;
                    cols.set(c, Math.max(cols.get(c) || 0, ms));
                }
                for (const [c, ms] of cols) {
                    const hh = clamp(ms / gmax, 0, 1) * sh;
                    ctx.fillRect(sx + (c - t0) / WINDOW * sw, sy + sh - hh, colw, hh);
                }
                text(ctx, gmax.toFixed(2) + " ms", sx + sw - 3, sy + 9, 8, C.dim, "right");
            }
            text(ctx, "10 S", sx + 3, sy + 9, 8, C.dim);
            /* The counts */
            const rows = [
                ["DRAW CALLS", num(rate("draws")) + "/s"],
                ["VERTICES", num(rate("verts")) + "/s"],
                ["CLEARS", num(rate("clears")) + "/s"],
                ["PROGRAM SWITCHES", num(rate("programs")) + "/s"],
                ["TEXTURE UPLOADS", num(rate("tex")) + "/s  " + bytes(rate("texBytes")) + "/s"],
                ["BUFFER UPLOADS", bytes(rate("bufBytes")) + "/s"],
                ["GL CALLS COUNTED", num(rate("calls")) + "/s"],
                ["COMPILED / LINKED", e.compiles + " / " + e.links + " since shown"]
            ];
            let ry = sy + sh + 16;
            for (const [k, v] of rows) {
                if (ry > y + h - 6) break;
                text(ctx, k, x + 12, ry, 9, C.dim);
                text(ctx, v, x + w - 12, ry, 10, C.text, "right");
                ry += 15;
            }
        }

        mouse(type, x, y) {
            const card = this.cards.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
            if (type == "move") this.hover = card || null;
            else if (type == "leave") this.hover = null;
            else if (type == "down" && card && card.id && this.onPick) this.onPick(card.id);
            return true;
        }
    }

    window.GPUView = GPUView;
})();
