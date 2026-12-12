/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The sound of the application (require("Sound")), in the panel of the
    hologram : the levels and the spectrum of the output, the time of the
    blocks of the audio thread against their budget, the voices, the loops
    that play with their parameters, and what was asked over 10 seconds,
    one lane per bus. Read through the agent (sound(since)) like the frames.
*/
(function() {
    const { C, clamp, text, textWidth, hexA } = HUD;

    const WINDOW = 10000;
    const BUSES = [
        { key: "sfx", label: "SFX", color: C.cyan },
        { key: "ui", label: "UI", color: C.green },
        { key: "music", label: "MUSIC", color: C.violet },
        { key: "amb", label: "AMB", color: C.amber }
    ];
    const db = (v) => v > 0 ? 20 * Math.log10(v) : -120;
    const dbFrac = (v) => clamp((db(v) + 60) / 60, 0, 1);

    class SoundView {
        constructor(p) {
            this.p = p;
            this.info = null;
            this.meters = [];
            this.events = [];
            this.since = 0;
            this.busy = false;
            this.hover = null;
        }

        /* Asks the agent what happened since the last call (the inspector calls it every 100 ms while shown) */
        poll(agent) {
            if (this.busy) return;
            this.busy = true;
            agent("sound", this.since).then((s) => {
                this.busy = false;
                this.info = s;
                if (!s || !s.loaded) return;
                this.since = s.now;
                this.meters.push(...s.meters);
                this.events.push(...s.events);
                const old = s.now - WINDOW - 2000;
                while (this.meters.length && this.meters[0].t < old) this.meters.shift();
                while (this.events.length && this.events[0].t < old) this.events.shift();
            }).catch(() => { this.busy = false; });
        }

        reset() {
            this.meters = [];
            this.events = [];
            this.since = 0;
            this.info = null;
        }

        meterAt(time) {
            let i = this.meters.length - 1;
            while (i > 0 && this.meters[i].t > time) i--;
            const a = this.meters[i], b = this.meters[i + 1];
            if (!a || !b || b.t <= a.t) return a || {};
            const k = clamp((time - a.t) / (b.t - a.t), 0, 1);
            const mix = (x, y) => (x || 0) * (1 - k) + (y || 0) * k;
            return { ...a, peak: mix(a.peak, b.peak), rms: mix(a.rms, b.rms),
                reduction: mix(a.reduction, b.reduction),
                bands: a.bands?.map((v, j) => mix(v, b.bands?.[j])) };
        }

        draw(now, tNow) {
            const p = this.p, ctx = p.ctx, w = p.w, h = p.h, s = this.info;
            if (!s) {
                text(ctx, "READING THE SOUND...", w / 2, h / 2, 13, C.dim, "center");
                return;
            }
            if (!s.loaded) {
                text(ctx, "THIS APPLICATION DOESN'T USE require(\"Sound\")", w / 2, h / 2 - 8, 13, C.dim, "center");
                text(ctx, "Sound.hit(), Sound.loop(), Sound.ambience()... show here as they play", w / 2, h / 2 + 12, 10, C.dim, "center");
                return;
            }
            const m = this.meterAt(tNow);
            const budget = s.sampleRate ? (m.blockFrames || s.bufferSize || 128) / s.sampleRate * 1000 : 0;

            /* The status line */
            const facts = [
                ["ENGINE", s.error ? "ERROR" : !s.available ? (s.ready ? "NO DEVICE" : "NOT STARTED") : s.ready ? "RUNNING" : "STARTING"],
                ["RATE", s.sampleRate ? (s.sampleRate / 1000).toFixed(1) + " kHz" : "-"],
                ["BLOCK", m.blockFrames ? Math.round(m.blockFrames) + " / " + budget.toFixed(2) + " ms" : "-"],
                ["LATENCY", s.latency ? (s.latency * (s.latency < 1 ? 1000 : 1)).toFixed(1) + " ms" : "-"],
                ["VOICES", String(m.voices || 0)],
                ["LOOPS", String(s.loops.length)],
                ["AMBIENCE", s.amb || "none"],
                ["SCORE", s.score ? s.score + (s.level !== null && s.level !== undefined ? "  " + (+s.level).toFixed(2) : "") : "none"]
            ];
            let fx = 14;
            for (const [k, v] of facts) {
                text(ctx, k, fx, 40, 8, C.dim);
                text(ctx, v, fx, 52, 11, k == "ENGINE" && v != "RUNNING" ? C.amber : C.text);
                fx += Math.max(64, textWidth(ctx, v, 11) + 20);
            }
            if (s.error) text(ctx, s.error, w - 14, 52, 10, C.red, "right");

            const top = 66, rowH = Math.max(120, Math.round((h - top - 16) * 0.46));
            this.drawLevels(ctx, 14, top, 112, rowH, m, tNow);
            const sw = Math.round((w - 160) * 0.42);
            this.drawSpectrum(ctx, 138, top, sw, rowH, m, tNow);
            this.drawThread(ctx, 138 + sw + 14, top, w - 138 - sw - 28, rowH, budget, tNow);

            const y2 = top + rowH + 12, h2 = h - y2 - 12;
            const lw = Math.round((w - 42) * 0.62);
            this.drawLanes(ctx, 14, y2, lw, h2, tNow);
            this.drawLoops(ctx, 14 + lw + 14, y2, w - lw - 42, h2, s.loops, m.loops || 0);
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

        /* Peak and RMS in dBFS (-60 to 0), with the peak of the last 1.5 s, and the reduction of the limiter */
        drawLevels(ctx, x, y, w, h, m, tNow) {
            this.box(ctx, x, y, w, h, "LEVEL dBFS", "");
            const recent = this.meters.filter((r) => r.t > tNow - 1500 && r.t <= tNow);
            const hold = recent.reduce((a, r) => Math.max(a, r.peak || 0), 0);
            const gy = y + 22, gh = h - 44;
            /* GR : the gain reduction of the compressor of the master, 0 to 12 dB */
            const bars = [["PK", m.peak || 0, hold, C.cyan], ["RMS", m.rms || 0, 0, C.green], ["GR", clamp((m.reduction || 0) / 12, 0, 1), 0, C.amber]];
            bars.forEach(([label, v, peak, col], i) => {
                const bx = x + 8 + i * 22, frac = label == "GR" ? v : dbFrac(v);
                ctx.fillStyle = "rgba(79,227,255,0.06)";
                ctx.fillRect(bx, gy, 14, gh);
                /* Segments, red near 0 dB */
                const segs = Math.floor(gh / 4);
                const lit = Math.round(frac * segs);
                for (let k = 0; k < lit; k++) {
                    const f = k / segs;
                    ctx.fillStyle = label == "GR" ? col : f > 0.9 ? C.red : f > 0.75 ? C.amber : col;
                    ctx.fillRect(bx, gy + gh - (k + 1) * 4 + 1, 14, 3);
                }
                if (peak > 0) {
                    ctx.fillStyle = C.hi;
                    ctx.fillRect(bx, gy + gh - dbFrac(peak) * gh, 14, 2);
                }
                text(ctx, label, bx + 7, y + h - 10, 8, C.dim, "center");
            });
            for (const d of [0, -12, -24, -48]) {
                const ty = gy + gh - (d + 60) / 60 * gh;
                text(ctx, String(d), x + w - 6, ty + 3, 8, C.dim, "right");
            }
            text(ctx, hold > 0 ? db(hold).toFixed(1) : "-inf", x + w - 6, y + 10, 9, hold > 0.89 ? C.red : C.text, "right");
            text(ctx, "GR " + (m.reduction || 0).toFixed(1), x + w - 6, y + h - 10, 8, C.amber, "right");
        }

        /* The 16 bands of the engine (40 Hz to 16 kHz), with their peak over 1.5 s */
        drawSpectrum(ctx, x, y, w, h, m, tNow) {
            this.box(ctx, x, y, w, h, "SPECTRUM", "40 Hz - 16 kHz");
            const bands = m.bands || [];
            const n = 16, gx = x + 10, gy = y + 22, gw = w - 20, gh = h - 40, bw = gw / n;
            const recent = this.meters.filter(r => r.t > tNow - 1500 && r.t <= tNow);
            for (let b = 0; b < n; b++) {
                const v = clamp(bands[b] || 0, 0, 1);
                const pk = recent.reduce((a, r) => Math.max(a, r.bands ? r.bands[b] || 0 : 0), 0);
                const bx = gx + b * bw + 1, bh = v * gh;
                const g = ctx.createLinearGradient(0, gy + gh, 0, gy);
                g.addColorStop(0, hexA(C.cyan, 0.25));
                g.addColorStop(1, hexA(b < 5 ? C.violet : b < 11 ? C.cyan : C.green, 0.9));
                ctx.fillStyle = g;
                ctx.fillRect(bx, gy + gh - bh, bw - 2, bh);
                ctx.fillStyle = C.hi;
                ctx.fillRect(bx, gy + gh - pk * gh - 1, bw - 2, 1);
            }
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(gx, gy + gh, gw, 1);
            for (const [b, label] of [[0, "40"], [4, "180"], [8, "800"], [12, "3.6k"], [15, "11k"]]) {
                text(ctx, label, gx + b * bw + bw / 2, gy + gh + 11, 8, C.dim, "center");
            }
        }

        /* The time of a block on the audio thread (average and worst per report) against the time a block lasts */
        drawThread(ctx, x, y, w, h, budget, tNow) {
            const last = this.meters[this.meters.length - 1] || {};
            const load = budget ? (last.blockMs || 0) / budget : 0;
            this.box(ctx, x, y, w, h, "AUDIO THREAD", "LOAD " + (load * 100).toFixed(1) + "%  10 S");
            const gx = x + 34, gy = y + 22, gw = w - 44, gh = Math.max(30, h - 80);
            const t0 = tNow - WINDOW, X = (t) => gx + (t - t0) / WINDOW * gw;
            const pts = this.meters.filter((r) => r.t >= t0 && r.t <= tNow);
            const worst = pts.reduce((a, r) => Math.max(a, r.blockMaxMs || 0), 0);
            /* The scale follows the blocks ; the budget is drawn when it's in it, else told */
            const max = Math.max(0.5, worst * 1.4);
            const Y = (ms) => gy + gh - clamp(ms / max, 0, 1) * gh;
            if (budget && budget <= max) {
                ctx.fillStyle = hexA(C.red, 0.6);
                ctx.fillRect(gx, Math.round(Y(budget)), gw, 1);
                text(ctx, "BUDGET " + budget.toFixed(2) + " ms", gx + gw, Y(budget) - 3, 8, C.red, "right");
            } else if (budget) {
                text(ctx, "BUDGET " + budget.toFixed(2) + " ms \u2191", gx + gw, gy + 8, 8, C.red, "right");
            }
            for (const f of [0.5, 1]) {
                ctx.fillStyle = C.faint;
                ctx.fillRect(gx, Math.round(gy + gh - f * gh), gw, 1);
                text(ctx, (max * f).toFixed(2), gx - 4, gy + gh - f * gh + 3, 8, C.dim, "right");
            }
            text(ctx, "0", gx - 4, gy + gh + 3, 8, C.dim, "right");
            /* The clock of the audio thread can be coarse (1 ms) : the average is smoothed over 5 reports */
            const line = (key, col, width, smooth) => {
                if (pts.length < 2) return;
                ctx.strokeStyle = col;
                ctx.lineWidth = width;
                ctx.beginPath();
                pts.forEach((r, i) => {
                    let v = r[key] || 0;
                    if (smooth) {
                        const a = Math.max(0, i - smooth + 1);
                        v = pts.slice(a, i + 1).reduce((acc, q) => acc + (q[key] || 0), 0) / (i - a + 1);
                    }
                    const px = X(r.t), py = Y(v);
                    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
                });
                ctx.stroke();
            };
            line("blockMaxMs", hexA(C.amber, 0.7), 1);
            line("blockMs", C.cyan, 1.5, 5);
            /* The voices, under the graph */
            const vy = gy + gh + 8, vh = h - (vy - y) - 22;
            text(ctx, "VOICES", gx - 4, vy + vh, 8, C.dim, "right");
            const vmax = Math.max(8, ...pts.map((r) => r.voices || 0));
            for (const r of pts) {
                const vh2 = (r.voices || 0) / vmax * vh;
                ctx.fillStyle = hexA(C.violet, 0.6);
                ctx.fillRect(X(r.t), vy + vh - vh2, 2, vh2);
            }
            text(ctx, String(last.voices || 0), gx + gw, vy + 8, 9, C.violet, "right");
            let lx = x + 8;
            for (const [k, col] of [["AVERAGE MS", C.cyan], ["WORST MS", C.amber], ["VOICES", C.violet]]) {
                ctx.fillStyle = col;
                ctx.fillRect(lx, y + h - 9, 8, 2);
                text(ctx, k, lx + 12, y + h - 5, 8, C.dim);
                lx += textWidth(ctx, k, 8) + 26;
            }
            text(ctx, "worst " + worst.toFixed(2) + " ms", x + w - 6, y + h - 5, 8, C.dim, "right");
        }

        /* What was asked, one lane per bus, over 10 s */
        drawLanes(ctx, x, y, w, h, tNow) {
            this.box(ctx, x, y, w, h, "WHAT PLAYED", "10 S");
            const gx = x + 54, gw = w - 64, top = y + 20, lh = Math.max(16, (h - 30) / BUSES.length);
            const t0 = tNow - WINDOW, X = (t) => gx + (t - t0) / WINDOW * gw;
            this.laneHits = [];
            BUSES.forEach((b, i) => {
                const ly = top + i * lh;
                ctx.fillStyle = i % 2 ? "rgba(79,227,255,0.02)" : "rgba(79,227,255,0.04)";
                ctx.fillRect(gx, ly, gw, lh - 2);
                ctx.fillStyle = b.color;
                ctx.fillRect(x + 8, ly + lh / 2 - 4, 3, 8);
                text(ctx, b.label, x + 16, ly + lh / 2 + 3, 9, C.text);
                let lastLabel = -1e9;
                for (const e of this.events) {
                    if (e.bus != b.key || e.t < t0 || e.t > tNow) continue;
                    const ex = X(e.t), stop = e.op == "stop" || e.op == "stopAll";
                    ctx.fillStyle = stop ? C.red : b.color;
                    ctx.fillRect(Math.round(ex), ly + 2, e.op == "loop" ? 3 : 2, lh - 6);
                    if (ex - lastLabel > 70 && ex + 4 < gx + gw - 20) {
                        text(ctx, (stop ? "■ " : e.op == "loop" ? "↻ " : "") + e.name, ex + 4, ly + lh / 2 + 3, 9, stop ? C.red : C.text);
                        lastLabel = ex + Math.min(110, textWidth(ctx, e.name, 9));
                    }
                    this.laneHits.push({ x: ex - 3, y: ly, w: 7, h: lh, e });
                }
            });
            if (this.hover && this.hover.e) {
                const e = this.hover.e, lines = [[e.op.toUpperCase(), e.name], ["BUS", e.bus], ["AGO", ((tNow - e.t) / 1000).toFixed(2) + " s"]];
                if (e.detail) lines.push(["PARAMS", e.detail]);
                const bw = Math.max(180, ...lines.map(([, v]) => textWidth(ctx, v, 10) + 70));
                const bx = Math.min(this.hover.x + 10, x + w - bw - 4), by = this.hover.y + 12;
                ctx.fillStyle = "rgba(2,12,18,0.95)";
                ctx.fillRect(bx, by, bw, lines.length * 14 + 8);
                ctx.strokeStyle = C.line;
                ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, lines.length * 14 + 7);
                lines.forEach(([k, v], i) => {
                    text(ctx, k, bx + 6, by + 14 + i * 14, 9, C.dim);
                    text(ctx, v, bx + 62, by + 14 + i * 14, 10, C.text);
                });
            }
        }

        /* The loops that play : their name, their bus, for how long, and their parameters now */
        drawLoops(ctx, x, y, w, h, loops, engine) {
            /* The engine also counts the layers of the ambience and of the score, and the loops started before the link */
            this.box(ctx, x, y, w, h, "LOOPS", loops.length + " SEEN  " + engine + " IN THE ENGINE");
            if (!loops.length) {
                text(ctx, engine ? "started before the inspector was linked" : "none", x + w / 2, y + h / 2, 10, C.dim, "center");
                return;
            }
            const rows = Math.floor((h - 24) / 30);
            loops.slice(0, rows).forEach((l, i) => {
                const ry = y + 20 + i * 30, b = BUSES.find((q) => q.key == l.bus) || BUSES[0];
                ctx.fillStyle = hexA(b.color, 0.08);
                ctx.fillRect(x + 6, ry, w - 12, 27);
                ctx.fillStyle = b.color;
                ctx.fillRect(x + 6, ry, 2, 27);
                text(ctx, l.name, x + 14, ry + 11, 11, C.hi);
                text(ctx, b.label + "  " + l.age.toFixed(1) + " s  " + l.sets + " set", x + w - 10, ry + 11, 9, C.dim, "right");
                let d = l.detail || "";
                while (d.length > 3 && textWidth(ctx, d, 9) > w - 26) d = d.slice(0, -2);
                text(ctx, d, x + 14, ry + 23, 9, C.text);
            });
            if (loops.length > rows) text(ctx, "+" + (loops.length - rows) + " more", x + w - 10, y + h - 6, 9, C.dim, "right");
        }

        mouse(type, x, y) {
            if (type == "move") {
                const hit = (this.laneHits || []).find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
                this.hover = hit ? { e: hit.e, x, y } : null;
            } else if (type == "leave") {
                this.hover = null;
            }
            return true;
        }
    }

    window.SoundView = SoundView;
})();
