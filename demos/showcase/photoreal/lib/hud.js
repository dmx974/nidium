/*
 * Photoreal: the command board overlay of the demos. Panels of frosted glass (their canvas shader reads the 3D
 * view under them, n_backdrop, blurred by its mipmaps), thin lines, Consolas, live graphs, and the controls
 * (sliders, toggles, choices, buttons) drawn on 2D canvases.
 *
 *   const hud = new HUD(root, { title, subtitle, accent });
 *   const p = hud.panel("render", { title: "RENDER", anchor: "tl", x: 20, y: 70, w: 300 });
 *   p.graph("FRAME", () => ms, { max: 16.7, unit: "ms" });
 *   p.slider("EXPOSURE", { min: -3, max: 3, value: 0, step: 0.1, onChange: (v) => ... });
 *   p.toggle("TAA", true, (on) => ...);
 *   p.choice("VIEW", ["LIT", "ALBEDO"], 0, (i) => ...);
 *   hud.update(dt, stats)   // each frame
 *
 * H hides the overlay (clean screenshots), and the letterbox of the cinematic mode shows the name of the shot.
 */

const COL = {
    accent: "#4fe3ff", hi: "#c9f7ff", line: "rgba(120, 220, 255, 0.30)", lineDim: "rgba(120, 220, 255, 0.12)",
    text: "rgba(215, 240, 250, 0.92)", dim: "rgba(170, 205, 220, 0.55)", amber: "#ffb547", font: "Consolas",
};

// The glass: the backdrop blurred (a lower mipmap, sampled 5 times), darkened and tinted, under what the 2D context drew
const FROST = `
#ifdef GL_ES
precision highp float;
#endif
uniform vec3 u_tint;
uniform float u_alpha;
void main(void) {
    vec2 px = 1.0 / n_BackdropRect.zw;
    vec2 q = n_BackdropCoord;
    vec3 b = texture2D(n_backdrop, q, 4.0).rgb * 0.36;
    b += texture2D(n_backdrop, q + vec2(6.0, 4.0) * px, 4.5).rgb * 0.16;
    b += texture2D(n_backdrop, q + vec2(-6.0, -4.0) * px, 4.5).rgb * 0.16;
    b += texture2D(n_backdrop, q + vec2(-4.0, 6.0) * px, 4.5).rgb * 0.16;
    b += texture2D(n_backdrop, q + vec2(4.0, -6.0) * px, 4.5).rgb * 0.16;
    // What the 2D context drew (premultiplied): its alpha gives the shape of the panel
    vec4 ui = texture2D(n_texture, n_TexCoord);
    float inside = step(0.003, ui.a);
    float l = dot(b, vec3(0.299, 0.587, 0.114));
    vec3 glass = mix(vec3(l), b, 0.6) * 0.55 + u_tint * 0.06;
    // A faint sheen from the top
    glass += vec3(0.02, 0.04, 0.05) * (1.0 - n_TexCoord.y);
    gl_FragColor = vec4(glass * (1.0 - ui.a) + ui.rgb, 1.0) * inside * u_alpha;
}`;

function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function text(ctx, s, x, y, size, color, align = "left", weight = "") {
    ctx.fontSize = size;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
}

const ROW = { stat: 20, graph: 58, slider: 34, toggle: 22, choice: 40, button: 30, text: 18, gap: 10, bars: 74 };

// The chips of a choice: as many per line as their longest label allows (Consolas 10px: 5.5 px per character),
// on several lines when they don't fit on one
function chips(r, w) {
    const n = r.options.length, longest = Math.max(1, ...r.options.map((o) => String(o).length));
    const cols = Math.max(1, Math.min(n, Math.floor((w - 24) / (longest * 5.5 + 12))));
    return { cols, lines: Math.ceil(n / cols), bw: (w - 24) / cols };
}
const rowHeight = (r, w) => (r.type === "choice" ? 20 + chips(r, w).lines * 20 : ROW[r.type]);

class Panel {
    constructor(hud, id, o) {
        this.hud = hud;
        this.id = id;
        this.o = Object.assign({ anchor: "tl", x: 20, y: 70, w: 300, title: id.toUpperCase(), accent: hud.accent }, o);
        this.rows = [];
        this.dirty = true;
        this.drag = null;
    }

    _add(r) { this.rows.push(r); this.dirty = true; this.hud._layoutLater(); return r; }
    stat(label, get, o = {}) { return this._add(Object.assign({ type: "stat", label, get }, o)); }
    graph(label, get, o = {}) { return this._add(Object.assign({ type: "graph", label, get, max: 16.7, unit: "", history: new Float32Array(120), n: 0 }, o)); }
    bars(label, get, o = {}) { return this._add(Object.assign({ type: "bars", label, get }, o)); }
    text(get, o = {}) { return this._add(Object.assign({ type: "text", get }, o)); }
    gap() { return this._add({ type: "gap" }); }
    slider(label, o) {
        const r = this._add(Object.assign({ type: "slider", label, min: 0, max: 1, step: 0.01, value: 0, format: (v) => v.toFixed(2) }, o));
        r.set = (v) => { r.value = v; this.dirty = true; };
        return r;
    }
    toggle(label, value, onChange) {
        const r = this._add({ type: "toggle", label, value, onChange });
        r.set = (v) => { r.value = v; this.dirty = true; };
        return r;
    }
    choice(label, options, index, onChange) {
        const r = this._add({ type: "choice", label, options, index, onChange });
        r.set = (i) => { r.index = i; this.dirty = true; };
        return r;
    }
    button(label, onClick) { return this._add({ type: "button", label, onClick }); }

    height() { return 34 + this.rows.reduce((h, r) => h + rowHeight(r, this.o.w), 0) + 10; }

    mount(root) {
        this.root = root;
        const h = this.height(), w = this.o.w;
        if (this.canvas) this.canvas.removeFromParent && this.canvas.removeFromParent();
        const c = this.canvas = new Canvas(w, h);
        c.position = "relative";
        root.add(c);
        this.ctx = c.getContext("2d");
        this.ctx.fontFamily = COL.font;
        this.w = w; this.h = h;
        try {
            this.program = this.ctx.attachFragmentShader(FROST, { backdropMargin: 16 });
            const tint = this.o.accent.match(/\w\w/g).map((x) => parseInt(x, 16) / 255);
            this.program.uniform3f(this.program.getUniformLocation("u_tint"), tint[0], tint[1], tint[2]);
            this.program.uniform1f(this.program.getUniformLocation("u_alpha"), 1);
        } catch (e) {
            this.program = null;
        }
        c.addEventListener("mousedown", (e) => this._mouse("down", e.layerX, e.layerY));
        c.addEventListener("mousemove", (e) => this._mouse("move", e.layerX, e.layerY));
        c.addEventListener("mouseup", (e) => this._mouse("up", e.layerX, e.layerY));
        for (const p of this.hud.panels) if (p.canvas) p.place();
        this.dirty = true;
    }

    place() {
        const W = window.innerWidth, H = window.innerHeight, o = this.o;
        // A panel anchored at the top never covers the one above it on the same side (a choice can grow)
        let y = o.y;
        if (o.anchor[0] === "t") {
            for (const p of this.hud.panels) {
                if (p === this) break;
                if (p.canvas && p.o.anchor === o.anchor) y = Math.max(y, p.canvas.top + p.h + 8);
            }
        }
        this.canvas.left = Math.round(o.anchor[1] === "r" ? W - o.x - this.w : o.x);
        this.canvas.top = Math.round(o.anchor[0] === "b" ? H - o.y - this.h : y);
    }

    _rowAt(y) {
        let top = 34;
        for (const r of this.rows) {
            const h = rowHeight(r, this.w);
            if (y >= top && y < top + h) return { r, top };
            top += h;
        }
        return null;
    }

    _mouse(type, x, y) {
        const hit = this._rowAt(y);
        if (type === "up") {
            if (this.drag) this.hud.emit("control", { panel: this.id, label: this.drag.label, value: this.drag.value });
            this.drag = null;
            return;
        }
        if (type === "move") {
            if (this.drag) this._slide(this.drag, x);
            return;
        }
        if (!hit) return;
        const r = hit.r;
        if (r.type === "slider") { this.drag = r; this._slide(r, x); }
        if (r.type === "toggle") {
            r.value = !r.value;
            this.dirty = true;
            if (r.onChange) r.onChange(r.value);
            this.hud.emit("control", { panel: this.id, label: r.label, value: r.value });
        }
        if (r.type === "choice") {
            const n = r.options.length, { cols, bw } = chips(r, this.w);
            const line = Math.max(0, Math.floor((y - hit.top - 18) / 20));
            const i = Math.max(0, Math.min(n - 1, line * cols + Math.max(0, Math.min(cols - 1, Math.floor((x - 12) / bw)))));
            if (i !== r.index) {
                r.index = i;
                this.dirty = true;
                if (r.onChange) r.onChange(i, r.options[i]);
                this.hud.emit("control", { panel: this.id, label: r.label, value: r.options[i] });
            }
        }
        if (r.type === "button") {
            r.flash = 1;
            this.dirty = true;
            if (r.onClick) r.onClick();
            this.hud.emit("control", { panel: this.id, label: r.label });
        }
    }

    _slide(r, x) {
        const t = Math.max(0, Math.min(1, (x - 12) / (this.w - 24)));
        let v = r.min + t * (r.max - r.min);
        v = Math.round(v / r.step) * r.step;
        if (v !== r.value) {
            r.value = v;
            this.dirty = true;
            if (r.onChange) r.onChange(v);
        }
    }

    sample() {
        for (const r of this.rows) {
            if (r.type === "graph") {
                r.history[r.n % r.history.length] = r.get();
                r.n++;
            }
        }
    }

    draw() {
        // New options of a choice can need more lines: a taller canvas
        if (this.root && this.height() !== this.h) this.mount(this.root);
        const ctx = this.ctx, w = this.w, h = this.h, accent = this.o.accent;
        const k = 10;
        ctx.clearRect(0, 0, w, h);
        // Frame: chamfered corners; the fill is almost transparent, the shader puts the glass under it
        ctx.beginPath();
        ctx.moveTo(k + 0.5, 0.5); ctx.lineTo(w - 0.5, 0.5); ctx.lineTo(w - 0.5, h - k - 0.5);
        ctx.lineTo(w - k - 0.5, h - 0.5); ctx.lineTo(0.5, h - 0.5); ctx.lineTo(0.5, k + 0.5); ctx.closePath();
        ctx.fillStyle = this.program ? "rgba(4, 14, 20, 0.30)" : "rgba(4, 14, 20, 0.72)";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = COL.line;
        ctx.stroke();
        // Header
        ctx.fillStyle = accent;
        ctx.fillRect(12, 12, 3, 12);
        text(ctx, this.o.title, 22, 23, 12, COL.hi);
        ctx.fillStyle = COL.lineDim;
        ctx.fillRect(12, 30, w - 24, 1);
        // Corner ticks
        ctx.fillStyle = accent;
        ctx.fillRect(w - 18, 3, 14, 1); ctx.fillRect(w - 4, 3, 1, 8);

        let y = 34;
        for (const r of this.rows) {
            const rh = rowHeight(r, w);
            if (r.type === "stat") {
                text(ctx, r.label, 12, y + 14, 11, COL.dim);
                text(ctx, String(r.get()), w - 12, y + 14, 12, r.color || COL.text, "right");
            } else if (r.type === "text") {
                text(ctx, String(r.get()), 12, y + 13, 11, r.color || COL.dim);
            } else if (r.type === "graph") {
                const cur = r.history[(r.n - 1 + r.history.length) % r.history.length];
                text(ctx, r.label, 12, y + 13, 11, COL.dim);
                text(ctx, cur.toFixed(r.digits === undefined ? 2 : r.digits) + " " + r.unit, w - 12, y + 13, 12, COL.text, "right");
                const gx = 12, gy = y + 20, gw = w - 24, gh = rh - 26;
                ctx.fillStyle = "rgba(120, 220, 255, 0.05)";
                ctx.fillRect(gx, gy, gw, gh);
                // Budget line
                if (r.budget) {
                    const by = gy + gh - Math.min(1, r.budget / r.max) * gh;
                    ctx.fillStyle = rgba(COL.amber, 0.45);
                    ctx.fillRect(gx, Math.round(by), gw, 1);
                }
                ctx.beginPath();
                const N = r.history.length, cnt = Math.min(r.n, N);
                for (let i = 0; i < cnt; i++) {
                    const v = r.history[(r.n - cnt + i) % N];
                    const px = gx + (N - cnt + i) / (N - 1) * gw, py = gy + gh - Math.min(1, v / r.max) * gh;
                    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
                }
                ctx.strokeStyle = accent;
                ctx.lineWidth = 1.2;
                ctx.stroke();
                if (cnt > 1) {
                    ctx.lineTo(gx + gw, gy + gh);
                    ctx.lineTo(gx + (N - cnt) / (N - 1) * gw, gy + gh);
                    ctx.closePath();
                    ctx.fillStyle = rgba(accent, 0.12);
                    ctx.fill();
                }
            } else if (r.type === "bars") {
                // Named values as horizontal bars (the timings of the passes)
                const vals = r.get();
                text(ctx, r.label, 12, y + 13, 11, COL.dim);
                const max = r.max || Math.max(1e-3, ...vals.map((v) => v[1]));
                vals.slice(0, 4).forEach(([name, v], i) => {
                    const by = y + 20 + i * 13;
                    text(ctx, name, 12, by + 9, 10, COL.dim);
                    ctx.fillStyle = rgba(accent, 0.15);
                    ctx.fillRect(80, by + 2, w - 150, 8);
                    ctx.fillStyle = rgba(accent, 0.8);
                    ctx.fillRect(80, by + 2, (w - 150) * Math.min(1, v / max), 8);
                    text(ctx, v.toFixed(2), w - 12, by + 9, 10, COL.text, "right");
                });
            } else if (r.type === "slider") {
                text(ctx, r.label, 12, y + 13, 11, COL.dim);
                text(ctx, r.format(r.value), w - 12, y + 13, 12, COL.text, "right");
                const t = (r.value - r.min) / (r.max - r.min);
                const sx = 12, sw = w - 24, sy = y + 23;
                ctx.fillStyle = COL.lineDim;
                ctx.fillRect(sx, sy, sw, 2);
                ctx.fillStyle = accent;
                ctx.fillRect(sx, sy, sw * t, 2);
                ctx.fillRect(sx + sw * t - 2, sy - 4, 4, 10);
            } else if (r.type === "toggle") {
                text(ctx, r.label, 12, y + 15, 11, r.value ? COL.text : COL.dim);
                const bx = w - 40, by = y + 5;
                ctx.strokeStyle = r.value ? accent : COL.line;
                ctx.strokeRect(bx + 0.5, by + 0.5, 28, 12);
                ctx.fillStyle = r.value ? accent : COL.dim;
                ctx.fillRect(r.value ? bx + 17 : bx + 3, by + 3, 9, 7);
            } else if (r.type === "choice") {
                text(ctx, r.label, 12, y + 12, 11, COL.dim);
                const { cols, bw } = chips(r, w);
                r.options.forEach((opt, i) => {
                    const bx = 12 + (i % cols) * bw, by = y + 18 + Math.floor(i / cols) * 20;
                    const on = i === r.index;
                    ctx.fillStyle = on ? rgba(accent, 0.22) : "rgba(120, 220, 255, 0.04)";
                    ctx.fillRect(bx + 1, by, bw - 2, 18);
                    ctx.fillStyle = on ? accent : COL.lineDim;
                    ctx.fillRect(bx + 1, by + 17, bw - 2, 1);
                    text(ctx, opt, bx + bw / 2, by + 13, 10, on ? COL.hi : COL.dim, "center");
                });
            } else if (r.type === "button") {
                const by = y + 4;
                ctx.fillStyle = rgba(accent, r.flash ? 0.35 * r.flash + 0.1 : 0.1);
                ctx.fillRect(12, by, w - 24, 22);
                ctx.strokeStyle = rgba(accent, 0.6);
                ctx.strokeRect(12.5, by + 0.5, w - 25, 21);
                text(ctx, r.label, w / 2, by + 15, 11, COL.hi, "center");
                if (r.flash) { r.flash = Math.max(0, r.flash - 0.1); this.dirty = true; }
            }
            y += rh;
        }
        this.dirty = false;
    }
}

export class HUD {
    constructor(root, o = {}) {
        this.root = root;
        this.title = o.title || "PHOTOREAL";
        this.subtitle = o.subtitle || "";
        this.accent = o.accent || COL.accent;
        this.panels = [];
        this.visible = true;
        this.listeners = {};
        this.fps = 0;
        this.frameMs = 0;
        this.stats = {};
        this.shot = "";
        this.letterbox = 0;
        this.sampleClock = 0;
        this._frames = 0;
        this._fpsClock = 0;
        this.mounted = false;
        this.info = o.info || [];
        window.addEventListener("keydown", (e) => {
            if (e.keyCode === 72) this.toggle();
        });
        window.addEventListener("resize", () => this.layout());
    }

    on(name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn); }
    emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); }

    panel(id, o) {
        const p = new Panel(this, id, o);
        this.panels.push(p);
        this._layoutLater();
        return p;
    }

    _layoutLater() { this.needsLayout = true; }

    layout() {
        const root = this.root;
        this.needsLayout = false;
        const W = window.innerWidth, H = window.innerHeight;
        // Letterbox bars (cinematic mode)
        if (!this.bars) {
            this.bars = [new Canvas(W, 1), new Canvas(W, 1)];
            for (const b of this.bars) { b.position = "relative"; root.add(b); b.ctx2 = b.getContext("2d"); }
        }
        // Top bar
        if (this.top) this.top.removeFromParent && this.top.removeFromParent();
        this.top = new Canvas(W, 52);
        this.top.position = "relative";
        this.top.left = 0;
        this.top.top = 0;
        root.add(this.top);
        this.topCtx = this.top.getContext("2d");
        this.topCtx.fontFamily = COL.font;
        for (const p of this.panels) p.mount(root);
        this._applyVisibility();
    }

    toggle() {
        this.visible = !this.visible;
        this._applyVisibility();
        this.emit("hud", { visible: this.visible });
    }

    _applyVisibility() {
        const show = (c, v) => { if (c) { v ? c.show() : c.hide(); } };
        show(this.top, this.visible);
        for (const p of this.panels) show(p.canvas, this.visible);
    }

    _drawTop() {
        const ctx = this.topCtx, W = this.top.width, s = this.stats;
        ctx.clearRect(0, 0, W, 52);
        const g = ctx.createLinearGradient(0, 0, 0, 52);
        g.addColorStop(0, "rgba(0, 6, 10, 0.70)");
        g.addColorStop(1, "rgba(0, 6, 10, 0.0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, 52);
        ctx.fillStyle = this.accent;
        ctx.fillRect(20, 16, 3, 20);
        text(ctx, this.title, 32, 32, 18, COL.hi);
        ctx.fontSize = 18;
        const tw = ctx.measureText ? ctx.measureText(this.title).width : this.title.length * 10;
        text(ctx, this.subtitle, 32 + tw + 18, 31, 12, COL.dim);
        const items = [
            ["FPS", this.fps.toFixed(0)], ["FRAME", this.frameMs.toFixed(2) + " ms"],
            ["TRIS", formatCount(s.triangles || 0)], ["DRAWS", String(s.drawCalls || 0)], ...this.info.map((f) => f()),
        ];
        let x = W - 20;
        for (let i = items.length - 1; i >= 0; i--) {
            const [k, v] = items[i];
            text(ctx, v, x, 31, 14, COL.text, "right");
            ctx.fontSize = 14;
            const vw = ctx.measureText ? ctx.measureText(v).width : v.length * 8;
            text(ctx, k, x - vw - 8, 31, 10, COL.dim, "right");
            ctx.fontSize = 10;
            const kw = ctx.measureText ? ctx.measureText(k).width : k.length * 6;
            x -= vw + kw + 30;
        }
        ctx.fillStyle = COL.lineDim;
        ctx.fillRect(20, 51, W - 40, 1);
    }

    _drawBars() {
        const W = window.innerWidth, H = window.innerHeight;
        const bh = Math.round(Math.min(H * 0.075, 66) * this.letterbox);
        const [a, b] = this.bars;
        for (const [c, y] of [[a, 0], [b, H - bh]]) {
            if (bh < 1) { c.hide(); continue; }
            c.show();
            if (c.width !== W || c.height !== bh) { c.width = W; c.height = bh; }
            c.left = 0;
            c.top = y;
            c.ctx2.fillStyle = "#000";
            c.ctx2.fillRect(0, 0, W, bh);
        }
        if (bh > 8 && this.shot) {
            const ctx = b.ctx2;
            ctx.fontFamily = COL.font;
            text(ctx, this.shot, 40, Math.min(bh - 10, 34), 13, rgba("#ffffff", 0.75 * this.letterbox));
            text(ctx, this.subtitle, W - 40, Math.min(bh - 10, 34), 11, rgba("#ffffff", 0.4 * this.letterbox), "right");
        }
    }

    // Once per frame: dt in seconds, stats of the renderer
    update(dt, stats, cinematic) {
        if (this.needsLayout || !this.top) this.layout();
        this.stats = stats || {};
        this._frames++;
        this._fpsClock += dt;
        this.frameMs = this.frameMs * 0.9 + dt * 1000 * 0.1;
        if (this._fpsClock >= 0.5) { this.fps = this._frames / this._fpsClock; this._frames = 0; this._fpsClock = 0; }
        const target = cinematic ? 1 : 0;
        const lb = this.letterbox + (target - this.letterbox) * Math.min(1, dt * 3);
        const barsChanged = Math.abs(lb - this.letterbox) > 1e-3 || this._shotDrawn !== this.shot;
        this.letterbox = Math.abs(lb - target) < 1e-3 ? target : lb;
        if (barsChanged) { this._drawBars(); this._shotDrawn = this.shot; }
        // Graphs are sampled and the panels drawn again 15 times per second
        this.sampleClock += dt;
        const tick = this.sampleClock >= 1 / 15;
        if (tick) this.sampleClock = 0;
        if (!this.visible) return;
        if (tick) this._drawTop();
        for (const p of this.panels) {
            if (tick) { p.sample(); p.dirty = true; }
            if (p.dirty) p.draw();
        }
    }
}

export function formatCount(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(2) + " M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + " K";
    return String(Math.round(n));
}
