/*
 * What the views of the tracker share: the colors, the layers they draw on, the names of the notes, the panels,
 * and the small controls drawn on a canvas (knobs, buttons and displays of demos/audio/lib/plugin-ui.js).
 *
 * A view owns a few canvases without surface (what it draws is recorded and replayed by the compositor) and draws
 * one again only when what it shows changed.
 */
"use strict";

(function() {

const TK = globalThis.TK = {};

TK.C = {
    bg: "#04050b", panel: "#090c18", panel2: "#0d1122", edge: "#1c2547", edgeHi: "#2f3d75", line: "#141b36",
    text: "#a9b9de", dim: "#4c5b88", faint: "#27315a", bright: "#eef4ff",
    note: "#f2f6ff", ins: "#ffb44a", vol: "#58e390", fx: "#ff5fa8", param: "#63cbff",
    beat: "rgba(110, 140, 255, 0.055)", bar: "rgba(110, 140, 255, 0.12)",
    cursor: "#ff9a2e", edit: "#ff3b5c", play: "#39e6ff", copper: ["#ff7a1a", "#ffc46b", "#fff2c9"],
    ok: "#58e390", warn: "#ffc046", bad: "#ff4d5e"
};
TK.MONO = "Consolas";
TK.SANS = "Segoe UI";

/* {{{ Colors */

// hue 0..360, saturation and lightness 0..1
TK.hsl = function(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    const hex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
    return "#" + hex(r) + hex(g) + hex(b);
};

TK.alpha = function(color, a) {
    const n = parseInt(color.slice(1), 16);
    return "rgba(" + (n >> 16) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ", " + a.toFixed(3) + ")";
};

// The color of a channel: from copper to magenta to cyan across the channels
TK.channelColor = function(i, n, l) {
    return TK.hsl(22 + 300 * (n > 1 ? i / (n - 1) : 0) * (n > 8 ? 1 : 0.72), 0.95, l === undefined ? 0.62 : l);
};

/* }}} */

/* {{{ Layers */

TK.layer = function(parent, surface) {
    const c = new Canvas(1, 1);
    c.position = "relative";
    if (!surface) c.ownSurface = false;
    (parent || document.canvas).add(c);
    return c;
};

// Places a layer. Returns true when its size changed.
TK.place = function(c, x, y, w, h) {
    x = Math.round(x); y = Math.round(y); w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    c.left = x; c.top = y;
    if (c.width === w && c.height === h) return false;
    c.width = w; c.height = h;
    return true;
};

TK.begin = function(c) {
    c.clear();
    return c.getContext("2d");
};

TK.inside = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/* }}} */

/* {{{ Text */

TK.font = function(ctx, size, family, color) {
    ctx.fontFamily = family || TK.MONO;
    ctx.fontSize = size;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    if (color) ctx.fillStyle = color;
};

const widths = new Map();
// The advance of a character of the fixed font at a size
TK.charWidth = function(ctx, size) {
    let w = widths.get(size);
    if (w) return w;
    TK.font(ctx, size);
    const m = ctx.measureText("0000000000000000");
    w = (m && m.width > 0 ? m.width : size * 0.55 * 16) / 16;
    widths.set(size, w);
    return w;
};

const HEX = "0123456789ABCDEF";
TK.hex2 = (v) => HEX[(v >> 4) & 15] + HEX[v & 15];
TK.hex1 = (v) => HEX[v & 15];
TK.pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length));
TK.clock = function(seconds) {
    if (!(seconds >= 0)) return "--:--";
    const s = Math.floor(seconds);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};

const NOTES = ["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"];
// A note of a pattern (1..96, 97 a key off). ProTracker counts its octaves two under the ones of FT2.
TK.noteName = function(note, type) {
    if (!note) return "···";
    if (note === 97) return type === "s3m" ? "^^^" : "===";
    const key = note - 1, octave = Math.floor(key / 12) - (type === "mod" ? 2 : 0);
    return NOTES[key % 12] + (octave < 0 ? "-" : octave > 9 ? "+" : octave);
};

// The two characters of a volume column
TK.volumeText = function(v, type) {
    if (!v) return "··";
    if (v >= 0x10 && v <= 0x50) return TK.hex2(v - 0x10);
    if (type !== "xm") return "··";
    return "-+DUSVPLRM"[(v >> 4) - 6] + HEX[v & 15];
};

TK.effectText = function(fx, param, type) {
    if (!fx && !param) return "·";
    if (type === "s3m") return fx ? String.fromCharCode(64 + fx) : "·";
    return "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[fx] || "?";
};

/* }}} */

/* {{{ Panels */

// A dark glass panel with its title on the top edge
TK.panel = function(ctx, x, y, w, h, title, accent) {
    const C = TK.C;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, C.panel2);
    g.addColorStop(1, C.panel);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = C.edge;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    // a line of light on the top edge, as on glass
    const hi = ctx.createLinearGradient(x, 0, x + w, 0);
    hi.addColorStop(0, "rgba(120, 150, 255, 0)");
    hi.addColorStop(0.3, "rgba(120, 150, 255, 0.5)");
    hi.addColorStop(1, "rgba(120, 150, 255, 0)");
    ctx.fillStyle = hi;
    ctx.fillRect(x + 1, y + 1, w - 2, 1);
    if (title) {
        TK.font(ctx, 9, TK.SANS, accent || C.dim);
        const tw = ctx.measureText(title).width;
        ctx.fillStyle = C.panel2;
        ctx.fillRect(x + 9, y, tw + 10, 2);
        ctx.fillStyle = accent || C.dim;
        ctx.fillRect(x + 4, y + 7, 3, 3);
        ctx.fillText(title, x + 11, y + 11);
    }
};

TK.HEAD = 17;       // the height a panel keeps for its title

/* }}} */

/* {{{ Controls drawn on a canvas */

/*
 * A panel of controls: a layer, and controls that are objects with a rectangle.
 *   { type: "knob", x, y, r, label, value (0..1), steps (0: continuous), marks, onchange(value), text(value) }
 *   { type: "button", x, y, w, h, label, on, onclick(), color }
 *   { type: "seg", x, y, h, digits, text, label, color }
 *   { type: "step", x, y, w, h, label, text, onstep(+1 | -1) }       a value with two arrows
 */
class Controls {
    constructor(parent, title) {
        this.canvas = TK.layer(parent);
        this.title = title;
        this.items = [];
        this.dirty = true;
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.drag = null;
        this.theme = null;
        this.background = null;      // (ctx, w, h)
    }

    add(item) { this.items.push(item); this.dirty = true; return item; }
    clearItems() { this.items.length = 0; this.dirty = true; }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.canvas, x, y, w, h);
        this.dirty = true;
    }

    frame() {
        if (!this.dirty) return;
        this.dirty = false;
        const ctx = TK.begin(this.canvas), C = TK.C, t = this.theme || (this.theme = TK.kit());
        if (this.background) this.background(ctx, this.w, this.h);
        else TK.panel(ctx, 0, 0, this.w, this.h, this.title);
        const D = globalThis.PluginUI ? PluginUI.draw : null;
        for (const it of this.items) {
            if (it.hidden) continue;
            if (it.type === "knob") {
                const n = it.steps ? Math.round(it.value * it.steps) / it.steps : it.value;
                if (D) D.knob(ctx, it.x, it.y, it.r, n, { style: "glass", accent: it.color || C.play, ticks: it.steps ? it.steps + 1 : 0, bipolar: !!it.bipolar, readout: it.text ? it.text(it.value) : "" }, t);
                TK.font(ctx, 9, TK.SANS, C.dim);
                ctx.textAlign = "center";
                ctx.fillText(it.label, it.x, it.y + it.r + 13);
                ctx.textAlign = "left";
            } else if (it.type === "button") {
                const on = typeof it.on === "function" ? it.on() : it.on, col = it.color || C.play;
                ctx.fillStyle = on ? TK.alpha(col, 0.16) : "rgba(255, 255, 255, 0.03)";
                ctx.fillRect(it.x, it.y, it.w, it.h);
                ctx.strokeStyle = on ? col : C.edge;
                ctx.lineWidth = 1;
                ctx.strokeRect(it.x + 0.5, it.y + 0.5, it.w - 1, it.h - 1);
                if (it.icon) it.icon(ctx, it.x + it.w / 2, it.y + it.h / 2, on ? col : C.text);
                else {
                    TK.font(ctx, it.size || 10, TK.SANS, on ? col : C.text);
                    ctx.textAlign = "center";
                    ctx.fillText(it.label, it.x + it.w / 2, it.y + it.h / 2 + (it.size || 10) * 0.36);
                    ctx.textAlign = "left";
                }
            } else if (it.type === "seg") {
                const text = typeof it.text === "function" ? it.text() : it.text;
                if (D) D.seg7(ctx, it.x, it.y, it.h, text, { digits: it.digits, color: it.color || C.cursor }, t);
                if (it.label) { TK.font(ctx, 8, TK.SANS, C.dim); ctx.fillText(it.label, it.x, it.y - 4); }
            } else if (it.type === "step") {
                const text = typeof it.text === "function" ? it.text() : it.text;
                ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
                ctx.fillRect(it.x, it.y, it.w, it.h);
                ctx.strokeStyle = C.edge;
                ctx.strokeRect(it.x + 0.5, it.y + 0.5, it.w - 1, it.h - 1);
                TK.font(ctx, 8, TK.SANS, C.dim);
                ctx.fillText(it.label, it.x, it.y - 4);
                TK.font(ctx, 13, TK.MONO, it.color || C.ins);
                ctx.textAlign = "center";
                ctx.fillText(text, it.x + it.w / 2, it.y + it.h / 2 + 5);
                ctx.textAlign = "left";
                ctx.fillStyle = C.dim;
                const cy = it.y + it.h / 2;
                ctx.beginPath(); ctx.moveTo(it.x + 4, cy); ctx.lineTo(it.x + 9, cy - 4); ctx.lineTo(it.x + 9, cy + 4); ctx.fill();
                ctx.beginPath(); ctx.moveTo(it.x + it.w - 4, cy); ctx.lineTo(it.x + it.w - 9, cy - 4); ctx.lineTo(it.x + it.w - 9, cy + 4); ctx.fill();
            } else if (it.type === "custom") {
                it.draw(ctx);
            }
        }
    }

    hit(x, y) {
        x -= this.x; y -= this.y;
        for (let i = this.items.length - 1; i >= 0; i--) {
            const it = this.items[i];
            if (it.hidden) continue;
            if (it.type === "knob") { if (Math.hypot(x - it.x, y - it.y) <= it.r + 6) return it; }
            else if (it.type === "button" || it.type === "step") { if (x >= it.x && y >= it.y && x < it.x + it.w && y < it.y + it.h) return it; }
            else if (it.type === "custom" && it.hit && it.hit(x, y)) return it;
        }
        return null;
    }

    mouseDown(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const it = this.hit(e.x, e.y);
        if (!it) return true;
        if (it.type === "knob") this.drag = { it: it, y: e.y, value: it.value };
        else if (it.type === "button") { if (it.onclick) it.onclick(e); this.dirty = true; }
        else if (it.type === "step") { if (it.onstep) it.onstep(e.x - this.x < it.x + it.w / 2 ? -1 : 1, e); this.dirty = true; }
        else if (it.type === "custom" && it.down) { this.drag = { it: it, custom: true }; it.down(e.x - this.x, e.y - this.y, e); this.dirty = true; }
        return true;
    }

    mouseMove(e) {
        const d = this.drag;
        if (!d) return false;
        if (d.custom) { if (d.it.move) d.it.move(e.x - this.x, e.y - this.y, e); this.dirty = true; return true; }
        const it = d.it;
        let v = Math.max(0, Math.min(1, d.value + (d.y - e.y) / (it.steps ? 22 * it.steps : 140)));
        if (it.steps) v = Math.round(v * it.steps) / it.steps;
        if (v !== it.value) { it.value = v; if (it.onchange) it.onchange(v); this.dirty = true; }
        return true;
    }

    mouseUp(e) {
        const d = this.drag;
        this.drag = null;
        if (d && d.custom && d.it.up) { d.it.up(e); this.dirty = true; }
        return !!d;
    }

    wheel(e) {
        if (!TK.inside(this, e.x, e.y)) return false;
        const it = this.hit(e.x, e.y);
        if (!it) return true;
        const dir = e.yrel > 0 ? 1 : -1;
        if (it.type === "knob") {
            const v = Math.max(0, Math.min(1, it.value + dir * (it.steps ? 1 / it.steps : 0.04)));
            if (v !== it.value) { it.value = v; if (it.onchange) it.onchange(v); this.dirty = true; }
        } else if (it.type === "step") { if (it.onstep) it.onstep(dir, e); this.dirty = true; }
        return true;
    }
}
TK.Controls = Controls;

// The theme of the kit for the pieces drawn here
TK.kit = function() {
    if (!globalThis.PluginUI) return null;
    return PluginUI.defineTheme("tracker", "glass", {
        value: TK.C.play, led: TK.C.play, screen: "#05070f", screenInk: TK.C.cursor, screenDim: "rgba(255, 154, 46, 0.07)",
        knobHi: "#3b4670", knobMid: "#1a2140", knobLo: "#0a0d1c", pointer: "#ffffff", track: "rgba(120, 150, 255, 0.16)",
        ink: TK.C.bright, label: TK.C.text, dim: TK.C.dim
    });
};

/* }}} */

/* {{{ The letters of the logo: strokes on a grid of 4 by 6 */

TK.GLYPHS = {
    T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
    R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[2, 3], [4, 6]]],
    A: [[[0, 6], [0, 2], [2, 0], [4, 2], [4, 6]], [[0, 4], [4, 4]]],
    C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]],
    K: [[[0, 0], [0, 6]], [[4, 0], [0, 3], [4, 6]]],
    E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
    N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
    I: [[[2, 0], [2, 6]]],
    D: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 1], [3, 0], [0, 0]]],
    U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
    M: [[[0, 6], [0, 0], [2, 3], [4, 0], [4, 6]]]
};

// The path of a word: units of |u| pixels, slanted by |skew|. Returns its width.
TK.wordPath = function(ctx, word, x, y, u, skew, gap) {
    let at = x;
    for (const ch of word) {
        const g = TK.GLYPHS[ch];
        if (g) {
            for (const stroke of g) {
                for (let i = 0; i < stroke.length; i++) {
                    const px = at + stroke[i][0] * u + (6 - stroke[i][1]) * u * skew, py = y + stroke[i][1] * u;
                    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
                }
            }
        }
        at += (ch === "I" ? 4 : 4) * u + gap;
    }
    return at - x - gap;
};

/* }}} */

})();
