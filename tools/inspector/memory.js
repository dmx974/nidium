/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The memory, in the panel of the hologram : the JS heap over 30 s with
    the slices of the GC (the records of the frames, and the polls of this
    view when no frame runs), then what the canvases own on the GPU
    (document.getMemoryStats() : the surfaces of the cache, which canvas
    owns one and why, the records and their cached images, the framebuffers
    of WebGL), and the textures of each WebGL canvas, grouped by size and
    format (counted by the agent since it was installed).
*/
(function() {
    const { C, clamp, text, textWidth, hexA } = HUD;

    const WINDOW = 30000;
    const bytes = (v) => v >= 1073741824 ? (v / 1073741824).toFixed(2) + " GB" : v >= 1048576 ? (v / 1048576).toFixed(1) + " MB" : v >= 1024 ? (v / 1024).toFixed(0) + " kB" : Math.round(v) + " B";
    /* The kinds of memory of a canvas : color and label */
    const KINDS = {
        window: { label: "WINDOW", color: C.hi },
        surface: { label: "SURFACES", color: C.cyan },
        msaa: { label: "MULTISAMPLED", color: C.violet },
        record: { label: "RECORDS", color: C.green },
        cached: { label: "CACHED PICTURES", color: C.amber },
        webgl: { label: "WEBGL FRAMEBUFFERS", color: C.pink },
        free: { label: "FREE IN THE CACHE", color: "rgba(150,210,225,0.35)" }
    };

    class MemoryView {
        constructor(p) {
            this.p = p;
            this.info = null;
            this.samples = [];
            this.busy = false;
            this.rows = [];
            this.hover = null;
            this.pinned = null;
            this.onHover = null;
            this.scroll = 0;
        }

        /* Every 500 ms while shown */
        poll(agent) {
            if (this.busy) return;
            this.busy = true;
            agent("memstats").then((m) => {
                this.busy = false;
                this.info = m;
                this.samples.push({ t: m.now, heap: m.heap, gc: m.gcNumber });
                while (this.samples.length && this.samples[0].t < m.now - WINDOW) this.samples.shift();
            }).catch(() => { this.busy = false; });
        }

        reset() {
            this.info = null;
            this.samples = [];
            this.pinned = this.hover = null;
            this.scroll = 0;
        }

        /* What each canvas owns, by kind */
        split(c) {
            const out = [];
            if (c.type == "webgl") out.push(["webgl", c.surface]);
            else if (c.reason == "window") out.push(["window", c.surface]);
            else if (c.surface) out.push([c.samples > 1 ? "msaa" : "surface", c.surface]);
            if (c.record) out.push(["record", c.record]);
            if (c.cached) out.push(["cached", c.cached]);
            return out;
        }

        draw(now, tNow, frames) {
            const p = this.p, ctx = p.ctx, w = p.w, h = p.h, m = this.info;
            this.rows = [];
            const canvases = m ? m.canvases : [];
            if (this.pinned) this.pinned = canvases.find(c => c.idx === this.pinned.idx) || null;
            const totals = {};
            for (const k in KINDS) totals[k] = 0;
            for (const c of canvases) for (const [k, b] of this.split(c)) totals[k] += b;
            /* The surfaces of the cache that no canvas uses (destroyed less than 2 s ago) */
            const live2d = canvases.reduce((a, c) => a + (c.type == "2d" && c.reason != "window" ? c.surface : 0), 0);
            totals.free = m ? Math.max(0, m.surfaceBytes - live2d) : 0;
            const tex = m ? m.textures.reduce((a, t) => a + t.bytes, 0) : 0;
            const recording = canvases.filter((c) => c.recording).length;
            const gpuTotal = Object.values(totals).reduce((a, b) => a + b, 0) - totals.record + tex;
            const facts = [
                ["JS HEAP", m ? bytes(m.heap) : "-"],
                ["COLLECTIONS", m ? String(m.gcNumber) : "-"],
                ["SURFACES", m ? m.surfaces + "  (" + m.surfacesUsed + " USED)" : "-"],
                ["RECORDING", recording + " / " + canvases.filter((c) => c.type == "2d").length + " 2D"],
                ["WEBGL TEXTURES", bytes(tex)],
                ["GPU, ESTIMATED", bytes(gpuTotal)]
            ];
            let fx = 14;
            for (const [k, v] of facts) {
                text(ctx, k, fx, 40, 8, C.dim);
                text(ctx, v, fx, 52, 11, C.text);
                fx += Math.max(84, textWidth(ctx, v, 11) + 22);
            }
            if (m && !m.native) text(ctx, "NO document.getMemoryStats() : THE HEAP ONLY", w - 14, 52, 9, C.amber, "right");
            const top = 64, heapH = Math.max(100, Math.round((h - top - 16) * 0.3));
            this.drawHeap(ctx, 14, top, w - 28, heapH, tNow, frames);
            const y2 = top + heapH + 10, h2 = h - y2 - 12;
            const lw = Math.round((w - 38) * 0.6);
            this.drawCanvases(ctx, 14, y2, lw, h2, canvases, totals);
            const detailH = this.pinned ? 96 : 0;
            if (this.pinned) {
                const c = this.pinned, x = 24 + lw, width = w - 38 - lw;
                this.box(ctx, x, y2, width, 86, "PINNED SURFACE", "CLICK ROW AGAIN TO RELEASE");
                HUD.label(ctx, c.label, x + 12, y2 + 32, 13, C.hi, true, "left", width - 24);
                text(ctx, c.width + " × " + c.height + "   " + (c.reason || c.type), x + 12, y2 + 52, 11, C.cyan);
                HUD.label(ctx, this.split(c).map(([k, b]) => KINDS[k].label + "  " + bytes(b)).join("    ") || "No allocation",
                    x + 12, y2 + 70, 11, C.text, false, "left", width - 24);
            }
            this.drawTextures(ctx, 24 + lw, y2 + detailH, w - 38 - lw, h2 - detailH, m ? m.textures : []);
            this.drawTip(ctx, w, h);
        }

        box(ctx, x, y, w, h, title, tag) {
            ctx.fillStyle = "rgba(79,227,255,0.025)";
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = C.dimLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
            ctx.fillStyle = C.cyan;
            ctx.fillRect(x, y, 2, 12);
            text(ctx, title, x + 8, y + 10, 9, C.cyan);
            if (tag) text(ctx, tag, x + w - 6, y + 10, 9, C.dim, "right");
        }

        /* The heap over 30 s : the records of the frames, and the polls when nothing runs ; the GC slices below */
        drawHeap(ctx, x, y, w, h, tNow, frames) {
            this.box(ctx, x, y, w, h, "JS HEAP // GC", "30 S   RED : GC SLICES (MS)");
            const gx = x + 54, gy = y + 20, gw = w - 64, gh = h - 50, sy = gy + gh + 4, sh = 18;
            const t0 = tNow - WINDOW, X = (t) => gx + (t - t0) / WINDOW * gw;
            const pts = [], slices = [];
            for (let i = frames.length - 1; i >= 0; i--) {
                const f = frames[i];
                if (f.t < t0) break;
                if (!f.native || f.t > tNow) continue;
                if (f.heap) pts.push([f.t, f.heap]);
                if (f.gcMs > 0) slices.push([f.t, f.gcMs]);
            }
            for (const s of this.samples) if (s.t >= t0 && s.t <= tNow && s.heap) pts.push([s.t, s.heap]);
            pts.sort((a, b) => a[0] - b[0]);
            if (!pts.length) {
                text(ctx, "NO SAMPLE YET", gx + gw / 2, gy + gh / 2, 10, C.dim, "center");
                return;
            }
            let lo = Infinity, hi = 0;
            for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
            const MB = 1048576, span = Math.max(hi - lo, MB);
            lo = Math.max(0, lo - span * 0.15);
            hi = hi + span * 0.15;
            const Y = (v) => gy + gh - (v - lo) / (hi - lo) * gh;
            for (const f of [0, 0.5, 1]) {
                const v = lo + (hi - lo) * f;
                ctx.fillStyle = C.faint;
                ctx.fillRect(gx, Math.round(Y(v)), gw, 1);
                text(ctx, (v / MB).toFixed(1) + " MB", gx - 4, Y(v) + 3, 8, C.dim, "right");
            }
            /* Columns of 2 px : the lowest and the highest of each, as a band, the last as the line */
            // Bucket in target time. Rounding viewport coordinates would
            // regroup the entire trace whenever the viewport moved.
            const cols = new Map(), interval = 2 * WINDOW / gw;
            for (const [t, v] of pts) {
                const c = Math.floor(t / interval) * interval;
                const e = cols.get(c);
                if (!e) cols.set(c, [v, v, v]);
                else { e[0] = Math.min(e[0], v); e[1] = Math.max(e[1], v); e[2] = v; }
            }
            const keys = Array.from(cols.keys());
            ctx.fillStyle = hexA(C.cyan, 0.12);
            for (const c of keys) {
                const [, b] = cols.get(c);
                ctx.fillRect(X(c), Y(b), 2, gy + gh - Y(b));
            }
            ctx.strokeStyle = C.cyan;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            keys.forEach((c, i) => {
                const v = cols.get(c)[2];
                if (i == 0) ctx.moveTo(X(c) + 1, Y(v)); else ctx.lineTo(X(c) + 1, Y(v));
            });
            ctx.stroke();
            /* Where the heap dropped : a collection that freed something */
            ctx.fillStyle = hexA(C.red, 0.5);
            for (let i = 1; i < pts.length; i++) {
                if (pts[i][1] < pts[i - 1][1] - 64 * 1024) ctx.fillRect(X(pts[i][0]), gy, 1, gh);
            }
            /* The slices, below : one tick per frame that ran some, its height the time */
            ctx.fillStyle = "rgba(255,77,94,0.06)";
            ctx.fillRect(gx, sy, gw, sh);
            const smax = Math.max(2, ...slices.map((s) => s[1]));
            ctx.fillStyle = C.red;
            let total = 0, recent = 0;
            for (const [t, ms] of slices) {
                const hh = Math.max(1, clamp(ms / smax, 0, 1) * sh);
                ctx.fillRect(X(t), sy + sh - hh, 2, hh);
                total += ms;
                if (t > tNow - 1000) recent += ms;
            }
            text(ctx, "GC", gx - 4, sy + 12, 8, C.red, "right");
            text(ctx, smax.toFixed(1) + " ms", gx + gw - 3, sy + 8, 8, C.dim, "right");
            const last = pts[pts.length - 1][1];
            text(ctx, (last / MB).toFixed(2) + " MB", x + w - 10, y + 32, 13, C.text, "right");
            text(ctx, slices.length + " SLICES  " + total.toFixed(1) + " MS IN 30 S   " + recent.toFixed(1) + " MS IN THE LAST SECOND", gx, y + h - 5, 8, C.dim);
        }

        /* The canvases that own memory, the biggest first ; a stacked bar of the kinds above */
        drawCanvases(ctx, x, y, w, h, canvases, totals) {
            const all = Object.values(totals).reduce((a, b) => a + b, 0);
            this.box(ctx, x, y, w, h, "CANVASES // SURFACES AND RECORDS", canvases.length + " WITH A CONTEXT   " + bytes(all));
            /* The kinds, stacked */
            const bx = x + 10, by = y + 20, bw = w - 20;
            let cx = bx;
            for (const k in KINDS) {
                if (!totals[k]) continue;
                const ww = all ? totals[k] / all * bw : 0;
                ctx.fillStyle = KINDS[k].color;
                ctx.fillRect(cx, by, Math.max(1, ww - 1), 8);
                cx += ww;
            }
            let lx = bx, ly = by + 20;
            for (const k in KINDS) {
                if (!totals[k]) continue;
                const s = KINDS[k].label + " " + bytes(totals[k]);
                const tw = textWidth(ctx, s, 8) + 16;
                if (lx + tw > bx + bw) { lx = bx; ly += 12; }
                ctx.fillStyle = KINDS[k].color;
                ctx.fillRect(lx, ly - 6, 6, 6);
                text(ctx, s, lx + 9, ly, 8, C.dim);
                lx += tw + 6;
            }
            /* The rows */
            const list = canvases.map((c) => ({ c, parts: this.split(c), sum: this.split(c).reduce((a, q) => a + q[1], 0) }))
                .sort((a, b) => b.sum - a.sum);
            const max = list.length ? Math.max(1, list[0].sum) : 1;
            const ry0 = ly + 16, rowH = 15, n = Math.max(0, Math.floor((y + h - 6 - ry0) / rowH));
            this.scroll = clamp(this.scroll, 0, Math.max(0, list.length - n));
            const nameW = Math.round(w * 0.3), sizeX = x + 10 + nameW + 8, barX = sizeX + 76, barW = Math.max(40, Math.round(w * 0.22)), whyX = barX + barW + 64;
            text(ctx, "CANVAS", x + 10, ry0 - 4, 8, C.dim);
            text(ctx, "PIXELS", sizeX, ry0 - 4, 8, C.dim);
            text(ctx, "BYTES", barX, ry0 - 4, 8, C.dim);
            text(ctx, "WHY A SURFACE", whyX, ry0 - 4, 8, C.dim);
            for (let i = 0; i < n && i + this.scroll < list.length; i++) {
                const { c, parts, sum } = list[i + this.scroll], ry = ry0 + i * rowH;
                const row = { x, y: ry, w, h: rowH, id: c.id, c };
                this.rows.push(row);
                const hov = this.hover && this.hover.row && this.hover.row.c.idx == c.idx;
                const pinned = this.pinned && this.pinned.idx === c.idx;
                if (hov || pinned) {
                    ctx.fillStyle = pinned ? C.selected : C.hover;
                    ctx.fillRect(x + 2, ry, w - 4, rowH);
                }
                let name = c.label;
                while (name.length > 4 && textWidth(ctx, name, 9) > nameW) name = name.slice(0, -2);
                text(ctx, name, x + 10, ry + 11, 9, c.id ? C.text : C.dim);
                text(ctx, c.width + "×" + c.height + (c.samples > 1 ? " ×" + c.samples : ""), sizeX, ry + 11, 9, C.dim);
                let px = barX;
                for (const [k, b] of parts) {
                    const ww = b / max * barW;
                    ctx.fillStyle = KINDS[k].color;
                    ctx.fillRect(px, ry + 4, Math.max(1, ww), 7);
                    px += ww;
                }
                text(ctx, bytes(sum), barX + barW + 56, ry + 11, 9, C.text, "right");
                const why = c.type == "webgl" ? "WebGL" : c.recording ? (c.cached ? "records, image cached" : "records") : c.reason;
                text(ctx, why, whyX, ry + 11, 9, c.recording ? C.green : c.reason == "own surface" || c.reason == "window" || c.type == "webgl" ? C.dim : C.amber);
            }
            if (list.length > n && n > 0) text(ctx, (this.scroll + 1) + "-" + Math.min(list.length, this.scroll + n) + " OF " + list.length + "  (WHEEL)", x + w - 8, y + h - 4, 8, C.dim, "right");
            if (!list.length) text(ctx, this.info ? "NO CANVAS WITH A CONTEXT" : "WAITING FOR THE AGENT", x + w / 2, y + h / 2, 10, C.dim, "center");
        }

        /* The textures of each WebGL canvas, by size and format */
        drawTextures(ctx, x, y, w, h, list) {
            const total = list.reduce((a, t) => a + t.bytes, 0), count = list.reduce((a, t) => a + t.count, 0);
            this.box(ctx, x, y, w, h, "WEBGL // TEXTURES", count + "  " + bytes(total));
            if (!list.length) {
                text(ctx, "NO WEBGL CONTEXT", x + w / 2, y + h / 2 - 6, 10, C.dim, "center");
                text(ctx, "counted from the calls made since the link", x + w / 2, y + h / 2 + 10, 9, C.dim, "center");
                return;
            }
            let ry = y + 30;
            const max = Math.max(1, ...list.map((t) => t.groups.length ? t.groups[0].bytes : 0));
            for (const t of list) {
                if (ry > y + h - 20) break;
                const row = { x, y: ry - 12, w, h: 16, id: t.id, t };
                this.rows.push(row);
                let name = t.label.toUpperCase();
                while (name.length > 4 && textWidth(ctx, name, 9) > w - 130) name = name.slice(0, -2);
                text(ctx, name, x + 10, ry, 9, C.pink);
                text(ctx, t.count + "  " + bytes(t.bytes), x + w - 10, ry, 9, C.text, "right");
                ry += 15;
                if (!t.groups.length) {
                    text(ctx, "none seen since the link", x + 18, ry, 9, C.dim);
                    ry += 15;
                }
                for (const g of t.groups) {
                    if (ry > y + h - 8) break;
                    const s = (g.kind == "rb" ? "RB " : g.target == "2D" ? "" : g.target + " ") + g.w + "×" + g.h + (g.d > 1 ? "×" + g.d : "") + " " + g.fmt +
                              (g.samples ? " " + g.samples + "X" : "") + (g.mips ? " MIPS" : "");
                    text(ctx, (g.count > 1 ? g.count + "× " : "") + s, x + 18, ry, 9, C.text);
                    const bw = Math.max(1, g.bytes / max * (w * 0.25));
                    ctx.fillStyle = hexA(C.pink, 0.7);
                    ctx.fillRect(x + w - 70 - bw, ry - 7, bw, 7);
                    text(ctx, bytes(g.bytes), x + w - 10, ry, 9, C.dim, "right");
                    ry += 14;
                }
                ry += 6;
            }
            text(ctx, "SINCE THE LINK : OLDER TEXTURES ARE SEEN WHEN BOUND", x + 10, y + h - 5, 8, C.dim);
        }

        drawTip(ctx, w, h) {
            const r = this.hover && this.hover.row;
            if (!r || !r.c || this.pinned?.idx === r.c.idx) return;
            const c = r.c, lines = [[c.label, ""], ["PIXELS", c.width + "×" + c.height + (c.samples > 1 ? "  " + c.samples + " SAMPLES" : "")]];
            if (c.surface) lines.push([c.type == "webgl" ? "FRAMEBUFFER" : "SURFACE", bytes(c.surface)]);
            if (c.recording) lines.push(["RECORD", c.record ? bytes(c.record) : "not composed yet"]);
            if (c.cached) lines.push(["CACHED IMAGE", bytes(c.cached)]);
            if (c.reason && !c.recording) lines.push(["WHY", c.reason]);
            lines.push(["", "CLICK TO PIN"]);
            const bw = Math.max(...lines.map(([k, v]) => textWidth(ctx, k, 9) + textWidth(ctx, v, 9))) + 30, bh = lines.length * 14 + 8;
            const bx = Math.min(this.hover.x + 12, w - bw - 6), by = Math.min(this.hover.y + 14, h - bh - 6);
            ctx.fillStyle = C.card;
            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeStyle = C.line;
            ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
            lines.forEach(([k, v], i) => {
                text(ctx, k, bx + 8, by + 15 + i * 14, 9, i == 0 ? C.hi : C.dim);
                text(ctx, v, bx + bw - 8, by + 15 + i * 14, 9, C.text, "right");
            });
        }

        mouse(type, x, y, e) {
            const row = this.rows.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
            if (type == "move") {
                const id = row && row.id ? row.id : 0;
                if ((this.hover && this.hover.row && this.hover.row.id) != id && this.onHover) this.onHover(id);
                this.hover = row ? { row, x, y } : null;
            } else if (type == "leave") {
                if (this.hover && this.onHover) this.onHover(0);
                this.hover = null;
            } else if (type == "down" && row) {
                this.pinned = this.pinned?.idx === row.c.idx ? null : row.c;
            } else if (type == "wheel" && e) {
                this.scroll += (e.deltaY || 0) > 0 ? 3 : -3;
            }
            return true;
        }
    }

    window.MemoryView = MemoryView;
})();
