/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    // All panels keep a reference to C, including the native UI kit widgets.
    const PALETTES = {
        dark: {
            label: "Carbon", icon: "moon", bg: "#101215", surface: "#14171b", panel: "#191c21",
            card: "#20242a", hover: "#2b3038", line: "#30353d", guide: "#39414b", dot: "#333940",
            text: "#d6dbe2", dim: "#9ca6b5", hi: "#f7f9fc", cyan: "#c5f96b", violet: "#b69aff",
            pink: "#fa82b0", green: "#56e4a4", amber: "#ffbf62", red: "#ff747f", blue: "#68b9ff"
        },
        light: {
            label: "Daylight", icon: "sun", bg: "#e9edf3", surface: "#f4f6fa", panel: "#ffffff",
            card: "#f6f8fb", hover: "#e9eff7", line: "#d9e0ea", guide: "#c8d1de", dot: "#cbd5e1",
            text: "#253246", dim: "#596981", hi: "#101c30", cyan: "#265ecc", violet: "#734bc1",
            pink: "#bb3975", green: "#097b54", amber: "#a15208", red: "#bb3045", blue: "#1269b2"
        },
        dusk: {
            label: "Iris", icon: "orbit", bg: "#11101c", surface: "#171625", panel: "#201f30",
            card: "#28263c", hover: "#35314c", line: "#3a3753", guide: "#46435e", dot: "#393552",
            text: "#dfdcf6", dim: "#aaa6c7", hi: "#f7f4ff", cyan: "#b5a1ff", violet: "#f29de1",
            pink: "#ff90ae", green: "#69e5cf", amber: "#ffbf75", red: "#ff7d8c", blue: "#75c3ff"
        },
        lagoon: {
            label: "Lagoon", icon: "waves-horizontal", bg: "#071315", surface: "#0c1a1d", panel: "#112327",
            card: "#193033", hover: "#213b3f", line: "#254044", guide: "#315258", dot: "#204045",
            text: "#d8eeec", dim: "#97b4b5", hi: "#f0fffd", cyan: "#3ef7be", violet: "#b69dfd",
            pink: "#fa90b1", green: "#73eb9d", amber: "#ffc665", red: "#fc8a8b", blue: "#68c5ff"
        },
        ember: {
            label: "Solar", icon: "eclipse", bg: "#101010", surface: "#161616", panel: "#1d1d1c",
            card: "#252523", hover: "#333330", line: "#373734", guide: "#43433e", dot: "#393933",
            text: "#e5e3dd", dim: "#aca99e", hi: "#fffdf2", cyan: "#ffdb47", violet: "#c1a8ff",
            pink: "#ff96ba", green: "#7ce6a0", amber: "#ffa857", red: "#ff8277", blue: "#79bfff"
        }
    };
    const C = { font: "Consolas" }, theme = {};
    const modes = Object.entries(PALETTES).map(([id, p]) => ({ id, label: p.label, icon: p.icon, color: p.cyan }));
    function setMode(mode) {
        if (!Object.hasOwn(PALETTES, mode)) mode = "dark";
        const light = mode === "light";
        Object.assign(C, PALETTES[mode], { mode });
        C.activeBg = C.cyan;
        C.activeFg = light ? "#ffffff" : "#101316";
        C.header = C.panel;
        C.dimLine = hexA(C.dim, 0.13);
        C.faint = hexA(C.text, 0.05);
        C.selected = hexA(C.cyan, light ? 0.10 : 0.13);
        Object.assign(theme, light ? UI.themes.light : UI.themes.dark, {
            background: C.surface, foreground: C.text, card: C.card, cardForeground: C.hi,
            popover: C.card, popoverForeground: C.hi, primary: C.cyan, primaryForeground: C.activeFg,
            secondary: C.hover, track: C.line, secondaryForeground: C.text, muted: C.card,
            mutedForeground: C.dim, accent: C.hover, accentForeground: C.hi, input: C.line,
            destructive: C.red, success: C.green, warning: C.amber, info: C.blue, border: C.line,
            ring: C.cyan, radius: 7, fontSize: 13, fontFamilyMono: C.font
        });
        UI.setTheme(theme);
        return mode;
    }

    const STEPS = [
        ["wait", "GPU WAIT", "red"], ["js", "JS", "amber"], ["layout", "LAYOUT", "violet"],
        ["layerize", "LAYERIZE", "pink"], ["comp", "COMPOSE", "green"], ["draw", "DRAW", "blue"],
        ["flush", "FLUSH", "dim"], ["events", "EVENTS", "cyan"], ["paint", "PAINT()", "amber"]
    ].map(([key, label, token]) => ({ key, label, get color() { return C[token]; } }));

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

    function chrome(p, accent) {
        const key = C.mode + ":" + p.w + "x" + p.h + ":" + (p.title || "") + ":" + (p.dotGrid ? "1" : "0");
        if (key === p.chromeKey) return;
        p.chromeKey = key;
        const ctx = p.chromeCtx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = p.dotGrid ? C.surface : C.panel;
        ctx.fillRect(0, 0, w, h, p.radius || 0);
        /* Subtle Figma/infinite-canvas dot grid on canvas views */
        if (p.dotGrid) {
            ctx.fillStyle = C.dot;
            for (let y = 16; y < h; y += 24) {
                for (let x = 16; x < w; x += 24) {
                    ctx.fillRect(x, y, 1.5, 1.5, 0.75);
                }
            }
        }
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1, p.radius || 0);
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

    function icon(ctx, name, cx, cy, sz, color) {
        UI.drawIcon(ctx, "lucide:" + name, cx, cy, sz || 16, color || C.text);
    }

    // One optical centre for labels, Lucide glyphs and status dots. The UI
    // font's middle baseline sits one logical pixel above its visual centre.
    function iconLabel(ctx, glyph, caption, x, cy, opts = {}) {
        const { size = 16, font = 13, color = C.text, ink = color, gap = 7,
            strong = false, align = "left", max } = opts;
        const lead = glyph ? size + (caption ? gap : 0) : 0;
        ctx.fontFamily = strong ? theme.fontFamilyStrong : theme.fontFamily;
        ctx.fontSize = font;
        const s = caption ? fit(ctx, String(caption), max == null ? null : max - lead) : "";
        const width = lead + (s ? ctx.measureText(s).width : 0);
        const start = Math.round(x - (align === "center" ? width / 2 : align === "right" ? width : 0));
        if (glyph === "status-dot") rect(ctx, start, cy - size / 2, size, size, ink, size / 2);
        else if (glyph) icon(ctx, glyph, start + size / 2, cy, size, ink);
        if (s) label(ctx, s, start + lead, cy + 1, font, color, strong);
        return width;
    }

    function label(ctx, s, x, y, size, color, strong, align, max) {
        ctx.fontFamily = strong ? theme.fontFamilyStrong : theme.fontFamily;
        ctx.fontSize = size;
        ctx.textBaseline = "middle";
        ctx.textAlign = align || "left";
        ctx.fillStyle = color;
        ctx.fillText(fit(ctx, String(s), max), x, y);
    }

    function fit(ctx, s, max) {
        if (max == null || ctx.measureText(s).width <= max) return s;
        if (max < 12) return "";
        let lo = 0, hi = s.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (ctx.measureText(s.slice(0, mid) + "…").width <= max) lo = mid;
            else hi = mid - 1;
        }
        return s.slice(0, lo) + "…";
    }

    function rect(ctx, x, y, w, h, color, r = 0) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w, h, r);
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
        C, STEPS, theme, setMode, modes, label, fit, rect, clamp, hash, pad, text, textWidth, panel, setVisible, place, card, pill,
        loader, frame, chrome, background, streams, spark, button, icon, iconLabel, hexA, inRect, dash, dashedArc
    };
})();
