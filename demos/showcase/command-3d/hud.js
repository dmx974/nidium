/*
 * Helios Command: the 2D layers above the scene. The kit (colors, text, gauges), the glass panels (2D canvases
 * whose fragment shader reads the window under them through n_backdrop: the scene blurred, tinted, with the
 * content of the canvas over it), the top bar, the station selector, and the overlay (labels, reticles and the
 * leader lines of the floating panels, drawn with Path2D).
 * The panels are moved, scaled and tilted with the native transforms of the canvases: nothing is laid out again.
 */
"use strict";

const HC = {
    cyan: "#4fe3ff", hi: "#b9f6ff", line: "rgba(79,227,255,0.38)", dimLine: "rgba(79,227,255,0.14)",
    amber: "#ffb13b", red: "#ff4040", green: "#46f08c", text: "rgba(200,240,250,0.92)", dim: "rgba(150,210,225,0.55)",
    font: "Consolas"
};
const pad2 = (n) => (n < 10 ? "0" : "") + Math.floor(n);

function htext(ctx, s, x, y, size, color, align) {
    ctx.fontSize = size;
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.fillText(s, x, y);
}

/* A ring gauge: a track, the value, ticks */
function hring(ctx, cx, cy, r, frac, value, label, col) {
    const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(79,227,255,0.13)";
    ctx.beginPath(); ctx.arc(cx, cy, r, a0, a0 + sweep); ctx.stroke();
    ctx.strokeStyle = col;
    ctx.beginPath(); ctx.arc(cx, cy, r, a0, a0 + sweep * clamp(frac, 0.004, 1)); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = HC.line;
    ctx.beginPath();
    for (let k = 0; k <= 15; k++) {
        const a = a0 + sweep * k / 15, c = Math.cos(a), s = Math.sin(a), l = k % 5 ? 7 : 10;
        ctx.moveTo(cx + c * (r + 5), cy + s * (r + 5));
        ctx.lineTo(cx + c * (r + l), cy + s * (r + l));
    }
    ctx.stroke();
    htext(ctx, value, cx, cy - 1, 14, col, "center");
    htext(ctx, label, cx, cy + r + 15, 9, HC.dim, "center");
}

/* A filled line chart of values between 0 and 1 */
function hchart(ctx, x, y, w, h, values, col, fill) {
    const n = values.length;
    if (n < 2) return;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
        const px = x + w * i / (n - 1), py = y + h - clamp(values[i], 0, 1) * h;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = col;
    ctx.stroke();
    if (fill) {
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, fill);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fill();
    }
}

function hbar(ctx, x, y, w, h, frac, col) {
    ctx.fillStyle = "rgba(79,227,255,0.10)";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = col;
    ctx.fillRect(x, y, Math.max(1, w * clamp(frac, 0, 1)), h);
}

/* The glass: the window under the canvas, blurred (the low mipmaps of n_backdrop) and tinted, the content of the
   canvas over it, chamfered corners, a bright edge. u_fade fades the whole panel, u_hot turns the edge to amber */
const GLASS_FS = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_fade, u_hot, u_time, u_tone;
void main(void) {
    vec2 res = n_Resolution;
    vec2 px = n_TexCoord * res;
    vec2 q = min(px, res - px);
    float k = 14.0;
    float cut = min(px.x + (res.y - px.y) - k, (res.x - px.x) + px.y - k) * 0.7071;
    float inside = min(min(q.x, q.y), cut);
    if (inside < 0.0 || u_fade <= 0.003) { gl_FragColor = vec4(0.0); return; }
    vec2 b = n_BackdropCoord;
    vec3 back = texture2D(n_backdrop, b, 2.5).rgb * 0.3 + texture2D(n_backdrop, b, 4.0).rgb * 0.4 + texture2D(n_backdrop, b, 5.5).rgb * 0.3;
    vec3 glass = back * u_tone + vec3(0.004, 0.026, 0.04);
    glass += vec3(0.03, 0.14, 0.2) * pow(n_TexCoord.y, 4.0) * 0.5;
    glass *= 0.93 + 0.07 * step(0.5, fract(px.y / 3.0));
    // A line of light that goes down the panel
    float scan = fract(u_time * 0.13 + res.x * 0.001);
    glass += vec3(0.2, 0.7, 0.9) * (1.0 - smoothstep(0.0, 0.035, abs((1.0 - n_TexCoord.y) - scan))) * 0.06;
    vec3 edgeCol = mix(vec3(0.31, 0.89, 1.0), vec3(1.0, 0.62, 0.2), u_hot);
    float edge = 1.0 - smoothstep(0.0, 1.6, inside);
    glass += edgeCol * (edge * (0.45 + u_hot * 0.5) + (1.0 - smoothstep(0.0, 26.0, inside)) * 0.05 * (1.0 + u_hot * 2.0));
    vec4 own = texture2D(n_texture, n_TexCoord);
    gl_FragColor = vec4(glass * (1.0 - own.a) + own.rgb, 1.0) * u_fade;
}`;

class GlassPanel {
    constructor(parent, w, h, o) {
        o = o || {};
        this.w = w;
        this.h = h;
        this.title = o.title || "";
        this.tag = o.tag || "";
        const c = this.canvas = new Canvas(w, h);
        c.position = "relative";
        c.left = o.x || 0;
        c.top = o.y || 0;
        c.pointerEvents = false;
        parent.add(c);
        this.ctx = c.getContext("2d");
        this.ctx.fontFamily = HC.font;
        this.program = this.ctx.attachFragmentShader(GLASS_FS, { backdropMargin: 0 });
        this.loc = {};
        this.fade = 0;
        this.fadeGoal = 0;
        this.hot = 0;
        this.tone = o.tone || 0.6;
        this.visible = true;
        this.set("u_fade", 0);
        this.set("u_hot", 0);
        this.set("u_tone", this.tone);
        c.hide();
        this.shown = false;
    }
    set(name, v) {
        if (!(name in this.loc)) this.loc[name] = this.program.getUniformLocation(name);
        const l = this.loc[name];
        if (l === null || l === undefined || l < 0) return;
        this.program.uniform1f(l, v);
    }
    moveTo(x, y) { this.canvas.left = Math.round(x); this.canvas.top = Math.round(y); }
    // The header, then what fn draws
    paint(fn) {
        const ctx = this.ctx, w = this.w, h = this.h;
        ctx.clearRect(0, 0, w, h);
        if (this.title) {
            ctx.fillStyle = this.hot > 0.3 ? HC.amber : HC.cyan;
            ctx.fillRect(12, 10, 3, 11);
            htext(ctx, this.title, 21, 16, 11, HC.text);
            if (this.tag) htext(ctx, this.tag, w - 12, 16, 10, HC.amber, "right");
            ctx.fillStyle = HC.dimLine;
            ctx.fillRect(10, 27, w - 20, 1);
            ctx.fillStyle = HC.cyan;
            ctx.fillRect(10, 27, 24, 1);
        }
        // Brackets on the two square corners
        ctx.strokeStyle = HC.hi;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(w - 18, 3.5); ctx.lineTo(w - 3.5, 3.5); ctx.lineTo(w - 3.5, 18);
        ctx.moveTo(3.5, h - 18); ctx.lineTo(3.5, h - 3.5); ctx.lineTo(18, h - 3.5);
        ctx.stroke();
        if (fn) fn(ctx, w, h);
    }
    // Each frame: the fade follows its goal; a panel that is not seen is hidden (no backdrop copied for it)
    tick(t, dt) {
        this.fade += (this.fadeGoal - this.fade) * (1 - Math.exp(-dt * 9));
        this.hot = Math.max(0, this.hot - dt * 0.8);
        const on = this.fade > 0.01;
        if (on != this.shown) {
            this.shown = on;
            if (on) this.canvas.show(); else this.canvas.hide();
        }
        if (!on) return;
        this.set("u_fade", this.fade);
        this.set("u_hot", this.hot);
        this.set("u_time", t);
    }
}

/*
 * A card: a small glass panel that floats next to an object of the scene, tied to it by a leader line.
 * source() gives what it shows now: { pos, key, title, tag, rows: [[label, value, color]], bar, color, hot, hidden },
 * or null when there is nothing to show. The card follows the screen position of pos with a spring, scales with
 * its distance and tilts with its own speed (translateX, translateY, scale, rotate of the canvas).
 */
class Card {
    constructor(parent, station, dx, dy, source, w, h) {
        this.panel = new GlassPanel(parent, w || 214, h || 86, { tone: 0.5 });
        this.station = station;
        this.dx = dx;
        this.dy = dy;
        this.source = source;
        this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
        this.placed = false;
        this.grow = 0;
        this.info = null;
        this.key = "";
    }
    paint() {
        const d = this.info;
        if (!d) return;
        this.panel.title = d.title;
        this.panel.tag = d.tag || "";
        this.panel.paint((ctx, w, h) => {
            let y = 41;
            for (const r of d.rows) {
                htext(ctx, r[0], 14, y, 9, HC.dim);
                htext(ctx, r[1], w - 14, y, 11, r[2] || HC.text, "right");
                y += 15;
            }
            if (d.bar !== undefined) hbar(ctx, 14, h - 11, w - 46, 3, d.bar, d.color || HC.cyan);
            if (d.draw) d.draw(ctx, w, h);
        });
    }
    /*
     * Each frame, for all the cards: where each one wants to be (next to its anchor), then the ones that overlap
     * push each other apart, then each goes where that leaves it. active(card) tells the ones to show, bounds is
     * [left, top, right, bottom] of where cards may go.
     */
    static followAll(cards, overlay, cam, t, dt, active, bounds) {
        for (const c of cards) c.aim(cam, active(c), bounds);
        Card.declutter(cards, bounds);
        for (const c of cards) c.settle(overlay, t, dt);
    }
    /*
     * Keeps the cards apart. Two cards closer than the gap push each other, half the way each, along the axis where
     * they overlap less; a card also moves off the anchor of another one (what it shows would be under it). A few
     * rounds, inside the bounds: cards that can't all fit there stay as near as the last round left them.
     */
    static declutter(cards, bounds) {
        const live = cards.filter((c) => c.anchor), gap = 10, keep = 16;
        for (let round = 0; round < 8; round++) {
            let moved = false;
            for (let i = 0; i < live.length; i++) {
                const a = live[i], w = a.panel.w, h = a.panel.h;
                for (let j = i + 1; j < live.length; j++) {
                    const b = live[j];
                    const ox = Math.min(a.gx + w, b.gx + b.panel.w) - Math.max(a.gx, b.gx) + gap;
                    const oy = Math.min(a.gy + h, b.gy + b.panel.h) - Math.max(a.gy, b.gy) + gap;
                    if (ox <= 0 || oy <= 0) continue;
                    moved = true;
                    if (ox < oy) {
                        const s = a.gx + w / 2 <= b.gx + b.panel.w / 2 ? 1 : -1;
                        a.gx -= s * ox / 2;
                        b.gx += s * ox / 2;
                    } else {
                        const s = a.gy + h / 2 <= b.gy + b.panel.h / 2 ? 1 : -1;
                        a.gy -= s * oy / 2;
                        b.gy += s * oy / 2;
                    }
                }
                for (const b of live) {
                    if (b == a) continue;
                    const px = b.anchor[0], py = b.anchor[1];
                    if (px < a.gx - keep || px > a.gx + w + keep || py < a.gy - keep || py > a.gy + h + keep) continue;
                    // Out by the nearest side
                    const left = px - (a.gx - keep), right = a.gx + w + keep - px, up = py - (a.gy - keep), down = a.gy + h + keep - py;
                    const m = Math.min(left, right, up, down);
                    if (m == left) a.gx += left; else if (m == right) a.gx -= right; else if (m == up) a.gy += up; else a.gy -= down;
                    moved = true;
                }
                a.gx = clamp(a.gx, bounds[0], bounds[2] - w);
                a.gy = clamp(a.gy, bounds[1], bounds[3] - h);
            }
            if (!moved) break;
        }
    }
    // Where the card wants to be: gx, gy, and its anchor on screen (null when it has nothing to show)
    aim(cam, active, bounds) {
        let d = null, p = null;
        if (active) {
            d = this.source();
            p = d && cam.project(d.pos);
            if (p && (p[0] < -50 || p[0] > cam.w + 50 || p[1] < -50 || p[1] > cam.h + 50)) p = null;
        }
        this.anchor = d && p ? p : null;
        if (!this.anchor) return;
        if (d.key != this.key) {
            // Another object: the card goes there at once and its line grows again
            this.key = d.key;
            this.grow = 0;
            this.info = d;
            this.paint();
        }
        this.info = d;
        this.gx = clamp(p[0] + this.dx, bounds[0], bounds[2] - this.panel.w);
        this.gy = clamp(p[1] + this.dy, bounds[1], bounds[3] - this.panel.h);
    }
    // The card goes where it's wanted (gx, gy), and its line is drawn
    settle(overlay, t, dt) {
        const P = this.panel, p = this.anchor, d = this.info;
        if (!p) {
            P.fadeGoal = 0;
            this.grow = Math.max(0, this.grow - dt * 4);
            P.tick(t, dt);
            if (P.fade < 0.02) this.placed = false;
            return;
        }
        const w = P.w, h = P.h, tx = this.gx, ty = this.gy;
        if (!this.placed) { this.x = tx; this.y = ty; this.vx = this.vy = 0; this.placed = true; }
        // A damped spring: the card lags behind its anchor, then settles
        const k = 60, damp = 15;
        this.vx += ((tx - this.x) * k - this.vx * damp) * dt;
        this.vy += ((ty - this.y) * k - this.vy * damp) * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        const cv = P.canvas;
        cv.translateX = this.x;
        cv.translateY = this.y;
        cv.scale = clamp(1.12 - p[2] * 0.0035, 0.86, 1.08) * (0.9 + 0.1 * smooth(0, 1, this.grow));
        cv.rotate = clamp(this.vx * 0.012, -5, 5);
        P.fadeGoal = d.hidden ? 0.35 : 1;
        if (d.hot) P.hot = Math.max(P.hot, 0.7);
        P.tick(t, dt);
        this.grow = Math.min(1, this.grow + dt * 2.2);
        // The leader goes to the nearest corner of the card
        const cx = this.x + (p[0] < this.x + w / 2 ? 0 : w), cy = this.y + (p[1] < this.y + h / 2 ? 0 : h);
        overlay.leader(p[0], p[1], cx, cy, this.grow, d.hot ? HC.amber : HC.cyan, P.fade * 0.85);
        // The labels of the next frame keep off the card
        overlay.block(this.x - 4, this.y - 4, w + 8, h + 8);
    }
}

/* The top of the window: the name of the room, the station, the clock, the frame rate */
class TopBar {
    constructor(parent, w, brand) {
        this.brand = brand || ["HELIOS", "COMMAND"];
        this.h = 50;
        this.canvas = new Canvas(w, this.h);
        Object.assign(this.canvas, { position: "relative", left: 0, top: 0, pointerEvents: false });
        parent.add(this.canvas);
        this.ctx = this.canvas.getContext("2d");
        this.ctx.fontFamily = HC.font;
        this.w = w;
    }
    resize(w) { this.w = w; this.canvas.width = w; }
    draw(t, state) {
        const ctx = this.ctx, w = this.w;
        ctx.clearRect(0, 0, w, this.h);
        const g = ctx.createLinearGradient(0, 0, 0, this.h);
        g.addColorStop(0, "rgba(0,6,10,0.75)");
        g.addColorStop(1, "rgba(0,6,10,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, this.h);
        // Consolas: a character of 22 pixels is 12.1 wide, one of 12 pixels 6.6
        const x1 = 18 + this.brand[0].length * 12.1 + 13, x2 = x1 + this.brand[1].length * 6.6 + 20;
        htext(ctx, this.brand[0], 18, 21, 22, HC.hi);
        htext(ctx, this.brand[1], x1, 22, 12, HC.amber);
        htext(ctx, "//  " + state.station.name + "  //  " + state.station.sub, x2, 22, 12, HC.dim);
        const on = Math.floor(t * 2) % 2 == 0;
        ctx.fillStyle = on ? HC.red : "rgba(255,64,64,0.25)";
        ctx.beginPath(); ctx.arc(w * 0.5 - 92, 21, 4.5, 0, 6.2832); ctx.fill();
        htext(ctx, "LIVE   " + state.status, w * 0.5 - 80, 22, 12, HC.text);
        const d = new Date();
        htext(ctx, "UTC " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) + ":" + pad2(d.getUTCSeconds()), w - 18, 21, 18, HC.hi, "right");
        htext(ctx, state.fps + " FPS", w - 172, 22, 12, HC.amber, "right");
        ctx.fillStyle = HC.dimLine;
        ctx.fillRect(18, 38, w - 36, 1);
        ctx.fillStyle = HC.line;
        for (let x = 18; x < w - 18; x += 16) ctx.fillRect(x, (x - 18) % 128 == 0 ? 34 : 36, 1, (x - 18) % 128 == 0 ? 5 : 3);
        ctx.fillStyle = HC.cyan;
        ctx.fillRect(18 + (t * 240) % (w - 150), 38, 110, 1);
    }
}

/* The stations, at the bottom: a click flies the camera there. Each one is a glass panel scaled when hovered */
class StationBar {
    constructor(parent, stations) {
        this.stations = stations;
        this.bw = 196;
        this.bh = 50;
        this.buttons = stations.map((s, i) => {
            const p = new GlassPanel(parent, this.bw, this.bh, { tone: 0.5 });
            p.fadeGoal = 1;
            p.scale = 1;
            p.index = i;
            p.station = s;
            return p;
        });
        this.hover = -1;
        this.current = "";
        this.dirty = true;
    }
    layout(W, H) {
        const n = this.buttons.length, gap = 10, total = n * this.bw + (n - 1) * gap;
        this.buttons.forEach((b, i) => {
            b.x = Math.round((W - total) / 2 + i * (this.bw + gap));
            b.y = H - this.bh - 16;
            b.moveTo(b.x, b.y);
        });
    }
    at(x, y) {
        for (const b of this.buttons) if (x >= b.x && x < b.x + this.bw && y >= b.y && y < b.y + this.bh) return b.index;
        return -1;
    }
    paint(current, flying) {
        this.buttons.forEach((b, i) => {
            const s = b.station, on = s.id == current, hov = i == this.hover;
            b.paint((ctx, w, h) => {
                const col = on ? HC.amber : hov ? HC.hi : HC.cyan;
                htext(ctx, "0" + (i + 1), 14, h / 2, 20, on ? HC.amber : "rgba(79,227,255,0.5)");
                htext(ctx, s.name, 48, 18, 13, col);
                htext(ctx, on ? (flying ? "INBOUND" : "ON STATION") : s.sub, 48, 35, 9, on ? HC.amber : HC.dim);
                ctx.fillStyle = col;
                ctx.fillRect(w - 16, 14, 4, 4);
                if (on) ctx.fillRect(10, h - 4, w - 30, 2);
            });
        });
    }
    tick(t, dt, current, flying) {
        if (current != this.current || flying != this.flying || this.dirty) {
            this.current = current;
            this.flying = flying;
            this.dirty = false;
            this.paint(current, flying);
        }
        this.buttons.forEach((b, i) => {
            const on = b.station.id == current;
            const goal = i == this.hover ? 1.07 : on ? 1.03 : 1;
            b.scale += (goal - b.scale) * (1 - Math.exp(-dt * 14));
            b.canvas.scale = b.scale;
            b.canvas.translateY = on ? -4 : 0;
            if (on) b.hot = Math.max(b.hot, 0.6);
            b.tick(t, dt);
        });
    }
}

/* Shapes of the overlay, built once: Path2D from SVG path strings, drawn transformed */
const SHAPES = {
    // Four corner brackets around (0, 0), for a box of 2x2
    brackets: new Path2D("M -1 -0.55 L -1 -1 L -0.55 -1 M 0.55 -1 L 1 -1 L 1 -0.55 M 1 0.55 L 1 1 L 0.55 1 M -0.55 1 L -1 1 L -1 0.55"),
    // A reticle: a circle open in four places, and its ticks
    reticle: new Path2D("M 0.26 -0.97 A 1 1 0 0 1 0.97 -0.26 M 0.97 0.26 A 1 1 0 0 1 0.26 0.97 M -0.26 0.97 A 1 1 0 0 1 -0.97 0.26 " +
        "M -0.97 -0.26 A 1 1 0 0 1 -0.26 -0.97 M 0 -1.35 L 0 -1.05 M 1.35 0 L 1.05 0 M 0 1.35 L 0 1.05 M -1.35 0 L -1.05 0"),
    chevron: new Path2D("M -0.6 -0.5 L 0 0.1 L 0.6 -0.5")
};

class Overlay {
    constructor(parent, w, h) {
        this.canvas = new Canvas(w, h);
        Object.assign(this.canvas, { position: "relative", left: 0, top: 0, pointerEvents: false });
        parent.add(this.canvas);
        this.ctx = this.canvas.getContext("2d");
        this.ctx.fontFamily = HC.font;
        this.w = w;
        this.h = h;
    }
    resize(w, h) { this.w = w; this.h = h; this.canvas.width = w; this.canvas.height = h; }
    // taken: the rectangles the labels of this frame keep off (the cards, as the last frame left them, then each label)
    begin() {
        this.ctx.clearRect(0, 0, this.w, this.h);
        this.taken = this.blocked || [];
        this.fixed = this.taken.length;
        this.blocked = [];
    }
    block(x, y, w, h) { this.blocked.push([x, y, w, h]); }
    free(x, y, w, h) {
        for (const r of this.taken) if (x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]) return false;
        return true;
    }
    /*
     * The name of something at (ax, ay), kept off the cards and off the names written before it (so write the ones
     * that matter first): right of the anchor and above, else below, else left of it; when no place is free it's
     * written faint if only names are in the way, and not at all under a card. gap: how far from the anchor.
     */
    name(s, ax, ay, color, size, gap) {
        size = size || 10;
        gap = gap || 8;
        const w = s.length * size * 0.66 + 4, h = size + 4;
        for (const [sx, sy] of [[1, -1], [1, 1], [-1, -1], [-1, 1]]) {
            const x = sx > 0 ? ax + gap : ax - gap - w, y = ay + sy * (gap - 1) - h / 2;
            if (!this.free(x, y, w, h)) continue;
            this.taken.push([x, y, w, h]);
            htext(this.ctx, s, sx > 0 ? x + 2 : x + w - 2, y + h / 2, size, color, sx > 0 ? "left" : "right");
            return true;
        }
        const x = ax + gap, y = ay - gap + 1 - h / 2;
        for (let i = 0; i < this.fixed; i++) { const r = this.taken[i]; if (x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]) return false; }
        this.ctx.globalAlpha = 0.28;
        htext(this.ctx, s, x + 2, y + h / 2, size, color);
        this.ctx.globalAlpha = 1;
        return false;
    }
    shape(path, x, y, size, rot, color, width, alpha) {
        const ctx = this.ctx;
        ctx.save();
        ctx.translate(x, y);
        if (rot) ctx.rotate(rot);
        ctx.scale(size, size);
        ctx.globalAlpha = alpha === undefined ? 1 : alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = (width || 1.5) / size;
        ctx.stroke(path);
        ctx.restore();
    }
    label(s, x, y, color, size, align) { htext(this.ctx, s, x, y, size || 10, color, align); }
    // The line from an anchor of the scene to its panel: an elbow, drawn progressively (k: 0 to 1) with trimmed()
    leader(ax, ay, bx, by, k, color, alpha) {
        const ctx = this.ctx;
        const p = new Path2D();
        const mx = ax + (bx - ax) * 0.35, my = by;
        p.moveTo(ax, ay);
        p.lineTo(mx, my);
        p.lineTo(bx, by);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke(k >= 1 ? p : p.trimmed(0, k));
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(ax, ay, 3, 0, 6.2832); ctx.fill();
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(ax, ay, 7, 0, 6.2832); ctx.stroke();
        if (k >= 1) ctx.fillRect(bx - 2.5, by - 2.5, 5, 5);
        ctx.globalAlpha = 1;
    }
}
