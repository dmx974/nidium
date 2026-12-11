/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Pro Photoshop-style dark theme & high-FPS drawing primitives for Nidium Inspector.
    Keeps Consolas typography, Telemetry ring gauges & sparklines, without sci-fi
    cut corners, scanlines, shadowBlur glow, or background rain.
*/
(function() {
    const C = {
        bg: "#1b1c1f",
        surface: "#18191c",
        panel: "#222428",
        header: "#282a2f",
        hover: "#2f3239",
        cyan: "#52a8ff",
        hi: "#eef2f7",
        line: "#34373e",
        dimLine: "#2c2f36",
        faint: "rgba(255,255,255,0.04)",
        amber: "#f5a623",
        red: "#f25c66",
        green: "#3dd68c",
        violet: "#a78bfa",
        pink: "#ec70b8",
        text: "#d6dae2",
        dim: "#868d9b",
        font: "Consolas"
    };

    /* The steps of a frame, in the order nidium runs them */
    const STEPS = [
        { key: "wait", label: "GPU WAIT", color: "#f25c66" },
        { key: "js", label: "JS", color: "#f5a623" },
        { key: "layout", label: "LAYOUT", color: "#a78bfa" },
        { key: "layerize", label: "LAYERIZE", color: "#ec70b8" },
        { key: "comp", label: "COMPOSE", color: "#3dd68c" },
        { key: "draw", label: "DRAW", color: "#52a8ff" },
        { key: "flush", label: "FLUSH", color: "#3b82f6" },
        { key: "events", label: "EVENTS", color: "#5eead4" },
        { key: "paint", label: "PAINT()", color: "#fbbf24" }
    ];

    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const pad = (n, l) => String(Math.floor(Math.abs(n))).padStart(l, "0");

    /* UIKit theme matching Photoshop dark slate */
    const theme = {
        background: "#1b1c1f",
        foreground: "#d6dae2",
        card: "#222428",
        cardForeground: "#d6dae2",
        popover: "#25272c",
        popoverForeground: "#e8ecf2",
        primary: "#52a8ff",
        primaryForeground: "#0d1624",
        secondary: "#2c2f36",
        track: "#2b2e35",
        secondaryForeground: "#d6dae2",
        muted: "#26282e",
        mutedForeground: "#868d9b",
        accent: "#323640",
        accentForeground: "#eef2f7",
        destructive: "#f25c66",
        success: "#3dd68c",
        warning: "#f5a623",
        info: "#52a8ff",
        border: "#34373e",
        input: "#3c4049",
        ring: "#52a8ff",
        shadow: "rgba(0,0,0,0.45)",
        radius: 3,
        fontSize: 12,
        fontFamily: "Consolas",
        fontFamilyStrong: "Consolas",
        fontFamilyMono: "Consolas"
    };

    function text(ctx, s, x, y, size, color, align, base) {
        ctx.fontSize = size;
        ctx.fontFamily = C.font;
        ctx.fillStyle = color;
        ctx.textAlign = align || "left";
        ctx.textBaseline = base || "middle";
        ctx.fillText(s, x, y);
    }

    function textWidth(ctx, s, size) {
        ctx.fontSize = size;
        ctx.fontFamily = C.font;
        return ctx.measureText(s).width;
    }

    /*
        A panel : cached flat chrome canvas + dynamic overlay canvas.
        Supports setVisible(bool) so hidden tabs cost 0 GPU/CPU time.
    */
    function panel(root, title, tag, draw) {
        const chrome = new Canvas(10, 10);
        chrome.position = "relative";
        chrome.left = 0;
        chrome.top = 0;
        root.add(chrome);
        const c = new Canvas(10, 10);
        c.position = "relative";
        c.left = 0;
        c.top = 0;
        root.add(c);
        const ctx = c.getContext("2d");
        const p = {
            x: 0, y: 0, w: 10, h: 10, ctx, title, tag,
            canvas: c, chrome, chromeCtx: chrome.getContext("2d"),
            chromeKey: "", phase: 0, draw, mouse: null, visible: true
        };
        return p;
    }

    function setVisible(p, vis) {
        if (!p) return;
        const v = !!vis;
        if (p.visible === v) return;
        p.visible = v;
        p.chrome.visible = v;
        p.canvas.visible = v;
        p.chrome.pointerEvents = v;
        p.canvas.pointerEvents = v;
    }

    function place(p, x, y, w, h) {
        p.x = Math.round(x);
        p.y = Math.round(y);
        p.w = Math.max(10, Math.round(w));
        p.h = Math.max(10, Math.round(h));
        for (const c of [p.chrome, p.canvas]) {
            c.left = p.x;
            c.top = p.y;
            if (c.width != p.w) c.width = p.w;
            if (c.height != p.h) c.height = p.h;
        }
        p.chromeKey = "";
    }

    /* Minimal spinner (only used if a sub-module explicitly calls it) */
    function loader(ctx, x, y, r, a, color) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = color || C.cyan;
        ctx.beginPath();
        ctx.arc(x, y, r, a * 3, a * 3 + 1.8);
        ctx.stroke();
    }

    /* Crisp Telemetry ring gauge (zero shadowBlur for high FPS) */
    function ring(ctx, cx, cy, rr, frac, val, label, col, sub) {
        const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
        const clamped = clamp(frac, 0, 1);
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#2b2e35";
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep);
        ctx.stroke();

        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep * Math.max(0.005, clamped));
        ctx.stroke();

        /* Subtle tick marks */
        ctx.lineWidth = 1;
        ctx.strokeStyle = "#3a3e47";
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
            const a = a0 + sweep * k / 16, cs = Math.cos(a), sn = Math.sin(a), l = k % 4 ? 5 : 8;
            ctx.moveTo(cx + cs * (rr + 4), cy + sn * (rr + 4));
            ctx.lineTo(cx + cs * (rr + 4 + l), cy + sn * (rr + 4 + l));
        }
        ctx.stroke();

        /* Needle dot */
        const ha = a0 + sweep * clamped;
        ctx.fillStyle = C.hi;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 2.5, 0, 6.2832);
        ctx.fill();

        text(ctx, val, cx, cy - 3, 16, col, "center");
        if (sub) text(ctx, sub, cx, cy + 12, 9, C.dim, "center");
        text(ctx, label, cx, cy + rr + 14, 10, C.text, "center");
    }

    /* Flat Photoshop-style panel chrome (cached, 1px hairline border, no brackets/cut corners) */
    function chrome(p, accent) {
        const key = p.w + "x" + p.h + ":" + (accent || "") + ":" + (p.title || "");
        if (key === p.chromeKey) return;
        p.chromeKey = key;
        const ctx = p.chromeCtx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.panel;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        if (p.title) {
            ctx.fillStyle = C.header;
            ctx.fillRect(1, 1, w - 2, 24);
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(1, 25, w - 2, 1);
            if (accent) {
                ctx.fillStyle = accent;
                ctx.fillRect(1, 1, 2, 24);
            }
            text(ctx, p.title, 10, 13, 11, C.hi);
        }
    }

    /* Fast panel frame : cached chrome + clean clearRect + optional right tag (no scanlines/loaders) */
    function frame(p, accent, now) {
        chrome(p, accent);
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        if (p.title && p.tag) {
            text(ctx, typeof p.tag == "function" ? p.tag() : p.tag, w - 10, 13, 10, C.dim, "right");
        }
    }

    /* Solid clean background (no Matrix streams / grid) */
    function background(p) {
        const key = p.w + "x" + p.h;
        if (key !== p.chromeKey) {
            p.chromeKey = key;
            const c = p.chromeCtx;
            c.fillStyle = C.bg;
            c.fillRect(0, 0, p.w, p.h);
        }
    }

    function streams() { return []; }

    /* Clean line sparkline graph */
    function spark(ctx, x, y, w, h, values, max, color, fill) {
        if (!values || !values.length) return;
        const most = Math.max(2, Math.floor(w / 2));
        if (values.length > most) {
            const k = values.length / most, out = [];
            for (let i = 0; i < most; i++) {
                let m = 0;
                for (let j = Math.floor(i * k); j < Math.floor((i + 1) * k); j++) m = Math.max(m, values[j]);
                out.push(m);
            }
            values = out;
        }
        const n = values.length, step = w / Math.max(1, n - 1);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const vx = x + i * step, vy = y + h - clamp(values[i] / max, 0, 1) * h;
            if (i) ctx.lineTo(vx, vy);
            else ctx.moveTo(vx, vy);
        }
        if (fill) {
            ctx.lineTo(x + (n - 1) * step, y + h);
            ctx.lineTo(x, y + h);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const vx = x + i * step, vy = y + h - clamp(values[i] / max, 0, 1) * h;
                if (i) ctx.lineTo(vx, vy);
                else ctx.moveTo(vx, vy);
            }
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.stroke();
    }

    /* Compact flat Photoshop-style button */
    function button(ctx, x, y, label, on, color) {
        const w = textWidth(ctx, label, 11) + 16, h = 20, col = color || C.cyan;
        ctx.fillStyle = on ? hexA(col, 0.22) : "#2a2d33";
        ctx.fillRect(x, y, w, h, 3);
        ctx.strokeStyle = on ? col : C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, 3);
        text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, on ? C.hi : C.text, "center");
        return { x, y, w, h };
    }

    /* Crisp vector toolbar icons for the Photoshop-style top tool strip */
    function icon(ctx, name, cx, cy, sz, color) {
        const r = sz * 0.5;
        ctx.save();
        ctx.strokeStyle = color || C.text;
        ctx.fillStyle = color || C.text;
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        if (name == "pick") {
            /* Box with selection cursor arrow */
            ctx.moveTo(cx - r + 1, cy - 1);
            ctx.lineTo(cx - r + 1, cy - r + 1);
            ctx.lineTo(cx + r - 2, cy - r + 1);
            ctx.lineTo(cx + r - 2, cy - 1);
            ctx.moveTo(cx - r + 1, cy + 2);
            ctx.lineTo(cx - r + 1, cy + r - 2);
            ctx.lineTo(cx - 1, cy + r - 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx + 0.5, cy + 0.5);
            ctx.lineTo(cx + r, cy + 3);
            ctx.lineTo(cx + 3.5, cy + 4);
            ctx.lineTo(cx + 2.5, cy + r);
            ctx.closePath();
            ctx.fill();
        } else if (name == "reload") {
            ctx.arc(cx, cy, r - 1.5, -Math.PI * 0.8, Math.PI * 0.65);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx + r - 2.5, cy - r + 1);
            ctx.lineTo(cx + r - 1, cy - 1.5);
            ctx.lineTo(cx + 1.5, cy - 1.5);
            ctx.stroke();
        } else if (name == "record") {
            ctx.arc(cx, cy, r - 2, 0, 6.2832);
            ctx.fill();
        } else if (name == "pause") {
            ctx.fillRect(cx - 3.5, cy - r + 2, 2.5, sz - 4);
            ctx.fillRect(cx + 1, cy - r + 2, 2.5, sz - 4);
        } else if (name == "play") {
            ctx.moveTo(cx - 3, cy - r + 2);
            ctx.lineTo(cx + r - 1.5, cy);
            ctx.lineTo(cx - 3, cy + r - 2);
            ctx.closePath();
            ctx.fill();
        } else if (name == "heat") {
            ctx.moveTo(cx, cy - r + 1);
            ctx.quadraticCurveTo(cx + r, cy, cx, cy + r - 1);
            ctx.quadraticCurveTo(cx - r, cy, cx, cy - r + 1);
            ctx.stroke();
        } else if (name == "find") {
            ctx.arc(cx - 1.5, cy - 1.5, r - 2.5, 0, 6.2832);
            ctx.moveTo(cx + 2, cy + 2);
            ctx.lineTo(cx + r - 0.5, cy + r - 0.5);
            ctx.stroke();
        } else if (name == "clear") {
            ctx.arc(cx, cy, r - 1.5, 0, 6.2832);
            ctx.moveTo(cx - r + 3, cy - r + 3);
            ctx.lineTo(cx + r - 3, cy + r - 3);
            ctx.stroke();
        }
        ctx.restore();
    }

    function hexA(hex, a) {
        if (!hex || hex[0] != "#") return hex;
        const n = parseInt(hex.slice(1), 16);
        return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
    }

    const dash = (ctx, a) => ctx.setLineDash && ctx.setLineDash(a);

    function dashedArc(ctx, cx, cy, r, start, on, off) {
        const n = Math.max(4, Math.floor(Math.PI * 2 * r / (on + off)));
        const seg = Math.PI * 2 / n, a = seg * on / (on + off);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const s = start + i * seg;
            ctx.moveTo(cx + Math.cos(s) * r, cy + Math.sin(s) * r);
            for (let k = 1; k <= 3; k++) {
                const t = s + a * k / 3;
                ctx.lineTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r);
            }
        }
        ctx.stroke();
    }

    const inRect = (r, x, y) => r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

    window.HUD = {
        C, STEPS, theme, clamp, hash, pad, text, textWidth, panel, setVisible, place,
        loader, ring, frame, chrome, background, streams, spark, button, icon, hexA, inRect, dash, dashedArc
    };
})();
