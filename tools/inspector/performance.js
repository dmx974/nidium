/* Frame timeline, engine and system measurements. */
(function() {
    const { C, label, icon, text, rect, hexA, clamp, inRect, STEPS } = HUD;
    const MB = 1048576;
    const active = f => (f.js || 0) + (f.layout || 0) + (f.layerize || 0) + (f.comp || 0) +
                          (f.draw || 0) + (f.flush || 0) + (f.events || 0);
    const fmt = (n, decimals = 0, unit = "") => Number.isFinite(n) ? n.toFixed(decimals) + unit : "—";

    // Charts and their hit tests use the same immutable slice while hovering.
    function stream(p, frames, x, y, w, h, large) {
        const { ctx } = p;
        const step = large ? 6 : 5, n = Math.max(1, Math.floor((w - 28) / step));
        const list = p.frozen || frames.slice(-n - 1);
        p.display = list;
        p.frameHits = [];
        const first = Math.max(0, list.length - n);
        let max = 0.1, slowest = null, sum = 0;
        for (const f of list) {
            const ms = active(f);
            sum += ms;
            if (!slowest || ms > active(slowest)) slowest = f;
            max = Math.max(max, ms + (f.wait || 0));
        }
        HUD.iconLabel(ctx, "activity", "Frames", x + 15, y + 22, { color: C.hi, ink: C.cyan, strong: true });
        const focus = p.focusFrame;
        if (w > 414) {
            const s = focus ? "#" + focus.frame + "   " + fmt(active(focus), 3, " ms") + "   " + (focus.changed || 0) + " changed"
                : fmt(list.length ? sum / list.length : NaN, 2, " ms avg") + "   " + (slowest ? fmt(active(slowest), 2, " peak") : "");
            text(ctx, s, x + 104, y + 22, 11, focus ? C.cyan : C.dim);
        }
        if (w > 310) {
            const bw = 102;
            const r = { x: x + w - bw - 12, y: y + 9, w: bw, h: 25, frame: slowest };
            rect(ctx, r.x, r.y, r.w, r.h, C.hover, 6);
            HUD.iconLabel(ctx, "scan-line", "X-Ray peak", r.x + bw / 2, r.y + 13,
                { size: 14, font: 12, align: "center", strong: true });
            if (slowest) p.frameHits.push(r);
        }
        const gy = y + 42, gh = Math.max(10, h - 54);
        if (!list.length) {
            label(ctx, "Waiting for recorded frames", x + 16, gy + gh / 2, 12, C.dim);
            return;
        }
        max *= 1.06;
        for (let i = 0; i <= 3; i++) rect(ctx, x + 14, gy + Math.round(gh * i / 3), w - 28, 1, C.line);
        if (large) for (const hz of [60, 120, 165]) {
            const t = 1000 / hz;
            if (t >= max) continue;
            const ty = gy + gh - t / max * gh;
            rect(ctx, x + 14, ty, w - 28, 1, hexA(C.amber, 0.6));
            text(ctx, hz + " Hz", x + 19, ty - 8, 10, C.amber);
        }
        for (let i = first; i < list.length; i++) {
            const f = list[i], fx = x + w - 14 - (list.length - i) * step;
            let fy = gy + gh;
            if (focus === f) rect(ctx, fx - 1, gy - 3, step + 1, gh + 5, C.guide, 2);
            if (large) {
                for (const s of STEPS) {
                    if (s.key === "paint" || !f[s.key]) continue;
                    const sh = Math.min(fy - gy, f[s.key] / max * gh);
                    fy -= sh;
                    rect(ctx, fx, fy, step - 1, sh, s.color);
                }
            } else {
                const bh = Math.max(1, (active(f) + (f.wait || 0)) / max * gh);
                rect(ctx, fx, fy - bh, step - 1, bh, f === focus ? C.hi : f === slowest ? C.amber :
                     f.drawn ? C.cyan : hexA(C.blue, 0.58), 1.5);
            }
            p.frameHits.push({ x: fx, y: gy - 4, w: step, h: gh + 8, frame: f, prev: list[i - 1] });
        }
    }

    function streamMouse(p, type, x, y, app) {
        const hit = (p.frameHits || []).find(r => inRect(r, x, y));
        if (type === "down" && hit) {
            app.openXRay(hit.frame, hit.prev);
            p.focusFrame = p.frozen = null;
        } else if (type === "move" || type === "leave") {
            p.focusFrame = type === "move" && hit ? hit.frame : null;
            p.frozen = p.focusFrame ? p.display : null;
        }
    }

    function graph(ctx, x, y, w, h, name, value, glyph, color, series, progress = 1) {
        HUD.card(ctx, x, y, w, h, 9, C.card, C.line);
        rect(ctx, x + 14, y + 12, 24, 24, hexA(color, 0.12), 7);
        HUD.iconLabel(ctx, glyph, name, x + 19, y + 24, { size: 14, gap: 14, font: 12, ink: color, strong: true, max: w - 28 });
        label(ctx, value, x + 15, y + 55, w > 210 ? 23 : 19, C.hi, true, "left", w - 22);
        if (h < 84 || !series.length) return;
        const sy = y + 77, sh = Math.max(3, h - 89);
        const top = Math.max(...series), low = Math.min(...series);
        const pad = Math.max(0.001, top * 0.025, (top - low) * 0.1);
        const bottom = Math.max(0, low - pad);
        const values = series.map(v => v - bottom);
        const n = values.length;
        if (n > 1) values[n - 1] = values[n - 2] + progress * (values[n - 1] - values[n - 2]);
        // Keep the sample interval constant as history fills.
        const cw = w - 28;
        const width = Math.min(cw, Math.max(1, (n - 1) * cw / 59));
        const end = x + w - 14 - (n > 1 ? (1 - progress) * cw / 59 : 0);
        if (n > 1) HUD.spark(ctx, end - width, sy, width, sh, values, top - bottom + pad, color, hexA(color, 0.10));
        rect(ctx, end - 2, sy + sh - values[n - 1] / (top - bottom + pad) * sh - 2, 5, 5, color, 3);
    }

    function telemetry(p, app) {
        const { ctx, w, h } = p;
        HUD.frame(p);
        const { fps, renderMs, heapMB, last } = app.stats;
        const recent = app.frames.slice(-60);
        const items = [
            ["Frame rate", fmt(fps || NaN, 0, " fps"), "activity", C.cyan, recent.map(f => f.dt > 0 ? 1000 / f.dt : 0)],
            ["Active render", fmt(renderMs, 2, " ms"), "timer", C.blue, recent.map(active)],
            ["JS heap", fmt(heapMB, 1, " MB"), "memory-stick", C.violet, recent.map(f => (f.heap || 0) / MB)],
            ["Changed layers", last ? String(last.changed || 0) : "—", "layers", C.amber, recent.map(f => f.changed || 0)]
        ];
        const cw = (w - 62) / 4, ch = clamp(h * 0.21, 76, 158);
        items.forEach((g, i) => graph(ctx, 16 + i * (cw + 10), 16, cw, ch, ...g));
        const y = ch + 30;
        HUD.card(ctx, 16, y, w - 32, 110, 9, C.card, C.line);
        label(ctx, "Render pipeline", 32, y + 20, 14, C.hi, true);
        label(ctx, "Last frame  ·  milliseconds", w - 32, y + 20, 12, C.dim, false, "right");
        const total = last && (active(last) + last.wait) || 1;
        let x = 32;
        STEPS.slice(0, 8).forEach((s, i) => {
            const v = last && last[s.key] || 0;
            const width = v / total * (w - 64);
            if (width > 0.5) rect(ctx, x, y + 40, width, 11, s.color, 2);
            x += width;
            const tx = 32 + i % 4 * (w - 64) / 4, ty = y + 69 + Math.floor(i / 4) * 21;
            rect(ctx, tx, ty - 3, 7, 7, s.color, 2);
            text(ctx, s.label + "  " + fmt(v, 3), tx + 13, ty, 11, C.text);
        });
        HUD.card(ctx, 16, y + 124, w - 32, h - y - 140, 9, C.card, C.line);
        stream(p, app.frames, 16, y + 124, w - 32, h - y - 140, true);
    }

    class Health {
        constructor() { this.reset(); }
        reset() {
            this.history = { system: [], nidium: [] };
            this.scroll = 0;
            this.tableScroll = 0;
            this.sampleTime = 0;
            this.hits = [];
            this.busy = false;
            this.error = "";
        }
        async poll(agent, view, invalidate) {
            if (this.busy) return;
            this.busy = true;
            const history = this.history[view];
            try {
                const s = await agent("health", view === "system");
                if (history.length && s.now - history.at(-1).now > 1800) history.length = 0;
                const prev = history[history.length - 1];
                if (prev) {
                    const dt = s.now - prev.now, ticks = s.totalTicks - prev.totalTicks;
                    if (ticks > 0) s.cpu = clamp((1 - (s.idleTicks - prev.idleTicks) / ticks) * 100, 0, 100);
                    if (dt > 0) {
                        if (s.cores) s.process = (s.processMs - prev.processMs) * 100 / (dt * s.cores);
                        for (const key of ["readBytes", "writeBytes", "frames", "drawn", "pageFaults", "partial"]) {
                            s[key + "Rate"] = (s[key] - prev[key]) * 1000 / dt;
                        }
                    }
                }
                s.used = s.totalBytes - s.availableBytes;
                history.push(s);
                if (history.length > 60) history.shift();
                this.sampleTime = Date.now();
                this.error = "";
            } catch (e) { this.error = String(e.message || e); }
            finally { this.busy = false; invalidate(); }
        }

        draw(p, app) {
            const { ctx, w, h } = p, system = app.view === "system";
            const history = this.history[app.view], s = history[history.length - 1];
            HUD.frame(p);
            this.hits = [];
            label(ctx, system ? "System" : "Nidium runtime", 20, 29, 21, C.hi, true);
            if (!s || this.error) {
                label(ctx, this.error || "Waiting for measurements…", 20, 77, 13, C.dim);
                return;
            }
            label(ctx, s.platform + "    /    PID " + (s.pid || "—") + "    /    " + (s.cores || "—") + " logical CPUs", 20, 54, 12, C.dim);
            HUD.iconLabel(ctx, "radio", app.paused ? "Frozen" : "30 s   ·   2 samples/s", w - 22, 34,
                { align: "right", font: 12, color: C.dim, ink: app.paused ? C.amber : C.green });
            const cards = system ? [
                ["CPU usage", "cpu", "cpu", C.cyan, 1, "%"],
                ["Physical memory", "used", "memory-stick", C.violet, 2, " GB", MB * 1024],
                ["App CPU", "process", "activity", C.blue, 2, "%"],
                ["App resident", "rss", "layers", C.amber, 1, " MB", MB],
                ["App reads", "readBytesRate", "download", C.green, 1, " KB/s", 1024],
                ["App writes", "writeBytesRate", "upload", C.pink, 1, " KB/s", 1024],
                ["Page faults", "pageFaultsRate", "file-stack", C.amber, 0, "/s"],
                ["App handles", "handles", "link", C.blue, 0, ""]
            ] : [
                ["Frame rate", "framesRate", "activity", C.cyan, 0, " fps"],
                ["Drawn", "drawnRate", "monitor", C.blue, 0, "/s"],
                ["JS heap", "heap", "memory-stick", C.violet, 1, " MB", MB],
                ["Composed", "composed", "layers", C.amber, 0, ""],
                ["JavaScript", "jsMs", "code", C.amber, 3, " ms"],
                ["Yoga layout", "layoutMs", "panels-top-left", C.green, 3, " ms"],
                ["Skia draw", "drawMs", "pen-tool", C.pink, 3, " ms"],
                ["GPU wait", "gpuWaitMs", "gpu", C.blue, 3, " ms"]
            ];
            const cw = (w - 62) / 4, ch = clamp(Math.floor((h - 268) / 2), 86, system ? 202 : 144);
            const progress = app.paused ? 1 : clamp((Date.now() - this.sampleTime) / 220, 0, 1);
            cards.forEach(([title, key, glyph, color, digits, unit, div = 1], i) => {
                graph(ctx, 16 + i % 4 * (cw + 10), 76 + Math.floor(i / 4) * (ch + 10), cw, ch,
                      title, fmt(s[key] / div, digits, unit), glyph, color, history.map(v => v[key] / div).filter(Number.isFinite), progress);
            });
            const y = 96 + 2 * ch, bh = h - y - 16;
            const half = Math.floor((w - 42) / 2);
            this.tableLeft = 26 + half;
            this.tableTop = y;
            const table = (x, title, rows) => {
                HUD.card(ctx, x, y, half, bh, 9, C.card, C.line);
                label(ctx, title, x + 16, y + 21, 14, C.hi, true);
                const dy = clamp((bh - 46) / rows.length, 17, 34);
                const count = Math.max(1, Math.floor((bh - 46) / dy));
                this.tableScroll = clamp(this.tableScroll, 0, Math.max(0, rows.length - count));
                if (rows.length > count) label(ctx, "Scroll for more", x + half - 16, y + 21, 11, C.dim, false, "right");
                rows.slice(this.tableScroll, this.tableScroll + count).forEach(([k, v, color], i) => {
                    const ty = y + 38 + (i + 0.5) * dy;
                    if (ty > h - 24) return;
                    rect(ctx, x + 16, ty - dy / 2, half - 32, 1, C.line);
                    label(ctx, k, x + 16, ty, 12, C.dim);
                    text(ctx, String(v), x + half - 16, ty + 1, 12, color || C.hi, "right");
                });
            };
            if (system) {
                table(16, "Host", [
                    ["Logical processors", s.cores || "—"], ["Total memory", fmt(s.totalBytes / MB / 1024, 2, " GB")],
                    ["Available", fmt(s.availableBytes / MB / 1024, 2, " GB"), C.green],
                    ["Memory in use", fmt(s.used / s.totalBytes * 100, 1, "%")],
                    ["Uptime", fmt(s.uptime / 3600, 1, " h")]
                ]);
                table(26 + half, "Inspected process", [
                    ["Peak resident", fmt(s.peakRss / MB, 1, " MB")], ["Private memory", fmt(s.privateBytes / MB, 1, " MB")],
                    ["CPU time", fmt(s.processMs / 1000, 2, " s")], ["Read", fmt(s.readBytes / MB, 2, " MB")],
                    ["Written", fmt(s.writeBytes / MB, 2, " MB")]
                ]);
            } else {
                table(16, "Engine counters", [
                    ["Elements / native boxes", s.nodes + " / " + s.boxes],
                    ["SFC instances / stores", s.instances + " / " + s.stores],
                    ["Tailwind L1 hits / misses", s.l1Hits + " / " + s.l1Misses],
                    ["Skia records / contexts", s.recorded + " / " + s.contexts],
                    ["WebGL buffers", fmt(s.glBytes / MB, 1, " MB")], ["Record cache", fmt(s.cached / MB, 2, " MB")],
                    ["Surface pool", fmt(s.surfaceBytes / MB, 1, " MB")], ["GC collections", s.collections],
                    ["Template inserts / moves", s.inserts + " / " + s.moves],
                    ["Sound", s.audio ? fmt(s.audio / 1000, 1, " kHz") : "Inactive"],
                    ["Redraw mismatches", s.mismatches, s.mismatches ? C.red : C.green]
                ]);
                const x = 26 + half;
                HUD.card(ctx, x, y, half, bh, 9, C.card, C.line);
                label(ctx, "Components", x + 14, y + 22, 14, C.hi, true);
                const detailed = half > 440;
                if (detailed) label(ctx, s.recording ? "JS paints · last 500 ms" : "Tracing off", x + half * 0.53, y + 22, 11, C.dim, false, "center");
                label(ctx, "Native / total", w - 30, y + 22, 11, C.dim, false, "right");
                const list = s.groups.sort((a, b) => Number(b.component) - Number(a.component) || b.count - a.count);
                const count = Math.floor((bh - 46) / 25);
                this.scroll = clamp(this.scroll, 0, Math.max(0, list.length - count));
                for (let i = 0; i < Math.min(list.length, count); i++) {
                    const g = list[i + this.scroll], ty = y + 42 + i * 25;
                    HUD.iconLabel(ctx, g.component ? "component" : "box", g.tag, x + 15, ty + 11,
                        { size: 14, gap: 9, font: 12, ink: g.component ? C.violet : C.dim, max: half * (detailed ? 0.4 : 0.54) - 17 });
                    if (detailed) text(ctx, g.paints ? g.paints + " ×   " + fmt(g.ms, 2, " ms") : "—",
                        x + half * 0.53, ty + 12, 11, g.ms > 16.67 ? C.amber : g.paints ? C.text : C.dim, "center");
                    const start = detailed ? 0.68 : 0.55;
                    rect(ctx, x + half * start, ty + 9, half * 0.12 * g.count / s.nodes, 5, C.cyan, 2);
                    text(ctx, g.boxes + " / " + g.count, w - 30, ty + 12, 11, C.text, "right");
                    this.hits.push({ x, y: ty, w: half, h: 25, id: g.id });
                }
            }
        }
        mouse(type, x, y, e, app) {
            if (type === "wheel" && y >= this.tableTop) {
                if (app.view === "system" || x < this.tableLeft) this.tableScroll += Math.sign(e.deltaY) * 3;
                else this.scroll += Math.sign(e.deltaY) * 3;
            }
            if (type === "down") {
                const r = this.hits.find(r => inRect(r, x, y));
                if (r) app.inspect(r.id);
            }
        }
    }
    window.Metrics = { Health, stream, streamMouse, telemetry, active };
})();
