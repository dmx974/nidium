/*
 * HUD kit shared by the control rooms : bracket frames with a scan line, loaders, ring gauges, a background with
 * a grid and data streams. Every panel is a canvas redrawn by the room at each frame.
 */
(function() {
"use strict";
const C = {
    cyan: "#4fe3ff", hi: "#b9f6ff", line: "rgba(79,227,255,0.38)", dimLine: "rgba(79,227,255,0.12)",
    amber: "#ffb13b", red: "#ff4040", green: "#46f08c", text: "rgba(185,236,248,0.9)", dim: "rgba(150,210,225,0.5)", font: "Consolas"
};
const rad = Math.PI / 180;
const pad = (n, l) => { let s = String(Math.floor(Math.abs(n))); while (s.length < l) s = "0" + s; return s; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };


/* The panels are made once, in the order of build(): when the window is resized, build() runs again and
   each call of panel() gives back the same canvas, moved and resized (begin() restarts the order) */
const PANELS = [];
let panelIndex = 0;
function begin() { panelIndex = 0; }
function panel(root, x, y, w, h, title, tag) {
    const old = PANELS[panelIndex++];
    if (old) {
        const c = old.canvas;
        c.left = x; c.top = y;
        if (old.w !== w || old.h !== h) { c.width = w; c.height = h; old.ctx.fontFamily = C.font; }
        old.x = x; old.y = y; old.w = w; old.h = h; old.title = title; old.tag = tag;
        return old;
    }
    const c = new Canvas(w, h);
    c.position = "relative"; c.left = x; c.top = y;
    root.add(c);
    const ctx = c.getContext("2d");
    ctx.fontFamily = C.font;
    const p = { x, y, w, h, ctx, title, tag, canvas: c, phase: Math.random() };
    PANELS.push(p);
    return p;
}
function text(ctx, s, x, y, size, color, align) {
    ctx.fontSize = size; ctx.fillStyle = color; ctx.textAlign = align || "left"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y);
}
/* A small animated loader : three arcs turning */
function loader(ctx, x, y, r, a) {
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 3; k++) { ctx.strokeStyle = k === 0 ? C.hi : k === 1 ? C.cyan : C.line; ctx.beginPath(); ctx.arc(x, y, r + k * 0.01, a * (k % 2 ? -3 : 3) + k * 2.09, a * (k % 2 ? -3 : 3) + k * 2.09 + 1.1); ctx.stroke(); }
}
/* A ring gauge : a track, the value and the ticks around */
function ring(ctx, cx, cy, rr, frac, val, label, col) {
    const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
    ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,227,255,0.12)"; ctx.beginPath(); ctx.arc(cx, cy, rr, a0, a0 + sweep); ctx.stroke();
    ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(cx, cy, rr, a0, a0 + sweep * clamp(frac, 0.003, 1)); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = C.line; ctx.beginPath();
    for (let k = 0; k <= 20; k++) { const a = a0 + sweep * k / 20, c = Math.cos(a), s = Math.sin(a); ctx.moveTo(cx + c * (rr + 6), cy + s * (rr + 6)); ctx.lineTo(cx + c * (rr + (k % 5 ? 8 : 11)), cy + s * (rr + (k % 5 ? 8 : 11))); }
    ctx.stroke();
    const ha = a0 + sweep * clamp(frac, 0, 1);
    ctx.fillStyle = C.hi; ctx.beginPath(); ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 3, 0, 6.2832); ctx.fill();
    text(ctx, val, cx, cy - 2, 15, col, "center"); text(ctx, label, cx, cy + rr + 16, 10, C.dim, "center");
}
function frame(p, accent) {
    const ctx = p.ctx, w = p.w, h = p.h, k = 12;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(k + 0.5, 0.5); ctx.lineTo(w - 0.5, 0.5); ctx.lineTo(w - 0.5, h - k - 0.5); ctx.lineTo(w - k - 0.5, h - 0.5);
    ctx.lineTo(0.5, h - 0.5); ctx.lineTo(0.5, k + 0.5); ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(6,22,30,0.8)"); g.addColorStop(1, "rgba(2,8,12,0.74)");
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = accent || C.line; ctx.stroke();
    const now = Date.now() / 1000;
    /* a scan line sweeping the panel */
    const sy = ((now * 0.22 + p.phase) % 1) * (h + 40) - 20;
    const sg = ctx.createLinearGradient(0, sy - 36, 0, sy);
    sg.addColorStop(0, "rgba(79,227,255,0)"); sg.addColorStop(1, "rgba(79,227,255,0.09)");
    ctx.fillStyle = sg; ctx.fillRect(2, Math.max(2, sy - 36), w - 4, Math.min(36, sy - 2, h - 4 - (sy - 36)) > 0 ? 36 : 0);
    ctx.fillStyle = "rgba(185,246,255,0.18)"; if (sy > 2 && sy < h - 2) ctx.fillRect(2, sy, w - 4, 1);
    /* bracket frame on the square corners */
    ctx.strokeStyle = C.hi; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(w - 20, 3.5); ctx.lineTo(w - 3.5, 3.5); ctx.lineTo(w - 3.5, 20);
    ctx.moveTo(3.5, h - 20); ctx.lineTo(3.5, h - 3.5); ctx.lineTo(20, h - 3.5);
    ctx.moveTo(3.5, 20); ctx.lineTo(3.5, 14); ctx.moveTo(w - 3.5, h - 20); ctx.lineTo(w - 3.5, h - 14);
    ctx.stroke();
    if (p.title) {
        text(ctx, p.title, 14, 15, 12, C.cyan);
        loader(ctx, w - 18, 15, 5, now + p.phase * 7);
        if (p.tag) text(ctx, p.tag, w - 32, 15, 11, C.dim, "right");
        ctx.fillStyle = C.dimLine; ctx.fillRect(10, 27, w - 20, 1);
    }
}


function drawBg(p, streams) {
    const ctx = p.ctx, now = Date.now() / 1000;
    ctx.clearRect(0, 0, p.w, p.h);
    ctx.fillStyle = "#03080c"; ctx.fillRect(0, 0, p.w, p.h);
    ctx.fillStyle = "rgba(79,227,255,0.05)";
    for (let x = 0; x < p.w; x += 40) ctx.fillRect(x, 0, 1, p.h);
    for (let y = 0; y < p.h; y += 40) ctx.fillRect(0, y, p.w, 1);
    for (const st of streams) {
        const head = (st[1] + now * st[2]) % (p.h + 200) - 100;
        for (let k = 0; k < st[3]; k++) {
            ctx.fillStyle = "rgba(79,227,255," + (0.5 * (1 - k / st[3])) + ")";
            ctx.fillRect(st[0], head - k * 7, 3, 4);
        }
    }
    const vg = ctx.createRadialGradient(p.w / 2, p.h / 2, p.h * 0.3, p.w / 2, p.h / 2, p.w * 0.7);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, p.w, p.h);
}


function makeStreams(W, H, n) { const a = []; for (let i = 0; i < n; i++) a.push([hash(i) * W, hash(i + 40) * H, 40 + hash(i + 80) * 160, 6 + Math.floor(hash(i + 3) * 12)]); return a; }
window.HUD = { C, rad, pad, clamp, hash, begin, panel, text, loader, ring, frame, drawBg, makeStreams };
})();
