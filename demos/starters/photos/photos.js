/* Four procedural photos (drawn once into canvases) and the edit presets. */
"use strict";

const PHOTO_W = 720, PHOTO_H = 480;

function photoRandom(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function sky(ctx, w, h, stops, to = 0.7) {
    const g = ctx.createLinearGradient(0, 0, 0, h * to);
    stops.forEach(([p, c]) => g.addColorStop(p, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
}

function glow(ctx, x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// Sand with a low sun
function drawDunes(ctx, w, h) {
    const r = photoRandom(5);
    sky(ctx, w, h, [[0, "#1b2a6b"], [0.45, "#c2527a"], [0.8, "#ffb35a"], [1, "#ffe2a0"]], 0.75);
    glow(ctx, w * 0.68, h * 0.55, 260, "rgba(255,230,160,0.9)");
    ctx.fillStyle = "#fff4cf";
    ctx.beginPath(); ctx.arc(w * 0.68, h * 0.55, 30, 0, Math.PI * 2); ctx.fill();
    const layers = [["#8a3d3d", 0.58, 40, 0.004], ["#a9503a", 0.66, 48, 0.006], ["#c9743f", 0.76, 56, 0.005], ["#e6a05a", 0.9, 44, 0.008]];
    layers.forEach(([color, y, amp, f], i) => {
        const ph = r() * 6;
        ctx.beginPath(); ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 6) ctx.lineTo(x, h * y + Math.sin(x * f * 2 + ph) * amp + Math.sin(x * f * 5 + ph * 2) * amp * 0.3);
        ctx.lineTo(w, h); ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
    });
    for (let i = 0; i < 400; i++) { ctx.fillStyle = "rgba(255,230,190," + (r() * 0.12) + ")"; ctx.fillRect(r() * w, h * 0.7 + r() * h * 0.3, 2, 1); }
}

// Mountains over a lake, pines in front
function drawLake(ctx, w, h) {
    const r = photoRandom(11);
    sky(ctx, w, h, [[0, "#5aa2e6"], [0.7, "#bfe3f5"], [1, "#f2f1e8"]], 0.55);
    const ridge = (base, amp, color, seed) => {
        const q = photoRandom(seed); const pts = [];
        for (let x = 0; x <= w + 40; x += 40) pts.push([x, base - q() * amp]);
        ctx.beginPath(); ctx.moveTo(0, h * 0.58);
        pts.forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.lineTo(w + 40, h * 0.58); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
        return pts;
    };
    const far = ridge(h * 0.42, 130, "#7d8fb4", 3);
    ridge(h * 0.5, 90, "#4d6a86", 8);
    // Snow tops of the far ridge
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    far.forEach(([x, y]) => { if (y < h * 0.33) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 18, y + 24); ctx.lineTo(x + 18, y + 24); ctx.closePath(); ctx.fill(); } });
    // The lake and the reflection
    const g = ctx.createLinearGradient(0, h * 0.58, 0, h);
    g.addColorStop(0, "#6f9cc0"); g.addColorStop(1, "#1d3a55");
    ctx.fillStyle = g; ctx.fillRect(0, h * 0.58, w, h * 0.42);
    ctx.save(); ctx.globalAlpha = 0.25; ctx.translate(0, h * 1.16); ctx.scale(1, -1);
    ridge(h * 0.5, 90, "#4d6a86", 8); ctx.restore();
    for (let i = 0; i < 120; i++) { ctx.fillStyle = "rgba(255,255,255," + (r() * 0.18) + ")"; ctx.fillRect(r() * w, h * 0.6 + r() * h * 0.4, 20 + r() * 40, 1); }
    // Pines
    for (let i = 0; i < 26; i++) {
        const x = (i / 26) * w + r() * 20, base = h * 0.98 - r() * 24, s = 40 + r() * 60;
        ctx.fillStyle = i % 2 ? "#0e2a22" : "#143a2c";
        for (let k = 0; k < 4; k++) {
            ctx.beginPath(); ctx.moveTo(x, base - s * (0.35 * k + 0.55));
            ctx.lineTo(x - s * (0.32 - k * 0.04), base - s * 0.35 * k); ctx.lineTo(x + s * (0.32 - k * 0.04), base - s * 0.35 * k); ctx.closePath(); ctx.fill();
        }
    }
}

// A night skyline with lit windows
function drawCity(ctx, w, h) {
    const r = photoRandom(23);
    sky(ctx, w, h, [[0, "#07061a"], [0.6, "#2a1245"], [1, "#d1368a"]], 1);
    for (let i = 0; i < 140; i++) { ctx.fillStyle = "rgba(255,255,255," + (0.2 + r() * 0.6) + ")"; ctx.fillRect(r() * w, r() * h * 0.4, 1.5, 1.5); }
    glow(ctx, w * 0.3, h * 0.75, 300, "rgba(255,60,160,0.45)");
    glow(ctx, w * 0.8, h * 0.7, 260, "rgba(60,200,255,0.4)");
    let x = -10;
    while (x < w) {
        const bw = 36 + r() * 60, bh = 90 + r() * 260, y = h - bh;
        ctx.fillStyle = "rgb(" + (14 + r() * 14 | 0) + "," + (10 + r() * 10 | 0) + "," + (28 + r() * 20 | 0) + ")";
        ctx.fillRect(x, y, bw, bh);
        const neon = r() < 0.5 ? "255,90,190" : "90,220,255";
        for (let wy = y + 10; wy < h - 8; wy += 12) for (let wx = x + 6; wx < x + bw - 8; wx += 10) {
            if (r() < 0.4) { ctx.fillStyle = r() < 0.15 ? "rgba(" + neon + ",0.9)" : "rgba(255,214,120,0.75)"; ctx.fillRect(wx, wy, 5, 6); }
        }
        ctx.fillStyle = "rgba(" + neon + ",0.9)"; ctx.fillRect(x, y, bw, 2);
        x += bw + 3 + r() * 6;
    }
    const g = ctx.createLinearGradient(0, h * 0.9, 0, h);
    g.addColorStop(0, "rgba(255,70,170,0)"); g.addColorStop(1, "rgba(255,70,170,0.35)");
    ctx.fillStyle = g; ctx.fillRect(0, h * 0.9, w, h * 0.1);
}

// Green hills with flowers in warm light
function drawMeadow(ctx, w, h) {
    const r = photoRandom(41);
    sky(ctx, w, h, [[0, "#6fb7f0"], [0.6, "#d6efff"], [1, "#fff6d8"]], 0.5);
    glow(ctx, w * 0.2, h * 0.2, 240, "rgba(255,244,200,0.9)");
    [["#78a46a", 0.42, 40, 0.007], ["#4f8f4a", 0.52, 50, 0.01], ["#2f7a3a", 0.68, 60, 0.008]].forEach(([c, y, amp, f], i) => {
        ctx.beginPath(); ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * y + Math.sin(x * f + i * 2) * amp);
        ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = c; ctx.fill();
    });
    const colors = ["#ffd84a", "#ff6b8b", "#ffffff", "#b58cff", "#ff9a3c"];
    for (let i = 0; i < 700; i++) {
        const t = Math.pow(r(), 0.6), y = h * 0.62 + t * h * 0.38, x = r() * w, s = 1.5 + t * 5;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(20,80,30,0.6)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 1, y + s * 3); ctx.stroke();
    }
}

const PHOTOS = [
    { name: "Dunes", draw: drawDunes },
    { name: "Alpine lake", draw: drawLake },
    { name: "Neon city", draw: drawCity },
    { name: "Meadow", draw: drawMeadow }
];

// Edit parameters, with their ranges (the sliders and the shader use the same names)
const PARAMS = [
    { group: "Light", items: [["exposure", "Exposure", -2, 2], ["contrast", "Contrast", -1, 1], ["highlights", "Highlights", -1, 1], ["shadows", "Shadows", -1, 1]] },
    { group: "Color", items: [["saturation", "Saturation", -1, 1], ["temperature", "Temperature", -1, 1], ["tint", "Tint", -1, 1]] },
    { group: "Effects", items: [["vignette", "Vignette", 0, 1], ["grain", "Grain", 0, 1], ["sharpen", "Sharpen", 0, 1]] }
];

const NEUTRAL = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0, tint: 0, vignette: 0, grain: 0, sharpen: 0 };

const PRESETS = [
    { name: "Original", p: {} },
    { name: "Vivid", p: { contrast: 0.2, saturation: 0.45, sharpen: 0.3, shadows: 0.1 } },
    { name: "Film", p: { contrast: 0.15, saturation: -0.15, temperature: 0.2, tint: 0.1, grain: 0.5, vignette: 0.35, highlights: -0.2 } },
    { name: "Noir", p: { saturation: -1, contrast: 0.4, vignette: 0.5, grain: 0.3, exposure: -0.1 } },
    { name: "Warm", p: { temperature: 0.55, exposure: 0.1, saturation: 0.1, highlights: -0.1 } },
    { name: "Cool", p: { temperature: -0.5, tint: -0.1, contrast: 0.1, shadows: 0.15 } },
    { name: "Fade", p: { contrast: -0.3, saturation: -0.25, exposure: 0.2, shadows: 0.4 } },
    { name: "Drama", p: { contrast: 0.45, highlights: -0.5, shadows: 0.3, saturation: 0.2, vignette: 0.6, sharpen: 0.5 } },
    { name: "Dusk", p: { temperature: 0.35, tint: 0.35, exposure: -0.25, contrast: 0.2, vignette: 0.4 } }
];
