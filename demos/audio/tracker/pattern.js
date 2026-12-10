/*
 * The pattern editor: the rows of the pattern around a bar that stays in the middle, a cursor that moves by field
 * (note, instrument, volume, effect, parameter), the keys of FastTracker 2 to write notes, a block to copy, undo.
 *
 * Three layers: the frame (headers of the channels, separators), the rows (drawn when the row or the data change,
 * moved pixel by pixel while the song plays: the scroll is smooth, not one row at a time) and what is over them
 * (the bar, the cursor, the meters of the headers).
 */
"use strict";

(function() {

const C = TK.C;
const HEADER = 30;
const SP = " ".repeat(64);
const sp = (n) => SP.slice(0, n);

// The note keys of FT2 by position: [lower row from Z, upper row from Q], as DOM key codes for three layouts
const LAYOUTS = {
    qwerty: [[90, 83, 88, 68, 67, 86, 71, 66, 72, 78, 74, 77, 188, 76, 190, 186, 191], [81, 50, 87, 51, 69, 82, 53, 84, 54, 89, 55, 85, 73, 57, 79, 48, 80, 219, 187, 221]],
    azerty: [[87, 83, 88, 68, 67, 86, 71, 66, 72, 78, 74, 188, 186, 76, 191, 77, 223], [65, 50, 90, 51, 69, 82, 53, 84, 54, 89, 55, 85, 73, 57, 79, 48, 80, 221, 187, 186]],
    qwertz: [[89, 83, 88, 68, 67, 86, 71, 66, 72, 78, 74, 77, 188, 76, 190, 186, 189], [81, 50, 87, 51, 69, 82, 53, 84, 54, 90, 55, 85, 73, 57, 79, 48, 80, 219, 187, 221]]
};

class Pattern {
    constructor(app, parent) {
        this.app = app;
        this.back = TK.layer(parent);
        this.band = TK.layer(parent);       // the bar and the cursor: under the text, which glides over them
        this.clip = TK.layer(parent);
        this.clip.getContext("2d");
        this.clip.overflow = false;         // the rows are cut at its edges
        this.rowsLayer = TK.layer(this.clip);
        this.over = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.size = 13; this.rowH = 17;
        this.ratio = 0.55;              // the advance of a character over the size of the font
        this.cw = 7.2;
        this.colW = 100;                // the width a channel takes
        this.x0 = 30;                   // where the first channel starts
        this.spread = false;            // the channels have room between them: each one is drawn alone
        this.song = null;
        this.pos = 0; this.row = 0; this.ch = 0; this.field = 0;
        this.first = 0;                 // the first channel shown
        this.shown = 1;
        this.edit = false;
        this.octave = 4;
        this.step = 1;
        this.layout_ = "qwerty";
        this.keys = new Map();
        this.setKeys("qwerty");
        this.held = new Map();          // key code -> the channel its note plays on
        this.jamNext = 0;
        this.selection = null;          // { c0, r0, c1, r1 }
        this.anchor = null;
        this.clipboard = null;
        this.undo = []; this.redo = [];
        this.backDirty = true; this.rowsDirty = true; this.overDirty = true;
        this.drawnRow = -1; this.frac = 0;
        this.playMark = -1;
        this.drag = false;
    }

    setKeys(name) {
        const l = LAYOUTS[name] || LAYOUTS.qwerty;
        this.layout_ = LAYOUTS[name] ? name : "qwerty";
        this.keys.clear();
        l[0].forEach((k, i) => this.keys.set(k, i));
        l[1].forEach((k, i) => this.keys.set(k, 12 + i));
    }

    /* {{{ Geometry */

    get type() { return this.song ? this.song.type : "mod"; }
    get hasVolume() { return this.type !== "mod"; }
    get chars() { return (this.hasVolume ? 13 : 10) + 2; }
    get chanW() { return this.colW; }
    get gutter() { return this.x0; }
    get pattern() { return this.song ? this.song.patterns[this.song.orders[this.pos]] : null; }
    get patternIndex() { return this.song ? this.song.orders[this.pos] : 0; }
    get half() { return Math.floor((this.h - HEADER) / this.rowH / 2); }

    // where each field starts in a channel, in characters, and how many it takes
    fieldBox(field) {
        if (this.hasVolume) return [[0, 3], [4, 1], [5, 1], [7, 1], [8, 1], [10, 1], [11, 1], [12, 1]][field];
        return [[0, 3], [4, 1], [5, 1], null, null, [7, 1], [8, 1], [9, 1]][field];
    }

    setSong(song) {
        this.song = song;
        this.pos = 0; this.row = 0; this.ch = 0; this.field = 0; this.first = 0;
        this.octave = song.type === "mod" ? 2 : 4;
        this.selection = null; this.anchor = null;
        this.undo.length = 0; this.redo.length = 0;
        this.fit();
        this.dirty();
    }

    dirty() { this.backDirty = this.rowsDirty = this.overDirty = true; }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.back, x, y, w, h);
        TK.place(this.band, x, y, w, h);
        TK.place(this.clip, x, y + HEADER, w, h - HEADER);
        TK.place(this.over, x, y, w, h);
        this.fit();
        this.dirty();
    }

    // The size of the text: as big as the channels allow, from 13 to 18. Few channels: they spread.
    fit() {
        const n = this.song ? this.song.channels : 4, W = this.chars, w = this.w - 8;
        this.size = Math.max(13, Math.min(20, Math.floor(w / ((n * W + 3.6) * this.ratio))));
        this.rowH = Math.round(this.size * 1.3);
        this.cw = this.size * this.ratio;
        const gutter = Math.round(this.cw * 3.6), natural = W * this.cw;
        this.shown = Math.max(1, Math.min(n, Math.floor((w - gutter) / natural)));
        this.spread = this.shown === n && (w - gutter) / n > natural * 1.04;
        this.colW = this.spread ? Math.min(natural * 1.8, (w - gutter) / n) : natural;
        this.x0 = gutter + (this.spread ? Math.round((w - gutter - n * this.colW) / 2) : 0);
        this.numX = this.x0 - gutter + 6;       // the numbers of the rows, at the left of the first channel
        this.first = Math.max(0, Math.min(this.first, n - this.shown));
        if (this.ch < this.first) this.first = this.ch;
        if (this.ch >= this.first + this.shown) this.first = this.ch - this.shown + 1;
    }

    /* }}} */

    /* {{{ Drawing */

    frame(playing, frac) {
        if (!this.song) return;
        if (this.backDirty) this.drawBack();
        if (this.rowsDirty || this.drawnRow !== this.row) this.drawRows();
        // the rows glide to the next one while it plays
        const top = -Math.round((1 + frac) * this.rowH);
        if (this.rowsLayer.top !== top) this.rowsLayer.top = top;
        if (this.overDirty) this.drawBand();
        if (playing || this.app.sounding || this.meters) this.drawMeters();
    }

    drawBack() {
        this.backDirty = false;
        const ctx = TK.begin(this.back), w = this.w, h = this.h, song = this.song, N = song.channels;
        TK.panel(ctx, 0, 0, w, h, null);
        if (!this.measured) { this.ratio = TK.charWidth(ctx, 13) / 13; this.measured = true; this.fit(); this.rowsDirty = true; }
        const g = this.gutter, cw = this.chanW;
        // the headers
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.fillRect(1, 1, w - 2, HEADER - 1);
        ctx.fillStyle = C.edge;
        ctx.fillRect(1, HEADER - 1, w - 2, 1);
        for (let i = 0; i < this.shown; i++) {
            const c = this.first + i, x = g + i * cw, col = TK.channelColor(c, N), muted = this.app.audio.mutes[c];
            ctx.fillStyle = C.line;
            ctx.fillRect(Math.round(x) - 4, HEADER, 1, h - HEADER - 1);
            TK.font(ctx, 12, TK.MONO, muted ? C.faint : col);
            ctx.fillText(String(c + 1).padStart(2, "0"), x, 14);
            ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
            ctx.fillRect(x, 20, cw - 12, 5);
            // the mute switch
            const mx = x + cw - 30;
            ctx.fillStyle = muted ? TK.alpha(C.bad, 0.25) : "rgba(255, 255, 255, 0.04)";
            ctx.fillRect(mx, 4, 16, 12);
            ctx.strokeStyle = muted ? C.bad : C.edge;
            ctx.lineWidth = 1;
            ctx.strokeRect(mx + 0.5, 4.5, 15, 11);
            TK.font(ctx, 9, TK.SANS, muted ? C.bad : C.dim);
            ctx.fillText("M", mx + 4, 14);
        }
        // more channels on a side: an arrow
        TK.font(ctx, 10, TK.SANS, C.cursor);
        if (this.first > 0) ctx.fillText("◀", 4, 14);
        if (this.first + this.shown < N) ctx.fillText("▶", w - 14, 14);
    }

    // The text of a cell by color: [note, instrument, volume, effect, parameter, dots], each in place in the
    // width of a channel, or null when the cell has nothing of that color
    cellText(pattern, row, ch) {
        const d = pattern.data, type = this.type, vol = this.hasVolume, W = this.chars;
        const o = (row * this.song.channels + ch) * 5, n = d[o], s = d[o + 1], v = d[o + 2], f = d[o + 3], p = d[o + 4];
        const name = TK.noteName(n, type), e = f || p;
        const out = [n ? name + sp(W - 3) : null, s ? sp(4) + TK.hex2(s) + sp(W - 6) : null, null, null, null, null];
        let dot = (n ? "   " : name) + " " + (s ? "  " : "\u00B7\u00B7") + " ";
        if (vol) {
            const has = v >= 0x10 || (type === "xm" && v >= 0x60);
            if (has) out[2] = sp(7) + TK.volumeText(v, type) + sp(W - 9);
            if (e) { out[3] = sp(10) + TK.effectText(f, p, type) + sp(W - 11); out[4] = sp(11) + TK.hex2(p) + sp(W - 13); }
            dot += (has ? "  " : "\u00B7\u00B7") + " " + (e ? "   " : "\u00B7\u00B7\u00B7");
        } else {
            if (e) { out[3] = sp(7) + TK.effectText(f, p, type) + sp(W - 8); out[4] = sp(8) + TK.hex2(p) + sp(W - 10); }
            dot += e ? "   " : "\u00B7\u00B7\u00B7";
        }
        out[5] = n && s && e && (!vol || out[2]) ? null : dot + sp(W - dot.length);
        return out;
    }

    drawRows() {
        this.rowsDirty = false;
        this.drawnRow = this.row;
        const song = this.song, pattern = this.pattern;
        if (!pattern) return;
        const count = Math.ceil((this.h - HEADER) / this.rowH) + 3, topRow = this.row - this.half - 1;
        const w = this.w, g = this.gutter, cw = this.cw;
        TK.place(this.rowsLayer, 0, this.rowsLayer.top, w, count * this.rowH);
        const ctx = TK.begin(this.rowsLayer);
        const colors = [C.note, C.ins, C.vol, C.fx, C.param, C.faint];
        TK.font(ctx, this.size, TK.MONO);
        const playing = this.app.audio.playing && this.app.audio.pos === this.pos && !this.app.following;
        const base = Math.round(this.rowH * 0.76), blank = sp(this.chars);
        for (let i = 0; i < count; i++) {
            let r = topRow + i, p = pattern, own = true;
            // before the first row and after the last: the neighbours in the song, dimmed
            if (r < 0) {
                if (this.pos === 0) continue;
                p = song.patterns[song.orders[this.pos - 1]];
                if (!p) continue;
                r += p.rows; own = false;
                if (r < 0) continue;
            } else if (r >= pattern.rows) {
                if (this.pos + 1 >= song.orders.length) continue;
                r -= pattern.rows;
                p = song.patterns[song.orders[this.pos + 1]];
                if (!p || r >= p.rows) continue;
                own = false;
            }
            const y = i * this.rowH;
            if (r % 16 === 0) { ctx.fillStyle = C.bar; ctx.fillRect(1, y, w - 2, this.rowH); }
            else if (r % 4 === 0) { ctx.fillStyle = C.beat; ctx.fillRect(1, y, w - 2, this.rowH); }
            if (own && playing && r === this.app.audio.row) { ctx.fillStyle = TK.alpha(C.play, 0.2); ctx.fillRect(1, y, w - 2, this.rowH); }
            ctx.globalAlpha = own ? 1 : 0.3;
            ctx.fillStyle = r % 4 === 0 ? C.text : C.dim;
            ctx.fillText(TK.hex2(r), this.numX, y + base);
            if (this.spread) {
                // room between the channels: each cell at its place
                for (let c = 0; c < this.shown; c++) {
                    const t = this.cellText(p, r, this.first + c), x = g + c * this.colW;
                    for (let k = 0; k < 6; k++) if (t[k]) { ctx.fillStyle = colors[k]; ctx.fillText(t[k], x, y + base); }
                }
            } else {
                // the channels touch: one string per color for the whole row
                const line = ["", "", "", "", "", ""];
                for (let c = 0; c < this.shown; c++) {
                    const t = this.cellText(p, r, this.first + c);
                    for (let k = 0; k < 6; k++) line[k] += t[k] || blank;
                }
                for (let k = 0; k < 6; k++) { ctx.fillStyle = colors[k]; ctx.fillText(line[k], g, y + base); }
            }
            ctx.globalAlpha = 1;
        }
        // the block
        const s = this.selection;
        if (s) {
            const c0 = Math.max(s.c0, this.first), c1 = Math.min(s.c1, this.first + this.shown - 1);
            if (c0 <= c1) {
                const x = g + (c0 - this.first) * this.chanW - 3, sw = (c1 - c0 + 1) * this.chanW - 2;
                const y = (s.r0 - topRow) * this.rowH, sh = (s.r1 - s.r0 + 1) * this.rowH;
                ctx.fillStyle = TK.alpha(C.param, 0.16);
                ctx.fillRect(x, y, sw, sh);
                ctx.strokeStyle = TK.alpha(C.param, 0.8);
                ctx.lineWidth = 1;
                ctx.strokeRect(x + 0.5, y + 0.5, sw - 1, sh - 1);
            }
        }
    }

    drawBand() {
        this.overDirty = false;
        const ctx = TK.begin(this.band), w = this.w, g = this.gutter, cw = this.chanW;
        const y = HEADER + this.half * this.rowH, col = this.edit ? C.edit : C.cursor;
        // the bar of the row that plays, or that is edited
        const bar = ctx.createLinearGradient(0, 0, w, 0);
        bar.addColorStop(0, TK.alpha(col, 0.34));
        bar.addColorStop(0.5, TK.alpha(col, 0.16));
        bar.addColorStop(1, TK.alpha(col, 0.34));
        ctx.fillStyle = bar;
        ctx.fillRect(1, y, w - 2, this.rowH);
        ctx.fillStyle = TK.alpha(col, 0.85);
        ctx.fillRect(1, y, w - 2, 1);
        ctx.fillRect(1, y + this.rowH - 1, w - 2, 1);
        // the cursor
        if (this.ch >= this.first && this.ch < this.first + this.shown) {
            const box = this.fieldBox(this.field) || [0, 3];
            const x = g + (this.ch - this.first) * cw + box[0] * this.cw;
            ctx.fillStyle = TK.alpha(col, 0.5);
            ctx.fillRect(Math.round(x) - 1, y + 1, Math.round(box[1] * this.cw) + 2, this.rowH - 2);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1;
            ctx.strokeRect(Math.round(x) - 0.5, y + 1.5, Math.round(box[1] * this.cw) + 1, this.rowH - 3);
        }
    }

    // What each channel plays, in its header
    drawMeters() {
        const ctx = TK.begin(this.over), g = this.gutter, cw = this.chanW, N = this.song.channels;
        const levels = this.app.levels;
        this.meters = this.app.sounding;
        for (let i = 0; i < this.shown; i++) {
            const c = this.first + i, x = g + i * cw, v = Math.min(1, levels[c] || 0), bw = cw - 12;
            if (v > 0.004) {
                const lit = ctx.createLinearGradient(x, 0, x + bw, 0);
                lit.addColorStop(0, TK.channelColor(c, N, 0.42));
                lit.addColorStop(1, TK.channelColor(c, N, 0.72));
                ctx.fillStyle = lit;
                ctx.fillRect(x, 20, Math.max(1, bw * Math.sqrt(v)), 5);
            }
        }
    }

    /* }}} */

    /* {{{ The cursor */

    setRow(row, keepSelection) {
        const p = this.pattern;
        if (!p) return;
        row = ((row % p.rows) + p.rows) % p.rows;
        if (row === this.row) return;
        this.row = row;
        if (!keepSelection) this.dropSelection();
        this.overDirty = true;
    }

    setPos(pos) {
        if (!this.song) return;
        pos = Math.max(0, Math.min(this.song.orders.length - 1, pos));
        if (pos === this.pos) return;
        this.pos = pos;
        const p = this.pattern;
        if (p && this.row >= p.rows) this.row = p.rows - 1;
        this.dropSelection();
        this.rowsDirty = true;
        this.overDirty = true;
    }

    // What the song plays: the cursor follows it
    follow(pos, row) {
        if (pos !== this.pos) { this.pos = pos; this.rowsDirty = true; this.selection = null; }
        if (row !== this.row) { this.row = row; this.overDirty = true; }
    }

    setChannel(ch, field) {
        const n = this.song.channels;
        this.ch = ((ch % n) + n) % n;
        if (field !== undefined) this.field = field;
        const first = this.first;
        this.fit();
        if (first !== this.first) { this.backDirty = true; this.rowsDirty = true; }
        this.overDirty = true;
    }

    moveField(d) {
        let f = this.field + d, ch = this.ch;
        for (;;) {
            if (f > 7) { f = 0; ch++; }
            else if (f < 0) { f = 7; ch--; }
            if (this.fieldBox(f)) break;
            f += d;
        }
        const n = this.song.channels;
        if (ch >= n) ch = 0;
        if (ch < 0) ch = n - 1;
        this.setChannel(ch, f);
    }

    dropSelection() {
        if (this.selection) { this.selection = null; this.rowsDirty = true; }
        this.anchor = null;
    }

    extend(fn) {
        if (!this.anchor) this.anchor = { c: this.ch, r: this.row };
        fn();
        const a = this.anchor;
        this.selection = { c0: Math.min(a.c, this.ch), c1: Math.max(a.c, this.ch), r0: Math.min(a.r, this.row), r1: Math.max(a.r, this.row) };
        this.rowsDirty = true;
    }

    /* }}} */

    /* {{{ Editing */

    cell(row, ch) {
        const p = this.pattern, o = (row * this.song.channels + ch) * 5;
        return [p.data[o], p.data[o + 1], p.data[o + 2], p.data[o + 3], p.data[o + 4]];
    }

    // Writes a cell of the pattern shown. |group|: the list of an action, for undo.
    write(row, ch, cell, group) {
        const pi = this.patternIndex, p = this.song.patterns[pi], at = (row * this.song.channels + ch) * 5;
        group.push({ pi: pi, at: at, before: p.data.slice(at, at + 5), after: Uint8Array.from(cell) });
        p.data.set(cell, at);
        this.app.audio.cells(pi, at, 5);
    }

    commit(group) {
        if (!group.length) return;
        this.undo.push(group);
        if (this.undo.length > 500) this.undo.shift();
        this.redo.length = 0;
        this.rowsDirty = true;
        this.app.edited();
    }

    revert(from, to, key) {
        const group = from.pop();
        if (!group) return;
        for (let i = key === "before" ? group.length - 1 : 0; key === "before" ? i >= 0 : i < group.length; i += key === "before" ? -1 : 1) {
            const g = group[i];
            this.song.patterns[g.pi].data.set(g[key], g.at);
            this.app.audio.cells(g.pi, g.at, 5);
        }
        to.push(group);
        this.rowsDirty = true;
        this.app.edited();
    }

    advance() { this.setRow(this.row + this.step); }

    // A note of the keyboard: |semi| semitones above the C of the octave. Heard at once, written when editing.
    noteDown(code, semi) {
        const song = this.song, app = this.app;
        const key = Math.max(0, Math.min(95, (this.octave + (song.type === "mod" ? 2 : 0)) * 12 + semi));
        // while the song plays the note takes the channel of the cursor; when it doesn't, chords take the next ones
        let ch = this.ch;
        if (!app.audio.playing && !this.edit) { ch = (this.ch + this.jamNext++) % song.channels; }
        if (this.held.has(code)) return;
        this.held.set(code, ch);
        app.audio.jam(ch, app.instrument, key);
        if (this.edit && this.field === 0) {
            const c = this.cell(this.row, this.ch), group = [];
            c[0] = key + 1;
            c[1] = app.instrument;
            this.write(this.row, this.ch, c, group);
            this.commit(group);
            if (!app.audio.playing) this.advance();
        }
    }

    noteUp(code) {
        const ch = this.held.get(code);
        if (ch === undefined) return false;
        this.held.delete(code);
        if (!this.held.size) this.jamNext = 0;
        this.app.audio.release(ch);
        return true;
    }

    // A digit typed on a field that isn't the note
    digit(v) {
        const c = this.cell(this.row, this.ch), f = this.field, group = [], type = this.type;
        if (f === 1) c[1] = (c[1] & 0x0F) | (v << 4);
        else if (f === 2) c[1] = (c[1] & 0xF0) | v;
        else if (f === 3) {
            // the volume: 00..40 are written as 10..50, the letters of FT2 are effects of the column
            const now = c[2] >= 0x10 && c[2] <= 0x50 ? c[2] - 0x10 : 0;
            c[2] = 0x10 + Math.min(0x40, (now & 0x0F) | (v << 4));
        } else if (f === 4) {
            if (c[2] >= 0x60 && type === "xm") c[2] = (c[2] & 0xF0) | v;
            else { const now = c[2] >= 0x10 && c[2] <= 0x50 ? c[2] - 0x10 : 0; c[2] = 0x10 + Math.min(0x40, (now & 0xF0) | v); }
        } else if (f === 5) c[3] = v;
        else if (f === 6) c[4] = (c[4] & 0x0F) | (v << 4);
        else if (f === 7) c[4] = (c[4] & 0xF0) | v;
        if (type === "mod" || type === "s3m") c[1] = Math.min(c[1], this.song.samples.length - 1);
        this.write(this.row, this.ch, c, group);
        this.commit(group);
        // two digits: the cursor goes to the second, then down
        if (f === 1 || f === 3 || f === 6) { this.field++; this.overDirty = true; }
        else { if (f === 2 || f === 4 || f === 7) this.field--; this.advance(); }
    }

    // A letter typed on the effect field: 0..9 A..Z, by the format
    effectLetter(code) {
        const type = this.type;
        let fx = -1;
        if (type === "s3m") { if (code >= 65 && code <= 90) fx = code - 64; }
        else if (code >= 48 && code <= 57) fx = code - 48;
        else if (code >= 65 && code <= 90) fx = code - 55;
        if (fx < 0 || (type === "mod" && fx > 15)) return false;
        const c = this.cell(this.row, this.ch), group = [];
        c[3] = fx;
        this.write(this.row, this.ch, c, group);
        this.commit(group);
        this.advance();
        return true;
    }

    // The volume column of FT2: - + D U S V P L R M on its first character
    volumeLetter(code) {
        if (this.type !== "xm") return false;
        const i = { 189: 0, 109: 0, 187: 1, 107: 1, 68: 2, 85: 3, 83: 4, 86: 5, 80: 6, 76: 7, 82: 8, 77: 9 }[code];
        if (i === undefined) return false;
        const c = this.cell(this.row, this.ch), group = [];
        c[2] = ((6 + i) << 4) | (c[2] >= 0x60 ? c[2] & 15 : 0);
        this.write(this.row, this.ch, c, group);
        this.commit(group);
        this.field = 4;
        this.overDirty = true;
        return true;
    }

    clearField(whole) {
        const group = [], s = this.selection;
        const one = (row, ch, all) => {
            const c = this.cell(row, ch), f = this.field;
            if (all) c.fill(0);
            else if (f === 0) { c[0] = 0; c[1] = 0; }
            else if (f <= 2) c[1] = 0;
            else if (f <= 4) c[2] = 0;
            else { c[3] = 0; c[4] = 0; }
            this.write(row, ch, c, group);
        };
        if (s) for (let r = s.r0; r <= s.r1; r++) for (let c = s.c0; c <= s.c1; c++) one(r, c, true);
        else one(this.row, this.ch, whole);
        this.commit(group);
        if (!s) this.advance();
    }

    // Inserts an empty row at the cursor (the rest goes down) or removes the one above it (the rest comes up)
    shift(insert, allChannels) {
        const p = this.pattern, group = [], from = allChannels ? 0 : this.ch, to = allChannels ? this.song.channels - 1 : this.ch;
        if (!insert && this.row === 0) return;
        for (let ch = from; ch <= to; ch++) {
            if (insert) {
                for (let r = p.rows - 1; r > this.row; r--) this.write(r, ch, this.cell(r - 1, ch), group);
                this.write(this.row, ch, [0, 0, 0, 0, 0], group);
            } else {
                for (let r = this.row - 1; r < p.rows - 1; r++) this.write(r, ch, this.cell(r + 1, ch), group);
                this.write(p.rows - 1, ch, [0, 0, 0, 0, 0], group);
            }
        }
        this.commit(group);
        if (!insert) this.setRow(this.row - 1);
    }

    keyOff() {
        const c = this.cell(this.row, this.ch), group = [];
        c[0] = 97; c[1] = 0;
        this.write(this.row, this.ch, c, group);
        this.commit(group);
        this.advance();
    }

    copy(cut) {
        const s = this.selection || { c0: this.ch, c1: this.ch, r0: this.row, r1: this.row };
        const rows = [], group = [];
        for (let r = s.r0; r <= s.r1; r++) {
            const line = [];
            for (let c = s.c0; c <= s.c1; c++) { line.push(this.cell(r, c)); if (cut) this.write(r, c, [0, 0, 0, 0, 0], group); }
            rows.push(line);
        }
        this.clipboard = rows;
        if (cut) this.commit(group);
        return rows.length * rows[0].length;
    }

    paste() {
        const b = this.clipboard, p = this.pattern, group = [];
        if (!b) return 0;
        for (let r = 0; r < b.length && this.row + r < p.rows; r++) {
            for (let c = 0; c < b[r].length && this.ch + c < this.song.channels; c++) this.write(this.row + r, this.ch + c, b[r][c], group);
        }
        this.commit(group);
        return group.length;
    }

    // The notes of the block (or of the cell) a few semitones up or down
    transpose(d) {
        const s = this.selection || { c0: this.ch, c1: this.ch, r0: this.row, r1: this.row }, group = [];
        for (let r = s.r0; r <= s.r1; r++) {
            for (let c = s.c0; c <= s.c1; c++) {
                const cell = this.cell(r, c);
                if (!cell[0] || cell[0] === 97) continue;
                cell[0] = Math.max(1, Math.min(96, cell[0] + d));
                this.write(r, c, cell, group);
            }
        }
        this.commit(group);
    }

    /* }}} */

    /* {{{ Keys and mouse */

    keyDown(e) {
        if (!this.song) return false;
        const k = e.keyCode, ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey, alt = e.altKey, p = this.pattern;
        const busy = this.app.following;      // the song moves the cursor
        const move = (fn) => { if (shift) this.extend(fn); else { this.dropSelection(); fn(); } };
        if (ctrl) {
            switch (k) {
                case 67: this.app.status(this.copy(false) + " cells copied"); return true;
                case 88: this.app.status(this.copy(true) + " cells cut"); return true;
                case 86: this.app.status(this.paste() + " cells pasted"); return true;
                case 90: if (shift) this.revert(this.redo, this.undo, "after"); else this.revert(this.undo, this.redo, "before"); return true;
                case 89: this.revert(this.redo, this.undo, "after"); return true;
                case 65: this.anchor = { c: this.ch, r: 0 }; this.selection = { c0: this.ch, c1: this.ch, r0: 0, r1: p.rows - 1 }; this.rowsDirty = true; return true;
            }
            return false;
        }
        if (alt) {
            switch (k) {
                case 38: move(() => this.setRow(Math.max(0, this.row - 16), true)); return true;
                case 40: move(() => this.setRow(Math.min(p.rows - 1, this.row + 16), true)); return true;
                case 81: this.transpose(shift ? 12 : 1); return true;
                case 65: this.transpose(shift ? -12 : -1); return true;
            }
            return false;
        }
        switch (k) {
            case 38: if (!busy) move(() => this.setRow(this.row - 1, true)); return true;
            case 40: if (!busy) move(() => this.setRow(this.row + 1, true)); return true;
            case 37: move(() => { if (shift) this.setChannel(Math.max(0, this.ch - 1)); else this.moveField(-1); }); return true;
            case 39: move(() => { if (shift) this.setChannel(Math.min(this.song.channels - 1, this.ch + 1)); else this.moveField(1); }); return true;
            case 9: this.dropSelection(); this.setChannel(this.ch + (shift ? -1 : 1), 0); return true;
            case 33: if (!busy) move(() => this.setRow(Math.max(0, this.row - 16), true)); return true;
            case 34: if (!busy) move(() => this.setRow(Math.min(p.rows - 1, this.row + 16), true)); return true;
            case 36: if (!busy) move(() => this.setRow(0, true)); return true;
            case 35: if (!busy) move(() => this.setRow(p.rows - 1, true)); return true;
            case 112: case 113: case 114: case 115: case 116: case 117: case 118:
                this.octave = k - 112 + (this.type === "mod" ? 1 : 0);
                if (this.type === "mod") this.octave = Math.min(3, this.octave);
                this.app.changed();
                return true;
        }
        if (this.edit) {
            switch (k) {
                case 46: this.clearField(shift); return true;
                case 8: this.shift(false, shift); return true;
                case 45: this.shift(true, shift); return true;
                case 20: this.keyOff(); return true;
            }
            if (this.field === 0) {
                if (k === 49) { this.keyOff(); return true; }
            } else if (this.field === 5) {
                if (this.effectLetter(k)) return true;
            } else {
                if (this.field === 3 && this.volumeLetter(k)) return true;
                const v = k >= 48 && k <= 57 ? k - 48 : k >= 65 && k <= 70 ? k - 55 : k >= 96 && k <= 105 ? k - 96 : -1;
                if (v >= 0) { this.digit(v); return true; }
            }
        }
        if (this.field === 0 || !this.edit) {
            const semi = this.keys.get(k);
            if (semi !== undefined) { if (!e.repeat) this.noteDown(k, semi); return true; }
        }
        return false;
    }

    keyUp(e) { return this.noteUp(e.keyCode); }

    // The row, the channel and the field under a point of the window, or null
    at(x, y) {
        x -= this.x; y -= this.y;
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
        const i = Math.floor((x - this.gutter) / this.chanW), ch = this.first + Math.max(0, Math.min(this.shown - 1, i));
        if (y < HEADER) return { header: true, ch: ch, mute: x - this.gutter - i * this.chanW > this.chanW - 34 };
        const row = this.row + Math.floor((y - HEADER) / this.rowH) - this.half;
        const col = (x - this.gutter - (ch - this.first) * this.chanW) / this.cw;
        let field = 0;
        for (let f = 7; f >= 0; f--) { const b = this.fieldBox(f); if (b && col >= b[0] - 0.5) { field = f; break; } }
        return { row: row, ch: ch, field: field };
    }

    mouseDown(e) {
        const hit = this.at(e.x, e.y);
        if (!hit) return false;
        if (hit.header) {
            if (e.which === 3 || this.app.mods.ctrl || !hit.mute) this.app.audio.solo(hit.ch);
            else this.app.audio.mute(hit.ch, !this.app.audio.mutes[hit.ch]);
            this.backDirty = true;
            this.app.changed();
            return true;
        }
        const p = this.pattern;
        if (hit.row < 0 || hit.row >= p.rows) return true;
        this.dropSelection();
        if (!this.app.following) this.setRow(hit.row);
        this.setChannel(hit.ch, hit.field);
        this.anchor = { c: this.ch, r: this.app.following ? this.row : hit.row };
        this.drag = !this.app.following;
        return true;
    }

    mouseMove(e) {
        if (!this.drag) return false;
        const hit = this.at(Math.max(this.x + this.gutter, Math.min(this.x + this.w - 1, e.x)), Math.max(this.y + HEADER, Math.min(this.y + this.h - 1, e.y)));
        if (!hit || hit.header) return true;
        const p = this.pattern, row = Math.max(0, Math.min(p.rows - 1, hit.row)), a = this.anchor;
        if (row === a.r && hit.ch === a.c && !this.selection) return true;
        this.selection = { c0: Math.min(a.c, hit.ch), c1: Math.max(a.c, hit.ch), r0: Math.min(a.r, row), r1: Math.max(a.r, row) };
        this.rowsDirty = true;
        return true;
    }

    mouseUp() {
        const d = this.drag;
        this.drag = false;
        return d;
    }

    wheel(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        if (this.app.mods.shift) { this.setChannel(this.ch + (e.yrel > 0 ? -1 : 1)); return true; }
        if (this.app.following) return true;
        const p = this.pattern, d = e.yrel > 0 ? -4 : 4;
        this.setRow(Math.max(0, Math.min(p.rows - 1, this.row + d)));
        return true;
    }

    /* }}} */
}

TK.Pattern = Pattern;
TK.Pattern.LAYOUTS = Object.keys(LAYOUTS);

})();
