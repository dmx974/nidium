/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Neutral Monochrome Studio Theme (Light by default + live Dark mode toggle).
    - Zero blue/cyan tint: crisp zinc/graphite grayscale with semantic data accents.
    - Mutates HUD.C in place on setMode("light" | "dark") so every sub-module
      (Holo, XRay, GPU, Memory, Profile, Sound, Panels) switches live in 1 click.
    - Keeps Consolas typography, Telemetry ring gauges & sparklines, high-FPS cached chrome.
*/
(function() {
    const PALETTES = {
        light: {
            mode: "light",
            bg: "#f4f4f5",
            surface: "#fafafa",
            panel: "#ffffff",
            card: "#ffffff",
            header: "#f4f4f5",
            hover: "#ececef",
            activeBg: "#18181b",
            activeFg: "#ffffff",
            pillTrack: "#ececef",
            pillActive: "#ffffff",
            cyan: "#18181b",      /* Neutral charcoal primary accent (zero blue!) */
            hi: "#09090b",
            line: "#e4e4e7",
            dimLine: "#ededf0",
            guide: "#d4d4d8",     /* Vertical indent guide rails in TreeView */
            dot: "#d4d4d8",       /* Subtle infinite-canvas dot grid */
            faint: "rgba(0,0,0,0.035)",
            amber: "#c2690a",
            red: "#dc2626",
            green: "#15803d",
            violet: "#6d28d9",
            pink: "#be185d",
            text: "#27272a",
            dim: "#71717a",
            font: "Consolas"
        },
        dark: {
            mode: "dark",
            bg: "#131316",
            surface: "#18181b",
            panel: "#1c1c20",
            card: "#222227",
            header: "#18181b",
            hover: "#2a2a31",
            activeBg: "#f4f4f5",
            activeFg: "#09090b",
            pillTrack: "#141418",
            pillActive: "#27272e",
            cyan: "#e4e4e7",      /* Neutral crisp silver-white primary accent (zero blue!) */
            hi: "#fafafa",
            line: "#2e2e36",
            dimLine: "#24242b",
            guide: "#35353f",     /* Vertical indent guide rails in TreeView */
            dot: "#27272f",       /* Subtle infinite-canvas dot grid */
            faint: "rgba(255,255,255,0.04)",
            amber: "#f59e0b",
            red: "#ef4444",
            green: "#22c55e",
            violet: "#a78bfa",
            pink: "#f472b6",
            text: "#d4d4d8",
            dim: "#8e8e98",
            font: "Consolas"
        }
    };

    const UI_THEMES = {
        light: {
            background: "#f4f4f5",
            foreground: "#18181b",
            card: "#ffffff",
            cardForeground: "#18181b",
            popover: "#ffffff",
            popoverForeground: "#09090b",
            primary: "#18181b",
            primaryForeground: "#ffffff",
            secondary: "#ececef",
            track: "#e4e4e7",
            secondaryForeground: "#18181b",
            muted: "#f4f4f5",
            mutedForeground: "#71717a",
            accent: "#e4e4e7",
            accentForeground: "#09090b",
            destructive: "#dc2626",
            success: "#15803d",
            warning: "#c2690a",
            info: "#3f3f46",
            border: "#e4e4e7",
            input: "#d4d4d8",
            ring: "#18181b",
            shadow: "rgba(0,0,0,0.12)",
            radius: 5,
            fontSize: 12,
            fontFamily: "Consolas",
            fontFamilyStrong: "Consolas",
            fontFamilyMono: "Consolas"
        },
        dark: {
            background: "#131316",
            foreground: "#e4e4e7",
            card: "#1c1c20",
            cardForeground: "#e4e4e7",
            popover: "#222227",
            popoverForeground: "#fafafa",
            primary: "#f4f4f5",
            primaryForeground: "#09090b",
            secondary: "#27272e",
            track: "#27272e",
            secondaryForeground: "#e4e4e7",
            muted: "#222227",
            mutedForeground: "#8e8e98",
            accent: "#2e2e36",
            accentForeground: "#fafafa",
            destructive: "#ef4444",
            success: "#22c55e",
            warning: "#f59e0b",
            info: "#d4d4d8",
            border: "#2e2e36",
            input: "#3a3a44",
            ring: "#e4e4e7",
            shadow: "rgba(0,0,0,0.5)",
            radius: 5,
            fontSize: 12,
            fontFamily: "Consolas",
            fontFamilyStrong: "Consolas",
            fontFamilyMono: "Consolas"
        }
    };

    /* Mutated in place so every sub-module sees live Light/Dark updates immediately */
    const C = Object.assign({}, PALETTES.light);
    const theme = Object.assign({}, UI_THEMES.light);

    function setMode(mode) {
        const m = mode == "dark" ? "dark" : "light";
        Object.assign(C, PALETTES[m]);
        Object.assign(theme, UI_THEMES[m]);
        if (typeof UI != "undefined" && UI.setTheme) {
            UI.setTheme(Object.assign({}, m == "dark" ? UI.themes.dark : UI.themes.light, theme));
        }
        return m;
    }

    const STEPS = [
        { key: "wait", label: "GPU WAIT", color: "#dc2626" },
        { key: "js", label: "JS", color: "#d97706" },
        { key: "layout", label: "LAYOUT", color: "#7c3aed" },
        { key: "layerize", label: "LAYERIZE", color: "#db2777" },
        { key: "comp", label: "COMPOSE", color: "#16a34a" },
        { key: "draw", label: "DRAW", color: "#3f3f46" },
        { key: "flush", label: "FLUSH", color: "#71717a" },
        { key: "events", label: "EVENTS", color: "#0d9488" },
        { key: "paint", label: "PAINT()", color: "#ca8a04" }
    ];

    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const pad = (n, l) => String(Math.floor(Math.abs(n))).padStart(l, "0");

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
        return {
            x: 0, y: 0, w: 10, h: 10, ctx, title, tag,
            canvas: c, chrome, chromeCtx: chrome.getContext("2d"),
            chromeKey: "", phase: 0, draw, mouse: null, visible: true
        };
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

    function loader(ctx, x, y, r, a, color) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = color || C.text;
        ctx.beginPath();
        ctx.arc(x, y, r, a * 3, a * 3 + 1.8);
        ctx.stroke();
    }

    /* Clean flat studio card (radius 6, 1px hairline border) */
    function card(ctx, x, y, w, h, radius, fill, border) {
        const r = radius === undefined ? 6 : radius;
        ctx.fillStyle = fill || C.card;
        ctx.fillRect(x, y, w, h, r);
        ctx.strokeStyle = border || C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
    }

    function pill(ctx, x, y, label, col, filled) {
        const w = textWidth(ctx, label, 10) + 12;
        const h = 18;
        ctx.fillStyle = filled ? col : hexA(col, 0.12);
        ctx.fillRect(x, y, w, h, 4);
        if (!filled) {
            ctx.strokeStyle = hexA(col, 0.35);
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, 4);
        }
        text(ctx, label, x + w / 2, y + h / 2 + 0.5, 10, filled ? C.activeFg : col, "center");
        return { x, y, w, h };
    }

    /* Crisp Telemetry ring gauge (neutral track, zero shadowBlur) */
    function ring(ctx, cx, cy, rr, frac, val, label, col, sub) {
        const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
        const clamped = clamp(frac, 0, 1);
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.strokeStyle = C.line;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep);
        ctx.stroke();

        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep * Math.max(0.008, clamped));
        ctx.stroke();
        ctx.lineCap = "butt";

        ctx.lineWidth = 1;
        ctx.strokeStyle = C.guide;
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
            const a = a0 + sweep * k / 16, cs = Math.cos(a), sn = Math.sin(a), l = k % 4 ? 4 : 7;
            ctx.moveTo(cx + cs * (rr + 5), cy + sn * (rr + 5));
            ctx.lineTo(cx + cs * (rr + 5 + l), cy + sn * (rr + 5 + l));
        }
        ctx.stroke();

        const ha = a0 + sweep * clamped;
        ctx.fillStyle = C.hi;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 2.5, 0, 6.2832);
        ctx.fill();

        text(ctx, val, cx, cy - 3, 16, C.hi, "center");
        if (sub) text(ctx, sub, cx, cy + 12, 9, C.dim, "center");
        text(ctx, label, cx, cy + rr + 16, 10, C.text, "center");
    }

    /* Clean flat studio panel chrome (no cut corners, no sci-fi brackets, Light/Dark aware) */
    function chrome(p, accent) {
        const key = C.mode + ":" + p.w + "x" + p.h + ":" + (p.title || "") + ":" + (p.dotGrid ? "1" : "0");
        if (key === p.chromeKey) return;
        p.chromeKey = key;
        const ctx = p.chromeCtx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = p.dotGrid ? C.surface : C.panel;
        ctx.fillRect(0, 0, w, h);
        /* Subtle Figma/infinite-canvas dot grid on canvas views */
        if (p.dotGrid) {
            ctx.fillStyle = C.dot;
            for (let y = 16; y < h; y += 24) {
                for (let x = 16; x < w; x += 24) {
                    ctx.fillRect(x, y, 1.5, 1.5);
                }
            }
        }
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        if (p.title) {
            ctx.fillStyle = C.header;
            ctx.fillRect(1, 1, w - 2, 26);
            ctx.fillStyle = C.line;
            ctx.fillRect(1, 27, w - 2, 1);
            text(ctx, p.title, 10, 14, 11, C.hi);
        }
    }

    function frame(p, accent, now) {
        chrome(p, accent);
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        if (p.title && p.tag) {
            text(ctx, typeof p.tag == "function" ? p.tag() : p.tag, w - 10, 14, 10, C.dim, "right");
        }
    }

    function background(p) {
        const key = C.mode + ":" + p.w + "x" + p.h;
        if (key !== p.chromeKey) {
            p.chromeKey = key;
            const c = p.chromeCtx;
            c.fillStyle = C.bg;
            c.fillRect(0, 0, p.w, p.h);
        }
    }

    function streams() { return []; }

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
        ctx.lineWidth = 1.4;
        ctx.stroke();
    }

    function button(ctx, x, y, label, on, color) {
        const w = textWidth(ctx, label, 11) + 16, h = 22;
        const col = color || C.activeBg;
        if (on) {
            ctx.fillStyle = col;
            ctx.fillRect(x, y, w, h, 5);
            const fg = (col == C.activeBg || col == C.cyan) ? C.activeFg : "#ffffff";
            text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, fg, "center");
        } else {
            ctx.fillStyle = C.card;
            ctx.fillRect(x, y, w, h, 5);
            ctx.strokeStyle = C.line;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, 5);
            text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, C.text, "center");
        }
        return { x, y, w, h };
    }

    /* Real crisp vector FontAwesome / Ionicons glyph via UI.drawIcon */
    function icon(ctx, name, cx, cy, sz, color) {
        if (typeof UI != "undefined" && typeof UI.drawIcon == "function" && window.fontShapes && window.fontShapes[name]) {
            UI.drawIcon(ctx, name, cx, cy, sz || 14, color || C.text);
        }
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
        C, STEPS, theme, setMode, clamp, hash, pad, text, textWidth, panel, setVisible, place, card, pill,
        loader, ring, frame, chrome, background, streams, spark, button, icon, hexA, inRect, dash, dashedArc
    };
})();
