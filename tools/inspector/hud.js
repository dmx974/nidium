/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Refined Obsidian & Deep-Teal Pro Dark theme for Nidium Inspector.
    - Deep obsidian canvas (#070c10), soft elevated cards (#0d161d) with hairline
      borders (#1a2a35) and subtle 1px top inner highlight (cached in chromeCtx).
    - Crisp cyan-aqua accent (#29d4f0), Consolas typography, segmented pill controls,
      ring gauges without shadowBlur -> 165 Hz smooth.
*/
(function() {
    const C = {
        bg: "#070c10",
        surface: "#0a1117",
        panel: "#0d161d",
        card: "#101b24",
        header: "#0b1319",
        hover: "#15232e",
        pillTrack: "#0a1218",
        pillActive: "#152632",
        cyan: "#29d4f0",
        cyanDeep: "#1498b8",
        hi: "#f0f6fa",
        line: "#192933",
        dimLine: "#132029",
        sheen: "rgba(255,255,255,0.06)",
        faint: "rgba(41,212,240,0.05)",
        amber: "#f5a623",
        red: "#f25c66",
        green: "#32e096",
        violet: "#9b87f5",
        pink: "#ec70b8",
        text: "#d4e1ea",
        dim: "#6f8696",
        font: "Consolas"
    };

    const STEPS = [
        { key: "wait", label: "GPU WAIT", color: "#f25c66" },
        { key: "js", label: "JS", color: "#f5a623" },
        { key: "layout", label: "LAYOUT", color: "#9b87f5" },
        { key: "layerize", label: "LAYERIZE", color: "#ec70b8" },
        { key: "comp", label: "COMPOSE", color: "#32e096" },
        { key: "draw", label: "DRAW", color: "#29d4f0" },
        { key: "flush", label: "FLUSH", color: "#1498b8" },
        { key: "events", label: "EVENTS", color: "#5eead4" },
        { key: "paint", label: "PAINT()", color: "#fbbf24" }
    ];

    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const pad = (n, l) => String(Math.floor(Math.abs(n))).padStart(l, "0");

    const theme = {
        background: "#070c10",
        foreground: "#d4e1ea",
        card: "#0d161d",
        cardForeground: "#d4e1ea",
        popover: "#101c25",
        popoverForeground: "#f0f6fa",
        primary: "#29d4f0",
        primaryForeground: "#04161e",
        secondary: "#13202a",
        track: "#111d26",
        secondaryForeground: "#d4e1ea",
        muted: "#0e1820",
        mutedForeground: "#6f8696",
        accent: "#162834",
        accentForeground: "#f0f6fa",
        destructive: "#f25c66",
        success: "#32e096",
        warning: "#f5a623",
        info: "#29d4f0",
        border: "#1a2a35",
        input: "#1e3240",
        ring: "#29d4f0",
        shadow: "rgba(0,0,0,0.55)",
        radius: 7,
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
        ctx.strokeStyle = color || C.cyan;
        ctx.beginPath();
        ctx.arc(x, y, r, a * 3, a * 3 + 1.8);
        ctx.stroke();
    }

    /* Elevated obsidian card with subtle 1px hairline border + top sheen */
    function card(ctx, x, y, w, h, radius, fill, border) {
        const r = radius === undefined ? 9 : radius;
        ctx.fillStyle = fill || C.card;
        ctx.fillRect(x, y, w, h, r);
        ctx.strokeStyle = border || C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
        ctx.fillStyle = C.sheen;
        ctx.fillRect(x + r, y + 1, Math.max(0, w - r * 2), 1);
    }

    /* Clean pill badge (like "Current" / "Priority" in reference) */
    function pill(ctx, x, y, label, col, filled) {
        const w = textWidth(ctx, label, 10) + 14;
        const h = 18;
        ctx.fillStyle = filled ? col : hexA(col, 0.16);
        ctx.fillRect(x, y, w, h, 9);
        if (!filled) {
            ctx.strokeStyle = hexA(col, 0.45);
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, 9);
        }
        text(ctx, label, x + w / 2, y + h / 2 + 0.5, 10, filled ? "#04161e" : col, "center");
        return { x, y, w, h };
    }

    /* Refined Telemetry ring gauge (zero shadowBlur -> high FPS) */
    function ring(ctx, cx, cy, rr, frac, val, label, col, sub) {
        const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
        const clamped = clamp(frac, 0, 1);
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.strokeStyle = "#162530";
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep);
        ctx.stroke();

        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep * Math.max(0.008, clamped));
        ctx.stroke();
        ctx.lineCap = "butt";

        ctx.lineWidth = 1;
        ctx.strokeStyle = "#1e3240";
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
        ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 2.6, 0, 6.2832);
        ctx.fill();

        text(ctx, val, cx, cy - 3, 16, C.hi, "center");
        if (sub) text(ctx, sub, cx, cy + 12, 9, C.dim, "center");
        text(ctx, label, cx, cy + rr + 16, 10, col, "center");
    }

    /* Cached soft-rounded obsidian card chrome */
    function chrome(p, accent) {
        const key = p.w + "x" + p.h + ":" + (accent || "") + ":" + (p.title || "");
        if (key === p.chromeKey) return;
        p.chromeKey = key;
        const ctx = p.chromeCtx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        card(ctx, 0, 0, w, h, 9, C.panel, C.line);
        if (p.title) {
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(1, 28, w - 2, 1);
            /* Crisp status dot + uppercase micro-header (like "• ACTIVE ROUTE") */
            ctx.fillStyle = accent || C.cyan;
            ctx.beginPath();
            ctx.arc(13, 15, 2.5, 0, 6.2832);
            ctx.fill();
            text(ctx, p.title.toUpperCase(), 22, 15, 10, accent || C.cyan);
        }
    }

    function frame(p, accent, now) {
        chrome(p, accent);
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        if (p.title && p.tag) {
            text(ctx, typeof p.tag == "function" ? p.tag() : p.tag, w - 12, 15, 10, C.dim, "right");
        }
    }

    /* Subtle deep obsidian background with soft top radial teal ambient glow (cached once!) */
    function background(p) {
        const key = p.w + "x" + p.h;
        if (key !== p.chromeKey) {
            p.chromeKey = key;
            const c = p.chromeCtx;
            c.fillStyle = C.bg;
            c.fillRect(0, 0, p.w, p.h);
            const g = c.createRadialGradient(p.w * 0.5, 0, 20, p.w * 0.5, 0, p.w * 0.55);
            g.addColorStop(0, "rgba(20, 152, 184, 0.08)");
            g.addColorStop(1, "rgba(7, 12, 16, 0)");
            c.fillStyle = g;
            c.fillRect(0, 0, p.w, Math.min(p.h, 360));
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

    /* Sleek pill-rounded button (with optional cyan gradient primary look) */
    function button(ctx, x, y, label, on, color) {
        const w = textWidth(ctx, label, 11) + 18, h = 22, col = color || C.cyan;
        if (on) {
            const g = ctx.createLinearGradient(x, y, x + w, y);
            g.addColorStop(0, col);
            g.addColorStop(1, col == C.cyan ? C.cyanDeep : col);
            ctx.fillStyle = g;
            ctx.fillRect(x, y, w, h, 11);
            text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, "#04161e", "center");
        } else {
            ctx.fillStyle = C.card;
            ctx.fillRect(x, y, w, h, 11);
            ctx.strokeStyle = C.line;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1, 11);
            text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, C.text, "center");
        }
        return { x, y, w, h };
    }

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
            ctx.fillRect(cx - 3.5, cy - r + 2, 2.5, sz - 4, 1);
            ctx.fillRect(cx + 1, cy - r + 2, 2.5, sz - 4, 1);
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
        C, STEPS, theme, clamp, hash, pad, text, textWidth, panel, setVisible, place, card, pill,
        loader, ring, frame, chrome, background, streams, spark, button, icon, hexA, inRect, dash, dashedArc
    };
})();
