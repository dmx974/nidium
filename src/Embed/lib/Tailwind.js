/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
 * Tailwind.js — Native Tailwind CSS v4 utility resolver for Nidium NSS & Yoga.
 *
 * Translates Tailwind v4 utility classes directly into NSS style objects at runtime
 * with O(1) caching per class token, plus stateful variant support (hover:, active:, focus:).
 *
 * Examples:
 *   <section class="flex flex-col w-full h-84 gap-4 px-6 py-4 bg-neutral-950 border border-neutral-800 rounded-xs hover:bg-neutral-900">
 */
"use strict";

(function () {
    const cache = new Map();

    /* ------------------------------------------- Tailwind v4 Color Palette */
    const PALETTE = {
        slate:   { 50:"#f8fafc",100:"#f1f5f9",200:"#e2e8f0",300:"#cbd5e1",400:"#94a3b8",500:"#64748b",600:"#475569",700:"#334155",800:"#1e293b",900:"#0f172a",950:"#020617" },
        gray:    { 50:"#f9fafb",100:"#f3f4f6",200:"#e5e7eb",300:"#d1d5db",400:"#9ca3af",500:"#6b7280",600:"#4b5563",700:"#374151",800:"#1f2937",900:"#111827",950:"#030712" },
        zinc:    { 50:"#fafafa",100:"#f4f4f5",200:"#e4e4e7",300:"#d4d4d8",400:"#a1a1aa",500:"#71717a",600:"#52525b",700:"#3f3f46",800:"#27272a",900:"#18181b",950:"#09090b" },
        neutral: { 50:"#fafafa",100:"#f5f5f5",200:"#e5e5e5",300:"#d4d4d4",400:"#a3a3a3",500:"#737373",600:"#525252",700:"#404040",800:"#262626",900:"#171717",950:"#0a0a0a" },
        stone:   { 50:"#fafaf9",100:"#f5f5f4",200:"#e7e5e4",300:"#d6d3d1",400:"#a8a29e",500:"#78716c",600:"#57534e",700:"#44403c",800:"#292524",900:"#1c1917",950:"#0c0a09" },
        red:     { 50:"#fef2f2",100:"#fee2e2",200:"#fecaca",300:"#fca5a5",400:"#f87171",500:"#ef4444",600:"#dc2626",700:"#b91c1c",800:"#991b1b",900:"#7f1d1d",950:"#450a0a" },
        orange:  { 50:"#fff7ed",100:"#ffedd5",200:"#fed7aa",300:"#fdba74",400:"#fb923c",500:"#f97316",600:"#ea580c",700:"#c2410c",800:"#9a3412",900:"#7c2d12",950:"#431407" },
        amber:   { 50:"#fffbeb",100:"#fef3c7",200:"#fde68a",300:"#fcd34d",400:"#fbbf24",500:"#f59e0b",600:"#d97706",700:"#b45309",800:"#92400e",900:"#78350f",950:"#451a03" },
        yellow:  { 50:"#fefce8",100:"#fef9c3",200:"#fef08a",300:"#fde047",400:"#facc15",500:"#eab308",600:"#ca8a04",700:"#a16207",800:"#854d0e",900:"#713f12",950:"#422006" },
        lime:    { 50:"#f7fee7",100:"#ecfccb",200:"#d9f99d",300:"#bef264",400:"#a3e635",500:"#84cc16",600:"#65a30d",700:"#4d7c0f",800:"#3f6212",900:"#365314",950:"#1a2e05" },
        green:   { 50:"#f0fdf4",100:"#dcfce7",200:"#bbf7d0",300:"#86efac",400:"#4ade80",500:"#22c55e",600:"#16a34a",700:"#15803d",800:"#166534",900:"#14532d",950:"#052e16" },
        emerald: { 50:"#ecfdf5",100:"#d1fae5",200:"#a7f3d0",300:"#6ee7b7",400:"#34d399",500:"#10b981",600:"#059669",700:"#047857",800:"#065f46",900:"#064e3b",950:"#022c22" },
        teal:    { 50:"#f0fdfa",100:"#ccfbf1",200:"#99f6e4",300:"#5eead4",400:"#2dd4bf",500:"#14b8a6",600:"#0d9488",700:"#0f766e",800:"#115e59",900:"#134e4a",950:"#042f2e" },
        cyan:    { 50:"#ecfeff",100:"#cffafe",200:"#a5f3fc",300:"#67e8f9",400:"#22d3ee",500:"#06b6d4",600:"#0891b2",700:"#0e7490",800:"#155e75",900:"#164e63",950:"#083344" },
        sky:     { 50:"#f0f9ff",100:"#e0f2fe",200:"#bae6fd",300:"#7dd3fc",400:"#38bdf8",500:"#0ea5e9",600:"#0284c7",700:"#0369a1",800:"#075985",900:"#0c4a6e",950:"#082f49" },
        blue:    { 50:"#eff6ff",100:"#dbeafe",200:"#bfdbfe",300:"#93c5fd",400:"#60a5fa",500:"#3b82f6",600:"#2563eb",700:"#1d4ed8",800:"#1e40af",900:"#1e3a8a",950:"#172554" },
        indigo:  { 50:"#eef2ff",100:"#e0e7ff",200:"#c7d2fe",300:"#a5b4fc",400:"#818cf8",500:"#6366f1",600:"#4f46e5",700:"#4338ca",800:"#3730a3",900:"#312e81",950:"#1e1b4b" },
        violet:  { 50:"#f5f3ff",100:"#ede9fe",200:"#ddd6fe",300:"#c4b5fd",400:"#a78bfa",500:"#8b5cf6",600:"#7c3aed",700:"#6d28d9",800:"#5b21b6",900:"#4c1d95",950:"#2e1065" },
        purple:  { 50:"#faf5ff",100:"#f3e8ff",200:"#e9d5ff",300:"#d8b4fe",400:"#c084fc",500:"#a855f7",600:"#9333ea",700:"#7e22ce",800:"#6b21a8",900:"#581c87",950:"#3b0764" },
        fuchsia: { 50:"#fdf4ff",100:"#fae8ff",200:"#f5d0fe",300:"#f0abfc",400:"#e879f9",500:"#d946ef",600:"#c026d3",700:"#a21caf",800:"#86198f",900:"#701a75",950:"#4a044e" },
        pink:    { 50:"#fdf2f8",100:"#fce7f3",200:"#fbcfe8",300:"#f9a8d4",400:"#f472b6",500:"#ec4899",600:"#db2777",700:"#be185d",800:"#9d174d",900:"#831843",950:"#500724" },
        rose:    { 50:"#fff1f2",100:"#ffe4e6",200:"#fecdd3",300:"#fda4af",400:"#fb7185",500:"#f43f5e",600:"#e11d48",700:"#be123c",800:"#9f1239",900:"#881337",950:"#4c0519" }
    };

    const TEXT_SIZES = {
        xs:   { fontSize: 12, lineHeight: 16 },
        sm:   { fontSize: 13.5, lineHeight: 20 },
        base: { fontSize: 15, lineHeight: 22 },
        lg:   { fontSize: 18, lineHeight: 26 },
        xl:   { fontSize: 20, lineHeight: 28 },
        "2xl": { fontSize: 24, lineHeight: 32 },
        "3xl": { fontSize: 30, lineHeight: 36 },
        "4xl": { fontSize: 36, lineHeight: 42 },
        "5xl": { fontSize: 48, lineHeight: 54 }
    };

    const FONT_WEIGHTS = {
        thin: 100, extralight: 200, light: 300, normal: 400,
        medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900
    };

    const RADII = {
        none: 0, xs: 2, sm: 3, "": 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 24, full: 9999
    };

    /* backdrop-blur-* : the blur of what is under the element, in pixels (Tailwind v4) */
    const BLURS = {
        none: 0, xs: 4, sm: 8, "": 8, md: 12, lg: 16, xl: 24, "2xl": 40, "3xl": 64
    };

    const SHADOWS = {
        none: { shadowBlur: 0, shadowColor: "rgba(0,0,0,0)" },
        xs:   { shadowColor: "rgba(0,0,0,0.18)", shadowBlur: 4, shadowOffsetY: 1 },
        sm:   { shadowColor: "rgba(0,0,0,0.24)", shadowBlur: 8, shadowOffsetY: 2 },
        "":   { shadowColor: "rgba(0,0,0,0.32)", shadowBlur: 14, shadowOffsetY: 4 },
        md:   { shadowColor: "rgba(0,0,0,0.38)", shadowBlur: 20, shadowOffsetY: 6 },
        lg:   { shadowColor: "rgba(0,0,0,0.45)", shadowBlur: 28, shadowOffsetY: 10 },
        xl:   { shadowColor: "rgba(0,0,0,0.55)", shadowBlur: 40, shadowOffsetY: 16 }
    };

    const STATIC = {
        flex: { display: "flex" },
        block: { display: "flex" },
        hidden: { display: "none" },
        "flex-row": { flexDirection: "row" },
        "flex-col": { flexDirection: "column" },
        "flex-row-reverse": { flexDirection: "row-reverse" },
        "flex-col-reverse": { flexDirection: "column-reverse" },
        "flex-wrap": { flexWrap: "wrap" },
        "flex-nowrap": { flexWrap: "nowrap" },
        "flex-1": { flexGrow: 1, flexShrink: 1, flexBasis: "0%" },
        "flex-auto": { flexGrow: 1, flexShrink: 1, flexBasis: "auto" },
        "flex-initial": { flexGrow: 0, flexShrink: 1, flexBasis: "auto" },
        "flex-none": { flexGrow: 0, flexShrink: 0 },
        grow: { flexGrow: 1 },
        "grow-0": { flexGrow: 0 },
        shrink: { flexShrink: 1 },
        "shrink-0": { flexShrink: 0 },
        "items-start": { alignItems: "flex-start" },
        "items-center": { alignItems: "center" },
        "items-end": { alignItems: "flex-end" },
        "items-stretch": { alignItems: "stretch" },
        "items-baseline": { alignItems: "baseline" },
        "justify-start": { justifyContent: "flex-start" },
        "justify-center": { justifyContent: "center" },
        "justify-end": { justifyContent: "flex-end" },
        "justify-between": { justifyContent: "space-between" },
        "justify-around": { justifyContent: "space-around" },
        "justify-evenly": { justifyContent: "space-evenly" },
        "self-auto": { alignSelf: "auto" },
        "self-start": { alignSelf: "flex-start" },
        "self-center": { alignSelf: "center" },
        "self-end": { alignSelf: "flex-end" },
        "self-stretch": { alignSelf: "stretch" },
        relative: { position: "relative" },
        absolute: { position: "absolute" },
        "overflow-hidden": { overflow: false },
        "overflow-visible": { overflow: true },
        "text-left": { textAlign: "left" },
        "text-center": { textAlign: "center" },
        "text-right": { textAlign: "right" },
        "font-sans": { fontFamily: "Segoe UI" },
        "font-serif": { fontFamily: "Georgia" },
        "font-mono": { fontFamily: "Consolas" },
        "pointer-events-none": { pointerEvents: false },
        "pointer-events-auto": { pointerEvents: true },
        "leading-none": { lineHeight: 16 },
        "leading-tight": { lineHeight: 20 },
        "leading-snug": { lineHeight: 22 },
        "leading-normal": { lineHeight: 24 },
        "leading-relaxed": { lineHeight: 26 },
        "leading-loose": { lineHeight: 30 },
        border: { borderWidth: 1 },
        "border-t": { borderTopWidth: 1 },
        "border-r": { borderRightWidth: 1 },
        "border-b": { borderBottomWidth: 1 },
        "border-l": { borderLeftWidth: 1 }
    };

    /* ----------------------------------------------------------- Value Parsers */
    function parseHexAlpha(hex, alphaPct) {
        if (alphaPct === null || alphaPct === undefined) return hex;
        const h = hex.replace("#", "");
        const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
        const n = parseInt(full, 16);
        if (isNaN(n)) return hex;
        const a = Math.max(0, Math.min(1, alphaPct / 100));
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }

    function parseColor(token) {
        if (!token) return null;
        let base = token, alpha = null;
        const slash = token.indexOf("/");
        if (slash > 0) {
            base = token.slice(0, slash);
            alpha = parseFloat(token.slice(slash + 1));
            if (isNaN(alpha)) return null;
        }
        if (base === "transparent") return "rgba(0,0,0,0)";
        if (base === "black") return parseHexAlpha("#000000", alpha);
        if (base === "white") return parseHexAlpha("#ffffff", alpha);
        if (base[0] === "[" && base[base.length - 1] === "]") {
            const inner = base.slice(1, -1).replace(/_/g, " ");
            return inner[0] === "#" ? parseHexAlpha(inner, alpha) : inner;
        }
        const m = /^([a-z]+)-(\d{2,3})$/.exec(base);
        if (m && PALETTE[m[1]] && PALETTE[m[1]][m[2]]) {
            return parseHexAlpha(PALETTE[m[1]][m[2]], alpha);
        }
        return null;
    }

    /* Tailwind v4 universal numeric scale: 1 unit = 4px (supports decimals like 1.5 -> 6px, fractions 1/2 -> 50%, arbitrary [224px]) */
    function parseSize(token, allowNeg) {
        if (token === undefined || token === null || token === "") return null;
        let neg = 1;
        if (allowNeg && token[0] === "-") { neg = -1; token = token.slice(1); }
        if (token === "px") return neg * 1;
        if (token === "full" || token === "screen") return "100%";
        if (token === "auto") return "auto";
        if (token[0] === "[" && token[token.length - 1] === "]") {
            const raw = token.slice(1, -1).trim();
            if (raw.endsWith("%")) return raw;
            if (raw.endsWith("rem")) return neg * parseFloat(raw) * 16;
            const num = parseFloat(raw);
            return isNaN(num) ? null : neg * num;
        }
        const frac = /^(\d+)\/(\d+)$/.exec(token);
        if (frac) {
            const pct = (parseInt(frac[1], 10) / parseInt(frac[2], 10)) * 100;
            return pct.toFixed(3).replace(/\.?0+$/, "") + "%";
        }
        if (/^\d+(?:\.\d+)?$/.test(token)) {
            return neg * parseFloat(token) * 4;
        }
        return null;
    }

    /* Resolve a single core utility token (no variant prefix) -> NSS style object or null */
    function resolveCore(token) {
        if (!token) return null;
        if (cache.has(token)) return cache.get(token);

        let res = null;
        if (STATIC[token]) {
            res = STATIC[token];
        } else {
            let neg = false, raw = token;
            if (raw[0] === "-") { neg = true; raw = raw.slice(1); }

            // Colors: bg-*, text-*, border-*
            if (!neg && raw.startsWith("bg-")) {
                const c = parseColor(raw.slice(3));
                if (c) res = { backgroundColor: c };
            } else if (!neg && raw.startsWith("text-")) {
                const rest = raw.slice(5);
                if (TEXT_SIZES[rest]) {
                    res = TEXT_SIZES[rest];
                } else if (rest[0] === "[" && rest[rest.length - 1] === "]") {
                    const inner = rest.slice(1, -1).trim();
                    if (/^\d/.test(inner)) {
                        const sz = parseFloat(inner);
                        res = { fontSize: sz, lineHeight: Math.round(sz * 1.35) };
                    } else {
                        res = { color: inner };
                    }
                } else {
                    const c = parseColor(rest);
                    if (c) res = { color: c };
                }
            } else if (!neg && raw.startsWith("font-")) {
                const w = FONT_WEIGHTS[raw.slice(5)];
                if (w) res = { fontWeight: w };
            } else if (!neg && raw.startsWith("border-")) {
                const rest = raw.slice(7);
                if (/^\d+$/.test(rest)) {
                    res = { borderWidth: parseInt(rest, 10) };
                } else if (/^([trbl])-(\d+)$/.test(rest)) {
                    const m = /^([trbl])-(\d+)$/.exec(rest);
                    const map = { t: "borderTopWidth", r: "borderRightWidth", b: "borderBottomWidth", l: "borderLeftWidth" };
                    res = { [map[m[1]]]: parseInt(m[2], 10) };
                } else {
                    const c = parseColor(rest);
                    if (c) res = { borderColor: c };
                }
            } else if (!neg && (raw === "rounded" || raw.startsWith("rounded-"))) {
                const rest = raw === "rounded" ? "" : raw.slice(8);
                if (rest in RADII) {
                    res = { radius: RADII[rest] };
                } else if (rest[0] === "[" && rest[rest.length - 1] === "]") {
                    const v = parseFloat(rest.slice(1, -1));
                    if (!isNaN(v)) res = { radius: v };
                }
            } else if (!neg && (raw === "shadow" || raw.startsWith("shadow-"))) {
                const rest = raw === "shadow" ? "" : raw.slice(7);
                if (rest in SHADOWS) res = SHADOWS[rest];
            } else if (!neg && (raw === "backdrop-blur" || raw.startsWith("backdrop-blur-"))) {
                const rest = raw === "backdrop-blur" ? "" : raw.slice(14);
                let v = NaN;
                if (rest in BLURS) {
                    v = BLURS[rest];
                } else if (rest[0] === "[" && rest[rest.length - 1] === "]") {
                    v = parseFloat(rest.slice(1, -1));
                }
                if (v >= 0) res = { backdropFilter: v ? "blur(" + v + "px)" : "none" };
            } else if (!neg && raw.startsWith("opacity-")) {
                const v = parseFloat(raw.slice(8));
                if (!isNaN(v)) res = { opacity: v > 1 ? v / 100 : v };
            } else if (!neg && raw.startsWith("leading-")) {
                const v = parseSize(raw.slice(8), false);
                if (typeof v === "number") res = { lineHeight: v };
            } else {
                // Dimensions, spacing, gap, inset/position
                const m = /^(w|h|size|min-w|max-w|min-h|max-h|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|top|right|bottom|left|inset|basis)-(.+)$/.exec(raw);
                if (m) {
                    const prop = m[1];
                    const v = parseSize((neg ? "-" : "") + m[2], true);
                    if (v !== null) {
                        switch (prop) {
                            case "w": res = { width: v }; break;
                            case "h": res = { height: v }; break;
                            case "size": res = { width: v, height: v }; break;
                            case "min-w": res = { minWidth: v }; break;
                            case "max-w": res = { maxWidth: v }; break;
                            case "min-h": res = { minHeight: v }; break;
                            case "max-h": res = { maxHeight: v }; break;
                            case "basis": res = { flexBasis: v }; break;
                            case "p": res = { padding: v }; break;
                            case "px": res = { paddingLeft: v, paddingRight: v }; break;
                            case "py": res = { paddingTop: v, paddingBottom: v }; break;
                            case "pt": res = { paddingTop: v }; break;
                            case "pr": res = { paddingRight: v }; break;
                            case "pb": res = { paddingBottom: v }; break;
                            case "pl": res = { paddingLeft: v }; break;
                            case "m": res = { margin: v }; break;
                            case "mx": res = { marginLeft: v, marginRight: v }; break;
                            case "my": res = { marginTop: v, marginBottom: v }; break;
                            case "mt": res = { marginTop: v }; break;
                            case "mr": res = { marginRight: v }; break;
                            case "mb": res = { marginBottom: v }; break;
                            case "ml": res = { marginLeft: v }; break;
                            case "gap": res = { gap: v }; break;
                            case "gap-x": res = { columnGap: v }; break;
                            case "gap-y": res = { rowGap: v }; break;
                            case "top": res = { top: v }; break;
                            case "right": res = { right: v }; break;
                            case "bottom": res = { bottom: v }; break;
                            case "left": res = { left: v }; break;
                            case "inset": res = { top: v, right: v, bottom: v, left: v }; break;
                        }
                    }
                }
            }
        }

        cache.set(token, res);
        return res;
    }

    /* Apply interactive hover: / active: / focus: variants cleanly to a Nidium Element */
    function bindVariants(el, variants) {
        if (!el || !el.on) return;
        const st = el.__twState || (el.__twState = {
            base: {}, hover: null, active: null, focus: null,
            isHover: false, isActive: false, isFocus: false, bound: false
        });
        const apply = () => {
            const keys = new Set();
            if (st.hover) Object.keys(st.hover).forEach((k) => keys.add(k));
            if (st.active) Object.keys(st.active).forEach((k) => keys.add(k));
            if (st.focus) Object.keys(st.focus).forEach((k) => keys.add(k));
            for (const k of keys) {
                if (!(k in st.base)) st.base[k] = el.style[k];
                let val = st.base[k];
                if (st.isHover && st.hover && k in st.hover) val = st.hover[k];
                if (st.isFocus && st.focus && k in st.focus) val = st.focus[k];
                if (st.isActive && st.active && k in st.active) val = st.active[k];
                el.style[k] = val;
            }
        };

        if (variants.hover) st.hover = Object.assign(st.hover || {}, variants.hover);
        if (variants.active) st.active = Object.assign(st.active || {}, variants.active);
        if (variants.focus) st.focus = Object.assign(st.focus || {}, variants.focus);

        if (!st.bound) {
            st.bound = true;
            el.on("mouseenter", () => { st.isHover = true; apply(); });
            el.on("mouseleave", () => { st.isHover = false; st.isActive = false; apply(); });
            el.on("mousedown",  () => { st.isActive = true; apply(); });
            el.on("mouseup",    () => { st.isActive = false; apply(); });
            el.on("focus",      () => { st.isFocus = true; apply(); });
            el.on("blur",       () => { st.isFocus = false; apply(); });
        }
    }

    /* Parse a full class string (returns base styles array + attaches hover/active/focus variants if el given) */
    function resolveClasses(classStr, el) {
        if (!classStr) return [];
        const base = [];
        const variants = { hover: null, active: null, focus: null };
        let hasVariant = false;

        for (const raw of String(classStr).split(/\s+/)) {
            if (!raw) continue;
            if (raw.startsWith("hover:")) {
                const s = resolveCore(raw.slice(6));
                if (s) { variants.hover = Object.assign(variants.hover || {}, s); hasVariant = true; }
            } else if (raw.startsWith("active:")) {
                const s = resolveCore(raw.slice(7));
                if (s) { variants.active = Object.assign(variants.active || {}, s); hasVariant = true; }
            } else if (raw.startsWith("focus:")) {
                const s = resolveCore(raw.slice(6));
                if (s) { variants.focus = Object.assign(variants.focus || {}, s); hasVariant = true; }
            } else {
                const s = resolveCore(raw);
                if (s) base.push(s);
            }
        }

        if (hasVariant && el) bindVariants(el, variants);
        return base;
    }

    /*
        leading-* : the line heights of STATIC are the ones of the small texts of an interface (16). A
        larger text has lines of its size : in a line that is shorter, a text is cut (nothing is drawn
        out of its canvas, so "none" is what the letters take, not 1).
    */
    const LEADING = {
        "leading-none": 1.2, "leading-tight": 1.25, "leading-snug": 1.375,
        "leading-normal": 1.5, "leading-relaxed": 1.625, "leading-loose": 2
    };

    /* The line height |token| gives a text of |fontSize| */
    function leadingOf(token, fontSize) {
        return Math.max(STATIC[token].lineHeight, Math.round(LEADING[token] * (fontSize || 0)));
    }

    module.exports = {
        resolve: resolveCore,
        LEADING,
        leadingOf,
        resolveClasses,
        PALETTE
    };
})();
