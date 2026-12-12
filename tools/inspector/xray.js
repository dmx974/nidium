/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The x-ray of a frame : what ran between the frame before it and its end.
    The steps of nidium on top (the record of the frame), the JS below it as
    an icicle (each callback under the one that called it : timers,
    requestAnimationFrame, events emitted, paint() of the elements), then the
    names that cost the most. Drawn in the panel of the hologram while open.

    Wheel : zoom on the time under the mouse, drag : move. Left / right : the
    frame before / after. Esc or BACK : the hologram again.
*/
(function() {
    const { C, STEPS, clamp, text, textWidth, hexA, inRect } = HUD;

    const KINDS = {
        raf: { label: "rAF", color: C.cyan },
        timeout: { label: "TIMEOUT", color: C.amber },
        interval: { label: "INTERVAL", color: "#ff8a3b" },
        event: { label: "EVENT", color: C.green },
        paint: { label: "PAINT()", color: C.violet }
    };
    /* The wait for the GPU (OpenGL builds) is before t, the other steps follow it from t */
    const NATIVE = STEPS.filter((s) => s.key != "paint" && s.key != "wait");
    const WAIT = STEPS.find((s) => s.key == "wait");
    const work = (f) => NATIVE.reduce((s, st) => s + (f[st.key] || 0), 0);

    class XRay {
        constructor(p) {
            this.p = p;
            this.frame = null;
            this.spans = null;
            this.view = null;
            this.hover = null;
            this.buttons = [];
            this.onClose = null;
            this.onPick = null;
            this.onFrame = null;
        }

        get open() { return !!this.frame; }

        /* Shows |f| (a record of the stream), |prev| the one before it : asks the agent what ran */
        show(f, prev, fetch) {
            const end = f.t + Math.max(work(f), f.js || 0, 0.05);
            const start = prev ? Math.min(prev.t + work(prev), f.t) : f.t - 16.7;
            this.frame = f;
            this.prev = prev;
            this.range = [start, end + 0.2];
            this.view = this.range.slice();
            this.spans = null;
            this.top = null;
            this.changes = undefined;
            this.firstChange = 0;
            this.changeHover = null;
            this.error = null;
            this.hover = null;
            const asked = f;
            fetch(this.range[0] - 0.5, this.range[1]).then((list) => {
                if (this.frame !== asked) return;
                this.spans = list || [];
                this.top = this.aggregate(this.spans);
            }).catch((e) => { if (this.frame === asked) this.error = String(e.message || e); });
        }

        close() {
            this.frame = null;
            this.spans = null;
            if (this.onClose) this.onClose();
        }

        /* The names that cost the most : the time of their own (what they called is not counted twice) */
        aggregate(list) {
            const by = new Map();
            for (const s of list) {
                const key = s[0] + "|" + s[1] + "|" + s[2];
                let e = by.get(key);
                if (!e) by.set(key, e = { kind: s[0], name: s[1], where: s[2], total: 0, self: 0, count: 0, id: s[6] });
                e.total += s[4];
                e.count++;
            }
            /* The self time : minus the spans one level deeper inside it */
            const self = list.map((s) => s[4]);
            for (let i = 0; i < list.length; i++) {
                const c = list[i];
                if (!c[5]) continue;
                for (let j = 0; j < list.length; j++) {
                    const p = list[j];
                    if (p[5] == c[5] - 1 && p[3] <= c[3] && p[3] + p[4] >= c[3] + c[4]) { self[j] -= c[4]; break; }
                }
            }
            list.forEach((s, i) => { by.get(s[0] + "|" + s[1] + "|" + s[2]).self += Math.max(0, self[i]); });
            return Array.from(by.values()).sort((a, b) => b.self - a.self);
        }

        draw(now) {
            const p = this.p, ctx = p.ctx, w = p.w, h = p.h, f = this.frame;
            HUD.frame(p, C.amber, now);
            this.buttons = [];
            this.rows = [];
            const gx = 86, gw = w - gx - 18;
            const [v0, v1] = this.view, X = (t) => gx + (t - v0) / (v1 - v0) * gw;
            this.geom = { gx, gw };

            /* The header */
            const total = this.spans ? this.spans.filter((s) => !s[5]).reduce((a, s) => a + s[4], 0) : 0;
            text(ctx, "FRAME " + (f.frame !== undefined ? "#" + f.frame : ""), 14, 46, 15, C.amber);
            const facts = [
                ["APART", (f.dt || 0).toFixed(2) + " ms"],
                ["NATIVE", work(f).toFixed(3) + " ms"],
                ["GPU WAIT", (f.wait || 0).toFixed(3) + " ms"],
                ["JS", total.toFixed(3) + " ms"],
                ["CALLBACKS", this.spans ? String(this.spans.length) : "..."],
                ["DRAWN", f.drawn === undefined ? "n/a" : f.drawn ? (f.partial ? "PARTIAL" : "YES") : "SKIPPED"]
            ];
            let fx = 150;
            for (const [k, v] of facts) {
                text(ctx, k, fx, 40, 8, C.dim);
                text(ctx, v, fx, 52, 11, k == "DRAWN" && v == "SKIPPED" ? C.dim : C.text);
                fx += Math.max(70, textWidth(ctx, v, 11) + 22);
            }
            let bx = w - 14;
            for (const [label, fn, col] of [["BACK", () => this.close(), C.cyan], ["▶", () => this.step(1)], ["◀", () => this.step(-1)], ["FIT", () => { this.view = this.range.slice(); }]]) {
                const bw = textWidth(ctx, label, 11) + 18;
                bx -= bw + 6;
                this.buttons.push(Object.assign(HUD.button(ctx, bx, 36, label, false, col), { fn }));
            }

            /* The ruler : a tick every 1, 2 or 5 x 10^n ms */
            const ry = 76, span = v1 - v0;
            const raw = span / Math.max(2, gw / 90), pow = Math.pow(10, Math.floor(Math.log10(raw)));
            const step = [1, 2, 5, 10].map((k) => k * pow).find((v) => v >= raw);
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(gx, ry, gw, 1);
            const o = f.t;
            for (let t = Math.ceil((v0 - o) / step) * step; o + t <= v1; t += step) {
                const x = X(o + t);
                ctx.fillStyle = C.faint;
                ctx.fillRect(Math.round(x), ry, 1, h - ry - 10);
                ctx.fillStyle = C.line;
                ctx.fillRect(Math.round(x), ry - 4, 1, 4);
                text(ctx, (Math.abs(t) < step / 2 ? "FRAME" : (t > 0 ? "+" : "") + t.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0) + " ms"), x + 3, ry - 6, 9, Math.abs(t) < step / 2 ? C.amber : C.dim);
            }

            ctx.save();
            ctx.beginPath();
            ctx.rect(gx, ry, gw, h - ry - 4);
            ctx.clip();

            /* The frame : its steps, one after the other from its start */
            const ny = ry + 10, nh = 18;
            ctx.fillStyle = hexA(C.amber, 0.06);
            ctx.fillRect(X(f.t), ry + 1, Math.max(1, X(f.t + work(f)) - X(f.t)), h - ry - 12);
            let t = f.t;
            const stepBoxes = [];
            if (WAIT && f.wait > 0) {
                const x0 = X(f.t - f.wait), x1 = X(f.t);
                ctx.fillStyle = hexA(WAIT.color, 0.45);
                ctx.fillRect(x0, ny, Math.max(1, x1 - x0 - 1), nh);
                if (x1 - x0 > textWidth(ctx, WAIT.label, 9) + 8) text(ctx, WAIT.label, x0 + 4, ny + nh / 2 + 3, 9, "#021015");
                stepBoxes.push({ x: x0, y: ny, w: Math.max(2, x1 - x0), h: nh, label: WAIT.label, d: f.wait, color: WAIT.color });
            }
            for (const st of NATIVE) {
                const d = f[st.key] || 0;
                if (d <= 0) continue;
                const x0 = X(t), x1 = X(t + d);
                ctx.fillStyle = hexA(st.color, 0.75);
                ctx.fillRect(x0, ny, Math.max(1, x1 - x0 - 1), nh);
                if (x1 - x0 > textWidth(ctx, st.label, 9) + 8) text(ctx, st.label, x0 + 4, ny + nh / 2 + 3, 9, "#021015");
                stepBoxes.push({ x: x0, y: ny, w: Math.max(2, x1 - x0), h: nh, label: st.label, d, color: st.color });
                t += d;
            }
            if (this.prev) {
                const pe = this.prev.t + work(this.prev);
                ctx.fillStyle = hexA(C.cyan, 0.5);
                ctx.fillRect(Math.round(X(pe)), ry + 1, 1, h - ry - 12);
            }

            /* The JS : one row per depth */
            const jy = ny + nh + 22, rh = 18;
            const boxes = [];
            if (this.spans) {
                for (const s of this.spans) {
                    const k = KINDS[s[0]] || KINDS.raf;
                    const x0 = X(s[3]), x1 = X(s[3] + s[4]), y = jy + s[5] * (rh + 2);
                    if (x1 < gx || x0 > gx + gw || y > h - 30) continue;
                    const bw = Math.max(1, x1 - x0 - 1);
                    const hov = this.hover && this.hover.s === s;
                    ctx.fillStyle = hexA(k.color, hov ? 0.9 : 0.55);
                    ctx.fillRect(x0, y, bw, rh);
                    ctx.fillStyle = k.color;
                    ctx.fillRect(x0, y, bw, 1);
                    if (bw > 30) {
                        let label = s[1] + "  " + s[4].toFixed(3);
                        const cx0 = Math.max(x0, gx) + 4, room = Math.min(x1, gx + gw) - cx0 - 4;
                        while (label.length > 3 && textWidth(ctx, label, 9) > room) label = label.slice(0, -2);
                        if (room > 16) text(ctx, label, cx0, y + rh / 2 + 3, 9, "#021015");
                    }
                    boxes.push({ x: x0, y, w: Math.max(2, bw), h: rh, s });
                }
            }
            ctx.restore();
            this.boxes = boxes;
            this.stepBoxes = stepBoxes;

            text(ctx, "NIDIUM", 14, ny + nh / 2 + 3, 9, C.dim);
            text(ctx, "JS", 14, jy + rh / 2 + 3, 9, C.dim);
            if (this.error) text(ctx, "NO SPANS : " + this.error, gx + gw / 2, jy + 30, 11, C.red, "center");
            else if (!this.spans) text(ctx, "READING THE SPANS...", gx + gw / 2, jy + 30, 11, C.dim, "center");
            else if (!this.spans.length) text(ctx, "NO JS RAN IN THIS FRAME", gx + gw / 2, jy + 30, 11, C.dim, "center");

            /* The legend */
            let lx = 14;
            const ly = jy + 3 * (rh + 2) + 8;
            for (const k of Object.values(KINDS)) {
                ctx.fillStyle = k.color;
                ctx.fillRect(lx, ly + 10, 8, 8);
                text(ctx, k.label, lx + 12, ly + 17, 9, C.dim);
                lx += textWidth(ctx, k.label, 9) + 26;
            }

            const split = Math.max(ly + 64, Math.floor(h * 0.54));
            if (this.top && this.top.length) this.drawTop(ctx, 14, ly + 34, w - 28, split - ly - 44);
            this.drawChanges(ctx, w, split, h - split);

            /* The cursor */
            if (this.hover) this.tooltip(ctx, this.hover);
        }

        drawChanges(ctx, w, y, h) {
            const { label, rect, icon } = HUD, f = this.frame, changes = this.changes;
            this.split = y;
            rect(ctx, 1, y, w - 2, h - 1, C.card);
            HUD.iconLabel(ctx, "layers", "Compositor", 16, y + 22, { size: 17, gap: 11,
                font: 15, color: C.hi, ink: C.cyan, strong: true });
            label(ctx, (f.changed || 0) + " changed   /   " + (f.composed || 0) + " layers     ·     " +
                (f.pixels || 0).toLocaleString() + " px drawn", w - 16, y + 21, 12, C.dim, false, "right");
            const info = window.Inspector.info || {}, mw = Math.round(w * 0.34), mh = Math.max(10, h - 64);
            const width = f.windowWidth || info.width || 1, height = f.windowHeight || info.height || 1;
            const scale = Math.min((mw - 32) / width, mh / height);
            const x0 = (mw - width * scale) / 2, y0 = y + 46 + (mh - height * scale) / 2;
            HUD.card(ctx, x0, y0, width * scale, height * scale, 4, C.bg, C.guide);
            ctx.save();
            ctx.beginPath(); ctx.rect(x0, y0, width * scale, height * scale); ctx.clip();
            const d = f.damage || [];
            for (let i = 0; i + 3 < d.length; i += 4) {
                rect(ctx, x0 + d[i] * scale, y0 + d[i+1] * scale, d[i+2] * scale, d[i+3] * scale, hexA(C.pink, 0.3));
            }
            for (const l of changes || []) {
                ctx.strokeStyle = this.changeHover === l ? C.hi : hexA(C.cyan, 0.68);
                ctx.lineWidth = this.changeHover === l ? 3 : 1;
                ctx.strokeRect(x0 + l.x * scale, y0 + l.y * scale, l.w * scale, l.h * scale);
            }
            ctx.restore();
            if (!changes || !changes.length) {
                const message = changes === undefined ? "Reading the native trace…" : !changes ? "Trace unavailable for this frame" : "No composited layer changed.";
                label(ctx, message, mw + 12, y + 72, 13, C.dim);
                return;
            }
            const count = Math.max(0, Math.floor((h - 81) / 25));
            this.firstChange = clamp(this.firstChange, 0, Math.max(0, changes.length - count));
            const col = mw + (w - mw) * 0.36;
            label(ctx, "Canvas", mw + 10, y + 49, 12, C.dim, true);
            label(ctx, "Reason", col, y + 49, 12, C.dim, true);
            label(ctx, "Bounds", w - 18, y + 49, 12, C.dim, true, "right");
            for (let i = 0; i < count; i++) {
                const l = changes[i + this.firstChange];
                if (!l) break;
                const ry = y + 62 + i * 25;
                const what = l.kind & 8 ? "Box" : l.kind & 2 ? "Record" : l.kind & 4 ? "Surface" : l.kind & 16 ? "GL" : "Layer";
                const why = ["content", "position", "opacity", "clip", "transform", "bounds", "list rebuilt"]
                    .filter((_, bit) => l.mask & (1 << bit)).join(" + ");
                if (l === this.changeHover) rect(ctx, mw, ry, w - mw - 10, 24, C.hover, 5);
                label(ctx, l.tag || "Canvas " + l.idx, mw + 10, ry + 12, 12, l.id ? C.cyan : C.dim, true, "left", col - mw - 18);
                label(ctx, what + "  ·  " + why, col, ry + 12, 12, C.text, false, "left", w - col - 105);
                text(ctx, Math.round(l.w) + " × " + Math.round(l.h), w - 18, ry + 12, 11, C.dim, "right");
                this.rows.push({ x: mw, y: ry, w: w - mw, h: 25, e: l, native: true });
            }
            if (f.changed > changes.length) label(ctx, "First " + changes.length + " of " + f.changed, mw + 10, y + h - 10, 11, C.amber);
        }

        drawTop(ctx, x, y, w, h) {
            const rows = Math.min(this.top.length, Math.floor((h - 18) / 16));
            if (rows <= 0) return;
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(x, y, w, 1);
            text(ctx, "SELF MS", x + 64, y + 13, 9, C.dim, "right");
            text(ctx, "TOTAL", x + 124, y + 13, 9, C.dim, "right");
            text(ctx, "CALLS", x + 170, y + 13, 9, C.dim, "right");
            text(ctx, "CALLBACK", x + 186, y + 13, 9, C.dim);
            text(ctx, "WHERE", x + w - 4, y + 13, 9, C.dim, "right");
            const max = this.top[0].self || 1;
            for (let i = 0; i < rows; i++) {
                const e = this.top[i], ry = y + 20 + i * 16, k = KINDS[e.kind] || KINDS.raf;
                const hov = this.hoverRow === i;
                ctx.fillStyle = hexA(k.color, hov ? 0.22 : 0.1);
                ctx.fillRect(x, ry, Math.max(2, e.self / max * 64), 14);
                text(ctx, e.self.toFixed(3), x + 64, ry + 11, 10, C.text, "right");
                text(ctx, e.total.toFixed(3), x + 124, ry + 11, 10, C.dim, "right");
                text(ctx, String(e.count), x + 170, ry + 11, 10, C.dim, "right");
                ctx.fillStyle = k.color;
                ctx.fillRect(x + 186, ry + 3, 3, 9);
                text(ctx, e.name, x + 194, ry + 11, 10, e.id ? C.hi : C.text);
                text(ctx, e.where, x + w - 4, ry + 11, 10, C.dim, "right");
                this.rows.push({ x, y: ry, w, h: 15, e });
            }
        }

        tooltip(ctx, hv) {
            const p = this.p, lines = [];
            if (hv.s) {
                const s = hv.s, k = KINDS[s[0]] || KINDS.raf;
                lines.push([k.label, s[1]], ["DURATION", s[4].toFixed(3) + " ms"], ["AT", (s[3] >= this.frame.t ? "+" : "") + (s[3] - this.frame.t).toFixed(3) + " ms from the frame"]);
                if (s[2]) lines.push(["WHERE", s[2]]);
                if (s[6]) lines.push(["", "click : select the element"]);
            } else {
                lines.push([hv.step.label, hv.step.d.toFixed(3) + " ms"]);
            }
            const bw = Math.max(170, ...lines.map(([k, v]) => textWidth(ctx, v, 10) + 84));
            const bx = hv.x + bw + 12 > p.w ? hv.x - bw - 8 : hv.x + 12, by = hv.y + 14;
            ctx.fillStyle = C.card;
            ctx.fillRect(bx, by, bw, lines.length * 14 + 8);
            ctx.strokeStyle = C.line;
            ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, lines.length * 14 + 7);
            lines.forEach(([k, v], i) => {
                text(ctx, k, bx + 6, by + 14 + i * 14, 9, C.dim);
                text(ctx, v, bx + 76, by + 14 + i * 14, 10, C.text);
            });
        }

        step(dir) {
            if (this.onFrame) this.onFrame(this.frame, dir);
        }

        zoom(x, factor) {
            const { gx, gw } = this.geom || { gx: 0, gw: 1 };
            const [v0, v1] = this.view, at = v0 + clamp((x - gx) / gw, 0, 1) * (v1 - v0);
            const span = clamp((v1 - v0) * factor, 0.02, (this.range[1] - this.range[0]) * 4);
            const r = (at - v0) / (v1 - v0);
            this.view = [at - span * r, at - span * r + span];
        }

        mouse(type, x, y, e) {
            if (type === "move" || type === "leave") {
                const row = type === "move" && this.rows.find(r => r.native && inRect(r, x, y));
                this.changeHover = row ? row.e : null;
                this.pointerY = y;
            }
            if (type == "wheel") {
                if (this.pointerY > this.split) {
                    this.firstChange += Math.sign(e.deltaY) * 3;
                    return true;
                }
                this.zoom(this.last ? this.last[0] : x, (e && e.deltaY || 0) > 0 ? 1.25 : 0.8);
                return true;
            }
            if (type == "leave") {
                this.hover = null;
                this.hoverRow = -1;
                this.drag = null;
                return true;
            }
            if (type == "move") {
                this.last = [x, y];
                if (this.drag) {
                    const { gw } = this.geom, d = (x - this.drag.x) / gw * (this.drag.v[1] - this.drag.v[0]);
                    this.view = [this.drag.v[0] - d, this.drag.v[1] - d];
                    this.drag.moved = this.drag.moved || Math.abs(x - this.drag.x) > 3;
                    return true;
                }
                const b = (this.boxes || []).slice().reverse().find((b) => inRect(b, x, y));
                const sb = !b && (this.stepBoxes || []).find((b) => inRect(b, x, y));
                this.hover = b ? { s: b.s, x, y } : sb ? { step: sb, x, y } : null;
                this.hoverRow = (this.rows || []).findIndex((r) => inRect(r, x, y));
                return true;
            }
            if (type == "down") {
                for (const b of this.buttons) if (inRect(b, x, y)) { b.fn(); return true; }
                const row = (this.rows || []).find((r) => inRect(r, x, y));
                if (row) {
                    if (row.e.id && this.onPick) this.onPick(row.e.id);
                    return true;
                }
                this.drag = { x, v: this.view.slice(), moved: false };
                return true;
            }
            if (type == "up") {
                const d = this.drag;
                this.drag = null;
                if (d && !d.moved && this.hover && this.hover.s && this.hover.s[6] && this.onPick) this.onPick(this.hover.s[6]);
                return true;
            }
            return false;
        }

        key(e) {
            if (e.keyCode == 27) { this.close(); return true; }
            if (e.keyCode == 37) { this.step(-1); return true; }
            if (e.keyCode == 39) { this.step(1); return true; }
            return false;
        }
    }

    window.XRay = XRay;
})();
