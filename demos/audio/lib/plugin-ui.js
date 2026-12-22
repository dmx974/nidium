/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    PluginUI: the vector kit of the audio demos. Everything is drawn with the 2D context, no image.

    Load it from the <assets> of an application (it runs before the layout is created):

        <assets><script src="../lib/plugin-ui.js"></script></assets>

    The directory of the script must be readable by the application: <access>../lib</access> (the path from the NML
    to demos/audio/lib) in its <meta>, else the script is refused silently and "<pk-knob> is not implemented".
    UI.windowRect() ignores the transformation (scale) of a parent: a test that clicks in a scaled panel scales its
    coordinates itself.

    Elements (UI components: props from the NML attributes or from JS, bound to refs, repainted only when they change):

        <pk-knob label="Cutoff" min="20" max="20000" taper="log" unit="Hz" value="1200" size="52">
        <pk-fader label="Gain" min="-60" max="6" unit="dB" value="0" length="140">
        <pk-button label="Bypass" shape="square">          a toggle with its LED (checked), "toggle" { on }
        <pk-led lit="true">                                an LED, or a level (0 to 1)
        <pk-meter channels="2" segments="24">              meter.input(peakL, peakR) at each frame (linear)
        <pk-vu label="VU">                                 vu.input(rms) at each frame (linear), needle ballistics
        <pk-display value="04.05" digits="5">              7 segments, or mode="lcd"
        <pk-keyboard low="36" keys="49" computer-keys="true">   "noteon" { note, velocity }, "noteoff" { note }
        <pk-selector options="Clean|Warm|Hot" index="1">   arrows and a name, "input" { value: index, option }
        <pk-switch options="Hi|Mid|Lo" positions="3">      a lever switch, "input" { value: index, option }
        <pk-long-fader unit="dB" min="-100" max="6">       a console fader whose cap is moved by translateY
        <pk-meter-bridge count="64" length="120">          N stereo meters in one canvas: input(Float32Array)
        <pk-panel>, <pk-tube>, <pk-scope>, <pk-spectrum>, <pk-xy>, <pk-preset-bar>: see their comments below.
        PluginUI.Rope, draw.cable(), draw.jack(), draw.plug(): patch cables.

    Every element takes theme="cream|black|studio|glass|daw" (else the one of its nearest <pk-panel>, else
    PluginUI.theme) and accent="#rrggbb" (the color of its value). The controls emit "input" { value, norm }
    while they move and "commit" { value } at the end ("change" is taken by nidium for the layout).

    The drawing functions are exported too (PluginUI.draw.knob(ctx, cx, cy, r, norm, options, theme)...), to
    draw the same pieces on a canvas of your own (a node graph, a texture of a 3D scene).
*/
(function() {
    "use strict";
    if (globalThis.PluginUI) {
        return;
    }

    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");

    const PI = Math.PI, TAU = PI * 2;
    /* A knob turns over 270 degrees, from the bottom left (7:30) to the bottom right (4:30) */
    const A0 = 0.75 * PI, SWEEP = 1.5 * PI;

    const PUI = globalThis.PluginUI = {};

    const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
    const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
    const now = () => performance.now();

    /* {{{ Themes */

    const BASE = {
        font: "Segoe UI",
        fontStrong: "Segoe UI Semibold",
        mono: "Consolas",
        meter: ["#3ddc7a", "#f2c84b", "#ff4b3a"],
        keyWhite: ["#fbfaf7", "#e9e6df"],
        keyBlack: ["#3a3a3d", "#0b0b0c"]
    };

    PUI.themes = {
        /* A cream panel, cream knobs with a scale, blue value arcs, orange modulation */
        cream: Object.assign({}, BASE, {
            name: "cream",
            panel: "#e7e0d0", panelHi: "#f3eee2", panelLo: "#cbc3b0", edge: "#a99f8a",
            ink: "#3e3a33", label: "#8c8474", dim: "#b4ab99",
            knob: "cream", knobHi: "#f7f3ea", knobMid: "#dcd4c1", knobLo: "#9b927e", knobRim: "#5d574c",
            pointer: "#2b2824",
            track: "rgba(70, 58, 40, 0.16)", value: "#5c9ce0", mod: "#ec8f2c",
            led: "#6fb4ff", ledOff: "#9aa0a8",
            screen: "#16181c", screenInk: "#e3e7ef", screenDim: "rgba(227, 231, 239, 0.08)",
            groove: "#b8af9b", cap: ["#f4efe4", "#cfc6b3"], capLine: "#3e3a33",
            vuFace: ["#f6e7bd", "#e9d49a"], vuInk: "#2c2618", vuRed: "#c8321f",
            shadow: "rgba(70, 52, 22, 0.38)"
        }),
        /* A black rack, black knurled knobs in a ring of dots, blue LEDs and displays */
        black: Object.assign({}, BASE, {
            name: "black",
            panel: "#17181b", panelHi: "#24262b", panelLo: "#0c0d0f", edge: "#2d3036",
            ink: "#eceef2", label: "#c5c9d1", dim: "#5d626c",
            knob: "dot", knobHi: "#5a5e66", knobMid: "#1f2125", knobLo: "#08080a", knobRim: "#000000",
            pointer: "#f4f6f9",
            track: "rgba(255, 255, 255, 0.09)", value: "#3f8cff", mod: "#ff9d3f",
            led: "#3f8cff", ledOff: "#1b2232",
            screen: "#04060b", screenInk: "#47a0ff", screenDim: "rgba(71, 160, 255, 0.07)",
            groove: "#050506", cap: ["#3a3d43", "#16171a"], capLine: "#eceef2",
            meter: ["#2f7dff", "#2f7dff", "#9cc7ff"],
            vuFace: ["#0f2a52", "#071a36"], vuInk: "#bcd8ff", vuRed: "#ff5a4a", vuNeedle: "#f2f6ff",
            shadow: "rgba(0, 0, 0, 0.7)"
        }),
        /* A black synth panel, skirted knobs with a white scale, red LED buttons and display */
        studio: Object.assign({}, BASE, {
            name: "studio",
            panel: "#1b1b1d", panelHi: "#262628", panelLo: "#101011", edge: "#3a3a3d",
            ink: "#f1f1f1", label: "#e6e6e6", dim: "#77777c",
            knob: "skirt", knobHi: "#56565b", knobMid: "#1c1c1e", knobLo: "#060607", knobRim: "#000000",
            pointer: "#f5f5f5",
            track: "rgba(255, 255, 255, 0.10)", value: "#f2f2f2", mod: "#ff8a3a",
            led: "#ff3a26", ledOff: "#4a1c18",
            screen: "#120505", screenInk: "#ff4030", screenDim: "rgba(255, 64, 48, 0.08)",
            groove: "#060606", cap: ["#4a4a4e", "#1a1a1c"], capLine: "#f1f1f1",
            vuFace: ["#f3ead2", "#dfd2ad"], vuInk: "#26221a", vuRed: "#c42c1c",
            shadow: "rgba(0, 0, 0, 0.75)"
        }),
        /* A dark glassy panel, cyan arcs with their value inside, violet modulation */
        glass: Object.assign({}, BASE, {
            name: "glass",
            panel: "#1b2131", panelHi: "#283049", panelLo: "#0f131e", edge: "#36405c",
            ink: "#e9eefc", label: "#b9c3dd", dim: "#5a6684",
            knob: "glass", knobHi: "#4a5475", knobMid: "#232a3e", knobLo: "#0d111b", knobRim: "#06080d",
            pointer: "#ffffff",
            track: "rgba(150, 170, 220, 0.14)", value: "#5ee8e1", mod: "#c38bff",
            led: "#5ee8e1", ledOff: "#273149",
            screen: "#0b0f19", screenInk: "#7ff3ec", screenDim: "rgba(127, 243, 236, 0.07)",
            groove: "#0a0d15", cap: ["#3e4866", "#1d2335"], capLine: "#5ee8e1",
            meter: ["#4fe3c9", "#b8e65a", "#ff6a7a"],
            vuFace: ["#1b2640", "#101828"], vuInk: "#cfe0ff", vuRed: "#ff6a7a", vuNeedle: "#f2f6ff",
            shadow: "rgba(0, 0, 0, 0.6)"
        })
    };

    /* A dark console: the colors of demos/audio/daw */
    PUI.themes.daw = Object.assign({}, PUI.themes.black, {
        name: "daw",
        panel: "#1a1e26", panelHi: "#232934", panelLo: "#0e1014", edge: "#0a0b0e",
        ink: "#dfe3ea", label: "#8a93a3", dim: "#566070",
        knobHi: "#4a5262", knobMid: "#1f242d", knobLo: "#0a0c10",
        track: "rgba(223, 227, 234, 0.10)", value: "#4cc2ff", mod: "#ffc53d",
        led: "#4cc2ff", ledOff: "#1c2633",
        screen: "#0b0d11", screenInk: "#4cc2ff", screenDim: "rgba(76, 194, 255, 0.07)",
        groove: "#07080a", cap: ["#4a5160", "#1c2029"], capLine: "#dfe3ea",
        meter: ["#3dd68c", "#ffc53d", "#ff4d4f"]
    });

    /* The theme of the elements that have none and are in no <pk-panel> */
    PUI.theme = "black";

    /* A theme of your own: PluginUI.defineTheme("amber", "black", { value: "#ffb02e", led: "#ffb02e" }) */
    PUI.defineTheme = function(name, base, overrides) {
        PUI.themes[name] = Object.assign({}, PUI.themes[base] || PUI.themes.black, overrides, { name });
        return PUI.themes[name];
    };

    PUI.getTheme = function(t) {
        if (t && typeof t == "object") {
            return t;
        }
        return PUI.themes[t] || PUI.themes[PUI.theme] || PUI.themes.black;
    };

    /* The theme of |el|: its own, else the one of the nearest element that has a pkTheme (a <pk-panel>) */
    PUI.themeOf = function(el) {
        if (el.theme) {
            return PUI.getTheme(el.theme);
        }
        for (let p = el.getParent && el.getParent(); p; p = p.getParent && p.getParent()) {
            if (p.pkTheme) {
                return PUI.getTheme(p.pkTheme);
            }
        }
        return PUI.getTheme(PUI.theme);
    };

    /* "#rrggbb" or rgba() with another alpha */
    function alpha(color, a) {
        return UI.alpha(color, a);
    }
    PUI.alpha = alpha;

    function mix(a, b, t) {
        return UI.mix(a, b, t);
    }
    PUI.mix = mix;

    function font(ctx, t, size, strong = false, family = null) {
        ctx.fontSize = size;
        ctx.fontFamily = family || (strong ? t.fontStrong : t.font);
        ctx.fontStyle = "normal";
    }
    PUI.font = font;

    function noShadow(ctx) {
        ctx.shadowColor = "rgba(0,0,0,0)";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
    }

    function disc(ctx, x, y, r) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, r), 0, TAU);
    }

    /* }}} */
    /* {{{ Values: taper and formatting */

    /*
        The position of a value (0 to 1) from |min| to |max|: "lin", "log" (frequencies, times: min > 0) or "pow"
        (|curve| = exponent, 2 or 3 for gains)
    */
    PUI.toNorm = function(v, min, max, taper = "lin", curve = 2) {
        if (max == min) {
            return 0;
        }
        if (taper == "log" && min > 0) {
            return clamp01(Math.log(Math.max(v, min) / min) / Math.log(max / min));
        }
        const n = clamp01((v - min) / (max - min));
        return taper == "pow" ? Math.pow(n, 1 / curve) : n;
    };

    PUI.fromNorm = function(n, min, max, taper = "lin", curve = 2) {
        n = clamp01(n);
        if (taper == "log" && min > 0) {
            return min * Math.pow(max / min, n);
        }
        if (taper == "pow") {
            n = Math.pow(n, curve);
        }
        return min + (max - min) * n;
    };

    /* A value as a plugin shows it: 1.20 kHz, -6.0 dB, 250 ms, 42 % */
    PUI.formatValue = function(v, unit = "", decimals = -1) {
        if (!isFinite(v)) {
            return v > 0 ? "+inf" : v < 0 ? "-inf" : "-";
        }
        let u = unit;
        let x = v;
        if (unit == "Hz" && Math.abs(v) >= 1000) {
            x = v / 1000;
            u = "kHz";
        } else if (unit == "ms" && Math.abs(v) >= 1000) {
            x = v / 1000;
            u = "s";
        } else if (unit == "%") {
            x = v;
        }
        let d = decimals;
        if (d < 0) {
            const a = Math.abs(x);
            d = a >= 100 ? 0 : a >= 10 ? 1 : 2;
            if (u == "dB") {
                d = a >= 100 ? 0 : 1;
            }
            if (u == "%" || u == "st" || u == "") {
                d = a >= 10 ? 0 : a >= 1 ? 1 : 2;
            }
        }
        let s = x.toFixed(d);
        if (u == "dB" && x > 0) {
            s = "+" + s;
        }
        if (s == "-0" || /^-0\.0*$/.test(s)) {
            s = s.slice(1);
        }
        return u ? s + " " + u : s;
    };

    /* }}} */
    /* {{{ Drawing: knobs */

    const draw = PUI.draw = {};

    /* The angle (canvas radians) of a position of a knob */
    draw.knobAngle = (n) => A0 + clamp01(n) * SWEEP;

    function arc(ctx, x, y, r, a, b, width, color, glow = 0) {
        if (Math.abs(b - a) < 1e-4) {
            return;
        }
        ctx.beginPath();
        ctx.arc(x, y, r, Math.min(a, b), Math.max(a, b));
        ctx.lineWidth = width;
        ctx.lineCap = "round";
        ctx.strokeStyle = color;
        if (glow) {
            ctx.shadowColor = color;
            ctx.shadowBlur = glow;
        }
        ctx.stroke();
        if (glow) {
            noShadow(ctx);
        }
    }

    function line(ctx, x0, y0, x1, y1, width, color, cap = "round") {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = width;
        ctx.lineCap = cap;
        ctx.strokeStyle = color;
        ctx.stroke();
    }

    /* The value arc and the modulation arc shared by the styles */
    function valueArcs(ctx, cx, cy, rv, rm, n, o, t, width, glow) {
        const accent = o.accent || t.value;
        const a = draw.knobAngle(n);
        const from = o.bipolar ? draw.knobAngle(0.5) : A0;
        arc(ctx, cx, cy, rv, from, a, width, accent, glow);
        if (o.mod) {
            const m = clamp01(n + o.mod);
            arc(ctx, cx, cy, rm, a, draw.knobAngle(m), Math.max(1.5, width * 0.6), alpha(o.modColor || t.mod, 0.9));
        }
        if (o.live !== undefined && isFinite(o.live)) {
            const al = draw.knobAngle(o.live);
            ctx.fillStyle = o.modColor || t.mod;
            disc(ctx, cx + Math.cos(al) * rm, cy + Math.sin(al) * rm, Math.max(1.8, width * 0.7));
            ctx.fill();
        }
    }

    /*
        A knob centered on |cx|, |cy|, of radius |r|, at the position |n| (0 to 1). Options:
            style      "cream" | "dot" | "skirt" | "glass" (else the one of the theme)
            accent     the color of the value arc
            bipolar    the arc starts at the middle
            mod        a modulation depth (-1 to 1, in positions): a second arc from the value
            live       the position the modulation gives now (a dot on that arc)
            ticks      the number of marks around it (dots or lines), 0 for none
            arc        false: no value arc (the "skirt" style has none unless true)
            readout    the text in the middle ("glass")
            hover, press, disabled   0 to 1
    */
    draw.knob = function(ctx, cx, cy, r, n, o = {}, t = PUI.getTheme()) {
        const style = o.style || t.knob;
        const a = draw.knobAngle(n);
        const ca = Math.cos(a), sa = Math.sin(a);
        const hover = o.hover || 0, press = o.press || 0;
        ctx.save();
        if (o.disabled) {
            ctx.globalAlpha = 0.45;
        }

        if (style == "cream") {
            const rt = r + Math.max(4, r * 0.14);
            arc(ctx, cx, cy, rt, A0, A0 + SWEEP, Math.max(2, r * 0.07), t.track);
            if (o.arc !== false) {
                valueArcs(ctx, cx, cy, rt, rt + Math.max(4, r * 0.12), n, o, t, Math.max(2, r * 0.07), 0);
            }
            /* The body and its shadow on the panel */
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = r * 0.35;
            ctx.shadowOffsetY = r * 0.14;
            const body = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
            body.addColorStop(0, t.knobHi);
            body.addColorStop(0.55, t.knobMid);
            body.addColorStop(1, t.knobLo);
            ctx.fillStyle = body;
            disc(ctx, cx, cy, r);
            ctx.fill();
            noShadow(ctx);
            /* The face: brushed, lit from the top left */
            const fr = r * 0.84;
            const face = ctx.createRadialGradient(cx - fr * 0.35, cy - fr * 0.4, fr * 0.1, cx, cy, fr);
            face.addColorStop(0, mix(t.knobHi, "#ffffff", 0.4 + hover * 0.2));
            face.addColorStop(0.7, t.knobMid);
            face.addColorStop(1, mix(t.knobMid, t.knobLo, 0.35));
            ctx.fillStyle = face;
            disc(ctx, cx, cy, fr);
            ctx.fill();
            const bands = ctx.createLinearGradient(cx - fr, cy - fr * 0.6, cx + fr, cy + fr * 0.6);
            const stops = [0, 0.18, 0.3, 0.42, 0.55, 0.68, 0.8, 1];
            for (let i = 0; i < stops.length; i++) {
                bands.addColorStop(stops[i], i % 2 ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0)");
            }
            ctx.fillStyle = bands;
            disc(ctx, cx, cy, fr);
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = alpha(t.knobRim, 0.35);
            disc(ctx, cx, cy, r - 0.5);
            ctx.stroke();
            ctx.strokeStyle = "rgba(255,255,255,0.5)";
            disc(ctx, cx, cy, fr);
            ctx.stroke();
            /* The pointer */
            const pw = Math.max(2, r * 0.11);
            line(ctx, cx + ca * r * 0.28, cy + sa * r * 0.28, cx + ca * r * 0.8, cy + sa * r * 0.8, pw, t.pointer);
        } else if (style == "dot") {
            const count = o.ticks > 0 ? o.ticks : (o.ticks === 0 ? 0 : 21);
            const rd = r + Math.max(5, r * 0.2);
            const accent = o.accent || t.value;
            for (let i = 0; i < count; i++) {
                const p = i / (count - 1);
                const ad = A0 + p * SWEEP;
                const lit = o.arc !== false && (o.bipolar ? (p >= Math.min(0.5, n) - 1e-6 && p <= Math.max(0.5, n) + 1e-6) : p <= n + 1e-6);
                const big = i == 0 || i == count - 1 || i == (count - 1) / 2;
                ctx.fillStyle = lit ? accent : t.dim;
                if (lit) {
                    ctx.shadowColor = accent;
                    ctx.shadowBlur = 4;
                }
                disc(ctx, cx + Math.cos(ad) * rd, cy + Math.sin(ad) * rd, big ? 1.9 : 1.4);
                ctx.fill();
                if (lit) {
                    noShadow(ctx);
                }
            }
            if (o.mod) {
                arc(ctx, cx, cy, rd + 5, a, draw.knobAngle(clamp01(n + o.mod)), 1.5, t.mod);
            }
            if (o.live !== undefined && isFinite(o.live)) {
                const al = draw.knobAngle(o.live);
                ctx.fillStyle = t.mod;
                disc(ctx, cx + Math.cos(al) * (rd + 5), cy + Math.sin(al) * (rd + 5), 2);
                ctx.fill();
            }
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = r * 0.4;
            ctx.shadowOffsetY = r * 0.16;
            const body = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
            body.addColorStop(0, t.knobHi);
            body.addColorStop(0.5, t.knobMid);
            body.addColorStop(1, t.knobLo);
            ctx.fillStyle = body;
            disc(ctx, cx, cy, r);
            ctx.fill();
            noShadow(ctx);
            /* The knurled edge turns with the knob */
            const teeth = Math.max(24, Math.round(r * 2.2));
            ctx.beginPath();
            for (let i = 0; i < teeth; i++) {
                const at = a + (i / teeth) * TAU;
                const c = Math.cos(at), s = Math.sin(at);
                ctx.moveTo(cx + c * r * 0.82, cy + s * r * 0.82);
                ctx.lineTo(cx + c * (r - 0.8), cy + s * (r - 0.8));
            }
            ctx.lineWidth = 1;
            ctx.lineCap = "butt";
            ctx.strokeStyle = "rgba(255,255,255,0.07)";
            ctx.stroke();
            const cr = r * 0.76;
            const cap = ctx.createRadialGradient(cx - cr * 0.3, cy - cr * 0.45, cr * 0.05, cx, cy, cr);
            cap.addColorStop(0, mix(t.knobHi, "#ffffff", 0.12 + hover * 0.12));
            cap.addColorStop(0.55, t.knobMid);
            cap.addColorStop(1, t.knobLo);
            ctx.fillStyle = cap;
            disc(ctx, cx, cy, cr);
            ctx.fill();
            ctx.lineWidth = 1;
            for (let k = 1; k <= 3; k++) {
                ctx.strokeStyle = "rgba(255,255,255," + (0.035 * k).toFixed(3) + ")";
                disc(ctx, cx, cy, cr * (0.35 + k * 0.2));
                ctx.stroke();
            }
            ctx.strokeStyle = "rgba(255,255,255,0.16)";
            ctx.beginPath();
            ctx.arc(cx, cy, cr - 0.5, PI * 1.1, PI * 1.9);
            ctx.stroke();
            line(ctx, cx + ca * r * 0.3, cy + sa * r * 0.3, cx + ca * r * 0.95, cy + sa * r * 0.95,
                 Math.max(1.8, r * 0.08), t.pointer);
        } else if (style == "skirt") {
            const count = o.ticks > 0 ? o.ticks : (o.ticks === 0 ? 0 : 11);
            const r0 = r * 1.1 + 2, r1 = r * 1.1 + 2 + Math.max(3, r * 0.16);
            ctx.beginPath();
            for (let i = 0; i < count; i++) {
                const at = A0 + (i / (count - 1)) * SWEEP;
                const c = Math.cos(at), s = Math.sin(at);
                ctx.moveTo(cx + c * r0, cy + s * r0);
                ctx.lineTo(cx + c * r1, cy + s * r1);
            }
            ctx.lineWidth = 1.2;
            ctx.lineCap = "butt";
            ctx.strokeStyle = t.label;
            ctx.stroke();
            if (o.marks && o.marks.length > 1 && r >= 12) {
                font(ctx, t, Math.max(7, Math.round(r * 0.32)));
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = t.label;
                const rl = r1 + Math.max(5, r * 0.28);
                for (let i = 0; i < o.marks.length; i++) {
                    const at = A0 + (i / (o.marks.length - 1)) * SWEEP;
                    ctx.fillText(String(o.marks[i]), cx + Math.cos(at) * rl, cy + Math.sin(at) * rl);
                }
            }
            if (o.arc === true) {
                valueArcs(ctx, cx, cy, r1 + 3, r1 + 7, n, o, t, 2, 0);
            } else if (o.mod) {
                arc(ctx, cx, cy, r1 + 3, a, draw.knobAngle(clamp01(n + o.mod)), 1.5, t.mod);
            }
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = r * 0.35;
            ctx.shadowOffsetY = r * 0.14;
            const skirt = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
            skirt.addColorStop(0, mix(t.knobHi, t.knobMid, 0.3));
            skirt.addColorStop(1, t.knobLo);
            ctx.fillStyle = skirt;
            disc(ctx, cx, cy, r);
            ctx.fill();
            noShadow(ctx);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,0.12)";
            ctx.beginPath();
            ctx.arc(cx, cy, r - 0.5, PI * 1.05, PI * 1.95);
            ctx.stroke();
            /* The line of the skirt */
            line(ctx, cx + ca * r * 0.66, cy + sa * r * 0.66, cx + ca * (r - 1), cy + sa * (r - 1),
                 Math.max(1.6, r * 0.09), o.accent || t.pointer, "butt");
            const cr = r * 0.64;
            const cap = ctx.createRadialGradient(cx - cr * 0.3, cy - cr * 0.5, cr * 0.1, cx, cy, cr * 1.05);
            cap.addColorStop(0, mix(t.knobHi, "#ffffff", 0.08 + hover * 0.12));
            cap.addColorStop(1, t.knobMid);
            ctx.fillStyle = cap;
            disc(ctx, cx, cy, cr);
            ctx.fill();
            const teeth = Math.max(18, Math.round(cr * 2.4));
            ctx.beginPath();
            for (let i = 0; i < teeth; i++) {
                const at = a + (i / teeth) * TAU;
                const c = Math.cos(at), s = Math.sin(at);
                ctx.moveTo(cx + c * cr * 0.84, cy + s * cr * 0.84);
                ctx.lineTo(cx + c * cr, cy + s * cr);
            }
            ctx.strokeStyle = "rgba(0,0,0,0.45)";
            ctx.stroke();
            ctx.strokeStyle = "rgba(255,255,255,0.18)";
            ctx.beginPath();
            ctx.arc(cx, cy, cr - 0.5, PI * 1.1, PI * 1.9);
            ctx.stroke();
        } else {
            /* glass */
            const well = r * 1.2;
            const g = ctx.createLinearGradient(cx, cy - well, cx, cy + well);
            g.addColorStop(0, t.panelLo);
            g.addColorStop(1, mix(t.panelLo, t.panelHi, 0.5));
            ctx.fillStyle = g;
            disc(ctx, cx, cy, well);
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,0.07)";
            ctx.beginPath();
            ctx.arc(cx, cy, well - 0.5, PI * 0.15, PI * 0.85);
            ctx.stroke();
            ctx.strokeStyle = "rgba(0,0,0,0.5)";
            ctx.beginPath();
            ctx.arc(cx, cy, well - 0.5, PI * 1.15, PI * 1.85);
            ctx.stroke();
            const rt = r * 1.03, tw = Math.max(2.5, r * 0.12);
            arc(ctx, cx, cy, rt, A0, A0 + SWEEP, tw, t.track);
            const accent = o.accent || t.value;
            if (o.arc !== false) {
                valueArcs(ctx, cx, cy, rt, well + Math.max(3, r * 0.12), n, o, t, tw, 6 + hover * 4);
                ctx.fillStyle = "#ffffff";
                ctx.shadowColor = accent;
                ctx.shadowBlur = 6;
                disc(ctx, cx + ca * rt, cy + sa * rt, tw * 0.62);
                ctx.fill();
                noShadow(ctx);
            }
            const br = r * 0.8;
            ctx.shadowColor = "rgba(0,0,0,0.6)";
            ctx.shadowBlur = r * 0.3;
            ctx.shadowOffsetY = r * 0.1;
            const body = ctx.createRadialGradient(cx - br * 0.25, cy - br * 0.45, br * 0.1, cx, cy, br * 1.05);
            body.addColorStop(0, mix(t.knobHi, "#ffffff", 0.1 + hover * 0.1));
            body.addColorStop(0.6, t.knobMid);
            body.addColorStop(1, t.knobLo);
            ctx.fillStyle = body;
            disc(ctx, cx, cy, br);
            ctx.fill();
            noShadow(ctx);
            /* The reflection on the glass */
            ctx.save();
            ctx.translate(cx, cy - br * 0.42);
            ctx.scale(1, 0.5);
            const spec = ctx.createRadialGradient(0, 0, 0, 0, 0, br * 0.75);
            spec.addColorStop(0, "rgba(255,255,255,0.22)");
            spec.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = spec;
            disc(ctx, 0, 0, br * 0.75);
            ctx.fill();
            ctx.restore();
            ctx.lineWidth = 1;
            ctx.strokeStyle = alpha(accent, 0.25 + press * 0.4);
            disc(ctx, cx, cy, br - 0.5);
            ctx.stroke();
            if (o.readout) {
                font(ctx, t, Math.max(8, Math.round(r * 0.34)), true);
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = t.ink;
                ctx.fillText(o.readout, cx, cy + 0.5);
            } else {
                line(ctx, cx + ca * br * 0.45, cy + sa * br * 0.45, cx + ca * br * 0.85, cy + sa * br * 0.85, 2, t.pointer);
            }
        }
        ctx.restore();
    };

    /* How far the drawing of a knob of radius |r| goes past it (arcs, dots, scale) */
    draw.knobMargin = function(r, style, marks) {
        switch (style) {
            case "skirt": return r * 0.1 + 2 + Math.max(3, r * 0.16) + (marks ? Math.max(5, r * 0.28) + r * 0.2 : 2);
            case "glass": return r * 0.2 + Math.max(3, r * 0.12) + 3;
            case "dot":   return Math.max(5, r * 0.2) + 4;
            default:      return Math.max(4, r * 0.14) + Math.max(4, r * 0.12) + 2;
        }
    };

    /* }}} */
    /* {{{ Drawing: fader, LED, buttons */

    /*
        A fader in the box |x, y, w, h| (vertical, or horizontal if w > h), at |n|. Options: accent, fill (a lit line
        up to the cap), ticks, cap ("console" | "glass"), hover, press
    */
    draw.fader = function(ctx, x, y, w, h, n, o = {}, t = PUI.getTheme()) {
        const horizontal = w > h;
        ctx.save();
        if (o.disabled) {
            ctx.globalAlpha = 0.45;
        }
        if (horizontal) {
            /* Drawn vertically in a turned frame: the bottom is the left */
            ctx.translate(x, y + h);
            ctx.rotate(-PI / 2);
            const tmp = w;
            w = h;
            h = tmp;
            x = 0;
            y = 0;
        }
        const glass = (o.cap || (t.knob == "glass" ? "glass" : "console")) == "glass";
        const accent = o.accent || t.value;
        const capH = glass ? Math.min(16, w * 0.6) : Math.min(28, Math.max(16, w * 0.75));
        const capW = glass ? capH : Math.min(w - 2, Math.max(18, w * 0.9));
        const top = y + capH / 2, bottom = y + h - capH / 2;
        const cx = Math.round(x + w / 2);
        const pos = bottom - clamp01(n) * (bottom - top);

        /* The scale */
        const ticks = o.ticks === undefined ? 11 : o.ticks;
        if (ticks > 1) {
            ctx.beginPath();
            for (let i = 0; i < ticks; i++) {
                const ty = Math.round(top + (i / (ticks - 1)) * (bottom - top)) + 0.5;
                const len = (i % 5 == 0 || i == ticks - 1) ? w * 0.24 : w * 0.14;
                ctx.moveTo(cx - 5 - len, ty);
                ctx.lineTo(cx - 5, ty);
                ctx.moveTo(cx + 5, ty);
                ctx.lineTo(cx + 5 + len, ty);
            }
            ctx.lineWidth = 1;
            ctx.strokeStyle = alpha(t.label, 0.55);
            ctx.stroke();
        }
        /* The slot */
        const sw = glass ? 4 : 5;
        ctx.fillStyle = t.groove;
        ctx.fillRect(cx - sw / 2, top - 2, sw, bottom - top + 4, sw / 2);
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(cx - sw / 2, top - 2, sw, 2, 1);
        if (o.fill !== false && (glass || o.fill)) {
            const from = o.bipolar ? (top + bottom) / 2 : bottom;
            ctx.shadowColor = accent;
            ctx.shadowBlur = 6;
            ctx.fillStyle = accent;
            ctx.fillRect(cx - 1.5, Math.min(from, pos), 3, Math.abs(from - pos), 1.5);
            noShadow(ctx);
        }
        /* The cap */
        if (glass) {
            ctx.shadowColor = "rgba(0,0,0,0.6)";
            ctx.shadowBlur = 6;
            ctx.shadowOffsetY = 2;
            const g = ctx.createRadialGradient(cx - capW * 0.15, pos - capH * 0.2, 1, cx, pos, capW / 2);
            g.addColorStop(0, "#ffffff");
            g.addColorStop(1, mix("#ffffff", t.knobHi, 0.5));
            ctx.fillStyle = g;
            disc(ctx, cx, pos, capW / 2);
            ctx.fill();
            noShadow(ctx);
            ctx.lineWidth = 2;
            ctx.strokeStyle = alpha(accent, 0.6 + (o.hover || 0) * 0.4);
            disc(ctx, cx, pos, capW / 2 + 1.5);
            ctx.stroke();
        } else {
            const cx0 = Math.round(cx - capW / 2), cy0 = Math.round(pos - capH / 2);
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 6;
            ctx.shadowOffsetY = 3;
            const g = ctx.createLinearGradient(0, cy0, 0, cy0 + capH);
            g.addColorStop(0, mix(t.cap[0], "#ffffff", (o.hover || 0) * 0.12));
            g.addColorStop(0.48, t.cap[1]);
            g.addColorStop(0.52, mix(t.cap[1], "#000000", 0.2));
            g.addColorStop(1, t.cap[0]);
            ctx.fillStyle = g;
            ctx.fillRect(cx0, cy0, capW, capH, 2);
            noShadow(ctx);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(0,0,0,0.5)";
            ctx.strokeRect(cx0 + 0.5, cy0 + 0.5, capW - 1, capH - 1, 2);
            ctx.strokeStyle = "rgba(255,255,255,0.10)";
            ctx.beginPath();
            for (let k = 1; k <= 2; k++) {
                const d = Math.round(capH * 0.17 * k);
                ctx.moveTo(cx0 + 3, cy0 + capH / 2 - d + 0.5);
                ctx.lineTo(cx0 + capW - 3, cy0 + capH / 2 - d + 0.5);
                ctx.moveTo(cx0 + 3, cy0 + capH / 2 + d + 0.5);
                ctx.lineTo(cx0 + capW - 3, cy0 + capH / 2 + d + 0.5);
            }
            ctx.stroke();
            ctx.fillStyle = o.accent || t.capLine;
            ctx.fillRect(cx0 + 2, Math.round(pos) - 1, capW - 4, 2);
        }
        ctx.restore();
        return { capH, top, bottom, pos };
    };

    /* An LED: |level| 0 (off) to 1 (lit), of radius |r| */
    draw.led = function(ctx, x, y, r, level, color, t = PUI.getTheme(), square = false) {
        const lv = clamp01(level);
        const off = mix(t.ledOff, color, 0.18);
        const c = lv > 0 ? mix(off, color, lv) : off;
        if (lv > 0.02) {
            const halo = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 3.2);
            halo.addColorStop(0, alpha(color, 0.45 * lv));
            halo.addColorStop(1, alpha(color, 0));
            ctx.fillStyle = halo;
            ctx.fillRect(x - r * 3.2, y - r * 3.2, r * 6.4, r * 6.4);
        }
        const lens = square ? null : ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.05, x, y, r);
        if (lens) {
            lens.addColorStop(0, lv > 0.02 ? mix(c, "#ffffff", 0.6 * lv) : mix(c, "#ffffff", 0.15));
            lens.addColorStop(1, c);
        }
        ctx.fillStyle = lens || c;
        if (square) {
            ctx.fillRect(x - r * 1.4, y - r * 0.6, r * 2.8, r * 1.2, 1);
            if (lv > 0.02) {
                ctx.fillStyle = alpha("#ffffff", 0.35 * lv);
                ctx.fillRect(x - r * 1.2, y - r * 0.45, r * 2.4, r * 0.35, 1);
            }
        } else {
            disc(ctx, x, y, r);
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(0,0,0,0.5)";
            disc(ctx, x, y, r + 0.5);
            ctx.stroke();
        }
    };

    /* }}} */
    /* {{{ Drawing: meters, VU, 7 segments */

    /*
        A meter of LED segments in |x, y, w, h| (vertical, horizontal if w > h): |values| are positions (0 to 1) of
        each channel, |peaks| the held ones (or null). |zones| the positions where the second and the third colors
        start.
    */
    draw.meter = function(ctx, x, y, w, h, values, peaks, o = {}, t = PUI.getTheme()) {
        const horizontal = w > h;
        const ch = values.length;
        const segs = o.segments || 24;
        const gap = o.gap === undefined ? 1 : o.gap;
        const colors = o.colors || t.meter;
        const z1 = o.zones ? o.zones[0] : 0.7, z2 = o.zones ? o.zones[1] : 0.9;
        const across = horizontal ? h : w;
        const along = horizontal ? w : h;
        const cw = (across - (ch - 1) * 2) / ch;
        const sl = (along - (segs - 1) * gap) / segs;
        for (let c = 0; c < ch; c++) {
            const lit = Math.round(clamp01(values[c]) * segs);
            const pk = peaks ? Math.round(clamp01(peaks[c]) * segs) - 1 : -1;
            for (let s = 0; s < segs; s++) {
                const p = (s + 0.5) / segs;
                const col = p >= z2 ? colors[2] : p >= z1 ? colors[1] : colors[0];
                const on = s < lit || s == pk;
                ctx.fillStyle = on ? col : mix(t.screen, col, 0.16);
                const a0 = Math.round(s * (sl + gap));
                const a1 = Math.round(s * (sl + gap) + sl);
                const b0 = Math.round(c * (cw + 2));
                const b1 = Math.round(c * (cw + 2) + cw);
                if (horizontal) {
                    ctx.fillRect(x + a0, y + b0, a1 - a0, b1 - b0);
                } else {
                    ctx.fillRect(x + b0, y + h - a1, b1 - b0, a1 - a0);
                }
            }
        }
    };

    /* A VU meter face in |x, y, w, h| with its needle at |pos| (0 to 1 of the scale, 0 VU at 1 / 1.413) */
    draw.vu = function(ctx, x, y, w, h, pos, o = {}, t = PUI.getTheme()) {
        const face = o.face || t.vuFace;
        const ink = o.ink || t.vuInk;
        const red = t.vuRed;
        ctx.save();
        /* The bezel and the face */
        ctx.fillStyle = "#0c0c0d";
        ctx.fillRect(x, y, w, h, 4);
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, face[0]);
        g.addColorStop(1, face[1]);
        ctx.fillStyle = g;
        ctx.fillRect(x + 3, y + 3, w - 6, h - 6, 3);
        /* Backlight */
        const bl = ctx.createRadialGradient(x + w / 2, y + h * 0.95, 2, x + w / 2, y + h * 0.95, w * 0.7);
        bl.addColorStop(0, "rgba(255,255,255,0.22)");
        bl.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = bl;
        ctx.fillRect(x + 3, y + 3, w - 6, h - 6, 3);
        ctx.beginPath();
        ctx.rect(x + 3, y + 3, w - 6, h - 6);
        ctx.clip();

        const px = x + w / 2, py = y + h * 1.18;
        const R = h * 0.98;
        const span = 0.5 * PI;
        const angOf = (p) => -PI / 2 - span / 2 + clamp01(p) * span;
        const vToPos = (db) => Math.pow(10, db / 20) / 1.4125;
        /* The red zone */
        ctx.beginPath();
        ctx.arc(px, py, R * 0.83, angOf(vToPos(0)), angOf(1));
        ctx.lineWidth = Math.max(3, h * 0.06);
        ctx.lineCap = "butt";
        ctx.strokeStyle = red;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, R * 0.8, angOf(0), angOf(1));
        ctx.lineWidth = 1;
        ctx.strokeStyle = ink;
        ctx.stroke();
        const marks = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
        const labelled = w >= 190 ? { "-20": "20", "-10": "10", "-7": "7", "-5": "5", "-3": "3", "0": "0", "3": "+3" }
                                  : { "-20": "20", "-10": "10", "-5": "5", "-3": "3", "0": "0", "3": "+3" };
        font(ctx, t, Math.max(7, Math.round(h * 0.12)), true);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const db of marks) {
            const an = angOf(vToPos(db));
            const c = Math.cos(an), s = Math.sin(an);
            const big = labelled[db] !== undefined;
            line(ctx, px + c * R * 0.8, py + s * R * 0.8, px + c * R * (big ? 0.9 : 0.87), py + s * R * (big ? 0.9 : 0.87),
                 big ? 1.4 : 1, db >= 0 ? red : ink, "butt");
            if (big) {
                ctx.fillStyle = db >= 0 ? red : ink;
                ctx.fillText(labelled[db], px + c * R * 0.99, py + s * R * 0.99);
            }
        }
        font(ctx, t, Math.max(8, Math.round(h * 0.17)), true);
        ctx.fillStyle = ink;
        ctx.fillText(o.label || "VU", px, y + h * 0.66);
        /* The needle */
        const an = angOf(pos);
        const c = Math.cos(an), s = Math.sin(an);
        ctx.shadowColor = "rgba(0,0,0,0.35)";
        ctx.shadowBlur = 2;
        ctx.shadowOffsetX = 1.5;
        ctx.shadowOffsetY = 1.5;
        line(ctx, px + c * R * 0.3, py + s * R * 0.3, px + c * R * 0.95, py + s * R * 0.95, 1.3, o.needle || t.vuNeedle || "#151515", "round");
        noShadow(ctx);
        /* The cover of the pivot, and the glass */
        ctx.fillStyle = "#121212";
        disc(ctx, px, y + h + h * 0.06, h * 0.3);
        ctx.fill();
        const glass = ctx.createLinearGradient(x, y, x + w * 0.6, y + h);
        glass.addColorStop(0, "rgba(255,255,255,0.18)");
        glass.addColorStop(0.45, "rgba(255,255,255,0.04)");
        glass.addColorStop(0.46, "rgba(255,255,255,0)");
        ctx.fillStyle = glass;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
    };

    /* The segments of each character: a b c d e f g (top, top right, bottom right, bottom, bottom left, top left, middle) */
    const SEG = {
        "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc",
        "8": "abcdefg", "9": "abcdfg", "A": "abcefg", "B": "cdefg", "C": "adef", "D": "bcdeg", "E": "adefg",
        "F": "aefg", "G": "acdef", "H": "bcefg", "I": "ef", "J": "bcde", "L": "def", "N": "ceg", "O": "abcdef",
        "P": "abefg", "Q": "abcfg", "R": "eg", "S": "afgcd", "T": "defg", "U": "bcdef", "V": "cde", "Y": "bcdfg",
        "c": "deg", "h": "cefg", "o": "cdeg", "u": "cde", "n": "ceg", "r": "eg", "-": "g", "_": "d", " ": "",
        "°": "abfg", "=": "dg"
    };

    /* The text of a 7-segment display split in cells: [char, dot, colon] */
    function segCells(text) {
        const cells = [];
        for (const ch of String(text)) {
            if ((ch == "." || ch == ",") && cells.length && !cells[cells.length - 1][1]) {
                cells[cells.length - 1][1] = true;
            } else if (ch == ":" && cells.length) {
                cells[cells.length - 1][2] = true;
            } else {
                cells.push([ch, false, false]);
            }
        }
        return cells;
    }

    /*
        7-segment digits of height |h| from |x, y|, right aligned on |digits| cells when given (the unlit cells
        are drawn as ghosts). Returns the width.
    */
    draw.seg7 = function(ctx, x, y, h, text, o = {}, t = PUI.getTheme()) {
        const color = o.color || t.screenInk;
        const ghost = o.ghost || alpha(color, 0.07);
        const dw = h * 0.52, th = Math.max(1.5, h * 0.11), gap = h * 0.2, skew = 0.1;
        let cells = segCells(text);
        const digits = o.digits || cells.length;
        while (cells.length < digits) {
            cells.unshift([" ", false, false]);
        }
        if (cells.length > digits) {
            cells = cells.slice(cells.length - digits);
        }
        const hh = h / 2;
        const segRects = {
            a: [0, 0, true], d: [0, h, true], g: [0, hh, true],
            f: [0, 0, false], b: [dw, 0, false], e: [0, hh, false], c: [dw, hh, false]
        };
        const pt = (cx, px, py) => [cx + px + (h - py) * skew, y + py];
        const segPath = (cx, s) => {
            const [sx, sy, horiz] = segRects[s];
            const i = th * 0.5, k = th * 0.12;
            ctx.beginPath();
            let pts;
            if (horiz) {
                pts = [[sx + i + k, sy], [sx + i + th / 2 + k, sy - th / 2], [sx + dw - i - th / 2 - k, sy - th / 2],
                       [sx + dw - i - k, sy], [sx + dw - i - th / 2 - k, sy + th / 2], [sx + i + th / 2 + k, sy + th / 2]];
            } else {
                pts = [[sx, sy + i + k], [sx + th / 2, sy + i + th / 2 + k], [sx + th / 2, sy + hh - i - th / 2 - k],
                       [sx, sy + hh - i - k], [sx - th / 2, sy + hh - i - th / 2 - k], [sx - th / 2, sy + i + th / 2 + k]];
            }
            for (let p = 0; p < pts.length; p++) {
                const q = pt(cx, pts[p][0], pts[p][1]);
                if (p == 0) {
                    ctx.moveTo(q[0], q[1]);
                } else {
                    ctx.lineTo(q[0], q[1]);
                }
            }
            ctx.closePath();
        };
        const pitch = dw + gap + th;
        for (let i = 0; i < cells.length; i++) {
            const [ch, dot, colon] = cells[i];
            const cx = x + th / 2 + i * pitch;
            const on = SEG[ch] !== undefined ? SEG[ch] : (SEG[ch.toUpperCase()] !== undefined ? SEG[ch.toUpperCase()] : "");
            for (const s of "abcdefg") {
                segPath(cx, s);
                if (on.indexOf(s) >= 0) {
                    ctx.fillStyle = color;
                    ctx.shadowColor = color;
                    ctx.shadowBlur = th * 1.4;
                    ctx.fill();
                    noShadow(ctx);
                } else {
                    ctx.fillStyle = ghost;
                    ctx.fill();
                }
            }
            const dp = pt(cx, dw + th * 0.95 + gap * 0.15, h - th * 0.45);
            ctx.fillStyle = dot ? color : ghost;
            if (dot) {
                ctx.shadowColor = color;
                ctx.shadowBlur = th * 1.4;
            }
            disc(ctx, dp[0], dp[1], th * 0.72);
            ctx.fill();
            noShadow(ctx);
            if (colon) {
                ctx.fillStyle = color;
                for (const fy of [0.3, 0.72]) {
                    const cp = pt(cx, dw + gap * 0.5 + th * 0.6, h * fy);
                    disc(ctx, cp[0], cp[1], th * 0.5);
                    ctx.fill();
                }
            }
        }
        return cells.length * pitch;
    };

    draw.seg7Width = (h, digits) => digits * (h * 0.52 + h * 0.2 + Math.max(1.5, h * 0.11)) + h * 0.1;

    /* A screen (the background of the displays): an inset rounded rectangle */
    draw.screen = function(ctx, x, y, w, h, t = PUI.getTheme(), radius = 4) {
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fillRect(x, y + 1, w, h, radius);
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(x, y - 1, w, h, radius);
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, mix(t.screen, "#000000", 0.3));
        g.addColorStop(1, mix(t.screen, "#ffffff", 0.04));
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h, radius);
    };

    /* }}} */
    /* {{{ Drawing: keyboard */

    const WHITE_OF = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6];
    const BLACK_OFFSET = { 1: 0.62, 3: 0.38, 6: 0.68, 8: 0.5, 10: 0.32 };

    /* The geometry of a keyboard of |count| keys from the note |low|, |kw| pixels per white key */
    draw.keyboardLayout = function(low, count, kw, kh) {
        const keys = [];
        let whites = 0;
        const bw = Math.round(kw * 0.6), bh = Math.round(kh * 0.62);
        for (let n = low; n < low + count; n++) {
            const pc = ((n % 12) + 12) % 12;
            if (WHITE_OF[pc] >= 0) {
                keys.push({ note: n, black: false, x: whites * kw, w: kw, h: kh });
                whites++;
            }
        }
        for (let n = low; n < low + count; n++) {
            const pc = ((n % 12) + 12) % 12;
            if (WHITE_OF[pc] < 0) {
                const left = keys.find((k) => k.note == n - 1);
                const x0 = left ? left.x + kw : 0;
                keys.push({ note: n, black: true, x: Math.round(x0 - bw * BLACK_OFFSET[pc]), w: bw, h: bh });
            }
        }
        return { keys, width: whites * kw, height: kh };
    };

    /* The key under |x, y| in a layout */
    draw.keyAt = function(layout, x, y) {
        for (let i = layout.keys.length - 1; i >= 0; i--) {
            const k = layout.keys[i];
            if (x >= k.x && x < k.x + k.w && y >= 0 && y < k.h) {
                return k;
            }
        }
        return null;
    };

    /* |down| is a Map note -> 0..1 (how lit), |held| notes shown as played from elsewhere */
    draw.keyboard = function(ctx, x, y, layout, down, o = {}, t = PUI.getTheme()) {
        const accent = o.accent || t.value;
        ctx.save();
        ctx.translate(x, y);
        for (const k of layout.keys) {
            if (k.black) {
                continue;
            }
            const d = down.get(k.note) || 0;
            const g = ctx.createLinearGradient(0, 0, 0, k.h);
            g.addColorStop(0, mix(t.keyWhite[1], "#9a9690", 0.25 + d * 0.2));
            g.addColorStop(0.08, mix(t.keyWhite[0], accent, d * 0.28));
            g.addColorStop(0.92, mix(t.keyWhite[1], accent, d * 0.35));
            g.addColorStop(1, d ? mix(t.keyWhite[1], accent, 0.35) : "#ffffff");
            ctx.fillStyle = g;
            ctx.fillRect(k.x, 0, k.w - 1, k.h - (d ? 0 : 1), [0, 0, 3, 3]);
            ctx.fillStyle = d ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.18)";
            ctx.fillRect(k.x + k.w - 1, 0, 1, k.h);
            if (o.labels && k.note % 12 == 0) {
                font(ctx, t, Math.max(7, Math.round(k.w * 0.38)));
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                ctx.fillText("C" + (Math.floor(k.note / 12) - 1), k.x + k.w / 2, k.h - k.w * 0.55);
            }
        }
        /* The shadow of the felt, at the top */
        const sh = ctx.createLinearGradient(0, 0, 0, 8);
        sh.addColorStop(0, "rgba(0,0,0,0.45)");
        sh.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sh;
        ctx.fillRect(0, 0, layout.width, 8);
        for (const k of layout.keys) {
            if (!k.black) {
                continue;
            }
            const d = down.get(k.note) || 0;
            ctx.fillStyle = "rgba(0,0,0,0.3)";
            ctx.fillRect(k.x + 1, 0, k.w + 1, k.h + 2, 2);
            const g = ctx.createLinearGradient(k.x, 0, k.x + k.w, 0);
            const c0 = mix(t.keyBlack[0], accent, d * 0.45), c1 = mix(t.keyBlack[1], accent, d * 0.3);
            g.addColorStop(0, c1);
            g.addColorStop(0.2, c0);
            g.addColorStop(0.8, c0);
            g.addColorStop(1, c1);
            ctx.fillStyle = g;
            ctx.fillRect(k.x, 0, k.w, k.h, [0, 0, 2, 2]);
            /* The top bevel, shorter when pressed */
            const lip = d ? k.h * 0.06 : k.h * 0.12;
            const tg = ctx.createLinearGradient(0, k.h - lip, 0, k.h);
            tg.addColorStop(0, "rgba(255,255,255,0.18)");
            tg.addColorStop(1, "rgba(255,255,255,0.03)");
            ctx.fillStyle = tg;
            ctx.fillRect(k.x + 2, k.h - lip - 2, k.w - 4, lip, 2);
            ctx.fillStyle = "rgba(255,255,255,0.10)";
            ctx.fillRect(k.x + 2, 0, 1, k.h - lip - 3);
        }
        ctx.restore();
    };

    /* }}} */
    /* {{{ Elements: the base */

    /* Shift held: fine adjustments (the events of the mouse carry it too) */
    let s_Shift = false;
    let s_KeysInstalled = false;
    function installKeys() {
        if (s_KeysInstalled) {
            return;
        }
        s_KeysInstalled = true;
        window.on("keydown", (e) => { if (e.keyCode == 16) s_Shift = true; });
        window.on("keyup", (e) => { if (e.keyCode == 16) s_Shift = false; });
    }
    PUI.fine = () => s_Shift;

    /* Registers <pk-name>, also PluginUI.Name */
    PUI.define = function(name, cls) {
        const defined = new Proxy(cls, {
            construct(target, args, newTarget) {
                const el = Reflect.construct(target, args, newTarget);
                if (newTarget === defined) {
                    el._uiInit();
                }
                return el;
            }
        });
        Elements["pk-" + name] = defined;
        ElementStyle.Inherit(cls);
        ElementStyle.Inherit(defined);
        PUI[name.replace(/(^|-)([a-z])/g, (_, d, c) => c.toUpperCase())] = defined;
        return defined;
    };

    /* PluginUI.create("knob", { label: "Drive", value: 0.3 }) */
    PUI.create = function(name, props = {}) {
        const el = Elements.Create("pk-" + name, {});
        for (const key in props) {
            el[key] = props[key];
        }
        return el;
    };

    class Control extends UI.Component {
        static get props() {
            return {
                theme:  { type: String, default: "" },
                accent: { type: String, default: "" },
                label:  { type: String, default: "" }
            };
        }

        constructor(attributes) {
            super(attributes);
            installKeys();
            this.style.flexShrink = 0;
        }

        get th() {
            return PUI.themeOf(this);
        }

        cursorStyle() {
            return "pointer";
        }

        propChanged(name, value, old, initial) {
            if (name == "label" || name == "theme") {
                this.measure();
            }
        }

        /* Text: the small uppercase labels of the panels */
        paintLabel(ctx, t, text, x, y, color, size = 10, strong = true) {
            font(ctx, t, size, strong);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = color;
            ctx.fillText(text, x, y);
        }
    }
    ElementStyle.Inherit(Control);
    PUI.Control = Control;

    /*
        The base of the continuous controls (knob, fader): value from min to max with a taper, a default (double
        click), the wheel, Shift for fine moves, the arrows when focused.
    */
    class ValueControl extends Control {
        static get props() {
            return {
                value:        { type: Number, default: 0 },
                min:          { type: Number, default: 0 },
                max:          { type: Number, default: 1 },
                defaultValue: { type: Number, default: NaN },
                step:         { type: Number, default: 0 },
                taper:        { type: String, default: "lin" },
                curve:        { type: Number, default: 2 },
                unit:         { type: String, default: "" },
                decimals:     { type: Number, default: -1 },
                bipolar:      { type: Boolean, default: false },
                mod:          { type: Number, default: 0 },
                live:         { type: Number, default: NaN },
                sensitivity:  { type: Number, default: 1 },
                wheel:        { type: Boolean, default: true }
            };
        }

        get focusable() {
            return true;
        }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            /* format(value) -> text, if the units don't say enough */
            this.format = null;
            this.on("dblclick", () => this.reset());
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                if (!this.wheel || this.disabled) {
                    return;
                }
                const d = -(e.relY || 0);
                if (!d) {
                    return;
                }
                if (this.step > 0 && (this.max - this.min) / this.step <= 48) {
                    this.setValue(this.value + Math.sign(d) * this.step, true);
                } else {
                    const fine = s_Shift || e.shiftKey;
                    this.setNorm(this.norm + d * (fine ? 0.0001 : 0.0008) * this.sensitivity, true);
                }
            });
        }

        propChanged(name, value, old, initial) {
            super.propChanged(name, value, old, initial);
            /* Without it the wheel is for what is around */
            if (name == "wheel") {
                this.scrollableY = value;
            }
        }

        get norm() {
            return PUI.toNorm(this.value, this.min, this.max, this.taper, this.curve);
        }

        set norm(n) {
            this.setNorm(n, false);
        }

        get valueText() {
            return this.format ? this.format(this.value) : PUI.formatValue(this.value, this.unit, this.decimals);
        }

        snapValue(v) {
            v = clamp(v, Math.min(this.min, this.max), Math.max(this.min, this.max));
            if (this.step > 0) {
                v = this.min + Math.round((v - this.min) / this.step) * this.step;
                v = Number(v.toFixed(8));
            }
            return v;
        }

        /* Sets the value as the user does: "input", and "commit" if |commit| */
        setValue(v, commit = false) {
            v = this.snapValue(v);
            const changed = v !== this.value;
            this.value = v;
            if (changed) {
                this.emit("input", { value: v, norm: this.norm });
            }
            if (commit) {
                this.emit("commit", { value: v });
            }
        }

        setNorm(n, commit = false) {
            this.setValue(PUI.fromNorm(n, this.min, this.max, this.taper, this.curve), commit);
        }

        reset() {
            if (this.disabled) {
                return;
            }
            const d = isFinite(this.defaultValue) ? this.defaultValue :
                      (this.bipolar ? (this.min + this.max) / 2 : this.min);
            this.setValue(d, true);
        }

        onPointerDown(e) {
            this._dragN = this.norm;
            this._lx = 0;
            this._ly = 0;
            this.emit("grab", {});
        }

        /* Pixels for the whole range */
        get travel() {
            return 220;
        }

        onPointerMove(dx, dy, e) {
            const ddx = dx - this._lx, ddy = dy - this._ly;
            this._lx = dx;
            this._ly = dy;
            const fine = s_Shift || (e && e.shiftKey);
            const k = this.sensitivity / this.travel / (fine ? 10 : 1);
            this._dragN = clamp01(this._dragN + this.dragDelta(ddx, ddy) * k);
            this.setNorm(this._dragN, false);
        }

        dragDelta(dx, dy) {
            return dx - dy;
        }

        onPointerUp() {
            this.emit("commit", { value: this.value });
        }

        onPress() {}

        onKeyDown(e) {
            const k = e.keyCode;
            const fine = e.shiftKey;
            let d = 0;
            if (k == 38 || k == 39) d = 1;
            else if (k == 37 || k == 40) d = -1;
            else if (k == 36) return this.setNorm(0, true);
            else if (k == 35) return this.setNorm(1, true);
            else if (k == 8 || k == 46) return this.reset();
            else return super.onKeyDown(e);
            if (this.step > 0 && (this.max - this.min) / this.step <= 48) {
                this.setValue(this.value + d * this.step, true);
            } else {
                this.setNorm(this.norm + d * (fine ? 0.002 : 0.02), true);
            }
        }
    }
    ElementStyle.Inherit(ValueControl);
    PUI.ValueControl = ValueControl;

    /* }}} */
    /* {{{ <pk-knob> */

    class Knob extends ValueControl {
        static get props() {
            return {
                size:     { type: Number, default: 44, layout: true },
                knob:     { type: String, default: "" },
                ticks:    { type: Number, default: -1 },
                marks:    { type: Array, default: null, layout: true },
                arc:      { type: String, default: "" },
                readout:  { type: Boolean, default: false, layout: true }
            };
        }

        get style_() {
            return this.knob || this.th.knob;
        }

        geometry() {
            const r = Math.round(this.size / 2);
            const st = this.style_;
            const m = Math.ceil(draw.knobMargin(r, st, this.marks));
            const t = this.th;
            const textW = this.label ? UI.measureText(this.label.toUpperCase(), { fontSize: 10, fontFamily: t.fontStrong }) + 6 : 0;
            const w = Math.max(r * 2 + m * 2, Math.ceil(textW), 40);
            const cx = Math.round(w / 2);
            const cy = m + r;
            /* The label sits in the opening of the scale, under the knob */
            const labelY = Math.round(cy + r + Math.max(4, m * 0.45) + 3);
            const readY = labelY + 13;
            const h = (this.label || st == "glass" ? labelY + 7 : cy + r + m) + (this.readout && st != "glass" ? 13 : 0);
            return { r, m, w, h, cx, cy, labelY, readY, style: st };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.w;
            this.style.height = g.h;
        }

        paint(ctx) {
            const t = this.th;
            const g = this.geometry();
            const hover = this.tween("hover", this.hovered || this.pressed ? 1 : 0, 140);
            const press = this.tween("press", this.pressed ? 1 : 0, 100);
            const n = this.norm;
            const o = {
                style: g.style,
                accent: this.accent,
                bipolar: this.bipolar,
                mod: this.mod,
                live: this.live,
                ticks: this.ticks,
                marks: this.marks,
                arc: this.arc === "" ? undefined : this.arc !== "false",
                hover, press,
                disabled: this.disabled,
                readout: g.style == "glass" ? this.valueText : null
            };
            draw.knob(ctx, g.cx, g.cy, g.r, n, o, t);
            if (this.focused && UI.keyboardFocus()) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = alpha(this.accent || t.value, 0.7);
                disc(ctx, g.cx, g.cy, g.r + g.m - 1);
                ctx.stroke();
            }
            if (this.label) {
                const showValue = g.style != "glass" && !this.readout ? hover : 0;
                ctx.globalAlpha = 1 - showValue;
                this.paintLabel(ctx, t, this.label.toUpperCase(), g.cx, g.labelY, t.label);
                if (showValue > 0) {
                    ctx.globalAlpha = showValue;
                    this.paintLabel(ctx, t, this.valueText, g.cx, g.labelY, this.accent || t.ink, 10, true);
                }
                ctx.globalAlpha = 1;
            }
            if (this.readout && g.style != "glass") {
                this.paintLabel(ctx, t, this.valueText, g.cx, g.readY, this.accent || t.ink, 10, false);
            }
        }
    }
    PUI.define("knob", Knob);

    /* }}} */
    /* {{{ <pk-fader> */

    class Fader extends ValueControl {
        static get props() {
            return {
                length:     { type: Number, default: 120, layout: true },
                thickness:  { type: Number, default: 30, layout: true },
                horizontal: { type: Boolean, default: false, layout: true },
                cap:        { type: String, default: "" },
                ticks:      { type: Number, default: 11 },
                fill:       { type: String, default: "" },
                readout:    { type: Boolean, default: false, layout: true }
            };
        }

        geometry() {
            const text = (this.label ? 14 : 0) + (this.readout ? 13 : 0);
            if (this.horizontal) {
                return { x: 0, y: 0, w: this.length, h: this.thickness, W: this.length, H: this.thickness + text };
            }
            const textW = this.label ? UI.measureText(this.label.toUpperCase(), { fontSize: 10, fontFamily: this.th.fontStrong }) + 6 : 0;
            const W = Math.max(this.thickness, Math.ceil(textW));
            return { x: Math.round((W - this.thickness) / 2), y: 0, w: this.thickness, h: this.length, W, H: this.length + text };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.W;
            this.style.height = g.H;
        }

        get travel() {
            const g = this.geometry();
            return Math.max(40, (this.horizontal ? g.w : g.h) - 24);
        }

        dragDelta(dx, dy) {
            return this.horizontal ? dx : -dy;
        }

        onPointerDown(e) {
            super.onPointerDown(e);
            /* A press on the slot, away from the cap, moves the cap there */
            const g = this.geometry();
            const along = this.horizontal ? e.layerX - g.x : g.h - (e.layerY - g.y);
            const span = (this.horizontal ? g.w : g.h);
            const capPos = this.norm * (span - 24) + 12;
            if (Math.abs(along - capPos) > 14) {
                this._dragN = clamp01((along - 12) / (span - 24));
                this.setNorm(this._dragN, false);
            }
        }

        paint(ctx) {
            const t = this.th;
            const g = this.geometry();
            const hover = this.tween("hover", this.hovered || this.pressed ? 1 : 0, 140);
            draw.fader(ctx, g.x, g.y, g.w, g.h, this.norm, {
                accent: this.accent, cap: this.cap, ticks: this.ticks, bipolar: this.bipolar,
                fill: this.fill === "" ? undefined : this.fill !== "false", hover, disabled: this.disabled
            }, t);
            let y = (this.horizontal ? g.h : g.h) + 8;
            if (this.label) {
                const showValue = this.readout ? 0 : hover;
                ctx.globalAlpha = 1 - showValue;
                this.paintLabel(ctx, t, this.label.toUpperCase(), g.W / 2, y, t.label);
                if (showValue > 0) {
                    ctx.globalAlpha = showValue;
                    this.paintLabel(ctx, t, this.valueText, g.W / 2, y, this.accent || t.ink);
                }
                ctx.globalAlpha = 1;
                y += 13;
            }
            if (this.readout) {
                this.paintLabel(ctx, t, this.valueText, g.W / 2, y, this.accent || t.ink, 10, false);
            }
        }
    }
    PUI.define("fader", Fader);

    /* }}} */
    /* {{{ <pk-led>, <pk-button> */

    class Led extends Control {
        static get props() {
            return {
                lit:   { type: Boolean, default: false },
                level: { type: Number, default: -1 },
                color: { type: String, default: "" },
                size:  { type: Number, default: 8, layout: true }
            };
        }
        get interactive() {
            return false;
        }
        measure() {
            const s = Math.ceil(this.size * 2.4);
            this.style.width = s;
            this.style.height = s;
        }
        paint(ctx, w, h) {
            const t = this.th;
            const lv = this.level >= 0 ? this.level : (this.lit ? 1 : 0);
            draw.led(ctx, w / 2, h / 2, this.size / 2, lv, this.color || t.led, t);
        }
    }
    PUI.define("led", Led);

    /*
        A toggle with its LED. shape: "square" (a key with an LED bar, the label under it), "round" (a round button
        with an LED in it), "led" (an LED and its label on its right), "key" (the label in the key, lit when on).
        momentary: on only while pressed. "toggle" { on } when it changes.
    */
    class Button extends Control {
        static get props() {
            return {
                checked:   { type: Boolean, default: false },
                shape:     { type: String, default: "square", layout: true },
                color:     { type: String, default: "" },
                size:      { type: Number, default: 22, layout: true },
                momentary: { type: Boolean, default: false }
            };
        }

        get focusable() {
            return true;
        }

        geometry() {
            const s = this.size, t = this.th;
            const textW = this.label ? UI.measureText(this.label.toUpperCase(), { fontSize: 10, fontFamily: t.fontStrong }) : 0;
            switch (this.shape) {
                case "led": return { w: Math.ceil(s * 0.7 + 6 + textW), h: Math.ceil(Math.max(s * 0.7, 14)) };
                case "key": return { w: Math.ceil(Math.max(s * 1.6, textW + 16)), h: s };
                default:    return { w: Math.ceil(Math.max(s + 4, textW + 4)), h: s + (this.label ? 16 : 2) };
            }
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.w;
            this.style.height = g.h;
        }

        set_(on) {
            if (this.checked === on) {
                return;
            }
            this.checked = on;
            this.emit("toggle", { on });
        }

        onPointerDown() {
            if (this.momentary) {
                this.set_(true);
            }
        }

        onPointerUp() {
            if (this.momentary) {
                this.set_(false);
            }
        }

        onPress() {
            if (!this.momentary) {
                this.set_(!this.checked);
            }
        }

        paint(ctx, w, h) {
            const t = this.th;
            const color = this.color || t.led;
            const lit = this.tween("lit", this.checked ? 1 : 0, 90);
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            const press = this.pressed ? 1 : 0;
            const s = this.size;
            ctx.globalAlpha = this.disabled ? 0.45 : 1;
            if (this.shape == "led") {
                const r = s * 0.35 * 0.5 + 2;
                draw.led(ctx, r + 1, h / 2, r, lit, color, t);
                font(ctx, t, 10, true);
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.fillStyle = mix(t.label, t.ink, hover);
                ctx.fillText(this.label.toUpperCase(), r * 2 + 6, h / 2 + 0.5);
                return;
            }
            if (this.shape == "round") {
                const cx = w / 2, cy = s / 2 + 1, r = s / 2 - 1;
                ctx.shadowColor = t.shadow;
                ctx.shadowBlur = 4;
                ctx.shadowOffsetY = 2 - press;
                const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
                g.addColorStop(0, mix(t.knobHi, "#ffffff", hover * 0.1));
                g.addColorStop(1, t.knobLo);
                ctx.fillStyle = g;
                disc(ctx, cx, cy + press * 0.5, r);
                ctx.fill();
                noShadow(ctx);
                draw.led(ctx, cx, cy + press * 0.5, r * 0.55, lit, color, t);
            } else if (this.shape == "key") {
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, mix(mix(t.cap[0], color, lit * 0.55), "#ffffff", hover * 0.08));
                g.addColorStop(1, mix(t.cap[1], color, lit * 0.4));
                ctx.shadowColor = lit > 0.05 ? alpha(color, 0.6 * lit) : t.shadow;
                ctx.shadowBlur = lit > 0.05 ? 8 : 3;
                ctx.shadowOffsetY = lit > 0.05 ? 0 : 1;
                ctx.fillStyle = g;
                ctx.fillRect(0.5, 0.5 + press, w - 1, h - 2, 3);
                noShadow(ctx);
                ctx.lineWidth = 1;
                ctx.strokeStyle = "rgba(0,0,0,0.55)";
                ctx.strokeRect(0.5, 0.5 + press, w - 1, h - 2, 3);
                font(ctx, t, 10, true);
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = lit > 0.5 ? "#ffffff" : t.label;
                ctx.fillText(this.label.toUpperCase(), w / 2, h / 2 + press);
                return;
            } else {
                const bx = Math.round((w - s) / 2) + 0.5, by = 0.5;
                ctx.shadowColor = t.shadow;
                ctx.shadowBlur = 3;
                ctx.shadowOffsetY = 2 - press * 1.5;
                const g = ctx.createLinearGradient(0, by, 0, by + s);
                g.addColorStop(0, mix(mix(t.cap[0], "#8a8a8f", 0.4), "#ffffff", hover * 0.1));
                g.addColorStop(1, mix(t.cap[1], "#55555a", 0.3));
                ctx.fillStyle = g;
                ctx.fillRect(bx, by + press, s - 1, s - 1, 2);
                noShadow(ctx);
                ctx.lineWidth = 1;
                ctx.strokeStyle = "rgba(0,0,0,0.6)";
                ctx.strokeRect(bx, by + press, s - 1, s - 1, 2);
                ctx.strokeStyle = "rgba(255,255,255,0.18)";
                ctx.beginPath();
                ctx.moveTo(bx + 2, by + press + 1);
                ctx.lineTo(bx + s - 3, by + press + 1);
                ctx.stroke();
                draw.led(ctx, bx + s / 2 - 0.5, by + press + s * 0.32, s * 0.16, lit, color, t, true);
            }
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), w / 2, s + 9, mix(t.label, t.ink, hover));
            }
            if (this.focused && UI.keyboardFocus()) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = alpha(color, 0.7);
                ctx.strokeRect(1, 1, w - 2, h - 2, 3);
            }
        }
    }
    PUI.define("button", Button);

    /* }}} */
    /* {{{ <pk-meter> */

    const dbOf = (x) => x > 1e-9 ? 20 * Math.log10(x) : -200;

    /*
        Segments of LEDs: meter.input(peakL, peakR...) (linear amplitudes, at each frame or block), or meter.setDb().
        The display falls at |release| dB per second and keeps the peaks |hold| seconds.
    */
    class Meter extends Control {
        static get props() {
            return {
                channels:   { type: Number, default: 2, layout: true },
                segments:   { type: Number, default: 24 },
                floor:      { type: Number, default: -60 },
                ceil:       { type: Number, default: 6 },
                horizontal: { type: Boolean, default: false, layout: true },
                length:     { type: Number, default: 120, layout: true },
                thickness:  { type: Number, default: 5, layout: true },
                release:    { type: Number, default: 24 },
                hold:       { type: Number, default: 1.5 },
                peak:       { type: Boolean, default: true },
                screen:     { type: Boolean, default: true, layout: true }
            };
        }

        get interactive() {
            return false;
        }

        constructor(attributes) {
            super(attributes);
            this._db = [];
            this._pk = [];
            this._pkT = [];
            this._t = 0;
            this._shown = "";
            this._raf = 0;
        }

        geometry() {
            const across = this.channels * this.thickness + (this.channels - 1) * 2;
            const pad = this.screen ? 3 : 0;
            const label = this.label ? 14 : 0;
            if (this.horizontal) {
                return { pad, w: this.length + pad * 2, h: across + pad * 2, W: this.length + pad * 2, H: across + pad * 2 + label };
            }
            return { pad, w: across + pad * 2, h: this.length + pad * 2, W: Math.max(across + pad * 2, this.label ? 30 : 0),
                     H: this.length + pad * 2 + label };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.W;
            this.style.height = g.H;
        }

        /* The positions shown (0 to 1) */
        get levels() {
            return this._db.map((d) => this.posOf(d));
        }

        posOf(db) {
            return clamp01((db - this.floor) / (this.ceil - this.floor));
        }

        input(...values) {
            this.setDb(...values.map(dbOf));
        }

        setDb(...dbs) {
            const t = now() / 1000;
            const dt = this._t ? Math.min(0.5, t - this._t) : 0;
            this._t = t;
            for (let c = 0; c < this.channels; c++) {
                const input = dbs[c] === undefined ? dbs[0] : dbs[c];
                const cur = this._db[c] === undefined ? -200 : this._db[c];
                const fallen = Math.max(this.floor - 1, cur - this.release * dt);
                this._db[c] = Math.max(input === undefined ? -200 : input, fallen);
                if (this._pk[c] === undefined || this._db[c] >= this._pk[c]) {
                    this._pk[c] = this._db[c];
                    this._pkT[c] = t;
                } else if (t - this._pkT[c] > this.hold) {
                    this._pk[c] = Math.max(this._db[c], this._pk[c] - 30 * dt);
                }
            }
            this._update();
        }

        /* Repaints only when a segment changes; falls by itself when nothing comes */
        _update() {
            const segs = this.segments;
            let key = "";
            let active = false;
            for (let c = 0; c < this.channels; c++) {
                const lit = Math.round(this.posOf(this._db[c] === undefined ? -200 : this._db[c]) * segs);
                const pk = this.peak ? Math.round(this.posOf(this._pk[c] === undefined ? -200 : this._pk[c]) * segs) : 0;
                key += lit + "," + pk + ";";
                if (lit > 0 || pk > 0) {
                    active = true;
                }
            }
            if (key != this._shown) {
                this._shown = key;
                this.requestPaint();
            }
            if (active && !this._raf) {
                this._raf = setTimeout(() => {
                    this._raf = 0;
                    if (now() / 1000 - this._t > 0.03) {
                        this.setDb(-200);
                    }
                }, 33);
            }
        }

        paint(ctx) {
            const t = this.th;
            const g = this.geometry();
            const x0 = Math.round((g.W - g.w) / 2);
            if (this.screen) {
                draw.screen(ctx, x0, 0, g.w, g.h, t, 2);
            }
            const vals = [], pks = [];
            for (let c = 0; c < this.channels; c++) {
                vals.push(this.posOf(this._db[c] === undefined ? -200 : this._db[c]));
                pks.push(this.peak ? this.posOf(this._pk[c] === undefined ? -200 : this._pk[c]) : 0);
            }
            const z1 = this.posOf(-12), z2 = this.posOf(-1);
            draw.meter(ctx, x0 + g.pad, g.pad, g.w - g.pad * 2, g.h - g.pad * 2, vals, this.peak ? pks : null,
                       { segments: this.segments, zones: [z1, z2], colors: this.accent ? [this.accent, this.accent, t.meter[2]] : null }, t);
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), g.W / 2, g.h + 8, t.label, 9);
            }
        }
    }
    PUI.define("meter", Meter);

    /* }}} */
    /* {{{ <pk-vu> */

    /*
        A VU meter: vu.input(rms) with the RMS (linear) of what it measures, at each frame. The needle has the
        ballistics of a VU (300 ms to 0 VU, a slight overshoot). 0 VU is |reference| dBFS (-18 by default).
    */
    class VU extends Control {
        static get props() {
            return {
                size:      { type: Number, default: 150, layout: true },
                reference: { type: Number, default: -18 },
                face:      { type: Array, default: null }
            };
        }

        get interactive() {
            return false;
        }

        constructor(attributes) {
            super(attributes);
            this._target = 0;
            this._pos = 0;
            this._vel = 0;
            this._t = 0;
            this._raf = false;
        }

        measure() {
            this.style.width = this.size;
            this.style.height = Math.round(this.size * 0.6);
        }

        /* The position (0 to 1) of the needle */
        get needle() {
            return this._pos;
        }

        /* The level in VU (dB relative to the reference) the needle goes to */
        get vu() {
            return this._target > 0 ? 20 * Math.log10(this._target * 1.4125) : -Infinity;
        }

        input(rms) {
            const db = dbOf(rms) - this.reference;
            this._target = Math.min(1.08, Math.pow(10, db / 20) / 1.4125);
            this._animate();
        }

        _animate() {
            if (this._raf) {
                return;
            }
            this._raf = true;
            requestAnimationFrame(() => {
                this._raf = false;
                const t = now() / 1000;
                let dt = this._t ? Math.min(0.1, t - this._t) : 0.016;
                this._t = t;
                /* A second order system: about 300 ms to 99 %, ~1.5 % overshoot */
                const w = 15.5, z = 0.79;
                while (dt > 0) {
                    const h = Math.min(dt, 0.002);
                    const acc = w * w * (this._target - this._pos) - 2 * z * w * this._vel;
                    this._vel += acc * h;
                    this._pos += this._vel * h;
                    dt -= h;
                }
                const moving = Math.abs(this._target - this._pos) > 0.0005 || Math.abs(this._vel) > 0.001;
                this.requestPaint();
                if (moving) {
                    this._animate();
                } else {
                    this._t = 0;
                }
            });
        }

        paint(ctx, w, h) {
            const t = this.th;
            draw.vu(ctx, 0, 0, w, h, this._pos, { face: this.face, label: this.label || "VU" }, t);
        }
    }
    PUI.define("vu", VU);

    /* }}} */
    /* {{{ <pk-display> */

    /* A display: mode "seg7" (7 segments, |digits| cells) or "lcd" (text in a screen), |size| is the height of the text */
    class Display extends Control {
        static get props() {
            return {
                value:  { type: String, default: "" },
                digits: { type: Number, default: 4, layout: true },
                mode:   { type: String, default: "seg7", layout: true },
                size:   { type: Number, default: 22, layout: true },
                color:  { type: String, default: "" },
                chars:  { type: Number, default: 12, layout: true },
                align:  { type: String, default: "center" }
            };
        }

        static get textProp() {
            return "value";
        }

        get interactive() {
            return false;
        }

        measure() {
            const s = this.size;
            if (this.mode == "lcd") {
                const cw = UI.measureText("0", { fontSize: s, fontFamily: this.th.mono });
                this.style.width = Math.ceil(cw * this.chars + s * 1.2);
                this.style.height = Math.ceil(s * 1.7);
            } else {
                this.style.width = Math.ceil(draw.seg7Width(s, this.digits) + s * 0.9);
                this.style.height = Math.ceil(s * 1.7);
            }
        }

        paint(ctx, w, h) {
            const t = this.th;
            const color = this.color || t.screenInk;
            draw.screen(ctx, 0, 0, w, h, t, 4);
            const s = this.size;
            if (this.mode == "lcd") {
                ctx.save();
                font(ctx, t, s, false, t.mono);
                ctx.textBaseline = "middle";
                ctx.textAlign = this.align;
                const x = this.align == "left" ? s * 0.6 : this.align == "right" ? w - s * 0.6 : w / 2;
                ctx.fillStyle = alpha(color, 0.07);
                ctx.fillText("8".repeat(Math.max(0, this.chars)), this.align == "center" ? w / 2 : x, h / 2 + 0.5);
                ctx.shadowColor = color;
                ctx.shadowBlur = s * 0.4;
                ctx.fillStyle = color;
                ctx.fillText(this.value, x, h / 2 + 0.5);
                ctx.restore();
            } else {
                const tw = draw.seg7Width(s, this.digits);
                draw.seg7(ctx, Math.round((w - tw) / 2), Math.round((h - s) / 2), s, this.value, { digits: this.digits, color }, t);
            }
            /* The glass */
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "rgba(255,255,255,0.06)");
            g.addColorStop(0.5, "rgba(255,255,255,0.0)");
            ctx.fillStyle = g;
            ctx.fillRect(1, 1, w - 2, h / 2, 3);
        }
    }
    PUI.define("display", Display);

    /* }}} */
    /* {{{ <pk-keyboard> */

    /* The keys of the computer, as two octaves of a keyboard: A W S E D F T G Y H U J K O L P ; (Z and X: octave) */
    const COMPUTER_KEYS = { 65: 0, 87: 1, 83: 2, 69: 3, 68: 4, 70: 5, 84: 6, 71: 7, 89: 8, 72: 9, 85: 10, 74: 11,
                            75: 12, 79: 13, 76: 14, 80: 15, 186: 16, 59: 16 };
    PUI.COMPUTER_KEYS = COMPUTER_KEYS;

    /*
        A keyboard of |keys| keys from |low| (MIDI). The mouse plays it (glides from key to key, the velocity grows
        toward the front of a key), and the computer keys when computerKeys is true (|base| is the note of A).
        Events "noteon" { note, velocity } and "noteoff" { note }. keyboard.show(note, on) lights a key played from
        elsewhere (a sequencer, MIDI) without any event.
    */
    class Keyboard extends Control {
        static get props() {
            return {
                low:          { type: Number, default: 48, layout: true },
                keys:         { type: Number, default: 25, layout: true },
                keyWidth:     { type: Number, default: 22, layout: true },
                keyHeight:    { type: Number, default: 96, layout: true },
                computerKeys: { type: Boolean, default: false },
                base:         { type: Number, default: 60 },
                labels:       { type: Boolean, default: true }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this._down = new Map();      // note -> velocity, what is lit
            this._mouseNote = -1;
            this._typed = new Map();     // keyCode -> note
            this._shown = new Set();
            this._layout = null;
            window.on("keydown", (e) => this._key(e, true));
            window.on("keyup", (e) => this._key(e, false));
        }

        cursorStyle() {
            return "pointer";
        }

        get keyLayout() {
            if (!this._layout || this._layout.key != this.low + "/" + this.keys + "/" + this.keyWidth + "/" + this.keyHeight) {
                this._layout = draw.keyboardLayout(this.low, this.keys, this.keyWidth, this.keyHeight);
                this._layout.key = this.low + "/" + this.keys + "/" + this.keyWidth + "/" + this.keyHeight;
            }
            return this._layout;
        }

        measure() {
            const l = this.keyLayout;
            this.style.width = l.width;
            this.style.height = l.height;
        }

        /* The notes held (by the mouse, the keys of the computer, or shown) */
        get held() {
            return Array.from(this._down.keys());
        }

        noteOn(note, velocity = 0.8) {
            if (this._down.has(note) && !this._shown.has(note)) {
                return;
            }
            this._shown.delete(note);
            this._down.set(note, velocity);
            this.requestPaint();
            this.emit("noteon", { note, velocity });
        }

        noteOff(note) {
            if (!this._down.has(note)) {
                return;
            }
            this._down.delete(note);
            this.requestPaint();
            this.emit("noteoff", { note });
        }

        allOff() {
            for (const n of Array.from(this._down.keys())) {
                if (!this._shown.has(n)) {
                    this.noteOff(n);
                }
            }
        }

        show(note, on, velocity = 0.8) {
            if (on) {
                if (!this._down.has(note)) {
                    this._shown.add(note);
                    this._down.set(note, velocity);
                    this.requestPaint();
                }
            } else if (this._shown.has(note)) {
                this._shown.delete(note);
                this._down.delete(note);
                this.requestPaint();
            }
        }

        _velocityAt(k, y) {
            return Math.round(clamp(0.3 + 0.7 * (y / k.h), 0.05, 1) * 100) / 100;
        }

        onPointerDown(e) {
            this._x0 = e.layerX;
            this._y0 = e.layerY;
            const k = draw.keyAt(this.keyLayout, e.layerX, e.layerY);
            if (k) {
                this._mouseNote = k.note;
                this.noteOn(k.note, this._velocityAt(k, e.layerY));
            }
        }

        onPointerMove(dx, dy) {
            const x = this._x0 + dx, y = this._y0 + dy;
            const k = draw.keyAt(this.keyLayout, x, y);
            const note = k ? k.note : -1;
            if (note != this._mouseNote) {
                if (this._mouseNote >= 0) {
                    this.noteOff(this._mouseNote);
                }
                this._mouseNote = note;
                if (k) {
                    this.noteOn(note, this._velocityAt(k, y));
                }
            }
        }

        onPointerUp() {
            if (this._mouseNote >= 0) {
                this.noteOff(this._mouseNote);
                this._mouseNote = -1;
            }
        }

        onPress() {}

        _key(e, down) {
            if (!this.computerKeys || this.disabled) {
                return;
            }
            if (e.ctrlKey || e.altKey || e.metaKey) {
                return;
            }
            const code = e.keyCode;
            if (down && (code == 90 || code == 88)) {
                this.base = clamp(this.base + (code == 90 ? -12 : 12), 0, 108);
                return;
            }
            const semi = COMPUTER_KEYS[code];
            if (semi === undefined) {
                return;
            }
            if (down) {
                if (this._typed.has(code)) {
                    return;
                }
                const note = this.base + semi;
                this._typed.set(code, note);
                this.noteOn(note, e.shiftKey ? 1 : 0.8);
            } else {
                const note = this._typed.get(code);
                this._typed.delete(code);
                if (note !== undefined) {
                    this.noteOff(note);
                }
            }
        }

        paint(ctx) {
            const t = this.th;
            const down = new Map();
            for (const [n, v] of this._down) {
                down.set(n, 0.55 + 0.45 * v);
            }
            draw.keyboard(ctx, 0, 0, this.keyLayout, down, { accent: this.accent, labels: this.labels }, t);
        }
    }
    PUI.define("keyboard", Keyboard);

    /* }}} */
    /* {{{ Drawing: screws, wood, tubes */

    /* A screw head of radius |r|, its slot turned by |angle| */
    draw.screw = function(ctx, x, y, r, angle = 0.6, t = PUI.getTheme()) {
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        disc(ctx, x, y + 0.6, r + 1);
        ctx.fill();
        const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.5, r * 0.1, x, y, r);
        g.addColorStop(0, "#d9dce1");
        g.addColorStop(0.6, "#7d8189");
        g.addColorStop(1, "#3a3d43");
        ctx.fillStyle = g;
        disc(ctx, x, y, r);
        ctx.fill();
        const c = Math.cos(angle) * r * 0.75, s = Math.sin(angle) * r * 0.75;
        line(ctx, x - c, y - s, x + c, y + s, Math.max(1, r * 0.28), "rgba(20,20,22,0.85)", "butt");
        line(ctx, x - c + 0.5, y - s + 0.8, x + c + 0.5, y + s + 0.8, 0.6, "rgba(255,255,255,0.35)", "butt");
    };

    /* A cheek of wood in |x, y, w, h|: the grain runs along the length */
    draw.wood = function(ctx, x, y, w, h, seed = 1) {
        ctx.save();
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, "#4a2614");
        g.addColorStop(0.25, "#7a4324");
        g.addColorStop(0.6, "#8c5230");
        g.addColorStop(1, "#5a2f18");
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h, 3);
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        let rnd = seed * 9301 + 49297;
        const rand = () => {
            rnd = (rnd * 9301 + 49297) % 233280;
            return rnd / 233280;
        };
        const lines = Math.max(4, Math.round(w / 2.2));
        for (let i = 0; i < lines; i++) {
            const lx = x + (i + rand() * 0.6) * (w / lines);
            const amp = 0.6 + rand() * 1.6, freq = 0.004 + rand() * 0.01, ph = rand() * 6;
            ctx.beginPath();
            for (let yy = 0; yy <= h; yy += 12) {
                const px = lx + Math.sin(yy * freq + ph) * amp + Math.sin(yy * freq * 3.1 + ph) * amp * 0.3;
                if (yy == 0) ctx.moveTo(px, y + yy);
                else ctx.lineTo(px, y + yy);
            }
            ctx.lineWidth = 0.6 + rand() * 1.1;
            ctx.strokeStyle = rand() > 0.5 ? "rgba(40,16,6,0.35)" : "rgba(170,110,70,0.18)";
            ctx.stroke();
        }
        const sh = ctx.createLinearGradient(x, 0, x + w, 0);
        sh.addColorStop(0, "rgba(255,220,180,0.18)");
        sh.addColorStop(0.15, "rgba(255,220,180,0)");
        sh.addColorStop(0.85, "rgba(0,0,0,0)");
        sh.addColorStop(1, "rgba(0,0,0,0.35)");
        ctx.fillStyle = sh;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
    };

    /*
        A tube behind a window with a mesh: |glow| 0 (cold) to 1 (hot, the filament and the plates lit in |color|)
        in |x, y, w, h| (a capsule)
    */
    draw.tube = function(ctx, x, y, w, h, glow, color, t = PUI.getTheme()) {
        const r = w / 2;
        const cx = x + r;
        const capsule = () => {
            ctx.beginPath();
            ctx.arc(cx, y + r, r, PI, TAU);
            ctx.lineTo(x + w, y + h - r);
            ctx.arc(cx, y + h - r, r, 0, PI);
            ctx.closePath();
        };
        ctx.save();
        /* The bezel */
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.save();
        ctx.translate(0, 1.5);
        capsule();
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = "#020203";
        capsule();
        ctx.fill();
        capsule();
        ctx.clip();
        const g = clamp01(glow);
        /* The glow of the tube */
        const halo = ctx.createRadialGradient(cx, y + h * 0.55, 1, cx, y + h * 0.55, h * 0.6);
        halo.addColorStop(0, alpha(color, 0.25 + 0.6 * g));
        halo.addColorStop(0.5, alpha(color, 0.06 + 0.25 * g));
        halo.addColorStop(1, alpha(color, 0));
        ctx.fillStyle = halo;
        ctx.fillRect(x, y, w, h);
        /* The glass bulb and the plates */
        const bw = w * 0.56, bx = cx - bw / 2, by = y + h * 0.12, bh = h * 0.8;
        ctx.strokeStyle = alpha("#ffffff", 0.12 + 0.1 * g);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, by + bw / 2, bw / 2, PI, TAU);
        ctx.lineTo(bx + bw, by + bh);
        ctx.lineTo(bx, by + bh);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = alpha(mix("#202226", color, 0.3 * g), 0.9);
        ctx.fillRect(cx - bw * 0.3, by + bh * 0.3, bw * 0.6, bh * 0.45, 1);
        ctx.shadowColor = color;
        ctx.shadowBlur = 6 + 10 * g;
        line(ctx, cx, by + bh * 0.22, cx, by + bh * 0.8, 1.6, mix("#552", mix(color, "#ffffff", 0.5), 0.3 + 0.7 * g));
        noShadow(ctx);
        /* The mesh */
        ctx.beginPath();
        const step = Math.max(5, w / 6);
        for (let d = -h; d < w + h; d += step) {
            ctx.moveTo(x + d, y);
            ctx.lineTo(x + d + h * 0.6, y + h);
            ctx.moveTo(x + d + h * 0.6, y);
            ctx.lineTo(x + d, y + h);
        }
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "rgba(10,10,12,0.85)";
        ctx.stroke();
        ctx.lineWidth = 0.5;
        ctx.strokeStyle = alpha(mix("#9aa0aa", color, 0.5 * g), 0.35);
        ctx.stroke();
        ctx.restore();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(0,0,0,0.8)";
        capsule();
        ctx.stroke();
    };

    /* }}} */
    /* {{{ <pk-panel>, <pk-tube> */

    /*
        A panel: the background of a plugin or of a part of it, a container laid out as any element.
            look     "rack" (brushed, screws in the corners), "module" (rounded, tinted with |tint|), "flat"
            title    written at the top left (the content is moved under it)
            screws   true: screws in the corners
            cheeks   true: wood on the left and the right
        Its theme (theme="...") is the one of the elements in it that have none.
    */
    class Panel extends Control {
        static get props() {
            return {
                look:   { type: String, default: "flat", layout: true },
                title:  { type: String, default: "", layout: true },
                tint:   { type: String, default: "" },
                screws: { type: Boolean, default: false, layout: true },
                cheeks: { type: Boolean, default: false, layout: true },
                radius: { type: Number, default: 6 }
            };
        }

        get interactive() {
            return false;
        }

        get pkTheme() {
            return this.theme;
        }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 1;
        }

        measure() {
            const cheek = this.cheeks ? 20 : 0;
            const pad = this.screws ? 18 : 10;
            this.style.paddingLeft = cheek + pad;
            this.style.paddingRight = cheek + pad;
            this.style.paddingTop = (this.title ? 26 : 0) + pad;
            this.style.paddingBottom = pad;
        }

        propChanged(name) {
            if (name == "theme") {
                /* What is in it changes with it */
                const walk = (el) => {
                    for (const c of el.getChildren ? el.getChildren() : []) {
                        if (c instanceof UI.Component) {
                            c.measure();
                            c.requestPaint();
                        }
                        walk(c);
                    }
                };
                walk(this);
            }
        }

        paint(ctx, w, h) {
            const t = this.th;
            const cheek = this.cheeks ? 20 : 0;
            const x = cheek, pw = w - cheek * 2;
            const rad = this.look == "rack" ? 2 : this.radius;
            if (this.cheeks) {
                draw.wood(ctx, 0, 0, cheek + 6, h, 3);
                draw.wood(ctx, w - cheek - 6, 0, cheek + 6, h, 7);
            }
            const base = this.tint ? mix(t.panel, this.tint, 0.55) : t.panel;
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, this.tint ? mix(base, "#ffffff", 0.08) : t.panelHi);
            g.addColorStop(1, this.tint ? mix(base, "#000000", 0.25) : t.panelLo);
            ctx.shadowColor = "rgba(0,0,0,0.45)";
            ctx.shadowBlur = this.cheeks ? 6 : 0;
            ctx.fillStyle = g;
            ctx.fillRect(x, 0, pw, h, rad);
            noShadow(ctx);
            if (this.look == "rack") {
                /* Brushed: fine horizontal lines */
                ctx.save();
                ctx.beginPath();
                ctx.rect(x, 0, pw, h);
                ctx.clip();
                let rnd = 17;
                ctx.lineWidth = 1;
                for (let yy = 0.5; yy < h; yy += 2) {
                    rnd = (rnd * 9301 + 49297) % 233280;
                    const a = (rnd / 233280) * 0.035;
                    ctx.strokeStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
                    ctx.beginPath();
                    ctx.moveTo(x, yy);
                    ctx.lineTo(x + pw, yy);
                    ctx.stroke();
                }
                ctx.restore();
            }
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,0.10)";
            ctx.beginPath();
            ctx.moveTo(x + rad, 0.5);
            ctx.lineTo(x + pw - rad, 0.5);
            ctx.stroke();
            ctx.strokeStyle = "rgba(0,0,0,0.5)";
            ctx.strokeRect(x + 0.5, 0.5, pw - 1, h - 1, rad);
            if (this.screws) {
                const sr = 5;
                const pts = [[x + 9, 9], [x + pw - 9, 9], [x + 9, h - 9], [x + pw - 9, h - 9]];
                pts.forEach((p, i) => draw.screw(ctx, p[0], p[1], sr, 0.4 + i * 1.3, t));
            }
            if (this.title) {
                const px = x + (this.screws ? 22 : 12);
                font(ctx, t, 12, true);
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.fillStyle = t.ink;
                ctx.fillText(this.title.toUpperCase(), px, (this.screws ? 18 : 10) + 9);
                const tw = ctx.measureText(this.title.toUpperCase()).width;
                ctx.fillStyle = alpha(this.tint || t.value, 0.8);
                ctx.fillRect(px + tw + 10, (this.screws ? 18 : 10) + 8.5, Math.max(0, pw - (px - x) - tw - 10 - (this.screws ? 22 : 12)), 1);
            }
        }
    }
    PUI.define("panel", Panel);

    /* A tube window: |glow| 0 to 1, set at each frame from a level to make it breathe */
    class Tube extends Control {
        static get props() {
            return {
                glow:  { type: Number, default: 0.6 },
                color: { type: String, default: "" },
                size:  { type: Number, default: 90, layout: true }
            };
        }
        get interactive() {
            return false;
        }
        measure() {
            this.style.width = Math.round(this.size * 0.5);
            this.style.height = this.size;
        }
        paint(ctx, w, h) {
            const t = this.th;
            draw.tube(ctx, 1, 1, w - 2, h - 3, this.glow, this.color || t.led, t);
        }
    }
    PUI.define("tube", Tube);

    /* }}} */
    /* {{{ Cables and jacks */

    /*
        A cable that sags and swings: a rope of |n| points (Verlet), its two ends pinned where they are plugged.
        rope.setEnds(ax, ay, bx, by), then rope.step(dt) at each frame while rope.moving; draw.cable() draws it.
    */
    class Rope {
        constructor(n = 18, slack = 1.15) {
            this.n = n;
            this.slack = slack;
            this.x = new Float32Array(n);
            this.y = new Float32Array(n);
            this.px = new Float32Array(n);
            this.py = new Float32Array(n);
            this.placed = false;
            this.moving = true;
            this.gravity = 1400;
        }

        /* Where it hangs at rest, roughly: a parabola under the chord */
        place(ax, ay, bx, by) {
            const n = this.n;
            const d = Math.hypot(bx - ax, by - ay);
            const sag = Math.sqrt(Math.max(0, (this.slack * this.slack - 1))) * d * 0.45 + 12;
            for (let i = 0; i < n; i++) {
                const s = i / (n - 1);
                this.x[i] = this.px[i] = ax + (bx - ax) * s;
                this.y[i] = this.py[i] = ay + (by - ay) * s + sag * 4 * s * (1 - s);
            }
            this.placed = true;
            this.moving = true;
        }

        setEnds(ax, ay, bx, by) {
            if (!this.placed) {
                this.place(ax, ay, bx, by);
            }
            const n = this.n - 1;
            if (this.x[0] != ax || this.y[0] != ay || this.x[n] != bx || this.y[n] != by) {
                this.moving = true;
            }
            this.x[0] = ax;
            this.y[0] = ay;
            this.x[n] = bx;
            this.y[n] = by;
        }

        /* Moves it by |dt| seconds; returns how much it moved (it is at rest under 0.05) */
        step(dt) {
            const n = this.n, x = this.x, y = this.y, px = this.px, py = this.py;
            dt = Math.min(dt, 1 / 30);
            let motion = 0;
            const g = this.gravity * dt * dt;
            for (let i = 1; i < n - 1; i++) {
                const vx = (x[i] - px[i]) * 0.97, vy = (y[i] - py[i]) * 0.97;
                px[i] = x[i];
                py[i] = y[i];
                x[i] += vx;
                y[i] += vy + g;
                motion += Math.abs(vx) + Math.abs(vy);
            }
            const ax = x[0], ay = y[0], bx = x[n - 1], by = y[n - 1];
            const rest = Math.max(4, Math.hypot(bx - ax, by - ay) * this.slack + 30) / (n - 1);
            for (let it = 0; it < 14; it++) {
                for (let i = 0; i < n - 1; i++) {
                    const dx = x[i + 1] - x[i], dy = y[i + 1] - y[i];
                    const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
                    const diff = (d - rest) / d * 0.5;
                    const ox = dx * diff, oy = dy * diff;
                    if (i > 0) {
                        x[i] += ox;
                        y[i] += oy;
                    }
                    if (i + 1 < n - 1) {
                        x[i + 1] -= ox;
                        y[i + 1] -= oy;
                    }
                }
            }
            this.moving = motion > 0.05 * n;
            return motion;
        }

        /* Moves its middle (a pull, a pluck) */
        kick(vx, vy) {
            for (let i = 1; i < this.n - 1; i++) {
                const s = Math.sin(PI * i / (this.n - 1));
                this.px[i] -= vx * s;
                this.py[i] -= vy * s;
            }
            this.moving = true;
        }
    }
    PUI.Rope = Rope;

    /* A cable along |xs|, |ys| (a Rope, or arrays): a smooth line with its shadow, a body and a gloss */
    draw.cable = function(ctx, xs, ys, color, width = 5, o = {}) {
        const n = xs.length;
        if (n < 2) {
            return;
        }
        const path = (dx, dy) => {
            ctx.beginPath();
            ctx.moveTo(xs[0] + dx, ys[0] + dy);
            for (let i = 1; i < n - 1; i++) {
                const mx = (xs[i] + xs[i + 1]) / 2, my = (ys[i] + ys[i + 1]) / 2;
                ctx.quadraticCurveTo(xs[i] + dx, ys[i] + dy, mx + dx, my + dy);
            }
            ctx.lineTo(xs[n - 1] + dx, ys[n - 1] + dy);
        };
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (o.shadow !== false) {
            path(2, 5);
            ctx.lineWidth = width + 1;
            ctx.strokeStyle = "rgba(0,0,0,0.28)";
            ctx.stroke();
        }
        path(0, 0);
        ctx.lineWidth = width + 1.5;
        ctx.strokeStyle = mix(color, "#000000", 0.55);
        ctx.stroke();
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        if (o.glow) {
            ctx.shadowColor = color;
            ctx.shadowBlur = o.glow;
        }
        ctx.stroke();
        noShadow(ctx);
        path(-width * 0.18, -width * 0.22);
        ctx.lineWidth = Math.max(1, width * 0.28);
        ctx.strokeStyle = alpha("#ffffff", 0.35);
        ctx.stroke();
        /* The signal that runs along it */
        if (o.flow !== undefined && o.level > 0.001) {
            const i = Math.floor(clamp01(o.flow) * (n - 1));
            const s = clamp01(o.flow) * (n - 1) - i;
            const fx = xs[i] + (xs[Math.min(n - 1, i + 1)] - xs[i]) * s, fy = ys[i] + (ys[Math.min(n - 1, i + 1)] - ys[i]) * s;
            ctx.fillStyle = alpha("#ffffff", Math.min(0.9, 0.3 + o.level * 2));
            ctx.shadowColor = color;
            ctx.shadowBlur = 8;
            disc(ctx, fx, fy, width * 0.45);
            ctx.fill();
            noShadow(ctx);
        }
    };

    /* A jack socket of radius |r|; |lit| 0 to 1 rings it in |color| (something plugged, signal) */
    draw.jack = function(ctx, x, y, r, color, lit = 0, t = PUI.getTheme()) {
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        disc(ctx, x, y + 0.8, r + 1.5);
        ctx.fill();
        const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.5, r * 0.1, x, y, r);
        g.addColorStop(0, "#e6e8ec");
        g.addColorStop(0.7, "#8a8e96");
        g.addColorStop(1, "#4a4e55");
        ctx.fillStyle = g;
        disc(ctx, x, y, r);
        ctx.fill();
        ctx.fillStyle = "#050506";
        disc(ctx, x, y, r * 0.52);
        ctx.fill();
        if (lit > 0) {
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = alpha(color, 0.35 + 0.65 * clamp01(lit));
            ctx.shadowColor = color;
            ctx.shadowBlur = 6 * clamp01(lit);
            disc(ctx, x, y, r + 2.5);
            ctx.stroke();
            noShadow(ctx);
        }
    };

    /* The plug at the end of a cable, pointing along |angle| */
    draw.plug = function(ctx, x, y, angle, color, r = 6) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.fillRect(-r * 0.2, -r * 0.75 + 2, r * 2.6, r * 1.5, r * 0.4);
        const g = ctx.createLinearGradient(0, -r, 0, r);
        g.addColorStop(0, mix(color, "#ffffff", 0.35));
        g.addColorStop(0.5, color);
        g.addColorStop(1, mix(color, "#000000", 0.45));
        ctx.fillStyle = g;
        ctx.fillRect(r * 0.5, -r * 0.75, r * 2, r * 1.5, r * 0.35);
        ctx.fillStyle = "#c9ccd2";
        ctx.fillRect(-r * 0.3, -r * 0.35, r * 0.9, r * 0.7, 1);
        ctx.restore();
    };

    /* }}} */
    /* {{{ Scope, spectrum, XY */

    /* A waveform (|data| from -1 to 1) on a screen in |x, y, w, h| */
    draw.scope = function(ctx, x, y, w, h, data, o = {}, t = PUI.getTheme()) {
        const color = o.color || t.screenInk;
        if (o.screen !== false) {
            draw.screen(ctx, x, y, w, h, t, 3);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        /* The grid */
        ctx.lineWidth = 1;
        ctx.strokeStyle = alpha(color, 0.08);
        ctx.beginPath();
        for (let i = 1; i < 4; i++) {
            const gx = Math.round(x + w * i / 4) + 0.5;
            ctx.moveTo(gx, y);
            ctx.lineTo(gx, y + h);
        }
        ctx.moveTo(x, Math.round(y + h / 2) + 0.5);
        ctx.lineTo(x + w, Math.round(y + h / 2) + 0.5);
        ctx.stroke();
        const n = data ? data.length : 0;
        if (n > 1) {
            const gain = o.gain || 1;
            const mid = y + h / 2, amp = h / 2 - 2;
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const px = x + (i / (n - 1)) * w;
                const py = mid - clamp(data[i] * gain, -1, 1) * amp;
                if (i == 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.lineJoin = "round";
            ctx.lineWidth = o.width || 1.5;
            ctx.strokeStyle = color;
            ctx.shadowColor = color;
            ctx.shadowBlur = o.glow === undefined ? 6 : o.glow;
            ctx.stroke();
            noShadow(ctx);
        }
        ctx.restore();
    };

    /*
        A spectrum: |db| the level of each bin of an FFT (dB, bin i at i * sampleRate / (2 * (db.length - 1))... or
        simply i / (length - 1) of Nyquist), drawn on a log axis from |fmin| to |fmax| in |x, y, w, h|. |peaks|, if
        given, the same for a held line.
    */
    draw.spectrum = function(ctx, x, y, w, h, db, sampleRate, o = {}, t = PUI.getTheme()) {
        const color = o.color || t.value;
        const floor = o.floor === undefined ? -90 : o.floor, ceil = o.ceil === undefined ? 0 : o.ceil;
        const fmin = o.fmin || 20, fmax = Math.min(o.fmax || 20000, sampleRate / 2);
        if (o.screen !== false) {
            draw.screen(ctx, x, y, w, h, t, 3);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        const xOf = (f) => x + Math.log(f / fmin) / Math.log(fmax / fmin) * w;
        const yOf = (v) => y + h - clamp01((v - floor) / (ceil - floor)) * h;
        /* The grid: decades and every 12 dB */
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
            if (f > fmin && f < fmax) {
                const gx = Math.round(xOf(f)) + 0.5;
                ctx.moveTo(gx, y);
                ctx.lineTo(gx, y + h);
            }
        }
        for (let v = ceil - 12; v > floor; v -= 12) {
            const gy = Math.round(yOf(v)) + 0.5;
            ctx.moveTo(x, gy);
            ctx.lineTo(x + w, gy);
        }
        ctx.strokeStyle = alpha(t.ink, 0.07);
        ctx.stroke();
        if (o.labels !== false && h > 50) {
            font(ctx, t, 8);
            ctx.fillStyle = alpha(t.ink, 0.35);
            ctx.textAlign = "left";
            ctx.textBaseline = "top";
            for (const [f, s] of [[100, "100"], [1000, "1k"], [10000, "10k"]]) {
                if (f > fmin && f < fmax) {
                    ctx.fillText(s, xOf(f) + 2, y + 2);
                }
            }
        }
        const curve = (data) => {
            const n = data.length;
            const nyq = sampleRate / 2;
            const cols = Math.max(2, Math.round(w / 2));
            const pts = [];
            for (let c = 0; c <= cols; c++) {
                const f0 = fmin * Math.pow(fmax / fmin, (c - 0.5) / cols);
                const f1 = fmin * Math.pow(fmax / fmin, (c + 0.5) / cols);
                let b0 = Math.floor(f0 / nyq * (n - 1)), b1 = Math.ceil(f1 / nyq * (n - 1));
                b0 = clamp(b0, 0, n - 1);
                b1 = clamp(b1, b0, n - 1);
                let v = -200;
                if (b1 - b0 <= 1) {
                    /* Fewer bins than columns: interpolated */
                    const fb = Math.sqrt(f0 * f1) / nyq * (n - 1);
                    const i = clamp(Math.floor(fb), 0, n - 2), s = fb - i;
                    v = data[i] + (data[i + 1] - data[i]) * clamp01(s);
                } else {
                    for (let b = b0; b <= b1; b++) {
                        if (data[b] > v) v = data[b];
                    }
                }
                pts.push(x + (c / cols) * w, yOf(v));
            }
            return pts;
        };
        if (db && db.length > 2) {
            const pts = curve(db);
            ctx.beginPath();
            ctx.moveTo(pts[0], y + h);
            for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
            ctx.lineTo(pts[pts.length - 2], y + h);
            ctx.closePath();
            const g = ctx.createLinearGradient(0, y, 0, y + h);
            g.addColorStop(0, alpha(color, 0.45));
            g.addColorStop(1, alpha(color, 0.03));
            ctx.fillStyle = g;
            ctx.fill();
            ctx.beginPath();
            for (let i = 0; i < pts.length; i += 2) {
                if (i == 0) ctx.moveTo(pts[i], pts[i + 1]);
                else ctx.lineTo(pts[i], pts[i + 1]);
            }
            ctx.lineWidth = 1.5;
            ctx.lineJoin = "round";
            ctx.strokeStyle = color;
            ctx.shadowColor = color;
            ctx.shadowBlur = 5;
            ctx.stroke();
            noShadow(ctx);
        }
        if (o.peaks && o.peaks.length > 2) {
            const pts = curve(o.peaks);
            ctx.beginPath();
            for (let i = 0; i < pts.length; i += 2) {
                if (i == 0) ctx.moveTo(pts[i], pts[i + 1]);
                else ctx.lineTo(pts[i], pts[i + 1]);
            }
            ctx.lineWidth = 1;
            ctx.strokeStyle = alpha(t.ink, 0.45);
            ctx.stroke();
        }
        ctx.restore();
    };

    /* An XY pad in |x, y, w, h|, the point at |px|, |py| (0 to 1, y up), with an optional trail [x0, y0, x1, y1...] */
    draw.xy = function(ctx, x, y, w, h, px, py, o = {}, t = PUI.getTheme()) {
        const color = o.accent || t.value;
        draw.screen(ctx, x, y, w, h, t, 4);
        ctx.lineWidth = 1;
        ctx.strokeStyle = alpha(color, 0.1);
        ctx.beginPath();
        for (let i = 1; i < 8; i++) {
            const gx = Math.round(x + w * i / 8) + 0.5, gy = Math.round(y + h * i / 8) + 0.5;
            ctx.moveTo(gx, y + 2);
            ctx.lineTo(gx, y + h - 2);
            ctx.moveTo(x + 2, gy);
            ctx.lineTo(x + w - 2, gy);
        }
        ctx.stroke();
        const cx = x + clamp01(px) * w, cy = y + (1 - clamp01(py)) * h;
        ctx.strokeStyle = alpha(color, 0.35);
        ctx.beginPath();
        ctx.moveTo(Math.round(cx) + 0.5, y + 2);
        ctx.lineTo(Math.round(cx) + 0.5, y + h - 2);
        ctx.moveTo(x + 2, Math.round(cy) + 0.5);
        ctx.lineTo(x + w - 2, Math.round(cy) + 0.5);
        ctx.stroke();
        const trail = o.trail;
        if (trail && trail.length >= 4) {
            for (let i = 2; i < trail.length; i += 2) {
                ctx.strokeStyle = alpha(color, 0.5 * i / trail.length);
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(x + trail[i - 2] * w, y + (1 - trail[i - 1]) * h);
                ctx.lineTo(x + trail[i] * w, y + (1 - trail[i + 1]) * h);
                ctx.stroke();
            }
        }
        const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, 22);
        halo.addColorStop(0, alpha(color, 0.55));
        halo.addColorStop(1, alpha(color, 0));
        ctx.fillStyle = halo;
        ctx.fillRect(cx - 22, cy - 22, 44, 44);
        ctx.fillStyle = "#ffffff";
        disc(ctx, cx, cy, 5);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        disc(ctx, cx, cy, 7.5);
        ctx.stroke();
    };

    /* <pk-scope w h color gain>: scope.input(Float32Array or array from -1 to 1) */
    class Scope extends Control {
        static get props() {
            return {
                w:     { type: Number, default: 200, layout: true },
                h:     { type: Number, default: 70, layout: true },
                color: { type: String, default: "" },
                gain:  { type: Number, default: 1 }
            };
        }
        get interactive() {
            return false;
        }
        constructor(attributes) {
            super(attributes);
            this.data = null;
        }
        measure() {
            this.style.width = this.w;
            this.style.height = this.h;
        }
        input(data) {
            this.data = data;
            this.requestPaint();
        }
        paint(ctx, w, h) {
            draw.scope(ctx, 0, 0, w, h, this.data, { color: this.color, gain: this.gain }, this.th);
        }
    }
    PUI.define("scope", Scope);

    /*
        <pk-spectrum w h color floor ceil>: spectrum.input(dbArray, sampleRate) with the levels of the bins of an
        FFT (dB, from 0 Hz to Nyquist); the peaks are held and fall at |fall| dB per second
    */
    class Spectrum extends Control {
        static get props() {
            return {
                w:     { type: Number, default: 300, layout: true },
                h:     { type: Number, default: 110, layout: true },
                color: { type: String, default: "" },
                floor: { type: Number, default: -90 },
                ceil:  { type: Number, default: 0 },
                fall:  { type: Number, default: 18 },
                hold:  { type: Boolean, default: true }
            };
        }
        get interactive() {
            return false;
        }
        constructor(attributes) {
            super(attributes);
            this.db = null;
            this.peaks = null;
            this.sampleRate = 48000;
            this._t = 0;
        }
        measure() {
            this.style.width = this.w;
            this.style.height = this.h;
        }
        input(db, sampleRate = this.sampleRate) {
            this.sampleRate = sampleRate;
            this.db = db;
            if (this.hold) {
                const t = now() / 1000, dt = this._t ? Math.min(0.5, t - this._t) : 0;
                this._t = t;
                if (!this.peaks || this.peaks.length != db.length) {
                    this.peaks = Float32Array.from(db);
                } else {
                    const p = this.peaks, f = this.fall * dt;
                    for (let i = 0; i < p.length; i++) {
                        p[i] = Math.max(db[i], p[i] - f);
                    }
                }
            }
            this.requestPaint();
        }
        paint(ctx, w, h) {
            draw.spectrum(ctx, 0, 0, w, h, this.db, this.sampleRate,
                          { color: this.color, floor: this.floor, ceil: this.ceil, peaks: this.hold ? this.peaks : null }, this.th);
        }
    }
    PUI.define("spectrum", Spectrum);

    /* <pk-xy w h x y label>: drag the point; "input" { x, y } (0 to 1, y up), "commit" at the end */
    class XY extends Control {
        static get props() {
            return {
                w:     { type: Number, default: 140, layout: true },
                h:     { type: Number, default: 140, layout: true },
                x:     { type: Number, default: 0.5 },
                y:     { type: Number, default: 0.5 },
                trail: { type: Boolean, default: true }
            };
        }
        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this._trail = [];
            this._fade = 0;
        }
        measure() {
            this.style.width = this.w;
            this.style.height = this.h + (this.label ? 14 : 0);
        }
        _at(lx, ly) {
            const x = clamp01(lx / this.w), y = clamp01(1 - ly / this.h);
            if (x !== this.x || y !== this.y) {
                this.x = x;
                this.y = y;
                if (this.trail) {
                    this._trail.push(x, y);
                    if (this._trail.length > 40) this._trail.splice(0, 2);
                }
                this.emit("input", { x, y });
            }
        }
        onPointerDown(e) {
            this._x0 = e.layerX;
            this._y0 = e.layerY;
            this._trail.length = 0;
            this._at(e.layerX, e.layerY);
        }
        onPointerMove(dx, dy, e) {
            const fine = s_Shift || (e && e.shiftKey) ? 0.2 : 1;
            this._at(this._x0 + dx * fine, this._y0 + dy * fine);
        }
        onPointerUp() {
            this.emit("commit", { x: this.x, y: this.y });
            /* The trail fades */
            const fade = () => {
                if (this._trail.length && !this.pressed) {
                    this._trail.splice(0, 2);
                    this.requestPaint();
                    setTimeout(fade, 30);
                }
            };
            setTimeout(fade, 30);
        }
        onPress() {}
        paint(ctx, w) {
            const t = this.th;
            draw.xy(ctx, 0, 0, this.w, this.h, this.x, this.y, { accent: this.accent, trail: this._trail }, t);
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), w / 2, this.h + 8, t.label);
            }
        }
    }
    PUI.define("xy", XY);

    /* }}} */
    /* {{{ <pk-preset-bar> */

    /*
        The bar on top of a plugin: the name of the preset in a screen, previous and next, then A / B (two states to
        compare) and Save. presets: the names; index: the one shown; dirty: a "*" after the name.
        Events: "preset" { index, name } (arrows, a click on the name opens the list), "ab" { slot: "A"|"B" },
        "save" {}.
    */
    class PresetBar extends Control {
        static get props() {
            return {
                presets: { type: Array, default: [] },
                index:   { type: Number, default: 0 },
                dirty:   { type: Boolean, default: false },
                w:       { type: Number, default: 360, layout: true },
                ab:      { type: Boolean, default: true, layout: true },
                slotAB:  { type: String, default: "A" },
                save:    { type: Boolean, default: true, layout: true }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._hot = null;
            this._open = false;
            this.on("mousemove", (e) => {
                const hot = this._hit(e.layerX, e.layerY);
                if (hot !== this._hot) {
                    this._hot = hot;
                    this.requestPaint();
                }
            });
            this.on("mouseout", () => {
                this._hot = null;
                this.requestPaint();
            });
        }

        get presetName() {
            return this.presets[this.index] || "";
        }

        geometry() {
            const h = 28, bw = 26;
            let x = this.w;
            const parts = {};
            if (this.save) {
                x -= 44;
                parts.save = [x, 44];
                x -= 4;
            }
            if (this.ab) {
                x -= bw;
                parts.B = [x, bw];
                x -= bw;
                parts.A = [x, bw];
                x -= 6;
            }
            x -= bw;
            parts.next = [x, bw];
            x -= bw;
            parts.prev = [x, bw];
            x -= 4;
            parts.name = [0, x];
            return { h, parts };
        }

        measure() {
            this.style.width = this.w;
            this.style.height = 28;
        }

        _hit(x) {
            const { parts } = this.geometry();
            for (const k in parts) {
                if (x >= parts[k][0] && x < parts[k][0] + parts[k][1]) return k;
            }
            return null;
        }

        select(i) {
            const n = this.presets.length;
            if (!n) return;
            this.index = ((i % n) + n) % n;
            this.dirty = false;
            this.emit("preset", { index: this.index, name: this.presetName });
        }

        onPointerDown(e) {
            this._downX = e.layerX;
        }

        onPress() {
            const k = this._hit(this._downX);
            if (k == "prev") this.select(this.index - 1);
            else if (k == "next" || k == "name") this.select(this.index + 1);
            else if (k == "A" || k == "B") {
                this.slotAB = k;
                this.emit("ab", { slot: k });
            } else if (k == "save") {
                this.dirty = false;
                this.emit("save", {});
            }
        }

        paint(ctx, w, h) {
            const t = this.th;
            const { parts } = this.geometry();
            const accent = this.accent || t.value;
            const [nx, nw] = parts.name;
            draw.screen(ctx, nx, 0, nw, h, t, 4);
            font(ctx, t, 13, false);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = this._hot == "name" ? mix(t.screenInk, "#ffffff", 0.3) : t.screenInk;
            ctx.fillText(this.presetName + (this.dirty ? " *" : ""), nx + nw / 2, h / 2 + 0.5);
            font(ctx, t, 8, true);
            ctx.textAlign = "left";
            ctx.fillStyle = alpha(t.screenInk, 0.4);
            if (this.presets.length) {
                ctx.fillText((this.index + 1) + "/" + this.presets.length, nx + 7, h / 2 + 0.5);
            }
            const key = (k, label, on) => {
                const [x, bw] = parts[k];
                const hot = this._hot == k;
                const g = ctx.createLinearGradient(0, 0, 0, h);
                g.addColorStop(0, mix(t.cap[0], "#ffffff", hot ? 0.12 : 0.02));
                g.addColorStop(1, t.cap[1]);
                ctx.fillStyle = on ? mix(t.cap[1], accent, 0.55) : g;
                ctx.fillRect(x + 1, 1, bw - 2, h - 2, 3);
                ctx.lineWidth = 1;
                ctx.strokeStyle = "rgba(0,0,0,0.55)";
                ctx.strokeRect(x + 1.5, 1.5, bw - 3, h - 3, 3);
                ctx.fillStyle = on ? "#ffffff" : (hot ? t.ink : t.label);
                if (label == "<" || label == ">") {
                    const cx = x + bw / 2, cy = h / 2, s = label == "<" ? -1 : 1;
                    ctx.beginPath();
                    ctx.moveTo(cx - 3 * s, cy - 5);
                    ctx.lineTo(cx + 3 * s, cy);
                    ctx.lineTo(cx - 3 * s, cy + 5);
                    ctx.closePath();
                    ctx.fill();
                } else {
                    font(ctx, t, 10, true);
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(label, x + bw / 2, h / 2 + 0.5);
                }
            };
            key("prev", "<", false);
            key("next", ">", false);
            if (parts.A) {
                key("A", "A", this.slotAB == "A");
                key("B", "B", this.slotAB == "B");
            }
            if (parts.save) {
                key("save", "SAVE", false);
            }
        }
    }
    PUI.define("preset-bar", PresetBar);

    /* }}} */
    /* {{{ <pk-selector> */

    /* The options of a selector: an array, or a string "Clean|Warm|Hot" (an NML attribute) */
    const optionList = (o) => Array.isArray(o) ? o : String(o || "").split("|").filter((s) => s.length);

    /*
        A choice among names with its arrows: [<] Warm [>]. A press on an arrow steps, on the name goes to the next
        one, the wheel and the arrow keys step too. "input" { value: index, option } when it changes.
    */
    class Selector extends Control {
        static get props() {
            return {
                options: { type: String, default: "" },
                index:   { type: Number, default: 0 },
                w:       { type: Number, default: 120, layout: true },
                size:    { type: Number, default: 22, layout: true },
                wrap:    { type: Boolean, default: true }
            };
        }

        get focusable() {
            return true;
        }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                const d = e.relY || 0;
                if (d) this.step(d > 0 ? 1 : -1);
            });
        }

        get list() {
            return optionList(this.options);
        }

        get option() {
            return this.list[this.index];
        }

        measure() {
            this.style.width = this.w;
            this.style.height = this.size + (this.label ? 14 : 0);
        }

        select(i) {
            const n = this.list.length;
            if (!n) return;
            i = this.wrap ? ((i % n) + n) % n : clamp(i, 0, n - 1);
            if (i === this.index) return;
            this.index = i;
            this.emit("input", { value: i, option: this.list[i] });
            this.emit("commit", { value: i });
        }

        step(d) {
            this.select(this.index + d);
        }

        onPointerDown(e) {
            this._px = e.layerX;
        }

        onPress() {
            const x = this._px === undefined ? this.w : this._px;
            this.step(x < this.size ? -1 : 1);
        }

        onKeyDown(e) {
            const k = e.keyCode;
            if (k == 37 || k == 40) return this.step(-1);
            if (k == 39 || k == 38) return this.step(1);
            return super.onKeyDown(e);
        }

        paint(ctx, w) {
            const t = this.th;
            const s = this.size;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            ctx.globalAlpha = this.disabled ? 0.45 : 1;
            draw.screen(ctx, 0.5, 0.5, w - 1, s - 1, t, 3);
            const arrow = (x, dir) => {
                ctx.fillStyle = mix(t.dim, t.screenInk, 0.35 + hover * 0.5);
                ctx.beginPath();
                const cy = s / 2, k = s * 0.16;
                ctx.moveTo(x - dir * k * 0.7, cy - k);
                ctx.lineTo(x + dir * k * 0.9, cy);
                ctx.lineTo(x - dir * k * 0.7, cy + k);
                ctx.closePath();
                ctx.fill();
            };
            arrow(s / 2, -1);
            arrow(w - s / 2, 1);
            ctx.fillStyle = alpha(t.screenInk, 0.12);
            ctx.fillRect(s, 4, 1, s - 8);
            ctx.fillRect(w - s, 4, 1, s - 8);
            font(ctx, t, Math.round(s * 0.5), true);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = this.accent || t.screenInk;
            ctx.fillText(String(this.option === undefined ? "-" : this.option), w / 2, s / 2 + 0.5);
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), w / 2, s + 8, t.label, 9);
            }
            if (this.focused && UI.keyboardFocus()) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = alpha(this.accent || t.value, 0.7);
                ctx.strokeRect(1, 1, w - 2, s - 2, 3);
            }
        }
    }
    PUI.define("selector", Selector);

    /* }}} */
    /* {{{ <pk-switch> */

    /*
        A lever switch of 2 or 3 positions, index 0 at the top (or at the left if horizontal), with the names of its
        positions beside it (options="Hi|Mid|Lo"). A press away from the lever moves it one step toward the press,
        on the lever to the next position. "input" { value: index, option }.
    */
    class Switch extends Control {
        static get props() {
            return {
                options:    { type: String, default: "" },
                positions:  { type: Number, default: 3, layout: true },
                index:      { type: Number, default: 0 },
                size:       { type: Number, default: 16, layout: true },
                horizontal: { type: Boolean, default: false, layout: true }
            };
        }

        get focusable() {
            return true;
        }

        get list() {
            return optionList(this.options);
        }

        geometry() {
            const s = this.size, n = this.positions;
            const along = Math.round(s * (0.9 + n * 0.75));
            const names = this.list;
            const t = this.th;
            let textW = 0;
            for (const o of names) {
                textW = Math.max(textW, UI.measureText(String(o).toUpperCase(), { fontSize: 9, fontFamily: t.fontStrong }));
            }
            const labelW = this.label ? UI.measureText(this.label.toUpperCase(), { fontSize: 9, fontFamily: t.fontStrong }) + 4 : 0;
            const label = this.label ? 14 : 0;
            let W, H, sx;
            if (this.horizontal) {
                W = Math.ceil(Math.max(along + textW, labelW));
                H = s + (names.length ? 12 : 0) + label;
                sx = Math.round((W - along) / 2);
                return { sw: along, sh: s, W, H, along, sx };
            }
            W = Math.ceil(Math.max(s + (names.length ? textW + 6 : 0), labelW));
            H = along + label;
            return { sw: s, sh: along, W, H, along, sx: 0 };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.W;
            this.style.height = g.H;
        }

        select(i) {
            i = clamp(Math.round(i), 0, this.positions - 1);
            if (i === this.index) return;
            this.index = i;
            this.emit("input", { value: i, option: this.list[i] });
            this.emit("commit", { value: i });
        }

        /* Where the lever is along the slot (center of position |i|) */
        posAt(i, g) {
            const pad = this.size * 0.5;
            return pad + (g.along - pad * 2) * (this.positions == 1 ? 0.5 : i / (this.positions - 1));
        }

        onPointerDown(e) {
            const g = this.geometry();
            this._along = this.horizontal ? e.layerX - g.sx : e.layerY;
        }

        onPress() {
            const g = this.geometry();
            const along = this._along === undefined ? 0 : this._along;
            const cur = this.posAt(this.index, g);
            if (Math.abs(along - cur) < this.size * 0.4) {
                this.select(this.index + 1 < this.positions ? this.index + 1 : 0);
            } else {
                this.select(this.index + (along > cur ? 1 : -1));
            }
        }

        onKeyDown(e) {
            const k = e.keyCode;
            if (k == 38 || k == 37) return this.select(this.index - 1);
            if (k == 40 || k == 39) return this.select(this.index + 1);
            return super.onKeyDown(e);
        }

        paint(ctx) {
            const t = this.th;
            const g = this.geometry();
            const s = this.size;
            const p = this.tween("pos", this.posAt(this.index, g), 70);
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            ctx.globalAlpha = this.disabled ? 0.45 : 1;
            const x0 = g.sx;
            /* The plate and its slot */
            ctx.fillStyle = mix(t.panelLo, "#000000", 0.3);
            ctx.fillRect(x0, 0, g.sw, g.sh, s * 0.3);
            ctx.strokeStyle = alpha(t.panelHi, 0.6);
            ctx.lineWidth = 1;
            ctx.strokeRect(x0 + 0.5, 0.5, g.sw - 1, g.sh - 1, s * 0.3);
            ctx.fillStyle = t.groove;
            if (this.horizontal) ctx.fillRect(x0 + s * 0.35, s * 0.4, g.sw - s * 0.7, s * 0.2, s * 0.1);
            else ctx.fillRect(s * 0.4, s * 0.35, s * 0.2, g.sh - s * 0.7, s * 0.1);
            /* The lever, seen from the front */
            const cx = this.horizontal ? x0 + p : s / 2, cy = this.horizontal ? s / 2 : p;
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 4;
            ctx.shadowOffsetY = 2;
            const gr = ctx.createRadialGradient(cx - s * 0.12, cy - s * 0.15, s * 0.05, cx, cy, s * 0.45);
            gr.addColorStop(0, mix("#ffffff", t.cap[0], 0.3 - hover * 0.15));
            gr.addColorStop(0.6, mix(t.cap[0], "#a0a4ab", 0.5));
            gr.addColorStop(1, mix(t.cap[1], "#4a4d52", 0.4));
            ctx.fillStyle = gr;
            disc(ctx, cx, cy, s * 0.38);
            ctx.fill();
            noShadow(ctx);
            ctx.strokeStyle = "rgba(0,0,0,0.5)";
            ctx.stroke();
            /* The names of the positions, the current one lit */
            const names = this.list;
            font(ctx, t, 9, true);
            ctx.textBaseline = "middle";
            for (let i = 0; i < names.length && i < this.positions; i++) {
                const a = this.posAt(i, g);
                ctx.fillStyle = i == this.index ? (this.accent || t.ink) : t.label;
                if (this.horizontal) {
                    ctx.textAlign = "center";
                    ctx.fillText(String(names[i]).toUpperCase(), x0 + a, s + 7);
                } else {
                    ctx.textAlign = "left";
                    ctx.fillText(String(names[i]).toUpperCase(), s + 5, a + 0.5);
                }
            }
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), g.W / 2, g.H - 6, t.label, 9);
            }
        }
    }
    PUI.define("switch", Switch);

    /* }}} */
    /* {{{ <pk-long-fader> */

    /*
        The long throw fader of a console: a dB scale beside a slot, the cap moved by a transformation (translateY):
        a new value, from the mouse or from an automation, repaints only the small readout, never the fader.
        With unit="dB" the law is the one of a console (taper "fader"): 0 dB at 3/4 of the throw.
    */
    class FaderCap extends Control {
        get interactive() {
            return false;
        }
        measure() {}
        paint(ctx, w, h) {
            const t = this.th;
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 5;
            ctx.shadowOffsetY = 3;
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, mix(t.cap[0], "#ffffff", 0.14));
            g.addColorStop(0.48, t.cap[0]);
            g.addColorStop(0.52, t.cap[1]);
            g.addColorStop(1, mix(t.cap[1], "#000000", 0.25));
            ctx.fillStyle = g;
            ctx.fillRect(1, 1, w - 2, h - 4, 2);
            noShadow(ctx);
            ctx.strokeStyle = "rgba(0,0,0,0.6)";
            ctx.lineWidth = 1;
            ctx.strokeRect(1.5, 1.5, w - 3, h - 5, 2);
            ctx.fillStyle = "rgba(255,255,255,0.10)";
            for (let i = 1; i <= 3; i++) {
                ctx.fillRect(4, Math.round(h * 0.5 - 3 - i * 4), w - 8, 1);
                ctx.fillRect(4, Math.round(h * 0.5 - 2 + i * 4), w - 8, 1);
            }
            ctx.fillStyle = this.accent || t.capLine;
            ctx.fillRect(2, Math.round(h / 2 - 3), w - 4, 2);
        }
    }
    PUI.define("fader-cap", FaderCap);

    /* The readout under a long fader: its own canvas, repainted alone */
    class FaderReadout extends Control {
        get interactive() {
            return false;
        }
        measure() {}
        paint(ctx, w, h) {
            const t = this.th;
            draw.screen(ctx, 0.5, 0.5, w - 1, h - 1, t, 2);
            font(ctx, t, 10, false, t.mono);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = this.accent || t.screenInk;
            ctx.fillText(this.shown || "", w / 2, h / 2 + 0.5);
        }
    }
    PUI.define("fader-readout", FaderReadout);

    /* A console law: the position of the dB marks for a fader whose top is |max| dB */
    const FADER_LAW = [[-60, 0.04], [-50, 0.08], [-40, 0.14], [-30, 0.25], [-20, 0.4], [-10, 0.58], [-5, 0.67], [0, 0.75]];
    PUI.faderToNorm = function(db, min = -Infinity, max = 6) {
        if (!(db > min) || db <= -90) return 0;
        if (db >= 0) return max > 0 ? Math.min(1, 0.75 + 0.25 * db / max) : 1;
        if (db <= FADER_LAW[0][0]) return clamp01(FADER_LAW[0][1] * (db + 90) / 30);
        for (let i = 1; i < FADER_LAW.length; i++) {
            const [d1, n1] = FADER_LAW[i], [d0, n0] = FADER_LAW[i - 1];
            if (db <= d1) return n0 + (n1 - n0) * (db - d0) / (d1 - d0);
        }
        return 0.75;
    };
    PUI.faderFromNorm = function(n, min = -Infinity, max = 6) {
        n = clamp01(n);
        if (n <= 0) return min;
        if (n >= 0.75) return max > 0 ? (n - 0.75) / 0.25 * max : 0;
        if (n <= FADER_LAW[0][1]) return Math.max(min, -90 + 30 * n / FADER_LAW[0][1]);
        for (let i = 1; i < FADER_LAW.length; i++) {
            const [d1, n1] = FADER_LAW[i], [d0, n0] = FADER_LAW[i - 1];
            if (n <= n1) return d0 + (d1 - d0) * (n - n0) / (n1 - n0);
        }
        return 0;
    };

    class LongFader extends ValueControl {
        static get props() {
            return {
                length:    { type: Number, default: 220, layout: true },
                thickness: { type: Number, default: 22, layout: true },
                capHeight: { type: Number, default: 38, layout: true },
                marks:     { type: Boolean, default: true, layout: true },
                readout:   { type: Boolean, default: true, layout: true }
            };
        }

        get law() {
            return this.taper == "fader" || (this.taper == "lin" && this.unit == "dB");
        }

        get norm() {
            return this.law ? PUI.faderToNorm(this.value, this.min, this.max) : super.norm;
        }

        set norm(n) {
            this.setNorm(n, false);
        }

        setNorm(n, commit = false) {
            if (!this.law) return super.setNorm(n, commit);
            this.setValue(PUI.faderFromNorm(n, this.min, this.max), commit);
        }

        snapValue(v) {
            if (this.law && !(v > -90)) return this.min;
            return super.snapValue(v);
        }

        reset() {
            if (this.disabled) return;
            this.setValue(isFinite(this.defaultValue) ? this.defaultValue :
                          (this.law && this.max >= 0 && this.min < 0 ? 0 : this.min), true);
        }

        get valueText() {
            if (this.format) return this.format(this.value);
            if (this.law && !(this.value > -90)) return "-inf";
            const v = this.value;
            const text = PUI.formatValue(v, this.unit, this.law ? 1 : this.decimals);
            return v > 0.04 && this.law && text[0] != "+" ? "+" + text : text;
        }

        geometry() {
            const scaleW = this.marks ? 24 : 0;
            const label = this.label ? 14 : 0;
            const read = this.readout ? 18 : 0;
            const W = Math.max(scaleW + this.thickness + 8, 44);
            const sx = scaleW + Math.round((W - scaleW - this.thickness) / 2);
            return { sx, sw: this.thickness, W, H: this.length + read + label, len: this.length, read, scaleW };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.W;
            this.style.height = g.H;
            this._place();
        }

        get travel() {
            return Math.max(40, this.length - this.capHeight);
        }

        dragDelta(dx, dy) {
            return -dy;
        }

        /* Its two children: the cap and the readout, each its own canvas */
        _place() {
            if (!this._cap) {
                this._cap = Elements.Create("pk-fader-cap", {});
                this._cap.style.position = "relative";
                this._cap.pointerEvents = false;
                this.add(this._cap);
                this._read = Elements.Create("pk-fader-readout", {});
                this._read.style.position = "relative";
                this._read.pointerEvents = false;
                this.add(this._read);
            }
            const g = this.geometry();
            const c = this._cap;
            c.theme = this.theme;
            c.accent = this.accent;
            c.style.left = g.sx - 4;
            c.style.top = 0;
            c.style.width = g.sw + 8;
            c.style.height = this.capHeight;
            const r = this._read;
            r.theme = this.theme;
            r.accent = this.accent;
            r.style.left = 2;
            r.style.top = g.len + 2;
            r.style.width = g.W - 4;
            r.style.height = 15;
            r.style.display = this.readout ? "flex" : "none";
            this._moveCap();
        }

        _moveCap() {
            if (!this._cap) return;
            const y = Math.round((1 - this.norm) * (this.length - this.capHeight));
            if (this._cap.translateY !== y) this._cap.translateY = y;
            const text = this.valueText;
            if (this._read.shown !== text) {
                this._read.shown = text;
                this._read.requestPaint();
            }
        }

        propChanged(name, value, old, initial) {
            super.propChanged(name, value, old, initial);
            if (name == "value") {
                this._moveCap();
            } else if (this._cap && (name == "theme" || name == "accent" || name == "min" || name == "max" ||
                                     name == "taper" || name == "unit")) {
                this._place();
            }
        }

        /* What the fader draws (not its value, nor hover and press): it repaints only when that changes */
        get paintKey() {
            const t = this.th;
            return [t.name, this.min, this.max, this.taper, this.unit, this.label, this.marks, this.length, this.thickness,
                    this.capHeight, this.readout, this.accent, !!(this.focused && UI.keyboardFocus())].join("|");
        }

        requestPaint() {
            if (this._painted !== undefined && this._painted === this.paintKey) {
                return;
            }
            super.requestPaint();
        }

        onPointerDown(e) {
            super.onPointerDown(e);
            /* A press on the slot, away from the cap, moves the cap there */
            const along = this.length - e.layerY;
            const capPos = this.norm * (this.length - this.capHeight) + this.capHeight / 2;
            if (e.layerY < this.length && Math.abs(along - capPos) > this.capHeight / 2) {
                this._dragN = clamp01((along - this.capHeight / 2) / (this.length - this.capHeight));
                this.setNorm(this._dragN, false);
            }
        }

        paint(ctx) {
            this._painted = this.paintKey;
            const t = this.th;
            const g = this.geometry();
            const top = this.capHeight / 2, bottom = g.len - this.capHeight / 2;
            const yOf = (n) => Math.round(bottom - n * (bottom - top)) + 0.5;
            /* The slot */
            const slotX = g.sx + Math.round(g.sw / 2) - 2;
            ctx.fillStyle = t.groove;
            ctx.fillRect(slotX, top - 4, 4, bottom - top + 8, 2);
            ctx.fillStyle = "rgba(255,255,255,0.06)";
            ctx.fillRect(slotX + 4, top - 4, 1, bottom - top + 8);
            /* The scale */
            if (this.marks) {
                font(ctx, t, 9, false);
                ctx.textAlign = "right";
                ctx.textBaseline = "middle";
                ctx.lineWidth = 1;
                const law = this.law;
                const marks = law ? [this.max, 0, -5, -10, -20, -30, -40, -60].filter((d, i, a) => d <= this.max && d > this.min && a.indexOf(d) == i) :
                                    [0, 0.25, 0.5, 0.75, 1].map((n) => PUI.fromNorm(n, this.min, this.max, this.taper, this.curve));
                for (const d of marks) {
                    const n = law ? PUI.faderToNorm(d, this.min, this.max) : PUI.toNorm(d, this.min, this.max, this.taper, this.curve);
                    const y = yOf(n);
                    const zero = law && d == 0;
                    ctx.strokeStyle = zero ? t.label : t.dim;
                    ctx.beginPath();
                    ctx.moveTo(g.sx - 1, y);
                    ctx.lineTo(g.sx + g.sw + 1, y);
                    ctx.stroke();
                    ctx.fillStyle = zero ? t.ink : t.label;
                    ctx.fillText(law ? (d > 0 ? "+" + d : String(d)) : PUI.formatValue(d, "", 0), g.sx - 4, y);
                }
                if (law) {
                    ctx.fillStyle = t.label;
                    ctx.fillText("∞", g.sx - 4, yOf(0));
                }
            }
            if (this.label) {
                this.paintLabel(ctx, t, this.label.toUpperCase(), g.W / 2, g.len + g.read + 8, t.label, 9);
            }
            if (this.focused && UI.keyboardFocus()) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = alpha(this.accent || t.value, 0.7);
                ctx.strokeRect(1, 1, g.W - 2, g.len - 2, 3);
            }
        }
    }
    PUI.define("long-fader", LongFader);

    /* }}} */
    /* {{{ <pk-meter-bridge> */

    /*
        The meters of a mixer in one canvas: |count| stereo meters (peak, RMS, held peak). bridge.input(levels) with a
        Float32Array of count * 4 values in dBFS: peakL, peakR, rmsL, rmsR of each meter (another |stride| and an
        |offset| can be given). It falls by itself when nothing comes, repaints only when a pixel changes, and costs
        nothing at rest. bridge.clip(i): meter i went over 0 dBFS (a press on it clears it).
    */
    class MeterBridge extends Control {
        static get props() {
            return {
                count:   { type: Number, default: 8, layout: true },
                length:  { type: Number, default: 160, layout: true },
                bar:     { type: Number, default: 3, layout: true },
                pitch:   { type: Number, default: 0, layout: true },
                floor:   { type: Number, default: -60 },
                ceil:    { type: Number, default: 6 },
                release: { type: Number, default: 20 },
                hold:    { type: Number, default: 1.5 },
                ruler:   { type: Boolean, default: false, layout: true }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._n = -1;
            this._t = 0;
            this._timer = 0;
        }

        _alloc(n) {
            const c = n * 2;
            this._pk = new Float32Array(c).fill(-200);
            this._rms = new Float32Array(c).fill(-200);
            this._hold = new Float32Array(c).fill(-200);
            this._holdT = new Float64Array(c);
            this._px = new Int16Array(c * 3);
            this._clip = new Uint8Array(n);
            this._n = n;
        }

        geometry() {
            const pitch = this.pitch || this.bar * 2 + 4;
            const scaleW = this.ruler ? 22 : 0;
            return { pitch, scaleW, W: scaleW + this.count * pitch, H: this.length + 12 };
        }

        measure() {
            const g = this.geometry();
            this.style.width = g.W;
            this.style.height = g.H;
        }

        posOf(db) {
            return clamp01((db - this.floor) / (this.ceil - this.floor));
        }

        clip(i) {
            return !!(this._clip && this._clip[i]);
        }

        input(levels, stride = 4, offset = 0) {
            if (this._n != this.count) this._alloc(this.count);
            const t = now() / 1000;
            const dt = this._t ? Math.min(0.5, t - this._t) : 0;
            this._t = t;
            const fall = this.release * dt;
            for (let m = 0; m < this._n; m++) {
                const base = offset + m * stride;
                for (let c = 0; c < 2; c++) {
                    const i = m * 2 + c;
                    const p = levels ? levels[base + c] : -200;
                    const r = levels ? levels[base + 2 + c] : -200;
                    this._pk[i] = Math.max(p, this._pk[i] - fall);
                    this._rms[i] = Math.max(r, this._rms[i] - fall);
                    if (p >= this._hold[i]) {
                        this._hold[i] = p;
                        this._holdT[i] = t;
                    } else if (t - this._holdT[i] > this.hold) {
                        this._hold[i] = Math.max(this._pk[i], this._hold[i] - 30 * dt);
                    }
                    if (p > 0 && !this._clip[m]) {
                        this._clip[m] = 1;
                        this._px[i * 3] = -1;
                    }
                }
            }
            this._update();
        }

        /* Pixels: the peak, the RMS and the held peak of each bar; a repaint only if one of them changed */
        _update() {
            const len = this.length;
            let changed = false, active = false;
            const px = this._px;
            for (let i = 0; i < this._n * 2; i++) {
                const a = Math.round(this.posOf(this._pk[i]) * len);
                const b = Math.round(this.posOf(this._rms[i]) * len);
                const h = Math.round(this.posOf(this._hold[i]) * len);
                if (px[i * 3] !== a || px[i * 3 + 1] !== b || px[i * 3 + 2] !== h) {
                    px[i * 3] = a;
                    px[i * 3 + 1] = b;
                    px[i * 3 + 2] = h;
                    changed = true;
                }
                if (a > 0 || h > 0) active = true;
            }
            if (changed) this.requestPaint();
            if (active && !this._timer) {
                this._timer = setTimeout(() => {
                    this._timer = 0;
                    if (now() / 1000 - this._t > 0.03) this.input(null);
                }, 33);
            }
        }

        onPointerDown(e) {
            this._pressX = e.layerX;
        }

        onPress() {
            const g = this.geometry();
            const m = Math.floor((this._pressX - g.scaleW) / g.pitch);
            if (this._clip && m >= 0 && m < this._n && this._clip[m]) {
                this._clip[m] = 0;
                this.requestPaint();
            }
        }

        paint(ctx, w, h) {
            if (this._n != this.count) this._alloc(this.count);
            const t = this.th;
            const g = this.geometry();
            const len = this.length, top = 5;
            const colors = this.accent ? [this.accent, this.accent, t.meter[2]] : t.meter;
            const z1 = Math.round(this.posOf(-12) * len), z2 = Math.round(this.posOf(-1) * len);
            const bar = this.bar;
            const px = this._px;
            /* A bar lit from 0 to |a| pixels, in the colors of its zones */
            const fill = (x, a, k) => {
                if (a <= 0) return;
                if (a > 0) this._seg(ctx, x, top + len, 0, Math.min(a, z1), colors[0], k, bar);
                if (a > z1) this._seg(ctx, x, top + len, z1, Math.min(a, z2), colors[1], k, bar);
                if (a > z2) this._seg(ctx, x, top + len, z2, a, colors[2], k, bar);
            };
            ctx.fillStyle = t.screen;
            ctx.fillRect(g.scaleW, 0, w - g.scaleW, h, 2);
            if (this.ruler) {
                font(ctx, t, 8, false);
                ctx.textAlign = "right";
                ctx.textBaseline = "middle";
                ctx.fillStyle = t.label;
                for (const d of [0, -6, -12, -24, -40, -60]) {
                    if (d < this.floor || d > this.ceil) continue;
                    ctx.fillText(String(d), g.scaleW - 3, top + len - Math.round(this.posOf(d) * len));
                }
            }
            ctx.fillStyle = alpha(t.screenInk, 0.08);
            for (const d of [0, -12, -24]) {
                ctx.fillRect(g.scaleW, top + len - Math.round(this.posOf(d) * len), w - g.scaleW, 1);
            }
            for (let m = 0; m < this._n; m++) {
                const x0 = g.scaleW + m * g.pitch + Math.round((g.pitch - bar * 2 - 1) / 2);
                for (let c = 0; c < 2; c++) {
                    const i = m * 2 + c;
                    const x = x0 + c * (bar + 1);
                    ctx.fillStyle = alpha(colors[0], 0.07);
                    ctx.fillRect(x, top, bar, len);
                    fill(x, px[i * 3], 0.35);
                    fill(x, px[i * 3 + 1], 1);
                    const hp = px[i * 3 + 2];
                    if (hp > 1) {
                        ctx.fillStyle = hp >= z2 ? colors[2] : t.ink;
                        ctx.fillRect(x, top + len - hp, bar, 1);
                    }
                }
                if (this._clip[m]) {
                    ctx.fillStyle = colors[2];
                    ctx.fillRect(x0, 0, bar * 2 + 1, 3);
                }
            }
        }

        _seg(ctx, x, base, s0, s1, color, k, bar) {
            if (s1 <= s0) return;
            ctx.fillStyle = k < 1 ? alpha(color, k) : color;
            ctx.fillRect(x, base - s1, bar, s1 - s0);
        }
    }
    PUI.define("meter-bridge", MeterBridge);

    /* }}} */
})();
