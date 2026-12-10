/*
    The pieces of the piano that the kit (demos/audio/lib/plugin-ui.js) doesn't have, drawn with the 2D context:

        <pn-case>      the lacquered case: the background of the whole window, its children take the theme "grand"
        <pn-group>     a group of controls with its engraved title
        <pn-harp>      the inside of the piano seen from above: plate, soundboard, bridge, strings, pins
        <pn-strings>   over it, what moves: the strings that sound, the hammers, the dampers, the lid, the microphones
        <pn-keybed>    the key blocks of wood and the felt around the keyboard
        <pn-pedals>    the three pedals (the right one has a travel: drag it)
        <pn-select>    a small screen with a list to step through
        <pn-curve>     the velocity curve, and where the last note fell on it
*/
(function() {
    "use strict";
    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");
    const PUI = globalThis.PluginUI, draw = PUI.draw;
    const TAU = Math.PI * 2;
    const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
    const define = (name, cls) => { Elements["pn-" + name] = cls; ElementStyle.Inherit(cls); return cls; };

    /* Black lacquer, ivory knobs, brass for what shows a value, an amber screen */
    PUI.defineTheme("grand", "black", {
        panel: "#0d0d0f", panelHi: "#17171a", panelLo: "#060607", edge: "#2a2620",
        ink: "#f3ecda", label: "#b5a98c", dim: "#6a6252",
        knob: "cream", knobHi: "#fdfaf0", knobMid: "#e8e0cc", knobLo: "#a2987f", knobRim: "#15130f",
        pointer: "#1b1814",
        track: "rgba(255, 240, 200, 0.10)", value: "#e2b659", mod: "#ff8f4a",
        led: "#ffb547", ledOff: "#3a2b12",
        screen: "#0b0805", screenInk: "#f6c56d", screenDim: "rgba(246, 197, 109, 0.08)",
        groove: "#030303", cap: ["#f2ead6", "#b9ad90"], capLine: "#1b1814",
        meter: ["#e2b659", "#f3d489", "#ff6a4a"],
        shadow: "rgba(0, 0, 0, 0.8)"
    });
    const BRASS = ["#f6e3a4", "#d9b25c", "#9c7732", "#5e4519"];

    const brass = (ctx, x0, y0, x1, y1) => {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, BRASS[0]); g.addColorStop(0.35, BRASS[1]); g.addColorStop(0.75, BRASS[2]); g.addColorStop(1, BRASS[3]);
        return g;
    };
    const text = (ctx, s, x, y, size, color, family, align) => {
        ctx.fontSize = size; ctx.fontFamily = family || "Segoe UI Semibold"; ctx.fontStyle = "normal";
        ctx.textAlign = align || "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = color; ctx.fillText(s, x, y);
    };
    // Small capitals with air between them, as engraved
    const engraved = (ctx, s, x, y, size, color, gap, align) => {
        ctx.fontSize = size; ctx.fontFamily = "Segoe UI Semibold"; ctx.fontStyle = "normal"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
        const widths = [];
        let total = 0;
        for (const c of s) { const w = ctx.measureText(c).width + gap; widths.push(w); total += w; }
        total -= gap;
        let px = align === "left" ? x : align === "right" ? x - total : x - total / 2;
        ctx.fillStyle = color;
        let i = 0;
        for (const c of s) { ctx.fillText(c, px, y); px += widths[i++]; }
        return total;
    };

    /* {{{ <pn-case> */
    class Case extends PUI.Control {
        get interactive() { return false; }
        get pkTheme() { return "grand"; }
        constructor(a) { super(a); this.style.flexShrink = 1; }
        paint(ctx, w, h) {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "#131316"); g.addColorStop(0.5, "#0a0a0c"); g.addColorStop(1, "#050506");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            // What a polished black surface shows of the room: two soft bands of light across it
            ctx.save();
            ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
            for (const [at, wide, a] of [[0.18, 0.2, 0.05], [0.62, 0.34, 0.035]]) {
                const x = w * at, s = ctx.createLinearGradient(x, 0, x + w * wide, 0);
                s.addColorStop(0, "rgba(255,255,255,0)"); s.addColorStop(0.5, "rgba(255,250,240," + a + ")"); s.addColorStop(1, "rgba(255,255,255,0)");
                ctx.fillStyle = s;
                ctx.beginPath();
                ctx.moveTo(x, 0); ctx.lineTo(x + w * wide, 0); ctx.lineTo(x + w * wide - h * 0.35, h); ctx.lineTo(x - h * 0.35, h);
                ctx.closePath(); ctx.fill();
            }
            ctx.restore();
            // A brass line all around, as the inlay of a case
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(226,182,89,0.35)";
            ctx.strokeRect(5.5, 5.5, w - 11, h - 11, 5);
            ctx.strokeStyle = "rgba(0,0,0,0.8)";
            ctx.strokeRect(6.5, 6.5, w - 13, h - 13, 4);
            // Its name, in gold leaf
            ctx.fontStyle = "italic"; ctx.fontSize = 30; ctx.fontFamily = "Georgia"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
            ctx.fillStyle = "rgba(0,0,0,0.9)"; ctx.fillText("nidium", 27, 35.5);
            const gold = ctx.createLinearGradient(0, 18, 0, 50);
            gold.addColorStop(0, "#fbe9b3"); gold.addColorStop(0.5, "#deb65c"); gold.addColorStop(1, "#a37c33");
            ctx.fillStyle = gold; ctx.fillText("nidium", 26, 34);
            const tw = ctx.measureText("nidium").width;
            ctx.fontStyle = "normal";
            engraved(ctx, "GRAND", 26 + tw + 12, 30, 12, "#deb65c", 4.5, "left");
            engraved(ctx, "PHYSICAL MODEL", 26 + tw + 12, 44, 7.5, "rgba(222,182,92,0.6)", 2.2, "left");
        }
    }
    define("case", Case);
    /* }}} */

    /* {{{ <pn-group> */
    class Group extends PUI.Control {
        static get props() { return { title: { type: String, default: "", layout: true } }; }
        get interactive() { return false; }
        constructor(a) { super(a); this.style.flexShrink = 1; }
        measure() {
            this.style.paddingTop = 24; this.style.paddingBottom = 8; this.style.paddingLeft = 12; this.style.paddingRight = 12;
        }
        paint(ctx, w, h) {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "rgba(255,255,255,0.045)"); g.addColorStop(1, "rgba(255,255,255,0.012)");
            ctx.fillStyle = g;
            ctx.fillRect(0.5, 0.5, w - 1, h - 1, 6);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(0,0,0,0.7)";
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 6);
            ctx.strokeStyle = "rgba(255,255,255,0.05)";
            ctx.strokeRect(1.5, 1.5, w - 3, h - 3, 5);
            if (this.title) {
                const tw = engraved(ctx, this.title.toUpperCase(), w / 2, 12.5, 9.5, "#d9b25c", 2.2);
                ctx.fillStyle = "rgba(226,182,89,0.3)";
                ctx.fillRect(10, 12, Math.max(0, w / 2 - tw / 2 - 18), 1);
                ctx.fillRect(w / 2 + tw / 2 + 8, 12, Math.max(0, w / 2 - tw / 2 - 18), 1);
            }
        }
    }
    define("group", Group);
    /* }}} */

    /* {{{ The inside of the piano */

    /* Where things are in a view of w x h whose 88 keys take |keysWidth| pixels from |keysLeft|. The keyboard
       is at the bottom: the strings leave the pins there, pass the agraffes, and end on the bridge */
    const STRINGS_OF = (k) => k < 10 ? 1 : k < 30 ? 2 : 3;
    const NO_DAMPER = 68;
    function harpGeometry(w, h, keysLeft, keysWidth) {
        const pitch = keysWidth / 88, block = clamp(Math.round(h * 0.15), 30, 54);
        const yA = h - block, top = 14, span = Math.max(40, yA - top - 42);
        const len = (k) => span * (0.085 + 0.915 * Math.pow(1 - k / 87, 1.55));
        const x = (k) => keysLeft + (k + 0.5) * pitch;
        // The bass strings have a bridge of their own, a little further
        const yB = (k) => yA - len(k) - (k < 28 ? 0 : 0);
        return { w, h, pitch, yA, top, span, len, x, yB, left: keysLeft, right: keysLeft + keysWidth, block };
    }
    // The inner rim of the case: straight along the bass, bent along the treble
    function rimPath(ctx, g, grow) {
        const m = 34 + grow, x0 = g.left - 12 - grow, x1 = g.right + 12 + grow;
        ctx.beginPath();
        ctx.moveTo(x0, g.h + 2);
        ctx.lineTo(x0, g.yB(0) - m + 10);
        ctx.quadraticCurveTo(x0, g.yB(0) - m, x0 + 12, g.yB(0) - m);
        for (let k = 0; k <= 87; k += 3) ctx.lineTo(g.x(k) + (k / 87) * 10, g.yB(k) - m);
        ctx.lineTo(x1 - 10, g.yB(87) - m);
        ctx.quadraticCurveTo(x1, g.yB(87) - m, x1, g.yB(87) - m + 10);
        ctx.lineTo(x1, g.h + 2);
        ctx.closePath();
    }

    class Harp extends PUI.Control {
        static get props() {
            return {
                keysLeft:  { type: Number, default: 0 },
                keysWidth: { type: Number, default: 880 }
            };
        }
        get interactive() { return false; }
        constructor(a) { super(a); this.style.flexShrink = 1; }
        paint(ctx, w, h) {
            const g = harpGeometry(w, h, this.keysLeft, this.keysWidth);
            // The case around the strings
            ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 14;
            ctx.fillStyle = "#020203";
            rimPath(ctx, g, 9); ctx.fill();
            ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0;
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = "rgba(255,255,255,0.16)";
            rimPath(ctx, g, 9); ctx.stroke();

            ctx.save();
            rimPath(ctx, g, 0); ctx.clip();
            // The soundboard: spruce, its grain across the strings
            const wood = ctx.createLinearGradient(0, g.top, 0, g.h);
            wood.addColorStop(0, "#b98a4c"); wood.addColorStop(0.55, "#c99b5c"); wood.addColorStop(1, "#8a6230");
            ctx.fillStyle = wood;
            ctx.fillRect(0, 0, w, h);
            let rnd = 7;
            const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };
            for (let i = -h; i < w + h; i += 3.2) {
                const off = rand() * 2, a = 0.05 + rand() * 0.13;
                ctx.beginPath();
                ctx.moveTo(i + off, h); ctx.lineTo(i + off + h * 0.42, 0);
                ctx.lineWidth = 0.5 + rand() * 0.9;
                ctx.strokeStyle = rand() > 0.35 ? "rgba(70,40,12," + a.toFixed(3) + ")" : "rgba(255,225,170," + (a * 0.7).toFixed(3) + ")";
                ctx.stroke();
            }
            // (the light falls from the open side)
            const shade = ctx.createLinearGradient(0, g.top, 0, g.h);
            shade.addColorStop(0, "rgba(0,0,0,0.42)"); shade.addColorStop(0.3, "rgba(0,0,0,0.05)"); shade.addColorStop(1, "rgba(0,0,0,0.3)");
            ctx.fillStyle = shade;
            ctx.fillRect(0, 0, w, h);

            // The iron plate: along the rim where the strings are hitched, its bars, and the pin block
            const plate = ctx.createLinearGradient(0, g.top, 0, g.h);
            plate.addColorStop(0, "#caa257"); plate.addColorStop(0.5, "#a98541"); plate.addColorStop(1, "#8c6a2e");
            ctx.fillStyle = plate;
            ctx.beginPath();
            ctx.moveTo(g.left - 20, 0);
            ctx.lineTo(g.right + 30, 0);
            ctx.lineTo(g.right + 30, g.yB(87) - 5);
            for (let k = 87; k >= 0; k -= 3) ctx.lineTo(g.x(k), g.yB(k) - 9 - 4 * Math.sin(k * 0.21));
            ctx.lineTo(g.left - 20, g.yB(0) - 9);
            ctx.closePath();
            ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
            ctx.fill();
            for (const k of [27.5, 45.5, 61.5, 74.5]) {
                const x = g.left + k * g.pitch, yt = g.yB(Math.round(k)) - 10;
                const bar = ctx.createLinearGradient(x - 4, 0, x + 4, 0);
                bar.addColorStop(0, "#8c6a2e"); bar.addColorStop(0.4, "#d8b468"); bar.addColorStop(1, "#7a5a26");
                ctx.fillStyle = bar;
                ctx.beginPath();
                ctx.moveTo(x - 3.5, g.yA + 4); ctx.lineTo(x + 3.5, g.yA + 4); ctx.lineTo(x + 5 + 3, yt); ctx.lineTo(x - 5 + 3, yt);
                ctx.closePath(); ctx.fill();
            }
            const block = ctx.createLinearGradient(0, g.yA + 3, 0, g.h);
            block.addColorStop(0, "#d2ac60"); block.addColorStop(0.12, "#b08a44"); block.addColorStop(0.8, "#8f6d30"); block.addColorStop(1, "#5e4519");
            ctx.fillStyle = block;
            ctx.fillRect(g.left - 20, g.yA + 3, g.right - g.left + 50, g.h);
            ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            // (cast in the iron, where the bass leaves the block free)
            {
                const ty = g.h - Math.max(9, (g.block - 20) * 0.32), tx = g.left + 8;
                if (g.block > 34) {
                    engraved(ctx, "NIDIUM  ·  GRAND  ·  MMXXVI", tx + 0.8, ty + 0.9, 8, "rgba(60,38,8,0.75)", 3, "left");
                    engraved(ctx, "NIDIUM  ·  GRAND  ·  MMXXVI", tx, ty, 8, "rgba(255,236,180,0.55)", 3, "left");
                }
                for (let i = 0; i < 12; i++) draw.screw(ctx, g.left + (i + 0.5) * (g.right - g.left) / 12, g.h - 5.5, 2.6, 0.3 + i * 0.9);
            }
            // (the felt the strings cross before their pins, and behind the bridge)
            ctx.fillStyle = "#7a1420";
            ctx.fillRect(g.left - 6, g.yA + 6, g.right - g.left + 12, 4, 1);
            ctx.fillStyle = "rgba(255,255,255,0.14)";
            ctx.fillRect(g.left - 6, g.yA + 6, g.right - g.left + 12, 1);
            ctx.beginPath();
            for (let k = 0; k <= 87; k++) { const x = g.x(k), y = g.yB(k) - 17 + (k < 28 ? -6 : 0); if (k) ctx.lineTo(x, y); else ctx.moveTo(x - g.pitch * 0.6, y); }
            ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(122,20,32,0.9)"; ctx.stroke();
            // (the bolts that hold the plate)
            for (let i = 0; i < 9; i++) {
                const k = 4 + i * 10, x = g.x(k) + g.pitch * 0.5, y = g.yB(k) - 27 + (k < 28 ? -6 : 0);
                draw.screw(ctx, x, y, 3.2, 0.5 + i * 1.1);
            }
            // The bridges: maple, with a pin for each string
            for (const [from, to] of [[0, 27], [28, 87]]) {
                for (const [width, color, dy] of [[9, "rgba(0,0,0,0.45)", 2], [7, "#6a4423", 0], [2, "#a06c3a", -1.5]]) {
                    ctx.beginPath();
                    for (let k = from; k <= to; k++) { const x = g.x(k), y = g.yB(k) + dy + (from === 0 ? -6 : 0); if (k === from) ctx.moveTo(x - g.pitch * 0.6, y); else ctx.lineTo(x, y); }
                    ctx.lineTo(g.x(to) + g.pitch * 0.6, g.yB(to) + dy + (from === 0 ? -6 : 0));
                    ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = color;
                    ctx.stroke();
                }
            }
            // The strings, wound with copper in the bass, and what is behind the bridge
            for (let k = 0; k < 88; k++) {
                const n = STRINGS_OF(k), x = g.x(k), yb = g.yB(k) + (k < 28 ? -6 : 0), sp = Math.min(3.2, g.pitch / (n + 0.6));
                for (let s = 0; s < n; s++) {
                    const sx = x + (s - (n - 1) / 2) * sp;
                    ctx.beginPath(); ctx.moveTo(sx, g.yA + 14); ctx.lineTo(sx, yb);
                    if (k < 30) { ctx.lineWidth = k < 10 ? 2.1 : 1.5; ctx.strokeStyle = "rgba(186,118,66,0.92)"; }
                    else { ctx.lineWidth = 0.9; ctx.strokeStyle = "rgba(232,236,242,0.8)"; }
                    ctx.stroke();
                    if (k < 30) { ctx.lineWidth = 0.5; ctx.strokeStyle = "rgba(255,214,170,0.55)"; ctx.beginPath(); ctx.moveTo(sx - 0.5, g.yA + 14); ctx.lineTo(sx - 0.5, yb); ctx.stroke(); }
                    ctx.beginPath(); ctx.moveTo(sx, yb); ctx.lineTo(sx, yb - 12);
                    ctx.lineWidth = 0.7; ctx.strokeStyle = "rgba(226,230,236,0.4)"; ctx.stroke();
                    ctx.fillStyle = "#2a2419";
                    ctx.fillRect(sx - 1, yb - 14, 2, 2.4);
                }
            }
            // The agraffes (a brass bar for the treble), then the tuning pins on the block
            ctx.fillStyle = brass(ctx, 0, g.yA - 2, 0, g.yA + 4);
            ctx.fillRect(g.left - 4, g.yA - 1.5, g.right - g.left + 8, 4, 1.5);
            ctx.fillStyle = "rgba(0,0,0,0.35)";
            ctx.fillRect(g.left - 4, g.yA + 2.5, g.right - g.left + 8, 1.5);
            for (let k = 0; k < 88; k++) {
                const n = STRINGS_OF(k), x = g.x(k), sp = Math.min(3.2, g.pitch / (n + 0.6));
                for (let s = 0; s < n; s++) {
                    const sx = x + (s - (n - 1) / 2) * sp, py = g.yA + 14 + ((k * 3 + s) % 3) * Math.min(9, (g.block - 22) / 2.2);
                    ctx.fillStyle = "rgba(0,0,0,0.4)";
                    ctx.beginPath(); ctx.arc(sx + 0.5, py + 0.9, 1.9, 0, TAU); ctx.fill();
                    ctx.fillStyle = "#d9dde3";
                    ctx.beginPath(); ctx.arc(sx, py, 1.5, 0, TAU); ctx.fill();
                }
            }
            ctx.restore();
            // Its name, on the case, where the treble leaves room
            {
                const x = g.right + 8, y = g.top + 26, room = g.yB(80) - 60 - g.top;
                if (room > 70) {
                    ctx.fontStyle = "italic"; ctx.fontSize = Math.min(46, room * 0.3); ctx.fontFamily = "Georgia"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
                    const gold = ctx.createLinearGradient(0, y - 22, 0, y + 22);
                    gold.addColorStop(0, "#fbe9b3"); gold.addColorStop(0.5, "#deb65c"); gold.addColorStop(1, "#8f6a28");
                    ctx.fillStyle = "rgba(0,0,0,0.9)"; ctx.fillText("Concert Grand", x + 1, y + 1.5);
                    ctx.fillStyle = gold; ctx.fillText("Concert Grand", x, y);
                    ctx.fontStyle = "normal";
                    engraved(ctx, "88 KEYS  ·  224 STRINGS  ·  COMPUTED, NOT SAMPLED", x, y + 34, 8.5, "rgba(222,182,92,0.7)", 2, "right");
                    ctx.fillStyle = "rgba(222,182,92,0.35)";
                    ctx.fillRect(x - 330, y + 45.5, 330, 1);
                }
            }
            // The hammers wait under the strings: their felts show between them
            for (let k = 0; k < 88; k++) {
                const x = g.x(k), hw = Math.max(3, g.pitch * 0.62);
                ctx.fillStyle = "rgba(244,238,220,0.5)";
                ctx.fillRect(x - hw / 2, g.yA - 11, hw, 7, 2);
            }
        }
    }
    define("harp", Harp);

    class Strings extends PUI.Control {
        static get props() {
            return {
                keysLeft:    { type: Number, default: 0 },
                keysWidth:   { type: Number, default: 880 },
                pedal:       { type: Number, default: 0 },
                lid:         { type: Number, default: 1 },
                mic:         { type: Number, default: 0.3 },
                audience:    { type: Boolean, default: false },
                status:      { type: String, default: "" }
            };
        }
        get interactive() { return false; }
        constructor(a) {
            super(a);
            this.style.flexShrink = 1;
            this.levels = new Float32Array(88);     // how much each key moves (the report of the audio thread)
            this.glow = new Float32Array(88);       // what is shown of it, 0 to 1
            this.held = new Uint8Array(88);         // the keys that are down (their dampers are up)
            this.struck = new Float64Array(88);     // when each hammer last went up (ms), and how hard
            this.force = new Float32Array(88);
            this.lit = 0;
            this._raf = 0;
        }
        /* The levels of the 88 keys, as the audio thread reports them */
        input(levels) {
            let lit = 0, changed = false;
            for (let k = 0; k < 88; k++) {
                const lv = levels[k], a = lv > 5e-4 ? clamp((20 * Math.log10(lv) + 66) / 58, 0, 1) : 0;
                if (a > 0) lit++;
                if (Math.abs(a - this.glow[k]) > 0.004) changed = true;
                this.glow[k] = a;
            }
            this.lit = lit;
            if (changed) this.requestPaint();
        }
        key(k, down, velocity) {
            if (k < 0 || k > 87) return;
            this.held[k] = down ? 1 : 0;
            if (down) { this.struck[k] = performance.now(); this.force[k] = velocity; this._animate(); }
            this.requestPaint();
        }
        allUp() { this.held.fill(0); this.requestPaint(); }
        // (a hammer takes 160 ms to show its blow: frames only while one does)
        _animate() {
            if (this._raf) return;
            this._raf = requestAnimationFrame(() => {
                this._raf = 0;
                const now = performance.now();
                let live = false;
                for (let k = 0; k < 88; k++) if (this.struck[k] && now - this.struck[k] < 170) { live = true; break; }
                this.requestPaint();
                if (live) this._animate();
            });
        }
        paint(ctx, w, h) {
            const g = harpGeometry(w, h, this.keysLeft, this.keysWidth), now = performance.now();
            // How far the dampers are from the strings: nothing until the pedal takes up its slack
            const lift = clamp((this.pedal - 0.22) / 0.5, 0, 1);
            for (let k = 0; k < 88; k++) {
                const a = this.glow[k], x = g.x(k), yb = g.yB(k) + (k < 28 ? -6 : 0);
                if (a > 0.01) {
                    // A string that moves is a blur between its two ends, widest in the middle
                    const wide = 1.6 + a * a * Math.min(10, g.pitch * 0.75), ym = (g.yA + yb) / 2;
                    ctx.beginPath();
                    ctx.moveTo(x, g.yA); ctx.quadraticCurveTo(x - wide, ym, x, yb); ctx.quadraticCurveTo(x + wide, ym, x, g.yA);
                    ctx.fillStyle = "rgba(255,232,160," + (0.14 + 0.38 * a).toFixed(3) + ")";
                    ctx.fill();
                    ctx.beginPath(); ctx.moveTo(x, g.yA); ctx.lineTo(x, yb);
                    ctx.lineWidth = 1 + 1.4 * a;
                    ctx.strokeStyle = "rgba(255,250,228," + (0.4 + 0.6 * a).toFixed(3) + ")";
                    ctx.stroke();
                }
                // The damper: a felt on the strings, lifted by its key or by the pedal
                if (k < NO_DAMPER) {
                    const up = Math.max(lift, this.held[k] ? 1 : 0), dw = Math.max(3.5, g.pitch * 0.74), dy = g.yA - 26;
                    if (up > 0.02) { ctx.fillStyle = "rgba(0,0,0," + (0.3 * up).toFixed(3) + ")"; ctx.fillRect(x - dw / 2 + 1.5 * up, dy + 2 * up, dw, 9, 1.5); }
                    ctx.fillStyle = up > 0.5 ? "#2b2623" : "#191614";
                    ctx.fillRect(x - dw / 2 - 1.2 * up, dy - 2.2 * up, dw, 9, 1.5);
                    ctx.fillStyle = up > 0.5 ? "rgba(226,182,89,0.85)" : "rgba(226,182,89,0.35)";
                    ctx.fillRect(x - dw / 2 - 1.2 * up + 1, dy - 2.2 * up + 3.6, dw - 2, 1.4);
                }
                // The hammer: up to the strings and back
                const t = this.struck[k] ? (now - this.struck[k]) / 160 : 2;
                if (t < 1) {
                    const f = this.force[k], up = Math.sin(Math.PI * Math.min(1, t * 1.6)) * (t < 0.625 ? 1 : 0), hw = Math.max(3.5, g.pitch * 0.7);
                    ctx.fillStyle = "rgba(255,250,235," + (0.35 + 0.65 * (1 - t)).toFixed(3) + ")";
                    ctx.fillRect(x - hw / 2, g.yA - 11 - 3 * up, hw, 8, 2);
                    ctx.fillStyle = "rgba(255,210,120," + ((1 - t) * (0.3 + 0.7 * f)).toFixed(3) + ")";
                    ctx.beginPath(); ctx.arc(x, g.yA - 9, 3 + 9 * f * (1 - t), 0, TAU); ctx.fill();
                }
            }
            // The lid, when it is not wide open: black lacquer over everything
            if (this.lid < 0.98) {
                ctx.save();
                rimPath(ctx, g, 9); ctx.clip();
                const cover = (1 - this.lid), edge = g.top - 30 + (g.h - g.top) * (1 - this.lid) * 0.92;
                const lg = ctx.createLinearGradient(0, g.top - 30, w, g.h);
                lg.addColorStop(0, "rgba(22,22,26," + (0.55 + 0.4 * cover).toFixed(3) + ")");
                lg.addColorStop(0.45, "rgba(44,44,50," + (0.5 + 0.42 * cover).toFixed(3) + ")");
                lg.addColorStop(0.55, "rgba(10,10,12," + (0.6 + 0.36 * cover).toFixed(3) + ")");
                lg.addColorStop(1, "rgba(4,4,5," + (0.6 + 0.38 * cover).toFixed(3) + ")");
                ctx.fillStyle = lg;
                ctx.fillRect(0, 0, w, edge);
                ctx.fillStyle = "rgba(226,182,89,0.5)";
                ctx.fillRect(0, edge - 1, w, 1);
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                ctx.fillRect(0, edge, w, 6);
                ctx.restore();
            }
            // The two microphones: over the hammers for the player, off the bent side for the audience
            {
                const far = this.mic, cx = g.left + (g.right - g.left) * (this.audience ? 0.66 + 0.1 * far : 0.5);
                const cy = this.audience ? g.yB(58) - 40 - 26 * far : g.yA - 60 - (g.span * 0.3) * far;
                const sep = (0.27 - 0.12 * far) * (g.right - g.left) * (this.audience ? 0.35 : 0.55);
                for (const side of [-1, 1]) {
                    const x = cx + side * sep, y = clamp(cy, g.top + 8, g.yA - 44);
                    ctx.fillStyle = "rgba(0,0,0,0.5)";
                    ctx.beginPath(); ctx.arc(x + 1.5, y + 2.5, 7.5, 0, TAU); ctx.fill();
                    const mg = ctx.createRadialGradient(x - 2, y - 2, 1, x, y, 7);
                    mg.addColorStop(0, "#f4f5f7"); mg.addColorStop(0.5, "#9da2aa"); mg.addColorStop(1, "#3a3d43");
                    ctx.fillStyle = mg;
                    ctx.beginPath(); ctx.arc(x, y, 6.5, 0, TAU); ctx.fill();
                    ctx.fillStyle = "#15161a";
                    ctx.beginPath(); ctx.arc(x, y, 3.8, 0, TAU); ctx.fill();
                    ctx.fillStyle = "rgba(226,182,89,0.9)";
                    ctx.beginPath(); ctx.arc(x, y, 1.2, 0, TAU); ctx.fill();
                    text(ctx, (side < 0) !== this.audience ? "L" : "R", x, y - 13, 8, "rgba(255,246,214,0.75)");
                }
            }
            if (this.status) engraved(ctx, this.status.toUpperCase(), g.right + 8, g.top + 86, 9, "rgba(255,236,190,0.9)", 1.6, "right");
        }
    }
    define("strings", Strings);
    /* }}} */

    /* {{{ <pn-keybed> */
    class Keybed extends PUI.Control {
        static get props() { return { cheek: { type: Number, default: 34, layout: true } }; }
        get interactive() { return false; }
        constructor(a) { super(a); this.style.flexShrink = 0; }
        measure() {
            this.style.paddingLeft = this.cheek; this.style.paddingRight = this.cheek; this.style.paddingTop = 7; this.style.paddingBottom = 9;
        }
        paint(ctx, w, h) {
            const c = this.cheek;
            // The key slip under the keys, the red felt behind them
            ctx.fillStyle = "#050506";
            ctx.fillRect(0, 0, w, h, 4);
            ctx.fillStyle = "#7a1420";
            ctx.fillRect(c - 2, 2, w - 2 * c + 4, 6);
            ctx.fillStyle = "rgba(255,255,255,0.12)";
            ctx.fillRect(c - 2, 2, w - 2 * c + 4, 1);
            // The key blocks
            draw.wood(ctx, 3, 3, c - 5, h - 6, 5);
            draw.wood(ctx, w - c + 2, 3, c - 5, h - 6, 11);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(0,0,0,0.7)";
            ctx.strokeRect(3.5, 3.5, c - 6, h - 7, 3);
            ctx.strokeRect(w - c + 2.5, 3.5, c - 6, h - 7, 3);
            const lip = ctx.createLinearGradient(0, h - 9, 0, h);
            lip.addColorStop(0, "#1d1d21"); lip.addColorStop(0.4, "#0a0a0c"); lip.addColorStop(1, "#000000");
            ctx.fillStyle = lip;
            ctx.fillRect(c - 2, h - 9, w - 2 * c + 4, 9);
            ctx.fillStyle = "rgba(255,255,255,0.14)";
            ctx.fillRect(c - 2, h - 9, w - 2 * c + 4, 1);
        }
    }
    define("keybed", Keybed);
    /* }}} */

    /* {{{ <pn-pedals> */
    const PEDALS = [["soft", "UNA CORDA"], ["sostenuto", "SOSTENUTO"], ["sustain", "SUSTAIN"]];
    class Pedals extends PUI.Control {
        static get props() {
            return {
                soft:      { type: Number, default: 0 },
                sostenuto: { type: Number, default: 0 },
                sustain:   { type: Number, default: 0 },
                size:      { type: Number, default: 78, layout: true }
            };
        }
        measure() { this.style.width = Math.round(this.size * 4.4); this.style.height = this.size; }
        cursorStyle() { return "pointer"; }
        _slot(i) {
            const w = Math.round(this.size * 4.4), pw = this.size * 0.62, gap = this.size * 0.56;
            const x0 = w / 2 - (3 * pw + 2 * gap) / 2;
            return { x: x0 + i * (pw + gap), w: pw };
        }
        _at(x) {
            for (let i = 0; i < 3; i++) { const s = this._slot(i); if (x >= s.x - 14 && x <= s.x + s.w + 14) return i; }
            return -1;
        }
        _set(name, value) {
            value = clamp(value, 0, 1);
            if (this[name] === value) return;
            this[name] = value;
            this.emit("pedal", { name, value });
        }
        /* The value from elsewhere (MIDI, the keyboard of the computer, the performance): no event */
        show(name, value) { this[name] = clamp(value, 0, 1); }
        onPointerDown(e) {
            this._which = this._at(e.layerX);
            this._moved = false;
            this._from = this._which === 2 ? this.sustain : 0;
        }
        onPointerMove(dx, dy) {
            if (this._which !== 2) return;
            if (Math.abs(dy) > 3) this._moved = true;
            if (this._moved) this._set("sustain", this._from + dy / (this.size * 0.42));
        }
        onPointerUp() {
            if (this._which < 0 || this._moved) return;
            const name = PEDALS[this._which][0];
            this._set(name, this[name] > 0.5 ? 0 : 1);
        }
        onPress() {}
        paint(ctx, w, h) {
            const s = this.size, t = this.th;
            // The lyre: a black box the pedals come out of
            const box = ctx.createLinearGradient(0, 0, 0, s * 0.3);
            box.addColorStop(0, "#1c1c20"); box.addColorStop(1, "#060607");
            ctx.fillStyle = box;
            ctx.fillRect(w / 2 - s * 1.75, 0, s * 3.5, s * 0.26, [0, 0, 6, 6]);
            ctx.fillStyle = "rgba(226,182,89,0.4)";
            ctx.fillRect(w / 2 - s * 1.75, s * 0.26 - 1, s * 3.5, 1);
            for (let i = 0; i < 3; i++) {
                const [name, label] = PEDALS[i], v = this[name], slot = this._slot(i);
                const top = s * 0.2, len = s * (0.54 - 0.07 * v), x = slot.x, pw = slot.w, cx = x + pw / 2;
                // (pressed, a pedal is seen shorter and catches less light)
                ctx.fillStyle = "rgba(0,0,0,0.55)";
                ctx.beginPath(); ctx.ellipse ? ctx.ellipse(cx + 2, top + len + 3 - 2 * v, pw * 0.56, s * 0.07, 0, 0, TAU) : ctx.arc(cx + 2, top + len + 2, pw * 0.5, 0, TAU);
                ctx.fill();
                const bg = ctx.createLinearGradient(x, 0, x + pw, 0);
                bg.addColorStop(0, BRASS[3]); bg.addColorStop(0.22, BRASS[1]); bg.addColorStop(0.45, v > 0.5 ? BRASS[1] : BRASS[0]); bg.addColorStop(0.8, BRASS[2]); bg.addColorStop(1, BRASS[3]);
                ctx.fillStyle = bg;
                ctx.beginPath();
                const sa = pw * 0.17, sb = pw * 0.4;
                ctx.moveTo(cx - sa, top);
                ctx.lineTo(cx + sa, top);
                ctx.bezierCurveTo(cx + sa, top + len * 0.45, cx + sb, top + len * 0.45, cx + sb, top + len * 0.78);
                ctx.bezierCurveTo(cx + sb, top + len * 1.08, cx - sb, top + len * 1.08, cx - sb, top + len * 0.78);
                ctx.bezierCurveTo(cx - sb, top + len * 0.45, cx - sa, top + len * 0.45, cx - sa, top);
                ctx.closePath();
                ctx.fill();
                ctx.lineWidth = 1; ctx.strokeStyle = "rgba(40,26,6,0.8)"; ctx.stroke();
                ctx.fillStyle = "rgba(255,255,255," + (0.28 - 0.18 * v).toFixed(3) + ")";
                ctx.fillRect(cx - pw * 0.08, top + 3, pw * 0.06, len * 0.8, 2);
                if (v > 0.02) { ctx.fillStyle = "rgba(0,0,0," + (0.22 * v).toFixed(3) + ")"; ctx.fill(); }
                // Its name, and for the right one how far down it is
                engraved(ctx, label, cx, s * 0.9, 8, v > 0.02 ? t.value : t.label, 1.5);
                if (i === 2) {
                    const bw = pw * 1.1, bx = cx - bw / 2, by = s * 0.8;
                    ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.fillRect(bx, by, bw, 2, 1);
                    ctx.fillStyle = t.value; ctx.fillRect(bx, by, bw * v, 2, 1);
                } else {
                    draw.led(ctx, cx, s * 0.8, 2.6, v > 0.5 ? 1 : 0, t.led, t);
                }
            }
        }
    }
    define("pedals", Pedals);
    /* }}} */

    /* {{{ <pn-select> */
    class Select extends PUI.Control {
        static get props() {
            return {
                options: { type: Array, default: [] },
                index:   { type: Number, default: 0 },
                w:       { type: Number, default: 150, layout: true },
                size:    { type: Number, default: 11, layout: true }
            };
        }
        constructor(a) {
            super(a);
            this.scrollableY = true;
            this.on("scroll", (e) => { this.scrollTop = 0; const d = e.relY || 0; if (d) this.step(d > 0 ? 1 : -1); });
        }
        measure() { this.style.width = this.w; this.style.height = Math.round(this.size * 2.1) + (this.label ? 15 : 0); }
        get value() { return this.options[this.index]; }
        step(d) {
            const n = this.options.length;
            if (!n) return;
            this.select(((this.index + d) % n + n) % n);
        }
        select(i) {
            if (i === this.index) return;
            this.index = i;
            this.emit("select", { index: i, value: this.options[i] });
        }
        onPointerUp() {}
        onPress(e) {
            const r = UI.windowRect(this), x = (e && e.x !== undefined ? e.x : r.left + r.width) - r.left;
            this.step(x < this.w * 0.5 ? -1 : 1);
        }
        paint(ctx, w, h) {
            const t = this.th, sh = Math.round(this.size * 2.1);
            draw.screen(ctx, 0, 0, w, sh, t, 4);
            const hover = this.tween("hover", this.hovered ? 1 : 0, 140);
            ctx.fillStyle = PUI.alpha(t.screenInk, 0.35 + 0.5 * hover);
            for (const [x, d] of [[9, -1], [w - 9, 1]]) {
                ctx.beginPath(); ctx.moveTo(x + d * 3.5, sh / 2); ctx.lineTo(x - d * 2.5, sh / 2 - 4.5); ctx.lineTo(x - d * 2.5, sh / 2 + 4.5); ctx.closePath(); ctx.fill();
            }
            text(ctx, String(this.options[this.index] === undefined ? "" : this.options[this.index]), w / 2, sh / 2 + 0.5, this.size, t.screenInk, t.mono);
            if (this.label) this.paintLabel(ctx, t, this.label.toUpperCase(), w / 2, sh + 9, t.label);
        }
    }
    define("select", Select);
    /* }}} */

    /* {{{ <pn-curve> */
    const CURVES = [(x) => x, (x) => Math.pow(x, 0.6), (x) => Math.pow(x, 1.7), () => 0.62];
    class Curve extends PUI.Control {
        static get props() {
            return {
                curve: { type: Number, default: 0 },
                last:  { type: Number, default: -1 },
                w:     { type: Number, default: 74, layout: true },
                h:     { type: Number, default: 50, layout: true }
            };
        }
        measure() { this.style.width = this.w; this.style.height = this.h + (this.label ? 15 : 0); }
        onPointerUp() {}
        onPress() {
            this.curve = (this.curve + 1) % CURVES.length;
            this.emit("select", { index: this.curve });
        }
        paint(ctx, w) {
            const t = this.th, h = this.h, f = CURVES[this.curve | 0] || CURVES[0], m = 6;
            draw.screen(ctx, 0, 0, w, h, t, 4);
            ctx.strokeStyle = t.screenDim; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(m, h - m); ctx.lineTo(w - m, m); ctx.stroke();
            ctx.beginPath();
            for (let i = 0; i <= 24; i++) { const x = i / 24, px = m + x * (w - 2 * m), py = h - m - f(x) * (h - 2 * m); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
            ctx.strokeStyle = t.screenInk; ctx.lineWidth = 1.6; ctx.stroke();
            if (this.last >= 0) {
                const x = clamp(this.last, 0, 1), px = m + x * (w - 2 * m), py = h - m - f(x) * (h - 2 * m);
                ctx.fillStyle = PUI.alpha(t.screenInk, 0.25);
                ctx.fillRect(px - 0.5, py, 1, h - m - py);
                ctx.fillStyle = "#fff6dc";
                ctx.beginPath(); ctx.arc(px, py, 2.6, 0, TAU); ctx.fill();
            }
            if (this.label) this.paintLabel(ctx, t, this.label.toUpperCase(), w / 2, h + 9, t.label);
        }
    }
    define("curve", Curve);
    /* }}} */

    globalThis.PianoUI = { harpGeometry, CURVES, STRINGS_OF };
})();
