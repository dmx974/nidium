/*
 * Analog Rack: the displays. Vector only, drawn on the 2D context of their element, with the screens of the
 * plugin kit (demos/audio/lib/plugin-ui.js).
 *
 *   <pk-rack-curve>      the transfer curves of the tube stages (static), the dot at the level of the input
 *   <pk-rack-harmonics>  the harmonics a sine at the level of the input gets from the curves (an FFT of them)
 *   <pk-rack-eq>         the master EQ: its curve, its bands (dragged, the wheel for Q), the live spectrum
 *   <pk-rack-gr>         the gain reduction of the 3 bands and of the limiter, the last 8 seconds
 *   <pk-rack-loudness>   LUFS momentary, short term, integrated, the true peak, the history of the short term
 *   <pk-rack-scope>      the output, and the live amounts of the colour modules
 *
 * They read globalThis.Rack (set by app.js): the instance of the DSP on the main thread (Rack.ui, the same code as
 * the audio thread's, for the curves), the last meters (Rack.meter), the spectrum and the scope.
 */
(function() {
    "use strict";
    const PUI = globalThis.PluginUI, draw = PUI.draw;
    const TAU = Math.PI * 2;
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const dbOf = (v) => v > 1e-9 ? 20 * Math.log10(v) : -180;

    const FONT = "Consolas";
    function text(ctx, s, x, y, color, size, align, base) {
        ctx.fontSize = size || 10;
        ctx.fontFamily = FONT;
        ctx.fontStyle = "normal";
        ctx.textAlign = align || "left";
        ctx.textBaseline = base || "middle";
        ctx.fillStyle = color;
        ctx.fillText(s, x, y);
    }
    function line(ctx, x0, y0, x1, y1, color, width) {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = width || 1;
        ctx.strokeStyle = color;
        ctx.stroke();
    }

    /* The base: a screen of the kit, growing with its parent (style from the attributes) */
    class View extends PUI.Control {
        get interactive() {
            return false;
        }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 1;
        }
        get rack() {
            return globalThis.Rack;
        }
        // The screen and its inner rectangle (where the content goes)
        screen(ctx, w, h) {
            draw.screen(ctx, 0, 0, w, h, this.th, 5);
            return { x: 8, y: 8, w: w - 16, h: h - 16 };
        }
        title(ctx, s, x, y) {
            text(ctx, s, x, y, PUI.alpha(this.th.screenInk, 0.55), 10, "left", "top");
        }
    }
    require("ElementsStyles").ElementStyle.Inherit(View);
    PUI.RackView = View;

    /* {{{ A label: text drawn in the font of the kit (size, color, weight), its width from its text */
    class Label extends PUI.Control {
        static get props() {
            return {
                caption: { type: String, default: "", layout: true },
                size:    { type: Number, default: 11, layout: true },
                color:   { type: String, default: "" },
                strong:  { type: Boolean, default: true, layout: true },
                spacing: { type: Number, default: 0, layout: true }
            };
        }
        get interactive() {
            return false;
        }
        measure() {
            const t = this.th;
            const w = UI.measureText(this.caption, { fontSize: this.size, fontFamily: this.strong ? t.fontStrong : t.font });
            this.style.width = Math.ceil(w + this.spacing * this.caption.length) + 2;
            this.style.height = Math.ceil(this.size * 1.5);
        }
        paint(ctx, w, h) {
            const t = this.th;
            PUI.font(ctx, t, this.size, this.strong);
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = this.color || t.ink;
            if (!this.spacing) { ctx.fillText(this.caption, 1, h / 2); return; }
            let x = 1;
            for (const c of this.caption) { ctx.fillText(c, x, h / 2); x += ctx.measureText(c).width + this.spacing; }
        }
    }
    PUI.define("rack-label", Label);
    /* }}} */

    /* {{{ Transfer curves */
    class Curve extends View {
        static get props() {
            return { color: { type: String, default: "#ffb347" }, color2: { type: String, default: "#6ec8ff" } };
        }
        paint(ctx, w, h) {
            const R = this.rack, t = this.th;
            const r = this.screen(ctx, w, h);
            if (!R || !R.ui) return;
            const ui = R.ui, M = R.meter;
            const side = ui.get("tube.ms") > 0.5 ? "S" : "R", mid = ui.get("tube.ms") > 0.5 ? "M" : "L";
            const X = 1.6;          // the input goes from -X to X
            const sx = (x) => r.x + (x + X) / (2 * X) * r.w;
            const sy = (y) => r.y + r.h / 2 - y / X * r.h / 2;
            // grid
            for (let g = -1.5; g <= 1.5; g += 0.5) {
                const c = g == 0 ? PUI.alpha(t.screenInk, 0.25) : PUI.alpha(t.screenInk, 0.07);
                line(ctx, sx(g), r.y, sx(g), r.y + r.h, c);
                line(ctx, r.x, sy(g), r.x + r.w, sy(g), c);
            }
            ctx.setLineDash && ctx.setLineDash([3, 4]);
            line(ctx, sx(-X), sy(-X), sx(X), sy(X), PUI.alpha(t.screenInk, 0.2));
            ctx.setLineDash && ctx.setLineDash([]);
            const N = Math.max(40, Math.min(220, Math.round(r.w / 2)));
            const plot = (ch, stage, color, width) => {
                ctx.beginPath();
                for (let i = 0; i <= N; i++) {
                    const x = -X + 2 * X * i / N;
                    const y = clamp(ui.curve(ch, stage, x), -X, X);
                    if (i == 0) ctx.moveTo(sx(x), sy(y)); else ctx.lineTo(sx(x), sy(y));
                }
                ctx.lineWidth = width;
                ctx.strokeStyle = color;
                ctx.stroke();
            };
            const twoCurves = ui.get("tube.link") < 0.5;
            plot("m", "pentode", PUI.alpha(this.color, 0.35), 1);
            plot("m", "triode", PUI.alpha(this.color, 0.35), 1);
            if (twoCurves) plot("s", "all", PUI.alpha(this.color2, 0.9), 1.5);
            ctx.shadowColor = this.color;
            ctx.shadowBlur = 6;
            plot("m", "all", this.color, 2);
            ctx.shadowBlur = 0;
            ctx.shadowColor = "rgba(0,0,0,0)";
            // the dots at the level of the input (peak of the last report)
            if (M) {
                const dot = (ch, lv, color) => {
                    const x = clamp(lv, 0, X);
                    if (x < 0.002) return;
                    const y = clamp(ui.curve(ch, "all", x), -X, X), y2 = clamp(ui.curve(ch, "all", -x), -X, X);
                    ctx.fillStyle = color;
                    ctx.shadowColor = color; ctx.shadowBlur = 10;
                    ctx.beginPath(); ctx.arc(sx(x), sy(y), 3.5, 0, TAU); ctx.fill();
                    ctx.beginPath(); ctx.arc(sx(-x), sy(y2), 3.5, 0, TAU); ctx.fill();
                    ctx.shadowBlur = 0; ctx.shadowColor = "rgba(0,0,0,0)";
                };
                dot("m", M.curve[0], "#fff3d6");
                if (twoCurves) dot("s", M.curve[2], "#d6f0ff");
            }
            this.title(ctx, "TRANSFER", r.x + 2, r.y);
            text(ctx, mid + " pentode > triode", r.x + 2, r.y + r.h - 6, PUI.alpha(this.color, 0.9), 10);
            if (twoCurves) text(ctx, side, r.x + r.w - 2, r.y + r.h - 6, this.color2, 10, "right");
        }
    }
    PUI.define("rack-curve", Curve);
    /* }}} */

    /* {{{ Harmonics: an FFT of one period of a sine through the static curve */
    const HN = 512, HK = 12;
    const hRe = new Float64Array(HN), hIm = new Float64Array(HN);
    function harmonics(ui, ch, level, out) {
        for (let i = 0; i < HN; i++) { hRe[i] = ui.curve(ch, "all", level * Math.sin(TAU * i / HN)); hIm[i] = 0; }
        ui.fft(hRe, hIm, HN, false);
        for (let k = 1; k <= HK; k++) out[k - 1] = 2 * Math.hypot(hRe[k], hIm[k]) / HN;
        return out;
    }
    class Harmonics extends View {
        static get props() {
            return { color: { type: String, default: "#ffb347" }, color2: { type: String, default: "#6ec8ff" } };
        }
        constructor(a) {
            super(a);
            this.hm = new Float64Array(HK); this.hs = new Float64Array(HK);
            this.level = 0.25;
        }
        paint(ctx, w, h) {
            const R = this.rack, t = this.th;
            const r = this.screen(ctx, w, h);
            if (!R || !R.ui) return;
            const ui = R.ui, M = R.meter;
            // the level of the input: the last peak, with a floor (a quiet input still shows the curve)
            const lv = M ? Math.max(0.05, Math.min(1.5, M.curve[0])) : 0.25;
            this.level += (lv - this.level) * 0.3;
            const two = ui.get("tube.link") < 0.5;
            harmonics(ui, "m", this.level, this.hm);
            if (two) harmonics(ui, "s", this.level, this.hs);
            const top = r.y + 16, bottom = r.y + r.h - 14, FLOOR = -100;
            const ref = this.hm[0] || 1e-9;
            const yOf = (v) => top + (bottom - top) * clamp(dbOf(v / ref) / FLOOR, 0, 1);
            for (let d = 0; d >= FLOOR; d -= 20) {
                const y = top + (bottom - top) * d / FLOOR;
                line(ctx, r.x + 22, y, r.x + r.w, y, PUI.alpha(t.screenInk, d == 0 ? 0.18 : 0.06));
                text(ctx, String(d), r.x + 18, y, PUI.alpha(t.screenInk, 0.4), 9, "right");
            }
            const bw = (r.w - 26) / HK;
            let thd = 0;
            for (let k = 0; k < HK; k++) {
                const x = r.x + 26 + k * bw;
                const y = yOf(this.hm[k]);
                if (k > 0) thd += this.hm[k] * this.hm[k];
                const g = ctx.createLinearGradient(0, y, 0, bottom);
                g.addColorStop(0, k == 0 ? PUI.alpha(t.screenInk, 0.8) : this.color);
                g.addColorStop(1, PUI.alpha(k == 0 ? t.screenInk : this.color, 0.15));
                ctx.fillStyle = g;
                ctx.fillRect(x + 2, y, (two ? bw / 2 : bw) - 3, Math.max(1, bottom - y), 1);
                if (two) {
                    const y2 = yOf(this.hs[k]);
                    ctx.fillStyle = PUI.alpha(this.color2, 0.8);
                    ctx.fillRect(x + bw / 2, y2, bw / 2 - 3, Math.max(1, bottom - y2), 1);
                }
                text(ctx, String(k + 1), x + bw / 2, bottom + 7, PUI.alpha(t.screenInk, 0.45), 9, "center");
            }
            thd = Math.sqrt(thd) / ref;
            this.title(ctx, "HARMONICS", r.x + 2, r.y);
            text(ctx, "THD " + (thd * 100).toFixed(thd < 0.1 ? 2 : 1) + " %  @ " + dbOf(this.level).toFixed(0) + " dBFS",
                 r.x + r.w - 2, r.y + 5, this.color, 10, "right");
            this.thd = thd;
        }
    }
    PUI.define("rack-harmonics", Harmonics);
    /* }}} */

    /* {{{ Master EQ, with the live spectrum */
    const FMIN = 20, FMAX = 20000, EQR = 15;
    class EQ extends View {
        static get props() {
            return { color: { type: String, default: "#5ee8e1" } };
        }
        get interactive() {
            return true;
        }
        constructor(a) {
            super(a);
            this.active = -1;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                const b = this.active >= 0 ? this.active : this.hover;
                if (b === undefined || b < 0) return;
                const ui = this.rack.ui, k = "meq." + b + ".q";
                const q = clamp(ui.get(k) * Math.pow(1.08, -(e.relY || 0) / 20), 0.2, 8);
                this.emit("band", { key: k, value: q });
            });
            this.on("dblclick", (e) => {
                const b = this.pick(e.layerX, e.layerY);
                if (b >= 0) this.emit("band", { key: "meq." + b + ".on", value: this.rack.ui.get("meq." + b + ".on") > 0.5 ? 0 : 1 });
            });
            this.on("mousemove", (e) => {
                const b = this.pick(e.layerX, e.layerY);
                if (b !== this.hover) { this.hover = b; this.requestPaint(); }
            });
        }
        fx(f) { const r = this._r; return r.x + Math.log(f / FMIN) / Math.log(FMAX / FMIN) * r.w; }
        xf(x) { const r = this._r; return FMIN * Math.pow(FMAX / FMIN, clamp((x - r.x) / r.w, 0, 1)); }
        gy(g) { const r = this._r; return r.y + r.h / 2 - g / EQR * (r.h / 2 - 8); }
        yg(y) { const r = this._r; return clamp((r.y + r.h / 2 - y) / (r.h / 2 - 8) * EQR, -EQR, EQR); }
        handle(b) {
            const ui = this.rack.ui;
            const f = ui.get("meq." + b + ".freq"), g = b == 0 ? 0 : ui.get("meq." + b + ".gain");
            return { x: this.fx(f), y: this.gy(g), on: ui.get("meq." + b + ".on") > 0.5 };
        }
        pick(x, y) {
            if (!this._r || !this.rack) return -1;
            let best = -1, bd = 16 * 16;
            for (let b = 0; b < 6; b++) {
                const p = this.handle(b), d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
                if (d < bd) { bd = d; best = b; }
            }
            return best;
        }
        onPointerDown(e) {
            this.active = this.pick(e.layerX, e.layerY);
            if (this.active >= 0) { const p = this.handle(this.active); this._x0 = p.x; this._y0 = p.y; }
            this.requestPaint();
        }
        onPointerMove(dx, dy) {
            const b = this.active;
            if (b < 0) return;
            const fine = PUI.fine() ? 0.2 : 1;
            const f = this.xf(this._x0 + dx * fine), g = this.yg(this._y0 + dy * fine);
            this.emit("band", { key: "meq." + b + ".freq", value: Math.round(f * 10) / 10 });
            if (b > 0) this.emit("band", { key: "meq." + b + ".gain", value: Math.round(g * 10) / 10 });
        }
        onPointerUp() {
            this.active = -1;
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const R = this.rack, t = this.th;
            const r = this._r = this.screen(ctx, w, h);
            if (!R || !R.ui) return;
            const ui = R.ui;
            // grid
            for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
                const x = this.fx(f);
                line(ctx, x, r.y, x, r.y + r.h, PUI.alpha(t.screenInk, 0.07));
                text(ctx, f >= 1000 ? f / 1000 + "k" : String(f), x + 2, r.y + r.h - 5, PUI.alpha(t.screenInk, 0.35), 9);
            }
            for (let g = -12; g <= 12; g += 6) {
                const y = this.gy(g);
                line(ctx, r.x, y, r.x + r.w, y, PUI.alpha(t.screenInk, g == 0 ? 0.2 : 0.07));
                text(ctx, (g > 0 ? "+" : "") + g, r.x + r.w - 2, y - 6, PUI.alpha(t.screenInk, 0.35), 9, "right");
            }
            // spectrum of the output (dBFS, -96 at the bottom, 0 at the top), filled
            const S = R.spectrum;
            if (S && S.length) {
                const n = S.length, sr = R.sampleRate || 48000, binHz = sr / 2 / (n - 1);
                const sy = (d) => r.y + r.h * clamp(-d / 96, 0, 1);
                ctx.beginPath();
                ctx.moveTo(r.x, r.y + r.h);
                const step = 2;
                for (let x = 0; x <= r.w; x += step) {
                    const f0 = this.xf(r.x + x - step / 2), f1 = this.xf(r.x + x + step / 2);
                    let b0 = Math.floor(f0 / binHz), b1 = Math.max(b0, Math.ceil(f1 / binHz));
                    let m = -200;
                    for (let b = b0; b <= b1 && b < n; b++) if (S[b] > m) m = S[b];
                    // a slope of 4.5 dB per octave, as analysers show music
                    m += 4.5 * Math.log2(Math.max(20, (f0 + f1) / 2) / 1000);
                    ctx.lineTo(r.x + x, sy(m));
                }
                ctx.lineTo(r.x + r.w, r.y + r.h);
                ctx.closePath();
                const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
                g.addColorStop(0, PUI.alpha(this.color, 0.35));
                g.addColorStop(1, PUI.alpha(this.color, 0.03));
                ctx.fillStyle = g;
                ctx.fill();
            }
            // the EQ curve
            ctx.beginPath();
            for (let x = 0; x <= r.w; x += 2) {
                const y = this.gy(clamp(ui.masterEqResponse(this.xf(r.x + x)), -EQR - 2, EQR + 2));
                if (x == 0) ctx.moveTo(r.x + x, y); else ctx.lineTo(r.x + x, y);
            }
            ctx.lineWidth = 2;
            ctx.strokeStyle = ui.get("meq.on") > 0.5 ? "#ffffff" : PUI.alpha("#ffffff", 0.3);
            ctx.shadowColor = this.color; ctx.shadowBlur = 8;
            ctx.stroke();
            ctx.shadowBlur = 0; ctx.shadowColor = "rgba(0,0,0,0)";
            // the bands
            const names = ["CUT", "LOW", "1", "2", "3", "HIGH"];
            for (let b = 0; b < 6; b++) {
                const p = this.handle(b), hot = b == this.active || b == this.hover;
                ctx.beginPath(); ctx.arc(p.x, p.y, hot ? 8 : 6.5, 0, TAU);
                ctx.fillStyle = p.on ? PUI.alpha(this.color, hot ? 0.95 : 0.75) : PUI.alpha(t.screenInk, 0.15);
                ctx.fill();
                ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.stroke();
                text(ctx, names[b], p.x, p.y - 15, p.on ? t.screenInk : PUI.alpha(t.screenInk, 0.35), 9, "center");
            }
            const hb = this.active >= 0 ? this.active : this.hover;
            if (hb !== undefined && hb >= 0) {
                const f = ui.get("meq." + hb + ".freq"), g = ui.get("meq." + hb + ".gain"), q = ui.get("meq." + hb + ".q");
                text(ctx, PUI.formatValue(f, "Hz") + (hb ? "  " + (g > 0 ? "+" : "") + g.toFixed(1) + " dB" : "") + "  Q " + q.toFixed(2),
                     r.x + r.w / 2, r.y + 5, t.screenInk, 10, "center");
            }
            this.title(ctx, "EQ  " + (ui.get("meq.linear") > 0.5 ? "LINEAR PHASE" : "MINIMUM PHASE"), r.x + 2, r.y);
        }
    }
    PUI.define("rack-eq", EQ);
    /* }}} */

    /* {{{ Gain reduction, the last seconds */
    const GRN = 240;
    class GR extends View {
        constructor(a) {
            super(a);
            this.hist = [new Float32Array(GRN), new Float32Array(GRN), new Float32Array(GRN), new Float32Array(GRN)];
            this.pos = 0;
            this.colors = ["#ff8a5c", "#ffd166", "#7ee8a1", "#ffffff"];
        }
        push(values) {
            for (let i = 0; i < 4; i++) this.hist[i][this.pos] = values[i] || 0;
            this.pos = (this.pos + 1) % GRN;
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const t = this.th;
            const r = this.screen(ctx, w, h);
            const RANGE = 12, barW = 64;
            const gw = r.w - barW - 6;
            const y = (d) => r.y + 14 + (r.h - 14) * clamp(d / RANGE, 0, 1);
            for (let d = 0; d <= RANGE; d += 3) {
                line(ctx, r.x, y(d), r.x + gw, y(d), PUI.alpha(t.screenInk, d == 0 ? 0.2 : 0.06));
                text(ctx, "-" + d, r.x + gw - 2, y(d) - 5, PUI.alpha(t.screenInk, 0.3), 8, "right");
            }
            for (let i = 0; i < 4; i++) {
                const hst = this.hist[i];
                ctx.beginPath();
                for (let k = 0; k < GRN; k++) {
                    const v = hst[(this.pos + k) % GRN];
                    const x = r.x + k / (GRN - 1) * gw;
                    if (k == 0) ctx.moveTo(x, y(v)); else ctx.lineTo(x, y(v));
                }
                ctx.lineWidth = i == 3 ? 1.6 : 1.2;
                ctx.strokeStyle = PUI.alpha(this.colors[i], i == 3 ? 0.95 : 0.8);
                ctx.stroke();
            }
            // the bars of now
            const names = ["LO", "MID", "HI", "LIM"];
            const bw = barW / 4;
            for (let i = 0; i < 4; i++) {
                const v = this.hist[i][(this.pos + GRN - 1) % GRN];
                const x = r.x + gw + 6 + i * bw;
                ctx.fillStyle = PUI.alpha(t.screenInk, 0.06);
                ctx.fillRect(x + 1, y(0), bw - 3, y(RANGE) - y(0));
                ctx.fillStyle = this.colors[i];
                ctx.fillRect(x + 1, y(0), bw - 3, y(v) - y(0));
                text(ctx, names[i], x + bw / 2 - 1, r.y + 5, PUI.alpha(this.colors[i], 0.9), 8, "center");
            }
            this.title(ctx, "GAIN REDUCTION", r.x + 2, r.y);
        }
    }
    PUI.define("rack-gr", GR);
    /* }}} */

    /* {{{ Loudness */
    const LN = 300;
    class Loudness extends View {
        static get props() {
            return { target: { type: Number, default: -14 }, color: { type: String, default: "#5ee8e1" } };
        }
        constructor(a) {
            super(a);
            this.hist = new Float32Array(LN).fill(-70); this.histM = new Float32Array(LN).fill(-70); this.pos = 0;
            this.values = { m: -70, s: -70, i: -70, tp: -70 };
        }
        push(m, s, i, tp) {
            this.hist[this.pos] = s; this.histM[this.pos] = m; this.pos = (this.pos + 1) % LN;
            this.values.m = m; this.values.s = s; this.values.i = i; this.values.tp = Math.max(tp, this.values.tp - 0.15);
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const t = this.th, V = this.values;
            const r = this.screen(ctx, w, h);
            const colW = Math.min(150, r.w * 0.42);
            // numbers
            const row = (label, v, y, big) => {
                text(ctx, label, r.x + 2, y, PUI.alpha(t.screenInk, 0.5), 9);
                const s = v <= -69.9 ? "-inf" : v.toFixed(1);
                text(ctx, s, r.x + colW - 4, y, big ? t.screenInk : PUI.alpha(t.screenInk, 0.85), big ? 22 : 13, "right");
            };
            const lh = Math.min(34, (r.h - 16) / 4);
            row("SHORT", V.s, r.y + 18 + lh * 0.3, true);
            row("MOMENT", V.m, r.y + 18 + lh * 1.3, false);
            row("INTEGR", V.i, r.y + 18 + lh * 2.1, false);
            text(ctx, "TRUE PEAK", r.x + 2, r.y + 18 + lh * 2.9, PUI.alpha(t.screenInk, 0.5), 9);
            text(ctx, (V.tp <= -69.9 ? "-inf" : V.tp.toFixed(1)) + " dBTP", r.x + colW - 4, r.y + 18 + lh * 2.9,
                 V.tp > -1 ? "#ff6a7a" : PUI.alpha(t.screenInk, 0.85), 12, "right");
            // history of the short term (and momentary, thin)
            const gx = r.x + colW + 8, gw = r.w - colW - 8, LO = -40, HI = 0;
            const yv = (v) => r.y + 12 + (r.h - 12) * clamp((HI - v) / (HI - LO), 0, 1);
            for (let d = HI; d >= LO; d -= 10) {
                line(ctx, gx, yv(d), gx + gw, yv(d), PUI.alpha(t.screenInk, 0.06));
                text(ctx, String(d), gx + gw - 2, yv(d) - 5, PUI.alpha(t.screenInk, 0.3), 8, "right");
            }
            ctx.setLineDash && ctx.setLineDash([4, 3]);
            line(ctx, gx, yv(this.target), gx + gw, yv(this.target), PUI.alpha("#ffd166", 0.7));
            ctx.setLineDash && ctx.setLineDash([]);
            text(ctx, "TARGET " + this.target, gx + 4, yv(this.target) - 6, PUI.alpha("#ffd166", 0.8), 8);
            const curve = (arr, color, width, fill) => {
                ctx.beginPath();
                for (let k = 0; k < LN; k++) {
                    const x = gx + k / (LN - 1) * gw, y = yv(arr[(this.pos + k) % LN]);
                    if (k == 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                }
                if (fill) {
                    ctx.lineTo(gx + gw, r.y + r.h); ctx.lineTo(gx, r.y + r.h); ctx.closePath();
                    const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
                    g.addColorStop(0, PUI.alpha(color, 0.35)); g.addColorStop(1, PUI.alpha(color, 0.02));
                    ctx.fillStyle = g; ctx.fill();
                } else { ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke(); }
            };
            curve(this.histM, PUI.alpha(t.screenInk, 0.35), 1, false);
            curve(this.hist, this.color, 0, true);
            curve(this.hist, this.color, 1.6, false);
            this.title(ctx, "LOUDNESS  LUFS", r.x + 2, r.y);
        }
    }
    PUI.define("rack-loudness", Loudness);
    /* }}} */

    /* {{{ Scope: the output, and the amount of each colour module (flux included) */
    class Scope extends View {
        static get props() {
            return { color: { type: String, default: "#e0a050" } };
        }
        paint(ctx, w, h) {
            const R = this.rack, t = this.th;
            const r = this.screen(ctx, w, h);
            if (!R) return;
            const S = R.scope, M = R.meter;
            line(ctx, r.x, r.y + r.h * 0.4, r.x + r.w, r.y + r.h * 0.4, PUI.alpha(t.screenInk, 0.1));
            if (S && S.length) {
                const n = Math.min(S.length, 1024), off = S.length - n;
                ctx.beginPath();
                for (let i = 0; i < n; i++) {
                    const x = r.x + i / (n - 1) * r.w, y = r.y + r.h * 0.4 - clamp(S[off + i], -1, 1) * r.h * 0.36;
                    if (i == 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                }
                ctx.lineWidth = 1.3;
                ctx.strokeStyle = this.color;
                ctx.shadowColor = this.color; ctx.shadowBlur = 6;
                ctx.stroke();
                ctx.shadowBlur = 0; ctx.shadowColor = "rgba(0,0,0,0)";
            }
            if (M && M.colour) {
                const names = ["NOISE", "WOBBLE", "DISTORT", "DIGITAL", "SPACE", "MAGNETIC"];
                const bw = r.w / 6, y0 = r.y + r.h * 0.8;
                for (let i = 0; i < 6; i++) {
                    const x = r.x + i * bw;
                    ctx.fillStyle = PUI.alpha(t.screenInk, 0.08);
                    ctx.fillRect(x + 3, y0, bw - 6, 5, 2);
                    ctx.fillStyle = this.color;
                    ctx.fillRect(x + 3, y0, (bw - 6) * clamp(M.colour[i], 0, 1), 5, 2);
                    text(ctx, names[i], x + bw / 2, y0 + 13, PUI.alpha(t.screenInk, 0.5), 8, "center");
                }
            }
            this.title(ctx, "OUTPUT", r.x + 2, r.y);
        }
    }
    PUI.define("rack-scope", Scope);
    /* }}} */
})();
