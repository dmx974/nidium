/*
 * The sample editor: the waveform of the sample of the current instrument, its loop (two handles to drag), where
 * each channel is reading it now, and for an XM instrument its volume and panning envelopes (points to drag, the
 * sustain point, the loop). What is changed is heard at once: the audio thread gets the new loop or the new
 * envelope.
 */
"use strict";

(function() {

const C = TK.C, HEAD = TK.HEAD;
const LOOPS = ["NO LOOP", "FORWARD", "PING-PONG"];

class SampleView {
    constructor(app, parent) {
        this.app = app;
        this.back = TK.layer(parent);
        this.over = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.sample = null;
        this.view = [0, 1];             // the part of the sample that is shown, in frames
        this.dirty = true;
        this.drag = null;
        this.cursors = false;
        this.peaks = null;
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.back, x, y, w, h);
        TK.place(this.over, x, y, w, h);
        this.dirty = true;
    }

    get box() { return { x: 8, y: HEAD + 4, w: this.w - 16, h: this.h - HEAD - 26 }; }

    setSample(s) {
        this.sample = s && s.pcm && s.length ? s : null;
        this.view = [0, this.sample ? this.sample.length : 1];
        this.dirty = true;
    }

    toX(frame) { const b = this.box; return b.x + (frame - this.view[0]) / (this.view[1] - this.view[0]) * b.w; }
    toFrame(x) { const b = this.box; return this.view[0] + (x - b.x) / b.w * (this.view[1] - this.view[0]); }

    frame() {
        const s = this.sample, b = this.box;
        if (this.dirty) {
            this.dirty = false;
            const ctx = TK.begin(this.back);
            TK.panel(ctx, 0, 0, this.w, this.h, "SAMPLE");
            ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
            ctx.fillRect(b.x, b.y, b.w, b.h);
            ctx.fillStyle = "rgba(120, 150, 255, 0.1)";
            ctx.fillRect(b.x, Math.round(b.y + b.h / 2), b.w, 1);
            TK.font(ctx, 10, TK.MONO, C.dim);
            if (!s) {
                ctx.fillText("no sample", b.x + 8, b.y + 16);
            } else {
                const mid = b.y + b.h / 2, amp = b.h / 2 - 2, span = this.view[1] - this.view[0], pcm = s.pcm;
                // the loop, under the wave
                if (s.loopType && s.loopLength > 0) {
                    const x0 = Math.max(b.x, this.toX(s.loopStart)), x1 = Math.min(b.x + b.w, this.toX(s.loopStart + s.loopLength));
                    if (x1 > x0) { ctx.fillStyle = TK.alpha(C.play, 0.09); ctx.fillRect(x0, b.y, x1 - x0, b.h); }
                }
                ctx.fillStyle = C.copper[1];
                if (span > b.w * 2) {
                    // more than two frames per pixel: the lowest and the highest of each column
                    const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
                    g.addColorStop(0, C.fx); g.addColorStop(0.5, C.copper[1]); g.addColorStop(1, C.fx);
                    ctx.fillStyle = g;
                    for (let px = 0; px < b.w; px++) {
                        const a = Math.floor(this.view[0] + px / b.w * span), e = Math.max(a + 1, Math.floor(this.view[0] + (px + 1) / b.w * span));
                        let lo = 1, hi = -1;
                        // a long sample: one frame in |skip| is enough for a picture
                        const skip = Math.max(1, Math.floor((e - a) / 48));
                        for (let i = a; i < e && i < s.length; i += skip) { const v = pcm[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
                        if (lo > hi) continue;
                        const y0 = mid - hi * amp, y1 = mid - lo * amp;
                        ctx.fillRect(b.x + px, y0, 1, Math.max(1, y1 - y0));
                    }
                } else {
                    ctx.strokeStyle = C.copper[1];
                    ctx.lineWidth = 1.3;
                    ctx.beginPath();
                    const a = Math.max(0, Math.floor(this.view[0])), e = Math.min(s.length - 1, Math.ceil(this.view[1]));
                    for (let i = a; i <= e; i++) { const x = this.toX(i), y = mid - pcm[i] * amp; if (i === a) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
                    ctx.stroke();
                }
                // the handles of the loop
                if (s.loopType && s.loopLength > 0) {
                    for (const [frame, label] of [[s.loopStart, "S"], [s.loopStart + s.loopLength, "E"]]) {
                        const x = Math.round(this.toX(frame));
                        if (x < b.x - 1 || x > b.x + b.w + 1) continue;
                        ctx.fillStyle = C.play;
                        ctx.fillRect(x, b.y, 1, b.h);
                        ctx.fillRect(label === "S" ? x : x - 9, b.y, 10, 11);
                        TK.font(ctx, 8, TK.SANS, "#000000");
                        ctx.fillText(label, (label === "S" ? x : x - 9) + 2.5, b.y + 9);
                    }
                }
                TK.font(ctx, 10, TK.MONO, C.text);
                const rate = s.c5speed ? s.c5speed + " Hz" : s.relNote !== undefined ? "rel " + s.relNote + " fine " + s.finetune : "fine " + (s.finetune > 7 ? s.finetune - 16 : s.finetune || 0);
                ctx.fillText(`${TK.pad(s.name || "", 24)}  ${s.length} frames  ${s.bits || 8} bit  vol ${s.volume}  ${rate}`, b.x, this.h - 8);
                ctx.fillStyle = s.loopType ? C.play : C.dim;
                ctx.textAlign = "right";
                ctx.fillText(s.loopType ? `${LOOPS[s.loopType]} ${s.loopStart} + ${s.loopLength}` : "NO LOOP  (click here to loop)", b.x + b.w, this.h - 8);
                ctx.textAlign = "left";
            }
        }
        // where the channels read it
        const r = this.app.audio.report;
        let any = false;
        if (s && r && this.app.sounding) {
            for (let c = 0; c < r.ch.length; c += 4) if (r.ch[c + 2] === s.id && r.ch[c + 3] >= 0) { any = true; break; }
        }
        if (!any && !this.cursors) return;
        this.cursors = any;
        const ctx = TK.begin(this.over);
        if (!any) return;
        const n = r.ch.length / 4;
        for (let c = 0; c < n; c++) {
            if (r.ch[c * 4 + 2] !== s.id) continue;
            const pos = r.ch[c * 4 + 3], x = this.toX(pos);
            if (pos < 0 || x < b.x || x > b.x + b.w) continue;
            ctx.fillStyle = TK.alpha(TK.channelColor(c, n, 0.7), 0.35 + 0.65 * Math.min(1, r.ch[c * 4] * 1.5));
            ctx.fillRect(Math.round(x), b.y, 2, b.h);
        }
    }

    // The loop changed: the interface and the audio thread make the playable sample again
    apply(props) {
        const s = this.sample;
        this.app.audio.sample(s.id, props, true);
        this.dirty = true;
        this.app.edited();
    }

    mouseDown(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const s = this.sample, b = this.box, x = e.x - this.x, y = e.y - this.y;
        if (!s) return true;
        if (y > b.y + b.h) {
            // the line under the wave: the kind of loop
            if (x > b.x + b.w - 260) {
                const type = (s.loopType + 1) % (this.app.song.type === "xm" ? 3 : 2);
                if (type && !s.loopLength) this.apply({ loopType: type, loopStart: 0, loopLength: s.length });
                else this.apply({ loopType: type, loopStart: s.loopStart, loopLength: s.loopLength || s.length });
            }
            return true;
        }
        if (s.loopType && s.loopLength > 0) {
            const xs = this.toX(s.loopStart), xe = this.toX(s.loopStart + s.loopLength);
            const ds = Math.abs(x - xs), de = Math.abs(x - xe);
            if (Math.min(ds, de) < 9) { this.drag = { kind: de <= ds ? "end" : "start" }; return true; }
        }
        this.drag = { kind: "pan", x: x, view: this.view.slice() };
        return true;
    }

    mouseMove(e) {
        const d = this.drag, s = this.sample;
        if (!d || !s) return false;
        const x = e.x - this.x;
        if (d.kind === "pan") {
            const span = d.view[1] - d.view[0];
            let a = d.view[0] - (x - d.x) / this.box.w * span;
            a = Math.max(0, Math.min(s.length - span, a));
            this.view = [a, a + span];
            this.dirty = true;
            return true;
        }
        const frame = Math.max(0, Math.min(s.length, Math.round(this.toFrame(x))));
        let start = s.loopStart, end = s.loopStart + s.loopLength;
        if (d.kind === "start") start = Math.min(frame, end - 2); else end = Math.max(frame, start + 2);
        if (this.app.song.type === "mod") { start &= ~1; end &= ~1; if (end - start < 2) end = start + 2; }
        if (start === s.loopStart && end - start === s.loopLength) return true;
        this.apply({ loopStart: start, loopLength: end - start, loopType: s.loopType });
        return true;
    }

    mouseUp() {
        const d = this.drag;
        this.drag = null;
        return !!d;
    }

    wheel(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const s = this.sample;
        if (!s) return true;
        // around the frame under the mouse
        const at = this.toFrame(e.x - this.x), span = this.view[1] - this.view[0];
        const next = Math.max(16, Math.min(s.length, span * (e.yrel > 0 ? 0.7 : 1 / 0.7)));
        let a = at - (at - this.view[0]) * next / span;
        a = Math.max(0, Math.min(s.length - next, a));
        this.view = [a, a + next];
        this.dirty = true;
        return true;
    }
}
TK.SampleView = SampleView;

/* {{{ Envelopes of an XM instrument */

class EnvelopeView {
    constructor(app, parent) {
        this.app = app;
        this.back = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.which = "volume";
        this.dirty = true;
        this.drag = -1;
        this.span = 325;
        this.buttons = [];
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.back, x, y, w, h);
        this.dirty = true;
    }

    get box() { return { x: 10, y: HEAD + 24, w: this.w - 20, h: this.h - HEAD - 34 }; }
    get instrument() { const s = this.app.song; return s && s.type === "xm" ? s.instruments[this.app.instrument] : null; }
    get envelope() { const i = this.instrument; return i ? i[this.which] : null; }

    frame() {
        if (!this.dirty) return;
        this.dirty = false;
        const ctx = TK.begin(this.back), b = this.box, song = this.app.song, ins = this.instrument, env = this.envelope;
        TK.panel(ctx, 0, 0, this.w, this.h, "ENVELOPE");
        this.buttons = [];
        if (!song || song.type !== "xm") {
            // no instrument in this format: what its samples have instead
            TK.font(ctx, 11, TK.SANS, C.dim);
            const lines = song && song.type === "s3m"
                ? ["Scream Tracker 3: a sample, its volume and its C2SPD", "(the rate that plays it as C-4). No envelope.", "", "Volume column: 00..40. Effects: A..Z."]
                : ["ProTracker: a sample, its volume and a finetune of", "sixteen steps. No envelope, no volume column.", "", "Effects: 0..F, E0..EF."];
            lines.forEach((l, i) => ctx.fillText(l, 12, HEAD + 22 + i * 16));
            return;
        }
        if (!ins || !env) { TK.font(ctx, 11, TK.SANS, C.dim); ctx.fillText("no instrument", 12, HEAD + 22); return; }
        // the switches above the curve
        const tabs = [["VOLUME", this.which === "volume", () => { this.which = "volume"; }], ["PANNING", this.which === "panning", () => { this.which = "panning"; }],
            ["ON", env.on, () => this.change((e) => { e.on = !e.on && e.points.length > 0; })],
            ["SUSTAIN", env.sustain >= 0, () => this.change((e) => { e.sustain = e.sustain >= 0 ? -1 : Math.min(1, e.points.length - 1); })],
            ["LOOP", env.loopStart >= 0, () => this.change((e) => { if (e.loopStart >= 0) { e.loopStart = e.loopEnd = -1; } else { e.loopStart = 0; e.loopEnd = e.points.length - 1; } })]];
        let x = 10;
        for (const [label, on, fn] of tabs) {
            const w = label.length * 6.2 + 14;
            ctx.fillStyle = on ? TK.alpha(C.vol, 0.18) : "rgba(255, 255, 255, 0.04)";
            ctx.fillRect(x, HEAD + 2, w, 16);
            ctx.strokeStyle = on ? C.vol : C.edge;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, HEAD + 2.5, w - 1, 15);
            TK.font(ctx, 9, TK.SANS, on ? C.vol : C.text);
            ctx.fillText(label, x + 7, HEAD + 13.5);
            this.buttons.push({ x: x, w: w, fn: fn });
            x += w + 4;
        }
        TK.font(ctx, 9, TK.MONO, C.dim);
        ctx.textAlign = "right";
        ctx.fillText("fade " + ins.fadeout, this.w - 10, HEAD + 14);
        ctx.textAlign = "left";

        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fillRect(b.x, b.y, b.w, b.h);
        const pts = env.points;
        if (this.drag < 0) this.span = Math.max(96, pts.length ? pts[pts.length - 1].x * 1.15 : 96);
        const px = (p) => b.x + p.x / this.span * b.w, py = (p) => b.y + b.h - p.y / 64 * b.h;
        ctx.fillStyle = "rgba(120, 150, 255, 0.07)";
        for (let i = 1; i < 4; i++) ctx.fillRect(b.x, Math.round(b.y + b.h * i / 4), b.w, 1);
        if (!pts.length) return;
        const col = env.on ? C.vol : C.dim;
        if (env.loopStart >= 0 && pts[env.loopEnd]) {
            ctx.fillStyle = TK.alpha(C.play, 0.1);
            ctx.fillRect(px(pts[env.loopStart]), b.y, Math.max(2, px(pts[env.loopEnd]) - px(pts[env.loopStart])), b.h);
        }
        ctx.beginPath();
        ctx.moveTo(px(pts[0]), b.y + b.h);
        for (const p of pts) ctx.lineTo(px(p), py(p));
        ctx.lineTo(px(pts[pts.length - 1]), b.y + b.h);
        ctx.fillStyle = TK.alpha(col, 0.12);
        ctx.fill();
        ctx.beginPath();
        pts.forEach((p, i) => { if (i) ctx.lineTo(px(p), py(p)); else ctx.moveTo(px(p), py(p)); });
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        pts.forEach((p, i) => {
            ctx.fillStyle = i === env.sustain ? C.cursor : col;
            ctx.fillRect(px(p) - 3, py(p) - 3, 6, 6);
            if (i === env.sustain) { ctx.fillRect(Math.round(px(p)), b.y, 1, b.h); }
        });
    }

    // Changes the envelope shown, and gives the new one to the audio thread
    change(fn) {
        const ins = this.instrument, env = this.envelope;
        if (!ins || !env) return;
        fn(env);
        this.app.audio.instrument(this.app.instrument, { [this.which]: { points: env.points.map((p) => ({ x: p.x, y: p.y })), on: env.on, sustain: env.sustain, loopStart: env.loopStart, loopEnd: env.loopEnd } });
        this.dirty = true;
        this.app.edited();
    }

    mouseDown(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const x = e.x - this.x, y = e.y - this.y, b = this.box, env = this.envelope;
        if (y < b.y) {
            for (const bt of this.buttons) if (x >= bt.x && x < bt.x + bt.w && y >= HEAD + 2) { bt.fn(); this.dirty = true; break; }
            return true;
        }
        if (!env) return true;
        const pts = env.points;
        let best = -1, dist = 12;
        pts.forEach((p, i) => {
            const d = Math.hypot(b.x + p.x / this.span * b.w - x, b.y + b.h - p.y / 64 * b.h - y);
            if (d < dist) { dist = d; best = i; }
        });
        if (best < 0 && pts.length < 12 && pts.length) {
            // a new point where the curve is clicked
            const px = Math.round((x - b.x) / b.w * this.span), py = Math.max(0, Math.min(64, Math.round((b.y + b.h - y) / b.h * 64)));
            let at = pts.findIndex((p) => p.x > px);
            if (at < 0) at = pts.length;
            if (at > 0 && pts[at - 1].x < px) {
                this.change((en) => {
                    en.points.splice(at, 0, { x: px, y: py });
                    if (en.sustain >= at) en.sustain++;
                    if (en.loopStart >= at) en.loopStart++;
                    if (en.loopEnd >= at) en.loopEnd++;
                });
                best = at;
            }
        } else if (best > 0 && (e.which === 3 || this.app.mods.ctrl) && pts.length > 2) {
            // removed with the right button
            this.change((en) => {
                en.points.splice(best, 1);
                const fix = (v) => (v > best ? v - 1 : Math.min(v, en.points.length - 1));
                if (en.sustain >= 0) en.sustain = fix(en.sustain);
                if (en.loopStart >= 0) { en.loopStart = fix(en.loopStart); en.loopEnd = fix(en.loopEnd); }
            });
            return true;
        }
        this.drag = best;
        return true;
    }

    mouseMove(e) {
        if (this.drag < 0) return false;
        const env = this.envelope, b = this.box, i = this.drag;
        if (!env || !env.points[i]) { this.drag = -1; return false; }
        const x = e.x - this.x, y = e.y - this.y, pts = env.points;
        // a point stays between its neighbours; the first one stays at 0
        let nx = Math.round((x - b.x) / b.w * this.span);
        nx = i === 0 ? 0 : Math.max(pts[i - 1].x + 1, Math.min(i + 1 < pts.length ? pts[i + 1].x - 1 : 1024, nx));
        const ny = Math.max(0, Math.min(64, Math.round((b.y + b.h - y) / b.h * 64)));
        if (nx === pts[i].x && ny === pts[i].y) return true;
        this.change((en) => { en.points[i].x = nx; en.points[i].y = ny; });
        return true;
    }

    mouseUp() {
        const d = this.drag >= 0;
        this.drag = -1;
        if (d) this.dirty = true;
        return d;
    }
}
TK.EnvelopeView = EnvelopeView;

/* }}} */

})();
