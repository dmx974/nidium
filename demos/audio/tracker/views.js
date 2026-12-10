/*
 * The views around the pattern: an oscilloscope per channel, the spectrum and the meter of the master, the list of
 * positions of the song, the modules of the folder and the instruments.
 */
"use strict";

(function() {

const C = TK.C, HEAD = TK.HEAD;

/* {{{ Scopes: what each channel plays, from the samples the audio thread reports with each block */

class Scopes {
    constructor(app, parent) {
        this.app = app;
        this.back = TK.layer(parent);
        this.wave = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.cells = [];
        this.dirty = true;
        this.report = null;
        this.idle = 0;
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.back, x, y, w, h);
        TK.place(this.wave, x, y, w, h);
        this.grid();
    }

    grid() {
        const song = this.app.song, n = song ? song.channels : 4;
        const rows = n <= 8 ? 1 : n <= 16 ? 2 : n <= 24 ? 3 : 4, cols = Math.ceil(n / rows);
        const cw = (this.w - 8) / cols, ch = (this.h - HEAD - 4) / rows;
        this.cells = [];
        for (let i = 0; i < n; i++) this.cells.push({ x: 4 + (i % cols) * cw, y: HEAD + Math.floor(i / cols) * ch, w: cw - 3, h: ch - 3 });
        this.dirty = true;
        this.report = null;
    }

    frame() {
        const app = this.app, audio = app.audio, n = this.cells.length;
        if (this.dirty) {
            this.dirty = false;
            const ctx = TK.begin(this.back);
            TK.panel(ctx, 0, 0, this.w, this.h, "CHANNELS");
            for (let i = 0; i < n; i++) {
                const c = this.cells[i], muted = audio.mutes[i];
                ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
                ctx.fillRect(c.x, c.y, c.w, c.h);
                ctx.strokeStyle = muted ? TK.alpha(C.bad, 0.5) : C.line;
                ctx.lineWidth = 1;
                ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
                // the zero line
                ctx.fillStyle = "rgba(120, 150, 255, 0.08)";
                ctx.fillRect(c.x + 1, Math.round(c.y + c.h / 2), c.w - 2, 1);
                TK.font(ctx, 9, TK.MONO, muted ? C.bad : TK.channelColor(i, n, 0.5));
                ctx.fillText(String(i + 1).padStart(2, "0") + (muted ? " MUTE" : ""), c.x + 4, c.y + 11);
            }
            this.report = null;
        }
        const r = audio.report;
        if (r === this.report) return;
        // nothing sounds: one last drawing of flat lines, then nothing
        if (!app.sounding) { if (this.idle > 1) return; this.idle++; } else this.idle = 0;
        this.report = r;
        const ctx = TK.begin(this.wave);
        if (!r || r.ch.length !== n * 4) return;
        const P = r.scope.length / n, shown = Math.floor(P * 0.72), search = P - shown - 1;
        for (let i = 0; i < n; i++) {
            const c = this.cells[i], o = i * P, s = r.scope;
            if (audio.mutes[i]) continue;
            // start on a rising zero crossing, so a steady note stands still
            let start = 0;
            for (let k = 1; k < search; k++) if (s[o + k - 1] < 0 && s[o + k] >= 0) { start = k; break; }
            const mid = c.y + c.h / 2, amp = c.h * 0.5 * 1.5, dx = (c.w - 2) / (shown - 1), top = c.y + 1, bottom = c.y + c.h - 1;
            let peak = 0;
            ctx.beginPath();
            for (let k = 0; k < shown; k++) {
                const v = s[o + start + k], a = v < 0 ? -v : v;
                if (a > peak) peak = a;
                let y = mid - v * amp;
                if (y < top) y = top; else if (y > bottom) y = bottom;
                if (k) ctx.lineTo(c.x + 1 + k * dx, y); else ctx.moveTo(c.x + 1, y);
            }
            if (peak < 0.0015) continue;
            ctx.strokeStyle = TK.alpha(TK.channelColor(i, n, 0.5), 0.3);
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.strokeStyle = TK.channelColor(i, n, 0.72);
            ctx.lineWidth = 1.3;
            ctx.stroke();
        }
    }

    mouseDown(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const x = e.x - this.x, y = e.y - this.y;
        for (let i = 0; i < this.cells.length; i++) {
            const c = this.cells[i];
            if (x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h) {
                if (e.which === 3 || this.app.mods.ctrl) this.app.audio.solo(i);
                else this.app.audio.mute(i, !this.app.audio.mutes[i]);
                this.app.changed();
                break;
            }
        }
        return true;
    }
}
TK.Scopes = Scopes;

/* }}} */

/* {{{ Spectrum: the analyser node after the replayer, as bars of LEDs, and the level of the master */

const BANDS = 52, FLOOR = -84, CEIL = -6;

class Spectrum {
    constructor(app, parent) {
        this.app = app;
        this.back = TK.layer(parent);
        this.bars = TK.layer(parent);
        this.grille = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.bins = new Float32Array(2048);
        this.level = new Float32Array(BANDS);
        this.hold = new Float32Array(BANDS);
        this.edges = null;
        this.dirty = true;
        this.meter = [0, 0]; this.meterHold = [0, 0]; this.holdAge = [0, 0];
        this.idle = 0;
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        for (const l of [this.back, this.bars, this.grille]) TK.place(l, x, y, w, h);
        this.dirty = true;
    }

    frame(dt) {
        const app = this.app, audio = app.audio, w = this.w, h = this.h;
        const px = 8, py = HEAD + 2, pw = w - 16 - 34, ph = h - py - 16, bw = pw / BANDS;
        if (this.dirty) {
            this.dirty = false;
            let ctx = TK.begin(this.back);
            TK.panel(ctx, 0, 0, w, h, "SPECTRUM");
            ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
            ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);
            TK.font(ctx, 8, TK.SANS, C.dim);
            for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
                const x = px + pw * Math.log(f / 30) / Math.log(18000 / 30);
                ctx.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x - 6, h - 5);
            }
            ctx.fillText("L R", w - 31, h - 5);
            // over the bars: the gaps between the LEDs
            ctx = TK.begin(this.grille);
            ctx.fillStyle = "rgba(4, 5, 11, 0.85)";
            for (let y = py + ph - 3; y > py; y -= 3) ctx.fillRect(px - 2, y, pw + 4, 1);
            for (let i = 1; i < BANDS; i++) ctx.fillRect(Math.round(px + i * bw) - 1, py - 2, 1, ph + 4);
            for (let y = py + ph - 3; y > py; y -= 3) ctx.fillRect(w - 34, y, 26, 1);
            this.idle = 0;
        }
        // the meter of the master: the peaks of the blocks that are heard, falling 30 dB per second
        for (let i = 0; i < 2; i++) {
            const p = i ? audio.peakR : audio.peakL;
            this.meter[i] = Math.max(p, this.meter[i] * Math.pow(10, -30 * dt / 20));
            if (this.meter[i] >= this.meterHold[i]) { this.meterHold[i] = this.meter[i]; this.holdAge[i] = 0; }
            else if ((this.holdAge[i] += dt) > 1.2) this.meterHold[i] *= Math.pow(10, -24 * dt / 20);
        }
        audio.peakL = 0; audio.peakR = 0;
        if (!app.sounding && this.meter[0] < 1e-4 && this.meter[1] < 1e-4) { if (this.idle > 90) return; this.idle++; } else this.idle = 0;

        const an = audio.analyser, sr = audio.sampleRate;
        if (an) {
            an.getSpectrum(this.bins, -1, 0.55);
            if (!this.edges) {
                // the bins of each band: from 30 Hz to 18 kHz, the same width in octaves
                this.edges = new Int32Array(BANDS + 1);
                const n = this.bins.length;
                for (let i = 0; i <= BANDS; i++) this.edges[i] = Math.max(1, Math.min(n - 1, Math.round(30 * Math.pow(18000 / 30, i / BANDS) / (sr / 2) * n)));
            }
        }
        const ctx = TK.begin(this.bars);
        const g = ctx.createLinearGradient(0, py + ph, 0, py);
        g.addColorStop(0, "#2a5cff");
        g.addColorStop(0.45, C.play);
        g.addColorStop(0.75, C.copper[1]);
        g.addColorStop(1, C.edit);
        ctx.fillStyle = g;
        for (let i = 0; i < BANDS; i++) {
            let db = -200;
            if (an) {
                const a = this.edges[i], b = Math.max(a + 1, this.edges[i + 1]);
                for (let k = a; k < b; k++) if (this.bins[k] > db) db = this.bins[k];
                // a band of a few bins holds less energy than a wide one: 3 dB per octave, as pink noise would be flat
                db += 10 * Math.log10((a + b) / 2 / this.edges[BANDS >> 1]);
            }
            let v = (db - FLOOR) / (CEIL - FLOOR);
            v = v < 0 ? 0 : v > 1 ? 1 : v;
            this.level[i] = v > this.level[i] ? v : Math.max(v, this.level[i] - dt * 1.6);
            this.hold[i] = this.level[i] >= this.hold[i] ? this.level[i] : this.hold[i] - dt * 0.35;
            const bh = Math.round(this.level[i] * ph / 3) * 3;
            if (bh > 0) ctx.fillRect(px + i * bw, py + ph - bh, bw, bh);
        }
        ctx.fillStyle = "#ffffff";
        for (let i = 0; i < BANDS; i++) {
            const y = Math.round(this.hold[i] * ph / 3) * 3;
            if (y > 3) ctx.fillRect(px + i * bw, py + ph - y, bw, 2);
        }
        // the meter: -60 dB at the bottom, 0 at the top
        for (let i = 0; i < 2; i++) {
            const x = w - 34 + i * 14, norm = (v) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(v, 1e-6)) + 60) / 60));
            const mh = Math.round(norm(this.meter[i]) * ph / 3) * 3, hy = Math.round(norm(this.meterHold[i]) * ph / 3) * 3;
            ctx.fillStyle = g;
            if (mh > 0) ctx.fillRect(x, py + ph - mh, 12, mh);
            ctx.fillStyle = this.meterHold[i] > 0.98 ? C.bad : "#ffffff";
            if (hy > 3) ctx.fillRect(x, py + ph - hy, 12, 2);
        }
    }
}
TK.Spectrum = Spectrum;

/* }}} */

/* {{{ A list: rows of text that scroll, one of them current */

class List {
    constructor(app, parent, title) {
        this.app = app;
        this.title = title;
        this.back = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.rowH = 16;
        this.top = 0;               // the first row shown
        this.count = 0;
        this.current = -1;
        this.dirty = true;
        this.footer = 0;
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.back, x, y, w, h);
        this.dirty = true;
    }

    get visible() { return Math.max(1, Math.floor((this.h - HEAD - 4 - this.footer) / this.rowH)); }

    // keeps a row in view, in the middle when |center|
    show(i, center) {
        const v = this.visible;
        let top = this.top;
        if (center) top = i - (v >> 1);
        else if (i < top) top = i;
        else if (i >= top + v) top = i - v + 1;
        top = Math.max(0, Math.min(Math.max(0, this.count - v), top));
        if (top !== this.top) { this.top = top; this.dirty = true; }
    }

    frame() {
        if (!this.dirty) return;
        this.dirty = false;
        const ctx = TK.begin(this.back), v = this.visible;
        TK.panel(ctx, 0, 0, this.w, this.h, this.title);
        for (let i = 0; i < v && this.top + i < this.count; i++) {
            const r = this.top + i, y = HEAD + 2 + i * this.rowH;
            if (r === this.current) {
                ctx.fillStyle = TK.alpha(C.cursor, 0.18);
                ctx.fillRect(2, y, this.w - 4, this.rowH);
                ctx.fillStyle = C.cursor;
                ctx.fillRect(2, y, 2, this.rowH);
            }
            this.drawRow(ctx, r, 8, y + 12, r === this.current);
        }
        // where the list is in its content
        if (this.count > v) {
            const th = this.h - HEAD - 6 - this.footer, bh = Math.max(12, th * v / this.count), by = HEAD + 2 + (th - bh) * this.top / (this.count - v);
            ctx.fillStyle = C.faint;
            ctx.fillRect(this.w - 5, by, 3, bh);
        }
        if (this.drawFooter) this.drawFooter(ctx);
    }

    rowAt(e) {
        if (!TK.inside(this, e.x, e.y)) return -2;
        const y = e.y - this.y - HEAD - 2;
        if (y < 0 || e.y - this.y > this.h - this.footer - 2) return -1;
        const r = this.top + Math.floor(y / this.rowH);
        return r < this.count ? r : -1;
    }

    wheel(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const top = Math.max(0, Math.min(Math.max(0, this.count - this.visible), this.top + (e.yrel > 0 ? -3 : 3)));
        if (top !== this.top) { this.top = top; this.dirty = true; }
        return true;
    }
}

/* }}} */

/* {{{ Orders: the positions of the song */

class Orders extends List {
    constructor(app, parent) {
        super(app, parent, "SONG");
        this.footer = 24;
        this.buttons = [["INS", "insert"], ["DEL", "remove"], ["−", "down"], ["+", "up"], ["NEW", "fresh"]];
    }

    setSong(song) { this.count = song.orders.length; this.current = 0; this.top = 0; this.dirty = true; }

    drawRow(ctx, r, x, y, current) {
        const song = this.app.song, p = song.orders[r], playing = this.app.audio.playing && this.app.audio.pos === r;
        TK.font(ctx, 12, TK.MONO, C.dim);
        ctx.fillText(TK.hex2(r), x, y);
        ctx.fillStyle = p === 255 ? C.faint : current ? C.bright : C.text;
        ctx.fillText(p === 255 ? "--" : TK.hex2(p), x + 30, y);
        if (p !== 255 && song.patterns[p]) { ctx.fillStyle = C.faint; ctx.fillText(TK.hex2(song.patterns[p].rows - 1), x + 58, y); }
        if (playing) { ctx.fillStyle = C.play; ctx.fillText("▶", x + 88, y); }
    }

    drawFooter(ctx) {
        const y = this.h - this.footer, bw = (this.w - 12) / this.buttons.length;
        this.buttons.forEach((b, i) => {
            const x = 6 + i * bw;
            ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
            ctx.fillRect(x, y, bw - 3, 18);
            ctx.strokeStyle = C.edge;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, bw - 4, 17);
            TK.font(ctx, 9, TK.SANS, C.text);
            ctx.textAlign = "center";
            ctx.fillText(b[0], x + (bw - 3) / 2, y + 12);
            ctx.textAlign = "left";
        });
    }

    mouseDown(e) {
        const r = this.rowAt(e);
        if (r === -2) return false;
        if (r >= 0) { this.app.gotoPosition(r); return true; }
        const y = e.y - this.y - (this.h - this.footer);
        if (y >= 0 && y < 18) {
            const i = Math.floor((e.x - this.x - 6) / ((this.w - 12) / this.buttons.length));
            if (this.buttons[i]) this.app.editOrders(this.buttons[i][1]);
        }
        return true;
    }
}
TK.Orders = Orders;

/* }}} */

/* {{{ Browser: the modules of the folder */

class Browser extends List {
    constructor(app, parent) {
        super(app, parent, "MODULES");
        this.entries = [];
        this.footer = 16;
    }

    setEntries(entries) { this.entries = entries; this.count = entries.length; this.dirty = true; }

    drawRow(ctx, r, x, y, current) {
        const e = this.entries[r], dot = e.name.lastIndexOf(".");
        const base = dot > 0 ? e.name.slice(0, dot) : e.name, ext = dot > 0 ? e.name.slice(dot + 1).toUpperCase() : "";
        const room = Math.max(6, Math.floor((this.w - 60) / 6.6));
        TK.font(ctx, 12, TK.MONO, current ? C.bright : C.text);
        ctx.fillText(base.length > room ? base.slice(0, room - 1) + "…" : base, x, y);
        ctx.fillStyle = e.builtin ? C.play : ext === "MOD" ? C.ins : ext === "XM" ? C.fx : C.vol;
        ctx.textAlign = "right";
        ctx.fillText(e.builtin ? "CODE" : ext, this.w - 10, y);
        ctx.textAlign = "left";
    }

    drawFooter(ctx) {
        TK.font(ctx, 9, TK.SANS, C.faint);
        ctx.fillText(this.note || "", 8, this.h - 6);
    }

    mouseDown(e) {
        const r = this.rowAt(e);
        if (r === -2) return false;
        if (r >= 0) this.app.open(this.entries[r]);
        return true;
    }
}
TK.Browser = Browser;

/* }}} */

/* {{{ Instruments: the list, and a light on the ones that play */

class Instruments extends List {
    constructor(app, parent) {
        super(app, parent, "INSTRUMENTS");
        this.lights = TK.layer(parent);
        this.levels = new Float32Array(257);
        this.names = [];
        this.owner = null;          // the instrument of each sample (XM)
        this.lit = false;
    }

    layout(x, y, w, h) {
        super.layout(x, y, w, h);
        TK.place(this.lights, x, y, w, h);
    }

    setSong(song) {
        const xm = song.type === "xm", list = xm ? song.instruments : song.samples;
        this.names = [];
        for (let i = 1; i < list.length; i++) this.names.push(list[i] ? list[i].name || "" : "");
        this.owner = null;
        if (xm) {
            this.owner = new Map();
            song.instruments.forEach((ins, i) => { if (ins) for (const s of ins.samples) this.owner.set(s.id, i); });
        }
        this.title = xm ? "INSTRUMENTS" : "SAMPLES";
        this.count = this.names.length;
        this.current = 0;
        this.top = 0;
        this.levels.fill(0);
        this.dirty = true;
    }

    drawRow(ctx, r, x, y, current) {
        const song = this.app.song, item = song.type === "xm" ? song.instruments[r + 1] : song.samples[r + 1];
        const empty = !item || (song.type === "xm" ? !item.samples.length : !item.length);
        TK.font(ctx, 12, TK.MONO, C.ins);
        ctx.globalAlpha = empty ? 0.4 : 1;
        ctx.fillText(TK.hex2(r + 1), x + 8, y);
        ctx.fillStyle = current ? C.bright : C.text;
        ctx.fillText(this.names[r].slice(0, Math.max(4, Math.floor((this.w - 60) / 6.6))), x + 32, y);
        ctx.globalAlpha = 1;
    }

    frame(dt) {
        super.frame();
        const app = this.app, r = app.audio.report, lv = this.levels;
        let any = false;
        for (let i = 1; i <= this.count; i++) { lv[i] *= Math.exp(-dt * 9); if (lv[i] > 0.01) any = true; }
        if (r && app.sounding) {
            for (let c = 0; c < r.ch.length; c += 4) {
                const v = r.ch[c], id = r.ch[c + 2];
                if (v <= 0 || !id) continue;
                const i = this.owner ? this.owner.get(id) : id;
                if (i && v > lv[i]) { lv[i] = v; any = true; }
            }
        }
        if (!any && !this.lit) return;
        this.lit = any;
        const ctx = TK.begin(this.lights), v = this.visible;
        for (let i = 0; i < v && this.top + i < this.count; i++) {
            const l = lv[this.top + i + 1];
            if (l <= 0.01) continue;
            const y = HEAD + 2 + i * this.rowH;
            ctx.fillStyle = TK.alpha(C.vol, Math.min(1, 0.25 + l));
            ctx.fillRect(7, y + 3, 5, this.rowH - 6);
            ctx.fillStyle = TK.alpha(C.vol, Math.min(0.22, l * 0.3));
            ctx.fillRect(2, y, this.w - 4, this.rowH);
        }
    }

    mouseDown(e) {
        const r = this.rowAt(e);
        if (r === -2) return false;
        if (r >= 0) this.app.selectInstrument(r + 1);
        return true;
    }

    wheel(e) {
        const used = super.wheel(e);
        if (used) this.lit = true;
        return used;
    }
}
TK.Instruments = Instruments;

/* }}} */

})();
