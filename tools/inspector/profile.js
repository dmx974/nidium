/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The profiler, in the panel of the hologram : a flame chart of the last
    seconds of the main thread, sampled by nidium (Nidium.profilerStart, a
    rolling profile of 12 s at 1 kHz, read every 300 ms with
    Nidium.profilerTake). Time goes right, the callers are above the
    functions they called. The frames of the records are drawn above, on
    the same clock (performance.now()) : a click on one opens its x-ray.
    On the right, the functions that cost the most in the time shown.

    The sampler runs while the view is open, until STOP.
    Wheel : zoom, drag : move, a click on a
    function zooms on it, LIVE follows the time again.
*/
(function() {
    const { C, STEPS, clamp, text, textWidth, hexA, inRect } = HUD;

    const RING = 12, INTERVAL = 1000;
    const PALETTE = [C.cyan, C.amber, C.green, C.violet, C.pink, "#ff8a3b", "#7fd7ff", "#ffd36b"];
    /* The nodes nidium adds under the root : where no JS ran */
    const SPECIAL = {
        "(idle)": { label: "IDLE", color: "rgba(150,210,225,0.16)", key: "idle" },
        "(program)": { label: "NIDIUM", color: "#5b6cff", key: "program" },
        "(garbage collector)": { label: "GC", color: C.red, key: "gc" }
    };
    const AGENT = /RemoteDebug\.js line \d+ > eval/;
    const NATIVE = STEPS.filter((s) => s.key != "paint" && s.key != "wait");
    const WAIT = STEPS.find((s) => s.key == "wait");
    const work = (f) => NATIVE.reduce((s, st) => s + (f[st.key] || 0), 0);
    const hash = (s) => {
        let h = 0;
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
        return Math.abs(h);
    };
    const short = (url) => url ? url.replace(/^.*[\/\\]/, "") : "";
    const ms = (v) => v >= 1000 ? (v / 1000).toFixed(2) + " s" : v >= 10 ? v.toFixed(0) + " ms" : v.toFixed(1) + " ms";

    class ProfileView {
        constructor(p) {
            this.p = p;
            this.onFrame = null;
            this.owned = false;
            this.enabled = true;
            this.reset();
        }

        /* A new link : nothing of the previous one is kept */
        reset() {
            this.suspended = false;
            this.nodes = new Map();
            this.st = [];
            this.sid = [];
            this.since = 0;
            this.running = false;
            this.busy = false;
            this.error = null;
            this.retryAt = 0;
            this.boxes = [];
            this.version = 0;
            this.span = 3000;
            this.follow = true;
            this.end = 0;
            this.hover = null;
            this.hit = null;
            this.drag = null;
            this.table = null;
            this.tableKey = "";
            this.tableAt = 0;
            this.buttons = [];
            this.interval = INTERVAL / 1000;
        }

        /*
            Every 300 ms while shown : starts the sampler, then takes what it
            sampled since the last take. Not while the view is moved away from
            the live time : what is shown stays (LIVE takes what the ring of
            nidium still has).
        */
        poll(cdp) {
            this.suspended = false;
            if (this.busy || !cdp || !cdp.connected || !this.enabled) return;
            if (this.running && !this.follow) return;
            if (!this.running) {
                if (Date.now() < this.retryAt) return;
                this.start(cdp, this.owned);
                return;
            }
            this.busy = true;
            cdp.send("Nidium.profilerTake", { since: this.since }).then((r) => {
                this.busy = false;
                if (r && r.profile) this.ingest(r.profile);
            }).catch((e) => {
                this.busy = false;
                this.running = false;
                this.error = String(e && e.message || e);
                this.retryAt = Date.now() + 2000;
            });
        }

        /*
            |takeOver| : a profile that is already recorded is stopped first.
            Done by itself only when this inspector started one before (a
            link that came back) ; another client's profile needs the button.
        */
        start(cdp, takeOver) {
            this.busy = true;
            const go = () => cdp.send("Nidium.profilerStart", { interval: INTERVAL, ring: RING }).then(() => {
                this.busy = false;
                this.running = true;
                this.owned = true;
                this.error = null;
                if (this.suspended) this.leave(cdp);
            });
            go().catch((e) => {
                const msg = String(e && e.message || e);
                if (takeOver && /already/.test(msg)) {
                    return cdp.send("Profiler.stop", {}).catch(() => {}).then(go);
                }
                throw e;
            }).catch((e) => {
                this.busy = false;
                this.error = String(e && e.message || e);
                this.retryAt = Date.now() + 2000;
            });
        }

        leave(cdp) {
            this.suspended = true;
            if (!this.owned || !this.running) return;
            if (cdp && cdp.connected) cdp.send("Profiler.stop", {}).catch(() => {});
            this.running = this.owned = false;
            this.since = 0;
        }

        stop(cdp) {
            this.enabled = false;
            this.leave(cdp);
        }

        ingest(pr) {
            /* The nodes : the whole session, the same ids from a take to the next */
            const list = pr.nodes || [];
            for (const n of list) {
                if (this.nodes.has(n.id)) continue;
                const cf = n.callFrame || {};
                const fn = cf.functionName || "(anonymous)", url = cf.url || "";
                const special = !url && SPECIAL[fn] ? SPECIAL[fn] : null;
                /* The agent of this inspector (evaluated by RemoteDebug) : its cost is shown, apart */
                const agent = AGENT.test(url);
                this.nodes.set(n.id, {
                    id: n.id, fn, url, line: (cf.lineNumber || 0) + 1, parent: 0, stack: null, special, agent,
                    key: fn + "|" + url + "|" + (cf.lineNumber || 0), root: fn == "(root)",
                    color: special ? special.color : agent ? "rgba(150,210,225,0.42)" : hexA(PALETTE[hash(url) % PALETTE.length], fn == "(anonymous)" ? 0.5 : 0.72)
                });
            }
            for (const n of list) {
                for (const c of n.children || []) {
                    const e = this.nodes.get(c);
                    if (e && !e.parent) e.parent = n.id;
                }
            }
            /* The samples : |timeDeltas| from |startTime|, in µs */
            let t = pr.startTime || 0;
            const ids = pr.samples || [], d = pr.timeDeltas || [];
            for (let i = 0; i < ids.length; i++) {
                t += d[i] || 0;
                this.st.push(t / 1000);
                this.sid.push(ids[i]);
            }
            if (ids.length) this.since = t;
            const last = this.st.length ? this.st[this.st.length - 1] : 0;
            let cut = 0;
            while (cut < this.st.length && this.st[cut] < last - RING * 1000) cut++;
            if (cut) {
                this.st.splice(0, cut);
                this.sid.splice(0, cut);
            }
            if (ids.length || cut) {
                this.build();
                this.version++;
            }
        }

        /* The callers of a node, from the outermost, and the node */
        stackOf(e) {
            if (e.stack) return e.stack;
            if (e.root) return (e.stack = []);
            const parent = this.nodes.get(e.parent);
            e.stack = (parent ? this.stackOf(parent) : []).concat([e.id]);
            return e.stack;
        }

        /* How long sample |i| lasts : until the next one, at most 4 intervals */
        dur(i) {
            const t = this.st[i], next = i + 1 < this.st.length ? this.st[i + 1] : t + this.interval;
            return Math.min(next - t, this.interval * 4);
        }

        /* The boxes of each depth, [start, end, node] in a row, in time order */
        build() {
            const depth = [], open = [];
            const st = this.st, sid = this.sid, n = st.length;
            const close = (k, t) => {
                while (open.length > k) {
                    const [id, t0] = open.pop();
                    (depth[open.length] = depth[open.length] || []).push(t0, t, id);
                }
            };
            for (let i = 0; i < n; i++) {
                const t = st[i], node = this.nodes.get(sid[i]);
                const stack = node ? this.stackOf(node) : [];
                let k = 0;
                while (k < open.length && k < stack.length && open[k][0] == stack[k]) k++;
                close(k, t);
                for (let j = k; j < stack.length; j++) open.push([stack[j], t]);
                const end = t + this.dur(i);
                /* Nothing sampled for a while : what was open ended with this sample */
                if (i + 1 < n && st[i + 1] > end + 0.01) close(0, end);
            }
            close(0, n ? st[n - 1] + this.interval : 0);
            this.boxes = depth;
        }

        /* The functions of the time shown : their own time and their total, the share of JS, nidium, GC and idle */
        computeTable(v0, v1) {
            const self = new Map(), total = new Map(), cat = { js: 0, agent: 0, program: 0, gc: 0, idle: 0 };
            const info = new Map();
            let i = this.first(v0), samples = 0;
            for (; i < this.st.length && this.st[i] <= v1; i++) {
                const node = this.nodes.get(this.sid[i]);
                if (!node) continue;
                const dt = this.dur(i);
                samples++;
                if (node.special) { cat[node.special.key] += dt; continue; }
                if (node.root) { cat.idle += dt; continue; }
                cat[node.agent ? "agent" : "js"] += dt;
                self.set(node.key, (self.get(node.key) || 0) + dt);
                const seen = [];
                for (const id of this.stackOf(node)) {
                    const e = this.nodes.get(id);
                    if (!e || e.special || seen.indexOf(e.key) >= 0) continue;
                    seen.push(e.key);
                    total.set(e.key, (total.get(e.key) || 0) + dt);
                    if (!info.has(e.key)) info.set(e.key, e);
                }
            }
            const rows = Array.from(total.keys(), (k) => ({ e: info.get(k), self: self.get(k) || 0, total: total.get(k) }))
                .sort((a, b) => b.self - a.self || b.total - a.total);
            return { rows, self, total, cat, samples };
        }

        /* The first sample at or after |t| */
        first(t) {
            let lo = 0, hi = this.st.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (this.st[mid] < t) lo = mid + 1; else hi = mid;
            }
            return lo;
        }

        draw(now, tNow, frames) {
            const p = this.p, ctx = p.ctx, w = p.w, h = p.h;
            const last = this.st.length ? this.st[this.st.length - 1] : tNow;
            /* Following : the right edge is the last sample (the takes come every 300 ms) */
            if (this.follow) this.end = Math.max(last, tNow - 400);
            const v1 = this.end, v0 = v1 - this.span;
            this.buttons = [];
            this.hit = null;
            /* The table of the time shown : again when it moved, at most 6 times per second */
            const key = Math.round(v0) + ":" + Math.round(v1) + ":" + this.version;
            if (key != this.tableKey && (Date.now() - this.tableAt > 160 || !this.follow)) {
                this.table = this.computeTable(v0, v1);
                this.tableKey = key;
                this.tableAt = Date.now();
            }
            const tb = this.table || { rows: [], cat: { js: 0, agent: 0, program: 0, gc: 0, idle: 0 }, samples: 0 };
            const sum = tb.cat.js + tb.cat.agent + tb.cat.program + tb.cat.gc + tb.cat.idle;
            const pct = (v) => sum ? Math.round(v / sum * 100) + "%" : "-";
            const status = !this.enabled ? "STOPPED" : this.running ? "1 KHZ  RING " + RING + " S" : this.error ? "UNAVAILABLE" : "STARTING";
            const facts = [
                ["SAMPLER", status, this.running ? C.green : this.error ? C.amber : C.dim],
                ["SHOWN", ms(this.span) + (this.follow ? "  LIVE" : ""), C.text],
                ["SAMPLES", String(tb.samples), C.text],
                ["JS", pct(tb.cat.js), C.amber],
                ["AGENT", pct(tb.cat.agent), C.dim],
                ["NIDIUM", pct(tb.cat.program), "#8f9bff"],
                ["GC", pct(tb.cat.gc), C.red],
                ["IDLE", pct(tb.cat.idle), C.dim]
            ];
            let fx = 14;
            for (const [k, v, col] of facts) {
                text(ctx, k, fx, 40, 8, C.dim);
                text(ctx, v, fx, 52, 11, col);
                fx += Math.max(58, textWidth(ctx, v, 11) + 20);
            }
            /* Buttons, on the right of the facts */
            let bx = w - 14;
            const button = (label, run, color) => {
                const bw = textWidth(ctx, label, 9) + 14;
                bx -= bw;
                const r = { x: bx, y: 36, w: bw, h: 18, run };
                ctx.fillStyle = hexA(color || C.cyan, 0.12);
                ctx.fillRect(r.x, r.y, r.w, r.h);
                ctx.strokeStyle = hexA(color || C.cyan, 0.6);
                ctx.lineWidth = 1;
                ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
                text(ctx, label, r.x + bw / 2, r.y + 13, 9, color || C.cyan, "center");
                this.buttons.push(r);
                bx -= 6;
            };
            const cdp = () => window.Inspector && window.Inspector.cdp;
            if (this.enabled) button("STOP", () => this.stop(cdp()), C.red);
            else button("START", () => { this.enabled = true; this.retryAt = 0; }, C.green);
            if (this.error && /already/.test(this.error)) button("TAKE OVER", () => this.start(cdp(), true), C.amber);
            for (const s of [10000, 3000, 1000]) button(s / 1000 + " S", () => { this.span = s; }, this.span == s ? C.hi : C.cyan);
            if (!this.follow) button("LIVE", () => { this.follow = true; }, C.green);

            const tableW = Math.min(330, Math.round(w * 0.3));
            const gx = 14, gw = w - 28 - tableW - 10, top = 64;
            const X = (t) => gx + (t - v0) / (v1 - v0) * gw;
            this.area = { x: gx, y: top, w: gw, h: h - top - 12, v0, v1 };
            ctx.fillStyle = "rgba(79,227,255,0.025)";
            ctx.fillRect(gx, top, gw, h - top - 12);
            ctx.strokeStyle = C.dimLine;
            ctx.strokeRect(gx + 0.5, top + 0.5, gw - 1, h - top - 13);
            ctx.save();
            ctx.beginPath();
            ctx.rect(gx, top, gw, h - top - 12);
            ctx.clip();
            /* The ruler */
            const span = v1 - v0, steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
            const step = steps.find((s) => s / span * gw >= 70) || 5000;
            for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) {
                const x = Math.round(X(t));
                ctx.fillStyle = C.faint;
                ctx.fillRect(x, top + 14, 1, h - top - 26);
                text(ctx, "-" + ms(Math.max(0, (this.follow ? v1 : tNow) - t)), x + 3, top + 10, 8, C.dim);
            }
            /* The frames, on the same clock */
            const fy = top + 16, fh = 12, hv = this.hover;
            for (let i = frames.length - 1; i >= 0; i--) {
                const f = frames[i];
                if (f.t + 100 < v0) break;
                if (!f.native || f.t > v1) continue;
                let x = X(f.t);
                if (f.wait && WAIT) {
                    ctx.fillStyle = hexA(WAIT.color, 0.6);
                    ctx.fillRect(X(f.t - f.wait), fy + 3, Math.max(1, x - X(f.t - f.wait)), fh - 6);
                }
                const x0 = x;
                for (const s of NATIVE) {
                    const v = f[s.key] || 0;
                    if (!v) continue;
                    const ww = v / span * gw;
                    ctx.fillStyle = s.color;
                    ctx.fillRect(x, fy, Math.max(ww, 0.6), fh);
                    x += ww;
                }
                if (hv && hv.y >= fy && hv.y < fy + fh && hv.x >= x0 - 1 && hv.x <= Math.max(x, x0 + 2) + 1) this.hit = { frame: f };
            }
            text(ctx, "FRAMES", gx + gw - 4, fy + 9, 8, C.dim, "right");
            /* The flame chart : depth 0 at the top */
            const ry0 = fy + fh + 8, rowH = 15;
            const rows = Math.max(1, Math.floor((top + h - top - 14 - ry0) / rowH));
            for (let d = 0; d < Math.min(rows, this.boxes.length); d++) {
                const arr = this.boxes[d];
                if (!arr) continue;
                const y = ry0 + d * rowH;
                /* The first box that ends after v0 */
                let lo = 0, hi = arr.length / 3;
                while (lo < hi) {
                    const mid = (lo + hi) >> 1;
                    if (arr[mid * 3 + 1] < v0) lo = mid + 1; else hi = mid;
                }
                let lastPx = -1;
                for (let k = lo * 3; k < arr.length && arr[k] <= v1; k += 3) {
                    const node = this.nodes.get(arr[k + 2]);
                    if (!node) continue;
                    const x0 = X(arr[k]), x1 = X(arr[k + 1]), ww = x1 - x0;
                    if (ww < 1) {
                        const px = Math.floor(x0);
                        if (px == lastPx) continue;
                        lastPx = px;
                    }
                    ctx.fillStyle = node.color;
                    ctx.fillRect(x0, y, Math.max(1, ww - (ww > 3 ? 1 : 0)), rowH - 1);
                    if (ww > 36) {
                        let s = node.special ? node.special.label : node.fn;
                        const avail = ww - 8;
                        if (textWidth(ctx, s, 9) > avail) {
                            while (s.length > 1 && textWidth(ctx, s + "…", 9) > avail) s = s.slice(0, -1);
                            s += "…";
                        }
                        if (s.length > 1) text(ctx, s, Math.max(x0, gx) + 4, y + 11, 9, node.special && node.special.key == "idle" ? C.dim : "#06121a");
                    }
                    if (hv && hv.y >= y && hv.y < y + rowH && hv.x >= x0 && hv.x < Math.max(x1, x0 + 1)) this.hit = { node, t0: arr[k], t1: arr[k + 1] };
                }
            }
            if (this.boxes.length > rows) text(ctx, "+" + (this.boxes.length - rows) + " DEEPER", gx + gw - 4, top + h - top - 16, 8, C.dim, "right");
            if (!this.st.length) {
                const msg = this.error ? this.error.toUpperCase() : this.enabled ? "WAITING FOR SAMPLES" : "SAMPLER STOPPED";
                text(ctx, msg, gx + gw / 2, top + (h - top) / 2, 11, this.error ? C.amber : C.dim, "center");
                if (this.error && /no profiler/i.test(this.error)) text(ctx, "this nidium was built without require(\"Profiler\")", gx + gw / 2, top + (h - top) / 2 + 16, 9, C.dim, "center");
            }
            ctx.restore();
            this.drawTable(ctx, gx + gw + 10, top, tableW, h - top - 12, tb, sum);
            this.drawTip(ctx, w, h);
        }

        drawTable(ctx, x, y, w, h, tb, sum) {
            ctx.fillStyle = "rgba(79,227,255,0.025)";
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = C.dimLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
            ctx.fillStyle = C.cyan;
            ctx.fillRect(x, y, 2, 12);
            text(ctx, "COST THE MOST // SHOWN", x + 8, y + 10, 9, C.cyan);
            text(ctx, "SELF", x + w - 62, y + 24, 8, C.dim, "right");
            text(ctx, "TOTAL", x + w - 8, y + 24, 8, C.dim, "right");
            const hk = this.hit && this.hit.node ? this.hit.node.key : null;
            let ry = y + 40;
            for (const r of tb.rows) {
                if (ry > y + h - 20) break;
                const e = r.e;
                if (hk == e.key) {
                    ctx.fillStyle = "rgba(79,227,255,0.1)";
                    ctx.fillRect(x + 2, ry - 11, w - 4, 26);
                }
                ctx.fillStyle = e.color;
                ctx.fillRect(x + 8, ry - 8, 4, 8);
                let name = (e.agent ? "agent: " : "") + e.fn;
                while (name.length > 4 && textWidth(ctx, name, 10) > w - 140) name = name.slice(0, -2);
                text(ctx, name, x + 18, ry, 10, e.agent ? C.dim : C.text);
                text(ctx, e.agent ? "the inspector, in the app" : short(e.url) + ":" + e.line, x + 18, ry + 11, 8, C.dim);
                text(ctx, ms(r.self), x + w - 62, ry, 10, r.self > 0 ? C.amber : C.dim, "right");
                text(ctx, ms(r.total), x + w - 8, ry, 10, C.text, "right");
                ctx.fillStyle = hexA(C.amber, 0.5);
                ctx.fillRect(x + 18, ry + 13, Math.max(1, sum ? r.self / sum * (w - 30) : 0), 1);
                ry += 28;
            }
            if (!tb.rows.length) text(ctx, "NO JS IN THE TIME SHOWN", x + w / 2, y + 60, 9, C.dim, "center");
        }

        drawTip(ctx, w, h) {
            const hit = this.hit, hv = this.hover;
            if (!hit || !hv || this.drag && this.drag.moved) return;
            let lines;
            if (hit.frame) {
                const f = hit.frame;
                lines = [["FRAME " + f.frame, ""], ["WORK", ms(work(f))]];
                for (const s of NATIVE) if (f[s.key] > 0.05) lines.push([s.label, f[s.key].toFixed(2) + " ms"]);
                if (f.wait > 0.05) lines.push(["GPU WAIT", f.wait.toFixed(2) + " ms"]);
                lines.push(["", "CLICK : X-RAY"]);
            } else {
                const e = hit.node, tb = this.table;
                lines = [[e.special ? e.special.label : e.fn, ""]];
                if (e.agent) lines.push(["", "the agent of this inspector"]);
                else if (e.url) lines.push(["AT", short(e.url) + ":" + e.line]);
                lines.push(["THIS CALL", ms(hit.t1 - hit.t0)]);
                if (tb && !e.special) {
                    lines.push(["SELF, SHOWN", ms(tb.self.get(e.key) || 0)]);
                    lines.push(["TOTAL, SHOWN", ms(tb.total.get(e.key) || 0)]);
                }
                if (e.special && e.special.key == "program") lines.push(["", "layout, paint, drawing : see the frames"]);
                lines.push(["", "CLICK : ZOOM ON IT"]);
            }
            const bw = Math.min(w - 12, Math.max(...lines.map(([k, v]) => textWidth(ctx, k, 9) + textWidth(ctx, v, 9))) + 30), bh = lines.length * 14 + 8;
            const bx = Math.min(hv.x + 12, w - bw - 6), by = Math.min(hv.y + 14, h - bh - 6);
            ctx.fillStyle = "rgba(2,10,16,0.94)";
            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeStyle = C.line;
            ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
            lines.forEach(([k, v], i) => {
                text(ctx, k, bx + 8, by + 15 + i * 14, 9, i == 0 ? C.hi : C.dim);
                text(ctx, v, bx + bw - 8, by + 15 + i * 14, 9, C.text, "right");
            });
        }

        mouse(type, x, y, e) {
            const a = this.area;
            if (type == "down") {
                const b = this.buttons.find((b) => inRect(b, x, y));
                if (b) { b.run(); return true; }
                if (a && inRect(a, x, y)) this.drag = { x, end: this.end, moved: false };
            } else if (type == "move") {
                this.hover = { x, y };
                if (this.drag && a) {
                    const dx = x - this.drag.x;
                    if (Math.abs(dx) > 3) this.drag.moved = true;
                    if (this.drag.moved) {
                        this.follow = false;
                        this.end = this.drag.end - dx / a.w * this.span;
                    }
                }
            } else if (type == "up") {
                if (this.drag && !this.drag.moved && this.hit) {
                    if (this.hit.frame) { if (this.onFrame) this.onFrame(this.hit.frame); }
                    else {
                        /* The call, with a margin */
                        const d = this.hit.t1 - this.hit.t0;
                        this.follow = false;
                        this.span = clamp(d * 1.2, 2, RING * 1000);
                        this.end = this.hit.t1 + d * 0.1;
                    }
                }
                this.drag = null;
            } else if (type == "leave") {
                this.hover = null;
                this.drag = null;
            } else if (type == "wheel" && e && a) {
                const f = (e.deltaY || 0) > 0 ? 1.25 : 0.8;
                const span = clamp(this.span * f, 2, RING * 1000);
                if (!this.follow) {
                    const hx = this.hover ? clamp(this.hover.x, a.x, a.x + a.w) : a.x + a.w;
                    const ta = this.end - this.span + (hx - a.x) / a.w * this.span;
                    this.end = ta + (this.end - ta) * span / this.span;
                }
                this.span = span;
            }
            return true;
        }
    }

    window.ProfileView = ProfileView;
})();
