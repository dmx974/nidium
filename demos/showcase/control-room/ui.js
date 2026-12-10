/*
 * The panels of the control room. Each one keeps its state in JS and builds its canvases in mount()
 * (called again when the window is resized): a static frame, drawn once, and a canvas drawn at each
 * frame by update(t, dt, world). The radar and the threat level have a fragment shader on their 2D canvas.
 */
"use strict";

const COL = {
    cyan: "#4fe3ff", cyanHi: "#b9f6ff", line: "rgba(79, 227, 255, 0.38)", lineDim: "rgba(79, 227, 255, 0.14)",
    amber: "#ffb13b", amberDim: "rgba(255, 177, 59, 0.5)", red: "#ff3b3b", text: "rgba(185, 236, 248, 0.88)",
    dim: "rgba(150, 210, 225, 0.5)", font: "Consolas"
};

function hash1(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash1(i) * (1 - u) + hash1(i + 1) * u; }
function pad(n, len) { let s = String(Math.floor(n)); while (s.length < len) s = "0" + s; return s; }
function hex(n) { let s = Math.floor(Math.random() * Math.pow(16, n)).toString(16).toUpperCase(); while (s.length < n) s = "0" + s; return s; }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

/* A canvas placed in the window (all of them are listed, to be removed when the window is resized) */
const LAYERS = [];
function layer(parent, x, y, w, h) {
    const c = new Canvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    c.position = "relative";
    c.left = Math.round(x);
    c.top = Math.round(y);
    parent.add(c);
    LAYERS.push(c);
    const ctx = c.getContext("2d");
    ctx.fontFamily = COL.font;
    return { canvas: c, ctx, w: Math.round(w), h: Math.round(h) };
}

function text(ctx, s, x, y, size, color, align) {
    ctx.fontSize = size;
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.fillText(s, x, y);
}

/* The frame of a panel: chamfered corners, translucent dark glass, thin lines, a header */
function drawFrame(ctx, w, h, title, tag, accent) {
    const k = 12;
    accent = accent || COL.cyan;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(k + 0.5, 0.5);
    ctx.lineTo(w - 0.5, 0.5);
    ctx.lineTo(w - 0.5, h - k - 0.5);
    ctx.lineTo(w - k - 0.5, h - 0.5);
    ctx.lineTo(0.5, h - 0.5);
    ctx.lineTo(0.5, k + 0.5);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(6, 22, 30, 0.78)");
    g.addColorStop(1, "rgba(2, 8, 12, 0.66)");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = COL.line;
    ctx.stroke();

    // Scan lines
    ctx.fillStyle = "rgba(120, 230, 255, 0.025)";
    for (let y = 30; y < h - 2; y += 3) ctx.fillRect(2, y, w - 4, 1);

    // Bright corner accents
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(1, k + 18); ctx.lineTo(1, k + 1); ctx.lineTo(k + 1, 1); ctx.lineTo(k + 34, 1);
    ctx.moveTo(w - 1, h - k - 18); ctx.lineTo(w - 1, h - k - 1); ctx.lineTo(w - k - 1, h - 1); ctx.lineTo(w - k - 34, h - 1);
    ctx.stroke();

    // Header
    ctx.fillStyle = accent;
    ctx.fillRect(14, 12, 4, 10);
    text(ctx, title, 24, 21, 11, COL.text);
    if (tag) text(ctx, tag, w - 14, 21, 10, COL.amber, "right");
    ctx.fillStyle = COL.lineDim;
    ctx.fillRect(10, 29, w - 20, 1);
    ctx.fillStyle = COL.line;
    for (let x = 10; x < w - 10; x += 40) ctx.fillRect(x, 27, 1, 3);
    ctx.fillStyle = accent;
    ctx.fillRect(10, 29, 26, 1);
}

function panelFrame(parent, x, y, w, h, title, tag, accent) {
    const f = layer(parent, x, y, w, h);
    drawFrame(f.ctx, w, h, title, tag, accent);
    return f;
}

/* ---------------------------------------------------------------------------------------- Top bar */
class TopBar {
    mount(parent, x, y, w) {
        this.l = layer(parent, x, y, w, 46);
    }
    update(t, dt, world) {
        const { ctx, w } = this.l;
        ctx.clearRect(0, 0, w, 46);
        text(ctx, "NIGHTGLASS", 0, 26, 24, COL.cyanHi);
        text(ctx, "ORBITAL WATCH  //  SECTOR 7G  //  FEED 04", 158, 25, 12, COL.dim);
        // Live indicator
        const on = Math.floor(t * 2) % 2 == 0;
        ctx.fillStyle = on ? COL.red : "rgba(255, 59, 59, 0.25)";
        ctx.beginPath(); ctx.arc(w * 0.5 - 70, 20, 5, 0, Math.PI * 2); ctx.fill();
        text(ctx, "LIVE  " + world.coords, w * 0.5 - 58, 25, 12, COL.text);
        const d = new Date();
        const clock = pad(d.getUTCHours(), 2) + ":" + pad(d.getUTCMinutes(), 2) + ":" + pad(d.getUTCSeconds(), 2) +
            "." + pad(d.getUTCMilliseconds() / 10, 2);
        text(ctx, "UTC " + clock, w, 26, 20, COL.cyanHi, "right");
        text(ctx, world.fps + " FPS", w - 196, 25, 12, COL.amber, "right");
        // Rule with ticks
        ctx.fillStyle = COL.lineDim;
        ctx.fillRect(0, 40, w, 1);
        ctx.fillStyle = COL.line;
        for (let i = 0; i < w; i += 16) ctx.fillRect(i, i % 128 == 0 ? 36 : 38, 1, i % 128 == 0 ? 5 : 3);
        ctx.fillStyle = COL.cyan;
        const sweep = (t * 220) % (w + 200) - 100;
        ctx.fillRect(sweep, 40, 100, 1);
    }
}

/* ---------------------------------------------------------------------------------------- Radar */
const RADAR_SHADER = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_time;
uniform float u_alert;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(void) {
    vec2 uv = n_TexCoord * 2.0 - 1.0;
    vec4 tex = texture2D(n_texture, n_TexCoord);
    float r = length(uv);
    float a = atan(uv.y, uv.x);
    float sweep = mod(u_time * 1.4, 6.2831853);
    float d = mod(sweep - a, 6.2831853);
    float trail = exp(-d * 1.8);
    float beam = exp(-d * 60.0) + exp(-d * 12.0) * 0.35;
    float inside = smoothstep(1.0, 0.98, r);
    vec3 cyan = vec3(0.3, 0.92, 1.0);
    vec3 col = vec3(0.0, 0.025, 0.035) * inside;
    col += tex.g * vec3(0.25, 0.75, 0.85) * 0.75;
    col += cyan * (trail * 0.22 + beam * 0.8) * inside * (0.6 + 0.4 * smoothstep(0.0, 0.3, r));
    col += tex.r * (trail * 1.6 + 0.12) * vec3(1.0, 0.72, 0.3);
    col += tex.b * vec3(1.0, 0.18, 0.12) * (0.55 + 0.45 * sin(u_time * 14.0)) * (1.0 + trail);
    col += vec3(1.0, 0.2, 0.1) * u_alert * 0.25 * inside * (1.0 - r);
    col += (h(gl_FragCoord.xy + fract(u_time) * 91.0) - 0.5) * 0.06 * inside;
    col *= 0.86 + 0.14 * sin(gl_FragCoord.y * 3.14159);
    col = max(col, 0.0);
    float alpha = clamp(max(inside * 0.88, max(col.r, max(col.g, col.b))), 0.0, 1.0);
    gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}
`;

class Radar {
    constructor() {
        this.blips = [];
        for (let i = 0; i < 9; i++) this.addBlip(false);
        this.alert = 0;
    }
    addBlip(hostile, ang, r) {
        this.blips.push({
            ang: ang !== undefined ? ang : Math.random() * Math.PI * 2, r: r !== undefined ? r : 0.2 + Math.random() * 0.75,
            va: (Math.random() - 0.5) * 0.04, vr: (Math.random() - 0.5) * 0.02, hostile,
            id: (hostile ? "HX-" : "TK-") + pad(Math.random() * 99, 2), life: hostile ? 9 : 1e9
        });
    }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "RADAR 07 // AIRSPACE ECHO", "RNG 240 NM");
        const s = Math.min(w - 24, h - 66);
        this.size = s;
        this.l = layer(parent, x + (w - s) / 2, y + 38, s, s);
        this.program = this.l.ctx.attachFragmentShader(RADAR_SHADER);
        this.uTime = this.program.getUniformLocation("u_time");
        this.uAlert = this.program.getUniformLocation("u_alert");
        this.info = layer(parent, x + 12, y + 40 + s, w - 24, h - s - 44);
        this.drawn = -1;
    }
    detonation() {
        this.alert = 1;
        const a = Math.random() * Math.PI * 2;
        for (let i = 0; i < 4; i++) this.addBlip(true, a + (Math.random() - 0.5) * 0.5, 0.35 + Math.random() * 0.4);
    }
    update(t, dt) {
        this.alert = Math.max(0, this.alert - dt * 0.25);
        this.program.uniform1f(this.uTime, t);
        this.program.uniform1f(this.uAlert, this.alert);
        for (const b of this.blips) {
            b.ang += b.va * dt; b.r += b.vr * dt; b.life -= dt;
            if (b.r > 0.95 || b.r < 0.1) b.vr = -b.vr;
        }
        this.blips = this.blips.filter((b) => b.life > 0);
        // The echoes move slowly: 15 updates per second are enough
        const step = Math.floor(t * 15);
        if (step != this.drawn) {
            this.drawn = step;
            this.draw(t);
        }
        const { ctx, w, h } = this.info;
        ctx.clearRect(0, 0, w, h);
        const hostiles = this.blips.filter((b) => b.hostile).length;
        text(ctx, "CONTACTS " + pad(this.blips.length, 2), 0, 14, 11, COL.text);
        text(ctx, "HOSTILE " + pad(hostiles, 2), w * 0.5, 14, 11, hostiles ? COL.red : COL.dim, "center");
        text(ctx, "BRG " + pad(((t * 1.4 * 180 / Math.PI) % 360), 3), w, 14, 11, COL.amber, "right");
    }
    draw(t) {
        const { ctx } = this.l, s = this.size, c = s / 2, R = c - 2;
        ctx.clearRect(0, 0, s, s);
        ctx.globalCompositeOperation = "lighter";
        // Grid: green channel
        ctx.strokeStyle = "rgba(0, 255, 0, 0.55)";
        ctx.lineWidth = 1;
        for (let i = 1; i <= 4; i++) {
            ctx.beginPath(); ctx.arc(c, c, R * i / 4, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.strokeStyle = "rgba(0, 255, 0, 0.3)";
        ctx.beginPath();
        ctx.moveTo(c - R, c); ctx.lineTo(c + R, c); ctx.moveTo(c, c - R); ctx.lineTo(c, c + R);
        for (let a = 0; a < 360; a += 5) {
            const r0 = R - (a % 30 == 0 ? 10 : a % 10 == 0 ? 6 : 3), ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
            ctx.moveTo(c + ca * r0, c + sa * r0); ctx.lineTo(c + ca * R, c + sa * R);
        }
        ctx.stroke();
        ctx.fillStyle = "rgba(0, 255, 0, 0.6)";
        ctx.fontSize = 9;
        ctx.textAlign = "center";
        for (let a = 0; a < 360; a += 30) {
            const ca = Math.cos((a - 90) * Math.PI / 180), sa = Math.sin((a - 90) * Math.PI / 180);
            ctx.fillText(pad(a, 3), c + ca * (R - 20), c + sa * (R - 20) + 3);
        }
        // Echoes: red channel (lit by the sweep), hostiles: blue channel (blinking)
        for (const b of this.blips) {
            const x = c + Math.cos(b.ang) * b.r * R, y = c + Math.sin(b.ang) * b.r * R;
            if (b.hostile) {
                ctx.fillStyle = "rgb(0, 0, 255)";
                ctx.strokeStyle = "rgb(0, 0, 255)";
                ctx.fillRect(x - 3, y - 3, 6, 6);
                ctx.strokeRect(x - 8.5, y - 8.5, 17, 17);
                ctx.textAlign = "left";
                ctx.fillText(b.id, x + 12, y - 6);
            } else {
                ctx.fillStyle = "rgb(255, 0, 0)";
                ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
                ctx.strokeStyle = "rgba(255, 0, 0, 0.6)";
                ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(b.ang + b.va * 40) * 14, y - Math.sin(b.ang + b.va * 40) * 14); ctx.stroke();
                ctx.textAlign = "left";
                ctx.fillText(b.id, x + 7, y - 5);
            }
        }
        ctx.globalCompositeOperation = "source-over";
    }
}

/* ---------------------------------------------------------------------------------------- Gauges */
class Gauges {
    constructor() {
        this.packets = 4823112;
        this.nodes = 1204;
        this.boost = 0;
        this.cells = new Float32Array(16 * 6);
    }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "SYSTEMS // CORE TELEMETRY", "NOMINAL");
        this.l = layer(parent, x + 10, y + 34, w - 20, h - 44);
    }
    detonation() { this.boost = 1; }
    gauge(ctx, cx, cy, r, v, label, unit, color) {
        const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
        ctx.lineWidth = 5;
        ctx.strokeStyle = "rgba(79, 227, 255, 0.12)";
        ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
        ctx.strokeStyle = color;
        ctx.beginPath(); ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * v); ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = COL.line;
        ctx.beginPath();
        for (let i = 0; i <= 20; i++) {
            const a = a0 + (a1 - a0) * i / 20, r0 = r + 6, r1 = r + (i % 5 == 0 ? 13 : 9);
            ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        }
        ctx.stroke();
        const a = a0 + (a1 - a0) * v;
        ctx.strokeStyle = COL.cyanHi;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14));
        ctx.lineTo(cx + Math.cos(a) * (r + 4), cy + Math.sin(a) * (r + 4)); ctx.stroke();
        text(ctx, String(Math.round(v * 1000) / 10), cx, cy + 6, 20, COL.cyanHi, "center");
        text(ctx, unit, cx, cy + 22, 9, COL.dim, "center");
        text(ctx, label, cx, cy + r + 24, 10, COL.text, "center");
    }
    update(t, dt) {
        const { ctx, w, h } = this.l;
        this.boost = Math.max(0, this.boost - dt * 0.15);
        ctx.clearRect(0, 0, w, h);
        const r = Math.min(44, w / 8);
        const b = this.boost;
        const v1 = Math.min(1, 0.42 + noise1(t * 0.7) * 0.25 + b * 0.5);
        const v2 = 0.55 + noise1(t * 1.3 + 9) * 0.35 - b * 0.3;
        const v3 = Math.min(1, 0.7 + noise1(t * 0.4 + 20) * 0.25);
        this.gauge(ctx, w / 6, r + 14, r, v1, "CORE TEMP", "x1000 K", v1 > 0.85 ? COL.red : COL.amber);
        this.gauge(ctx, w / 2, r + 14, r, v2, "UPLINK", "GBIT/S", COL.cyan);
        this.gauge(ctx, w * 5 / 6, r + 14, r, v3, "SAT LOCK", "PERCENT", COL.cyan);

        // Counters
        this.packets += Math.floor(dt * (2400 + b * 90000) * (0.5 + Math.random()));
        if (Math.random() < dt * 0.8) this.nodes += Math.random() < 0.5 ? -1 : 1;
        let y = r * 2 + 64;
        ctx.fillStyle = COL.lineDim; ctx.fillRect(0, y - 20, w, 1);
        text(ctx, "PACKETS INTERCEPTED", 0, y, 10, COL.dim);
        text(ctx, "ACTIVE NODES", w, y, 10, COL.dim, "right");
        const p = String(this.packets).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
        text(ctx, p, 0, y + 30, 28, b > 0.2 ? COL.amber : COL.cyanHi);
        text(ctx, String(this.nodes), w, y + 30, 28, COL.cyanHi, "right");

        // Signal matrix: cells that flicker, hotter after a detonation
        y += 48;
        const rows = 6, cols = 16, gap = 3;
        const cw = (w - gap * (cols - 1)) / cols, ch = Math.min(14, (h - y - 26) / rows - gap);
        if (ch > 3) {
            text(ctx, "SIGNAL MATRIX  //  BAND 2.4 - 38 GHZ", 0, y + 4, 9, COL.dim);
            y += 12;
            for (let i = 0; i < rows * cols; i++) {
                const target = noise1(i * 3.7 + t * (1.5 + (i % 5) * 0.4)) + b * Math.random();
                this.cells[i] += (target - this.cells[i]) * Math.min(1, dt * 8);
                const v = this.cells[i];
                const cx = (i % cols) * (cw + gap), cy = y + Math.floor(i / cols) * (ch + gap);
                ctx.fillStyle = v > 0.82 ? (b > 0.1 ? COL.red : COL.amber) :
                    "rgba(79, 227, 255, " + (0.06 + v * v * 0.6).toFixed(3) + ")";
                ctx.fillRect(cx, cy, cw, ch);
            }
        }
    }
}

/* ---------------------------------------------------------------------------------------- World map */
const LAND = [
    [[-165, 68], [-140, 70], [-110, 73], [-85, 72], [-75, 62], [-62, 58], [-55, 50], [-65, 45], [-70, 42], [-76, 35], [-81, 30],
        [-80, 25], [-84, 30], [-90, 29], [-97, 26], [-97, 21], [-92, 18], [-87, 21], [-84, 15], [-83, 9], [-79, 8], [-85, 12],
        [-92, 15], [-105, 20], [-110, 24], [-114, 31], [-117, 33], [-121, 36], [-124, 41], [-124, 48], [-131, 55], [-140, 60],
        [-152, 59], [-158, 56], [-165, 60]],
    [[-55, 60], [-44, 60], [-20, 70], [-18, 78], [-30, 83], [-60, 82], [-72, 78], [-58, 72]],
    [[-80, 9], [-75, 11], [-62, 11], [-52, 5], [-35, -5], [-38, -13], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-65, -41],
        [-68, -50], [-70, -55], [-75, -50], [-73, -40], [-71, -30], [-70, -18], [-76, -14], [-81, -6], [-80, 0], [-78, 5]],
    [[-10, 36], [-9, 43], [-2, 44], [-5, 48], [0, 50], [5, 53], [8, 57], [5, 61], [10, 64], [15, 69], [25, 71], [40, 68], [45, 67],
        [60, 69], [60, 55], [50, 47], [40, 45], [30, 45], [28, 41], [23, 36], [20, 40], [15, 38], [12, 44], [8, 44], [3, 43], [-1, 37]],
    [[-6, 50], [2, 51], [0, 54], [-2, 58], [-6, 58], [-5, 54]],
    [[-24, 64], [-14, 64], [-15, 66], [-22, 66]],
    [[-17, 21], [-16, 15], [-17, 12], [-12, 7], [-8, 4], [0, 5], [8, 4], [9, 0], [12, -6], [13, -12], [12, -17], [15, -27], [18, -34],
        [22, -34], [27, -33], [33, -27], [35, -22], [40, -15], [40, -5], [43, 0], [51, 11], [44, 11], [38, 18], [33, 30], [25, 32],
        [20, 31], [10, 33], [10, 37], [0, 36], [-6, 35], [-10, 30], [-15, 26]],
    [[26, 40], [36, 36], [35, 32], [43, 13], [52, 16], [58, 22], [56, 26], [50, 30], [57, 25], [62, 25], [67, 24], [72, 20], [77, 8],
        [80, 13], [80, 15], [88, 22], [92, 21], [98, 16], [98, 8], [101, 3], [104, 1], [103, 10], [109, 12], [108, 21], [117, 23],
        [121, 30], [119, 35], [122, 40], [126, 38], [129, 35], [129, 42], [135, 43], [141, 52], [137, 54], [140, 60], [155, 59],
        [162, 61], [170, 60], [180, 65], [180, 70], [160, 70], [140, 73], [110, 77], [100, 78], [80, 73], [68, 73], [60, 69],
        [45, 67], [40, 68], [40, 60], [50, 47], [45, 42], [40, 41], [30, 45]],
    [[109, 1], [117, 7], [119, 1], [116, -4], [110, -3]],
    [[95, 5], [106, -6], [103, -5]],
    [[131, -1], [141, -3], [150, -10], [141, -9], [137, -5]],
    [[130, 31], [135, 34], [141, 36], [142, 41], [141, 45], [139, 40], [133, 35]],
    [[114, -22], [114, -34], [118, -35], [124, -33], [131, -31], [136, -35], [140, -38], [146, -39], [150, -37], [153, -30],
        [153, -25], [146, -19], [142, -11], [136, -12], [130, -12], [124, -16], [121, -19]],
    [[44, -25], [47, -25], [50, -15], [49, -12], [44, -17]],
    [[166, -46], [174, -41], [178, -38], [173, -35], [170, -44]]
];

const CITIES = [
    ["LDN", -0.1, 51.5], ["MOW", 37.6, 55.7], ["WAS", -77, 38.9], ["PEK", 116.4, 39.9], ["TYO", 139.7, 35.7],
    ["SYD", 151.2, -33.9], ["CAI", 31.2, 30], ["RIO", -43.2, -22.9], ["SIN", 103.8, 1.35], ["REK", -21.9, 64.1],
    ["LOS", 3.4, 6.5], ["BOM", 72.9, 19.1], ["LAX", -118.2, 34], ["JNB", 28, -26.2]
];

function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) != (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

class WorldMap {
    constructor() {
        this.arcs = [];
        this.next = 0;
        this.hot = null;
    }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "GLOBAL INTERCEPT GRID", "14 STATIONS");
        const mw = w - 24, mh = h - 46;
        const s = Math.min(mw / 360, mh / 138);
        this.s = s;
        this.ox = (mw - 360 * s) / 2;
        this.oy = (mh - 138 * s) / 2;
        this.mw = mw; this.mh = mh;
        // The land, as dots, on the static frame
        const ctx = this.frame.ctx, step = 5;
        for (let py = 0; py < 138 * s; py += step) {
            for (let px = 0; px < 360 * s; px += step) {
                const lon = px / s - 180, lat = 80 - py / s;
                if (LAND.some((p) => inPoly(lon, lat, p))) {
                    const a = 0.22 + 0.3 * noise1(px * 0.05 + py * 0.11);
                    ctx.fillStyle = "rgba(79, 227, 255, " + a.toFixed(3) + ")";
                    ctx.fillRect(12 + this.ox + px, 38 + this.oy + py, 1.7, 1.7);
                }
            }
        }
        this.l = layer(parent, x + 12, y + 38, mw, mh);
    }
    pos(city) { return [this.ox + (city[1] + 180) * this.s, this.oy + (80 - city[2]) * this.s]; }
    spawn(t, from, hostile) {
        let to = pick(CITIES);
        while (to == from) to = pick(CITIES);
        this.arcs.push({ from, to, start: t, dur: 1.4 + Math.random() * 1.2, hostile });
    }
    detonation(t) {
        this.hot = pick(CITIES);
        this.hotStart = t;
        for (let i = 0; i < 7; i++) this.spawn(t + i * 0.08, this.hot, true);
    }
    update(t) {
        if (t > this.next) {
            this.next = t + 0.25 + Math.random() * 0.5;
            this.spawn(t, pick(CITIES), false);
        }
        const { ctx, w, h } = this.l;
        ctx.clearRect(0, 0, w, h);
        this.arcs = this.arcs.filter((a) => t - a.start < a.dur + 1.0);
        ctx.lineWidth = 1.5;
        for (const a of this.arcs) {
            const k = (t - a.start) / a.dur;
            if (k < 0) continue;
            const p0 = this.pos(a.from), p2 = this.pos(a.to);
            const dist = Math.hypot(p2[0] - p0[0], p2[1] - p0[1]);
            const p1 = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2 - dist * 0.35];
            const head = Math.min(1, 1 - Math.pow(1 - Math.min(k, 1), 2));
            const tail = Math.max(0, head - 0.45 - Math.max(0, k - 1) * 0.6);
            const fade = k > 1 ? Math.max(0, 1 - (k - 1)) : 1;
            const rgb = a.hostile ? "255, 70, 50" : "79, 227, 255";
            const N = 14;
            let prev = null;
            for (let i = 0; i <= N; i++) {
                const u = tail + (head - tail) * i / N, v = 1 - u;
                const p = [v * v * p0[0] + 2 * v * u * p1[0] + u * u * p2[0], v * v * p0[1] + 2 * v * u * p1[1] + u * u * p2[1]];
                if (prev) {
                    ctx.strokeStyle = "rgba(" + rgb + ", " + (fade * i / N * 0.9).toFixed(3) + ")";
                    ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
                }
                prev = p;
            }
            if (k < 1) {
                ctx.fillStyle = a.hostile ? COL.red : COL.cyanHi;
                ctx.fillRect(prev[0] - 1.5, prev[1] - 1.5, 3, 3);
            } else {
                // Impact ring
                ctx.strokeStyle = "rgba(" + rgb + ", " + fade.toFixed(3) + ")";
                ctx.beginPath(); ctx.arc(p2[0], p2[1], 2 + (k - 1) * 14, 0, Math.PI * 2); ctx.stroke();
            }
        }
        ctx.lineWidth = 1;
        for (const c of CITIES) {
            const p = this.pos(c);
            const hot = c == this.hot && t - this.hotStart < 8;
            const pulse = (t * 0.8 + c[1] * 0.01) % 1;
            ctx.strokeStyle = hot ? "rgba(255, 59, 59, " + (1 - pulse).toFixed(3) + ")" : "rgba(255, 177, 59, " + ((1 - pulse) * 0.6).toFixed(3) + ")";
            ctx.beginPath(); ctx.arc(p[0], p[1], 2 + pulse * (hot ? 22 : 8), 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = hot ? COL.red : COL.amber;
            ctx.fillRect(p[0] - 2, p[1] - 2, 4, 4);
            text(ctx, c[0], p[0] + 5, p[1] - 4, 9, hot ? COL.red : COL.dim);
        }
    }
}

/* ---------------------------------------------------------------------------------------- Spectrum */
class Spectrum {
    constructor() {
        this.bars = new Float32Array(56);
        this.peaks = new Float32Array(56);
        this.boost = 0;
    }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "SIGINT // BAND SCAN", "CH 17  442.875 MHZ");
        this.l = layer(parent, x + 12, y + 36, w - 24, h - 46);
    }
    detonation() { this.boost = 1; }
    update(t, dt) {
        const { ctx, w, h } = this.l;
        this.boost = Math.max(0, this.boost - dt * 0.4);
        ctx.clearRect(0, 0, w, h);
        // Oscilloscope
        const wh = Math.floor(h * 0.36), mid = wh / 2;
        ctx.strokeStyle = COL.lineDim;
        ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
        ctx.strokeStyle = COL.amber;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 3) {
            const u = x / w;
            const env = Math.sin(u * Math.PI);
            const y = mid + env * (mid - 2) * (0.5 * Math.sin(u * 40 + t * 9) * noise1(t * 2) + 0.3 * Math.sin(u * 97 - t * 15) +
                (noise1(x * 0.3 + t * 40) - 0.5) * (0.4 + this.boost * 1.6));
            if (x == 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        // Bars
        const n = this.bars.length, gap = 2, bw = (w - gap * (n - 1)) / n, top = wh + 8, bh = h - top - 12;
        for (let i = 0; i < n; i++) {
            const f = i / n;
            const target = Math.min(1, (0.15 + 0.85 * Math.pow(noise1(i * 0.35 + t * 2.2), 2) * (1 - f * 0.55) +
                0.5 * Math.exp(-Math.pow((f - 0.3 - 0.1 * Math.sin(t * 0.7)) * 14, 2)) * noise1(t * 6)) * (1 + this.boost * Math.random()));
            this.bars[i] += (target - this.bars[i]) * Math.min(1, dt * 18);
            this.peaks[i] = Math.max(this.peaks[i] - dt * 0.35, this.bars[i]);
            const v = this.bars[i], x = i * (bw + gap);
            const g = ctx.createLinearGradient(0, top + bh, 0, top);
            g.addColorStop(0, "rgba(79, 227, 255, 0.15)");
            g.addColorStop(1, v > 0.8 ? "rgba(255, 90, 60, 0.95)" : "rgba(79, 227, 255, 0.9)");
            ctx.fillStyle = g;
            ctx.fillRect(x, top + bh * (1 - v), bw, bh * v);
            ctx.fillStyle = COL.amber;
            ctx.fillRect(x, top + bh * (1 - this.peaks[i]) - 2, bw, 1.5);
        }
        ctx.fillStyle = COL.dim;
        ctx.fontSize = 8;
        ctx.textAlign = "left";
        for (let i = 0; i <= 4; i++) ctx.fillText((0.4 + i * 0.1).toFixed(1) + "G", i * (w - 20) / 4, h - 1);
    }
}

/* ---------------------------------------------------------------------------------------- Terminal */
const LOG = [
    () => "handshake " + hex(4) + ":" + hex(4) + " -> relay ankara-3 ... ok",
    () => "decrypt block 0x" + hex(8) + "  aes-gcm  " + Math.floor(Math.random() * 900 + 100) + " ms",
    () => "trace route 10." + Math.floor(Math.random() * 255) + "." + Math.floor(Math.random() * 255) + ".7 hops=" + Math.floor(Math.random() * 20 + 4),
    () => "satellite KH-" + Math.floor(Math.random() * 20 + 11) + " realign az " + (Math.random() * 360).toFixed(2) + " el " + (Math.random() * 90).toFixed(2),
    () => "voiceprint match " + (80 + Math.random() * 19).toFixed(1) + "%  subject " + hex(3),
    () => "uplink jitter " + (Math.random() * 4).toFixed(2) + " ms  loss 0." + Math.floor(Math.random() * 99) + "%",
    () => "intercept freq " + (400 + Math.random() * 60).toFixed(3) + " MHz  burst " + Math.floor(Math.random() * 900) + " B",
    () => "keyframe " + hex(6) + " geotag " + (Math.random() * 90).toFixed(4) + "N " + (Math.random() * 180).toFixed(4) + "E",
    () => "spoof check ............ passed",
    () => "packet storm filtered  " + Math.floor(Math.random() * 9000 + 1000) + " pkt/s"
];

class Terminal {
    constructor() {
        this.lines = [];
        this.queue = [];
        this.cur = null;
        this.wait = 0.3;
    }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "SECURE SHELL // ops@nightglass", "TTY 2");
        this.l = layer(parent, x + 14, y + 36, w - 28, h - 46);
    }
    push(s, level) { this.queue.push({ s, level: level || 0 }); }
    detonation() {
        this.queue = [];
        this.cur = null;
        this.push("!! SEISMIC EVENT  magnitude 4.7  depth 0.0 km", 2);
        this.push("!! THERMAL BLOOM  " + (3000 + Math.random() * 900).toFixed(0) + " K  grid 41-C", 2);
        this.push("!! SHOCK FRONT  v=" + (330 + Math.random() * 40).toFixed(0) + " m/s  expanding", 2);
        this.push("rerouting assets to sector 7G ...", 1);
        this.push("lock on source  [ CONFIRMED ]", 1);
        this.wait = 0;
    }
    update(t, dt) {
        this.wait -= dt;
        if (!this.cur && this.wait <= 0) {
            const next = this.queue.shift() || { s: pick(LOG)(), level: Math.random() < 0.12 ? 1 : 0 };
            const d = new Date();
            this.cur = { s: pad(d.getUTCMinutes(), 2) + ":" + pad(d.getUTCSeconds(), 2) + "." + pad(d.getUTCMilliseconds(), 3) + "  " + next.s,
                level: next.level, n: 0 };
        }
        if (this.cur) {
            this.cur.n += dt * (this.cur.level == 2 ? 140 : 75);
            if (this.cur.n >= this.cur.s.length) {
                this.lines.push(this.cur);
                if (this.lines.length > 60) this.lines.shift();
                this.cur = null;
                this.wait = this.queue.length ? 0.05 : 0.1 + Math.random() * 0.7;
            }
        }
        const { ctx, w, h } = this.l, lh = 15;
        ctx.clearRect(0, 0, w, h);
        ctx.fontSize = 11;
        ctx.textAlign = "left";
        const all = this.cur ? this.lines.concat([this.cur]) : this.lines;
        const rows = Math.floor((h - 4) / lh);
        const start = Math.max(0, all.length - rows);
        const color = ["rgba(150, 225, 240, 0.72)", COL.amber, COL.red];
        for (let i = start; i < all.length; i++) {
            const l = all[i], y = (i - start + 1) * lh;
            const s = l == this.cur ? l.s.substr(0, Math.floor(l.n)) : l.s;
            const age = all.length - 1 - i;
            ctx.globalAlpha = Math.max(0.25, 1 - age * 0.035);
            if (l.level == 2) {
                ctx.fillStyle = "rgba(255, 59, 59, 0.14)";
                ctx.fillRect(0, y - 11, w, 14);
            }
            ctx.fillStyle = color[l.level];
            ctx.fillText((l.level ? "> " : "  ") + s, 0, y);
            if (l == this.cur && Math.floor(t * 3) % 2 == 0) {
                const m = ctx.measureText((l.level ? "> " : "  ") + s).width;
                ctx.fillRect(m + 2, y - 10, 7, 12);
            }
        }
        ctx.globalAlpha = 1;
    }
}

/* ---------------------------------------------------------------------------------------- Countdown */
class Countdown {
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "NEXT DETONATION WINDOW // GRID 41-C", "ARMED", COL.amber);
        this.l = layer(parent, x + 14, y + 34, w - 28, h - 42);
    }
    update(t, dt, world) {
        const { ctx, w, h } = this.l;
        ctx.clearRect(0, 0, w, h);
        const left = world.next - t, since = world.since;
        if (since >= 0 && since < 2.5) {
            const on = Math.floor(since * 8) % 2 == 0;
            text(ctx, "DETONATION CONFIRMED", w / 2, 46, 40, on ? COL.red : "rgba(255, 59, 59, 0.35)", "center");
        } else {
            const urgent = left < 3;
            const blink = urgent && Math.floor(t * 6) % 2 == 0;
            const s = "T-00:" + pad(left, 2) + "." + pad((left % 1) * 100, 2);
            text(ctx, s, 0, 50, 52, urgent ? (blink ? COL.red : "#ff8a7a") : COL.cyanHi);
            text(ctx, "YIELD EST.", w, 16, 10, COL.dim, "right");
            text(ctx, (12.4 + noise1(t) * 0.8).toFixed(2) + " KT", w, 36, 18, COL.amber, "right");
            text(ctx, "VECTOR " + (world.vector || "---"), w, 54, 10, COL.dim, "right");
        }
        // Segmented progress
        const n = 48, gap = 2, sw = (w - gap * (n - 1)) / n, k = 1 - Math.max(0, left) / world.period;
        for (let i = 0; i < n; i++) {
            const on = i / n < k;
            ctx.fillStyle = on ? (i / n > 0.8 ? COL.red : COL.amber) : "rgba(79, 227, 255, 0.12)";
            ctx.fillRect(i * (sw + gap), h - 8, sw, 6);
        }
    }
}

/* ---------------------------------------------------------------------------------------- Threat level */
const GLITCH_SHADER = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_time;
uniform float u_glitch;
float h(float n) { return fract(sin(n) * 43758.5453); }
void main(void) {
    vec2 uv = n_TexCoord;
    float g = u_glitch;
    float t = floor(u_time * 30.0);
    float row = floor(uv.y * 18.0 + h(t) * 4.0);
    float r = h(row * 13.1 + t);
    uv.x += r > 1.0 - 0.45 * g ? (h(row + t * 1.7) - 0.5) * 0.16 * g : 0.0;
    float ca = 0.002 + 0.014 * g;
    vec4 cr = texture2D(n_texture, uv + vec2(ca, 0.0));
    vec4 cg = texture2D(n_texture, uv);
    vec4 cb = texture2D(n_texture, uv - vec2(ca, 0.0));
    float a = max(cr.a, max(cg.a, cb.a));
    vec3 c = vec3(cr.r, cg.g, cb.b);
    c *= 0.85 + 0.15 * sin(gl_FragCoord.y * 3.14159);
    float n = h(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + u_time) * 0.25 * g;
    c += n * a;
    gl_FragColor = vec4(min(c, vec3(a)), a);
}
`;

const LEVELS = [["LOW", COL.cyan], ["GUARDED", COL.cyan], ["ELEVATED", COL.amber], ["SEVERE", "#ff7a3b"], ["CRITICAL", COL.red]];

class Threat {
    constructor() { this.glitch = 0; this.level = 1; this.shown = -1; }
    mount(parent, x, y, w, h) {
        this.frame = panelFrame(parent, x, y, w, h, "THREAT ASSESSMENT", "AUTO", COL.red);
        this.l = layer(parent, x + 8, y + 32, w - 16, h - 38);
        this.program = this.l.ctx.attachFragmentShader(GLITCH_SHADER);
        this.uTime = this.program.getUniformLocation("u_time");
        this.uGlitch = this.program.getUniformLocation("u_glitch");
        this.shown = -1;
    }
    detonation() { this.glitch = 1; }
    update(t, dt, world) {
        const left = world.next - t, since = world.since;
        let level = left < 3 ? 3 : left < 7 ? 2 : 1;
        if (since >= 0 && since < 7) level = 4;
        if (level != this.level) { this.glitch = Math.max(this.glitch, 0.7); this.level = level; }
        // Random small glitches, and strong ones when the level changes
        if (Math.random() < dt * 0.6) this.glitch = Math.max(this.glitch, 0.25 + Math.random() * 0.3);
        this.glitch = Math.max(level == 4 ? 0.12 : 0, this.glitch - dt * 1.6);
        this.program.uniform1f(this.uTime, t);
        this.program.uniform1f(this.uGlitch, this.glitch);

        const pulse = level == 4 ? Math.floor(t * 4) % 2 : 0;
        const key = level * 2 + pulse;
        if (key == this.shown) return;
        this.shown = key;
        const { ctx, w, h } = this.l, [name, color] = LEVELS[level];
        ctx.clearRect(0, 0, w, h);
        text(ctx, "THREAT LEVEL", 8, 22, 12, COL.dim);
        text(ctx, name, 8, 60, 44, pulse ? "#ffd0c8" : color);
        const n = 5, sw = 34, gap = 6, x0 = w - n * (sw + gap) - 2;
        for (let i = 0; i < n; i++) {
            ctx.fillStyle = i <= level ? LEVELS[i][1] : "rgba(79, 227, 255, 0.1)";
            ctx.fillRect(x0 + i * (sw + gap), 34, sw, 24 - (n - 1 - i) * 0 );
        }
        text(ctx, "DEFCON " + (5 - level), w - 8, 22, 12, color, "right");
        text(ctx, level == 4 ? "ALL STATIONS: SHELTER PROTOCOL" : "MONITORING  //  NO ACTION REQUIRED", w - 8, 56 + 18, 10, COL.dim, "right");
    }
}

/* ---------------------------------------------------------------------------------------- Ticker */
const NEWS = [
    "INTERCEPT 0x4F2A RELAYED FROM ANKARA-3", "ASSET NIGHTJAR ON STATION", "KH-21 IMAGING PASS IN 04:12",
    "SIGNAL DEGRADATION OVER NORTH ATLANTIC", "CIPHER ROTATION COMPLETE", "UNIDENTIFIED CARRIER AT 442.875 MHZ",
    "GROUND TEAM ECHO HOLDING POSITION", "SATCOM LATENCY NOMINAL", "THERMAL ANOMALY FLAGGED GRID 41-C"
];

class Ticker {
    constructor() { this.x = 0; }
    mount(parent, x, y, w) {
        this.l = layer(parent, x, y, w, 26);
        this.s = NEWS.join("   ///   ") + "   ///   ";
        this.l.ctx.fontSize = 12;
        this.sw = this.l.ctx.measureText(this.s).width || 2000;
    }
    update(t, dt) {
        const { ctx, w } = this.l;
        ctx.clearRect(0, 0, w, 26);
        ctx.fillStyle = "rgba(2, 10, 14, 0.75)";
        ctx.fillRect(0, 0, w, 26);
        ctx.fillStyle = COL.lineDim;
        ctx.fillRect(0, 0, w, 1);
        this.x = (this.x + dt * 70) % this.sw;
        ctx.fontSize = 12;
        ctx.textAlign = "left";
        ctx.fillStyle = COL.text;
        for (let x = 120 - this.x; x < w; x += this.sw) ctx.fillText(this.s, x, 17);
        ctx.fillStyle = COL.red;
        ctx.fillRect(0, 1, 110, 25);
        text(ctx, "FLASH TRAFFIC", 55, 17, 11, "#1a0404", "center");
    }
}

/* ---------------------------------------------------------------------------------------- Reticle */
class Reticle {
    mount(parent) {
        this.size = 170;
        this.l = layer(parent, -400, -400, this.size, this.size);
        this.parent = parent;
    }
    update(t, dt, world) {
        const { ctx, canvas } = this.l, S = this.size, c = S / 2;
        ctx.clearRect(0, 0, S, S);
        const left = world.next - t, since = world.since;
        const active = left < 5 || (since >= 0 && since < 6);
        const p = active ? world.target : null;
        if (!p) { canvas.left = -400; return; }
        canvas.left = Math.round(p[0] - c);
        canvas.top = Math.round(p[1] - c);
        const lock = Math.min(1, (5 - Math.min(5, left)) / 2);
        const r = since >= 0 && since < 6 ? 30 + since * 6 : 70 - lock * 40;
        const color = since >= 0 && since < 6 ? COL.red : COL.amber;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        const k = 12;
        ctx.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            ctx.moveTo(c + sx * r, c + sy * (r - k)); ctx.lineTo(c + sx * r, c + sy * r); ctx.lineTo(c + sx * (r - k), c + sy * r);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.save();
        ctx.translate(c, c);
        ctx.rotate(t * 0.8);
        ctx.strokeStyle = "rgba(255, 177, 59, 0.5)";
        ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 1.2); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.fillRect(c - 1, c - 1, 2, 2);
        const label = since >= 0 && since < 6 ? "IMPACT" : lock >= 1 ? "LOCKED" : "ACQUIRING";
        text(ctx, "TGT-03 " + label, c - r, c - r - 6, 10, color);
        text(ctx, (p[2] * 0.42).toFixed(2) + " KM", c + r, c + r + 14, 10, color, "right");
    }
}
