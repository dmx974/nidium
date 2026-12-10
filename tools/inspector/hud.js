/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The look of the inspector : cyan and amber lines on deep black, bracket
    frames with a scan line, gauges, graphs. Each panel is a canvas redrawn by
    the loop of the inspector (HUD.panel()), the components of the kit placed
    in a panel are themed by HUD.theme.
*/
(function() {
    const C = {
        bg: "#020609", cyan: "#4fe3ff", hi: "#b9f6ff", line: "rgba(79,227,255,0.38)", dimLine: "rgba(79,227,255,0.12)",
        faint: "rgba(79,227,255,0.06)", amber: "#ffb13b", red: "#ff4d5e", green: "#46f08c", violet: "#b18cff",
        pink: "#ff6ad5", text: "rgba(185,236,248,0.92)", dim: "rgba(150,210,225,0.5)", font: "Consolas"
    };
    /* The steps of a frame, in the order nidium runs them */
    const STEPS = [
        { key: "js", label: "JS", color: "#ffb13b" },
        { key: "layout", label: "LAYOUT", color: "#b18cff" },
        { key: "layerize", label: "LAYERIZE", color: "#ff6ad5" },
        { key: "comp", label: "COMPOSE", color: "#46f08c" },
        { key: "draw", label: "DRAW", color: "#4fe3ff" },
        { key: "flush", label: "FLUSH", color: "#2f8fff" },
        { key: "events", label: "EVENTS", color: "#8affc1" },
        { key: "paint", label: "PAINT()", color: "#ffd86b" }
    ];
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const pad = (n, l) => String(Math.floor(Math.abs(n))).padStart(l, "0");

    /* The components of the kit in the colors of the HUD */
    const theme = {
        background: "#03090d", foreground: "#b9ecf8", card: "#04121a", cardForeground: "#b9ecf8",
        popover: "#061820", popoverForeground: "#b9ecf8", primary: "#4fe3ff", primaryForeground: "#00141c",
        secondary: "rgba(79,227,255,0.10)", track: "rgba(79,227,255,0.12)", secondaryForeground: "#b9ecf8",
        muted: "rgba(79,227,255,0.06)", mutedForeground: "rgba(150,210,225,0.55)", accent: "rgba(79,227,255,0.14)",
        accentForeground: "#e6fbff", destructive: "#ff4d5e", success: "#46f08c", warning: "#ffb13b", info: "#4fe3ff",
        border: "rgba(79,227,255,0.22)", input: "rgba(79,227,255,0.30)", ring: "#4fe3ff", shadow: "rgba(0,0,0,0.7)",
        radius: 2, fontSize: 13, fontFamily: "Consolas", fontFamilyStrong: "Consolas", fontFamilyMono: "Consolas"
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
        A panel : two canvases placed in the window. Its chrome (the fill, the
        border, the brackets, the title) is drawn once, when its size or its
        accent change, and composed as it is (a texture) ; the canvas above
        it is redrawn at each frame by draw(p, now) and only holds what moves.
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
        const p = { x: 0, y: 0, w: 10, h: 10, ctx, title, tag, canvas: c, chrome, chromeCtx: chrome.getContext("2d"),
                    chromeKey: "", phase: hash(title ? title.length * 7.3 : 1), draw, mouse: null };
        return p;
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
        /* The new size is applied by the next layout, which clears the canvas : draw again for a few frames */
        p.chromeKey = "";
        p.chromeFrames = 3;
    }

    /* Three arcs turning */
    function loader(ctx, x, y, r, a, color) {
        ctx.lineWidth = 1.5;
        for (let k = 0; k < 3; k++) {
            ctx.strokeStyle = k === 0 ? (color || C.hi) : k === 1 ? C.cyan : C.line;
            ctx.beginPath();
            const s = a * (k % 2 ? -3 : 3) + k * 2.09;
            ctx.arc(x, y, r + k * 0.01, s, s + 1.1);
            ctx.stroke();
        }
    }

    /* A ring gauge : the track, the value, the ticks */
    function ring(ctx, cx, cy, rr, frac, val, label, col, sub) {
        const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
        ctx.lineWidth = 5;
        ctx.strokeStyle = "rgba(79,227,255,0.10)";
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep);
        ctx.stroke();
        ctx.strokeStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, a0, a0 + sweep * clamp(frac, 0.003, 1));
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.shadowColor = "rgba(0,0,0,0)";
        ctx.lineWidth = 1;
        ctx.strokeStyle = C.line;
        ctx.beginPath();
        for (let k = 0; k <= 20; k++) {
            const a = a0 + sweep * k / 20, c = Math.cos(a), s = Math.sin(a), l = k % 5 ? 8 : 11;
            ctx.moveTo(cx + c * (rr + 5), cy + s * (rr + 5));
            ctx.lineTo(cx + c * (rr + l), cy + s * (rr + l));
        }
        ctx.stroke();
        const ha = a0 + sweep * clamp(frac, 0, 1);
        ctx.fillStyle = C.hi;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 2.5, 0, 6.2832);
        ctx.fill();
        text(ctx, val, cx, cy - 3, 17, col, "center");
        if (sub) text(ctx, sub, cx, cy + 13, 9, C.dim, "center");
        text(ctx, label, cx, cy + rr + 16, 10, C.dim, "center");
    }

    /* The chrome of a panel : a cut corner, the brackets, the title (drawn again only when it changes) */
    function chrome(p, accent) {
        const key = p.w + "x" + p.h + ":" + (accent || "");
        if (key === p.chromeKey && !p.chromeFrames) return;
        if (p.chromeFrames) p.chromeFrames--;
        p.chromeKey = key;
        const ctx = p.chromeCtx, w = p.w, h = p.h, k = 12;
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
        g.addColorStop(0, "rgba(6,24,32,0.86)");
        g.addColorStop(1, "rgba(2,8,12,0.8)");
        ctx.fillStyle = g;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = accent || C.line;
        ctx.stroke();
        ctx.strokeStyle = accent || C.hi;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(w - 20, 3.5); ctx.lineTo(w - 3.5, 3.5); ctx.lineTo(w - 3.5, 20);
        ctx.moveTo(3.5, h - 20); ctx.lineTo(3.5, h - 3.5); ctx.lineTo(20, h - 3.5);
        ctx.moveTo(3.5, 20); ctx.lineTo(3.5, 14);
        ctx.moveTo(w - 3.5, h - 20); ctx.lineTo(w - 3.5, h - 14);
        ctx.stroke();
        if (p.title) {
            ctx.fillStyle = accent || C.cyan;
            ctx.fillRect(12, 11, 3, 9);
            text(ctx, p.title, 20, 16, 12, accent || C.cyan);
            ctx.fillStyle = C.dimLine;
            ctx.fillRect(10, 28, w - 20, 1);
        }
    }

    /* The frame of a panel : its chrome (cached), then what moves : the scan line, the loader, the tag */
    function frame(p, accent, now) {
        chrome(p, accent);
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        const sy = ((now * 0.00018 + p.phase) % 1) * (h + 40) - 20;
        if (sy > 40 && sy < h - 2) {
            const sg = ctx.createLinearGradient(0, sy - 36, 0, sy);
            sg.addColorStop(0, "rgba(79,227,255,0)");
            sg.addColorStop(1, "rgba(79,227,255,0.07)");
            ctx.fillStyle = sg;
            ctx.fillRect(2, sy - 36, w - 4, 36);
            ctx.fillStyle = "rgba(185,246,255,0.14)";
            ctx.fillRect(2, sy, w - 4, 1);
        }
        if (p.title) {
            loader(ctx, w - 17, 16, 5, now / 1000 + p.phase * 7);
            if (p.tag) text(ctx, typeof p.tag == "function" ? p.tag() : p.tag, w - 30, 16, 10, C.dim, "right");
        }
    }

    /* The background : the grid and the vignette (cached), the streams of data falling (3 segments each) */
    function background(p, streams, now) {
        const key = p.w + "x" + p.h;
        if (key !== p.chromeKey || p.chromeFrames) {
            if (p.chromeFrames) p.chromeFrames--;
            p.chromeKey = key;
            const c = p.chromeCtx;
            c.fillStyle = C.bg;
            c.fillRect(0, 0, p.w, p.h);
            c.fillStyle = "rgba(79,227,255,0.045)";
            for (let x = 0; x < p.w; x += 40) c.fillRect(x, 0, 1, p.h);
            for (let y = 0; y < p.h; y += 40) c.fillRect(0, y, p.w, 1);
            const vg = c.createRadialGradient(p.w / 2, p.h / 2, p.h * 0.3, p.w / 2, p.h / 2, p.w * 0.75);
            vg.addColorStop(0, "rgba(0,0,0,0)");
            vg.addColorStop(1, "rgba(0,0,0,0.6)");
            c.fillStyle = vg;
            c.fillRect(0, 0, p.w, p.h);
        }
        const ctx = p.ctx, t = now / 1000;
        ctx.clearRect(0, 0, p.w, p.h);
        for (const st of streams) {
            const head = (st[1] + t * st[2]) % (p.h + 200) - 100, len = st[3] * 7;
            ctx.fillStyle = "rgba(79,227,255,0.40)";
            ctx.fillRect(st[0], head - 4, 2, 8);
            ctx.fillStyle = "rgba(79,227,255,0.18)";
            ctx.fillRect(st[0], head - len * 0.45, 2, len * 0.45 - 4);
            ctx.fillStyle = "rgba(79,227,255,0.07)";
            ctx.fillRect(st[0], head - len, 2, len * 0.55);
        }
    }

    function streams(W, H, n) {
        const a = [];
        for (let i = 0; i < n; i++) a.push([Math.round(hash(i) * W / 8) * 8, hash(i + 40) * H, 30 + hash(i + 80) * 140, 5 + Math.floor(hash(i + 3) * 10)]);
        return a;
    }

    /* A line graph of values : { values, max, color, fill } in a box */
    function spark(ctx, x, y, w, h, values, max, color, fill) {
        if (!values.length) return;
        /* No more points than half the pixels : the highest of each group */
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
            const g = ctx.createLinearGradient(0, y, 0, y + h);
            g.addColorStop(0, fill);
            g.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = g;
            ctx.fill();
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const vx = x + i * step, vy = y + h - clamp(values[i] / max, 0, 1) * h;
                if (i) ctx.lineTo(vx, vy);
                else ctx.moveTo(vx, vy);
            }
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
    }

    /* A button drawn in a panel : returns its rectangle (for the hit test) */
    function button(ctx, x, y, label, on, color) {
        const w = textWidth(ctx, label, 11) + 18, h = 20, col = color || C.cyan;
        ctx.fillStyle = on ? hexA(col, 0.18) : "rgba(79,227,255,0.04)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = on ? col : C.line;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        if (on) {
            ctx.fillStyle = col;
            ctx.fillRect(x, y, 2, h);
        }
        text(ctx, label, x + w / 2, y + h / 2 + 0.5, 11, on ? col : C.text, "center");
        return { x, y, w, h };
    }

    function hexA(hex, a) {
        if (hex[0] != "#") return hex;
        const n = parseInt(hex.slice(1), 16);
        return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
    }

    /* Dashed lines when the context has them (nidium's 2D context doesn't) */
    const dash = (ctx, a) => ctx.setLineDash && ctx.setLineDash(a);

    /* A dashed arc, each dash a few straight segments (an arc() after moveTo() is joined to the previous one) */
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

    window.HUD = { C, STEPS, theme, clamp, hash, pad, text, textWidth, panel, place, loader, ring, frame, background,
                   streams, spark, button, hexA, inRect, dash, dashedArc };
})();
