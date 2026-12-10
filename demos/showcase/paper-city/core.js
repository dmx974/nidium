/*
 * Paper City: the toolbox (the one of Reel). Everything on screen is a pure function of the time of the piece,
 * so these are functions of time too: keyframes, easings, analytic springs, hashed noise, text set letter
 * by letter. Then the small linear algebra the camera needs.
 */
"use strict";

const Paper = {
    W: 1600, H: 900,                 // the stage, in its own units: scaled to fit the window
    scenes: [], duration: 0,
    ink: "#0b0d14", paper: "#f3ead9", red: "#ff5a36", teal: "#35c9b8", gold: "#ffc95c", dusk: "#1c2a4f",
    font: { serif: "Georgia", sans: "Segoe UI", light: "Segoe UI" },
    log: (m) => console.log("[paper] " + m)
};

/* A scene draws itself from its local time. `pre` and `post` let it overlap its neighbours (match cuts).
   Its cues are the moments something happens, for whoever follows the piece (the score): [time in the scene,
   type, { dur, intensity (0..1), x (0 left .. 1 right), note }]. They are listed in Paper.cues with the time
   of the piece, and Paper.timeline gives them by chapter. */
Paper.cues = [];
Paper.timeline = [];
Paper.scene = function(def) {
    def.start = Paper.duration;
    def.end = def.start + def.dur;
    def.pre = def.pre || 0; def.post = def.post || 0;
    Paper.duration = def.end;
    Paper.scenes.push(def);
    const cues = (def.cues || []).map(([t, type, o]) => Object.assign({ t: +(def.start + t).toFixed(3), type, chapter: def.num, dur: 0, intensity: 0.5, x: 0.5 }, o || {}));
    cues.sort((a, b) => a.t - b.t);
    cues.unshift({ t: def.start, type: "chapter", chapter: def.num, dur: def.dur, intensity: 1, x: 0.5, note: def.name });
    Paper.cues.push(...cues);
    Paper.timeline.push({ num: def.num, name: def.name, t: def.start, dur: def.dur, mood: def.mood || "", cues });
    for (const [t, amp] of def.kicks || []) Paper.kicks.push([def.start + t, amp]);
};
/* The blows of the piece (a scene lists its own: kicks: [[time, strength]]): each one shakes the camera for a
   second, a damped swing that only depends on the time since the blow, and opens the lens (k, for the shader) */
Paper.kicks = [];
Paper.shake = (t) => {
    let x = 0, y = 0, k = 0;
    for (const [t0, a] of Paper.kicks) {
        const d = t - t0;
        if (d < 0 || d > 1.4) continue;
        const e = Math.exp(-7 * d) * a;
        x += e * Math.sin(d * 61 + t0 * 3); y += e * Math.cos(d * 47 + t0 * 7); k += Math.exp(-4.5 * d) * a;
    }
    return { x: x * 13, y: y * 9, k };
};
Paper.listeners = {};
Paper.on = (type, fn) => { (Paper.listeners[type] = Paper.listeners[type] || []).push(fn); };
Paper.emit = (type, a, b, c) => { const l = Paper.listeners[type]; if (l) for (const fn of l) fn(a, b, c); };
Object.defineProperty(Paper, "time", { get: () => Paper.t || 0 });

Paper.fn = (() => {
    const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
    const sat = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
    const lerp = (a, b, t) => a + (b - a) * t;
    /* 0 before a, 1 after b */
    const seg = (t, a, b) => sat((t - a) / (b - a));
    const smooth = (t, a, b) => { const u = seg(t, a, b); return u * u * (3 - 2 * u); };
    /* 1 between a and b, with fades of f seconds inside */
    const win = (t, a, b, f = 0.4, g = f) => Math.min(seg(t, a, a + f), 1 - seg(t, b - g, b));

    const E = {
        linear: (u) => u,
        inQuad: (u) => u * u,
        outQuad: (u) => 1 - (1 - u) * (1 - u),
        inCubic: (u) => u * u * u,
        outCubic: (u) => 1 - Math.pow(1 - u, 3),
        inOutCubic: (u) => u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2,
        inOutQuint: (u) => u < 0.5 ? 16 * u * u * u * u * u : 1 - Math.pow(-2 * u + 2, 5) / 2,
        inExpo: (u) => u <= 0 ? 0 : Math.pow(2, 10 * u - 10),
        outExpo: (u) => u >= 1 ? 1 : 1 - Math.pow(2, -10 * u),
        inOutExpo: (u) => u <= 0 ? 0 : u >= 1 ? 1 : u < 0.5 ? Math.pow(2, 20 * u - 10) / 2 : (2 - Math.pow(2, -20 * u + 10)) / 2,
        inBack: (u) => 2.70158 * u * u * u - 1.70158 * u * u,
        outBack: (u) => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2),
        inOutBack: (u) => {
            const c = 1.70158 * 1.525;
            return u < 0.5 ? (Math.pow(2 * u, 2) * ((c + 1) * 2 * u - c)) / 2 : (Math.pow(2 * u - 2, 2) * ((c + 1) * (u * 2 - 2) + c) + 2) / 2;
        },
        outElastic: (u) => u <= 0 ? 0 : u >= 1 ? 1 : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * 2.0943951) + 1,
        outBounce: (u) => {
            const n = 7.5625, d = 2.75;
            if (u < 1 / d) return n * u * u;
            if (u < 2 / d) return n * (u -= 1.5 / d) * u + 0.75;
            if (u < 2.5 / d) return n * (u -= 2.25 / d) * u + 0.9375;
            return n * (u -= 2.625 / d) * u + 0.984375;
        },
        /* The step response of a damped spring: overshoots, then settles on 1. u in 0..1 */
        spring: (u) => 1 - Math.exp(-6.5 * u) * Math.cos(13 * u),
        softSpring: (u) => 1 - Math.exp(-5 * u) * Math.cos(7.5 * u)
    };

    /* key(t, [time, value], [time, value, ease], ...): the ease of a key shapes the way to it */
    const key = (t, ...ks) => {
        if (t <= ks[0][0]) return ks[0][1];
        for (let i = 1; i < ks.length; i++) {
            const k = ks[i];
            if (t < k[0]) {
                const p = ks[i - 1];
                return p[1] + (k[1] - p[1]) * (k[2] || E.inOutCubic)((t - p[0]) / (k[0] - p[0]));
            }
        }
        return ks[ks.length - 1][1];
    };

    /* A damped spring released at t = 0 from 1 to 0 (seconds): what is left of a disturbance */
    const ring = (t, freq = 3, damp = 4) => t < 0 ? 0 : Math.exp(-damp * t) * Math.cos(6.2831853 * freq * t);

    /* A ball dropped from h at t = 0 that bounces with restitution e under gravity g:
       its height, velocity, and the time and strength of the last impact */
    const bounce = (t, h, g = 2600, e = 0.58) => {
        if (t < 0) return { y: h, v: 0, hit: -9, power: 0 };
        let t0 = Math.sqrt(2 * h / g), v = g * t0;
        if (t < t0) return { y: h - 0.5 * g * t * t, v: -g * t, hit: -9, power: 0 };
        let start = t0, power = 1;
        for (let i = 0; i < 12; i++) {
            const v1 = v * e, flight = 2 * v1 / g;
            if (t < start + flight || flight < 0.02) {
                if (flight < 0.02) return { y: 0, v: 0, hit: start, power };
                const u = t - start;
                return { y: v1 * u - 0.5 * g * u * u, v: v1 - g * u, hit: start, power };
            }
            start += flight; v = v1; power *= e;
        }
        return { y: 0, v: 0, hit: start, power: 0 };
    };

    /* Hashes and value noise: the same number for the same input, on every run */
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); };
    const hash2 = (a, b) => { const s = Math.sin(a * 127.1 + b * 269.5 + 74.7) * 43758.5453123; return s - Math.floor(s); };
    const noise = (x) => {
        const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
        return lerp(hash(i), hash(i + 1), u) * 2 - 1;
    };
    const fbm = (x) => noise(x) * 0.5 + noise(x * 2.03 + 17) * 0.25 + noise(x * 4.01 + 31) * 0.125;

    /* Colors */
    const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const cache = new Map();
    const rgba = (hex, a) => {
        let c = cache.get(hex);
        if (!c) { c = rgb(hex).join(","); cache.set(hex, c); }
        return "rgba(" + c + "," + sat(a).toFixed(3) + ")";
    };
    const mixc = (h1, h2, t, a = 1) => {
        const c1 = rgb(h1), c2 = rgb(h2); t = sat(t);
        return "rgba(" + Math.round(lerp(c1[0], c2[0], t)) + "," + Math.round(lerp(c1[1], c2[1], t)) + "," +
            Math.round(lerp(c1[2], c2[2], t)) + "," + sat(a).toFixed(3) + ")";
    };

    /* ------------------------------------------------------------------------------------------- Text */
    const advCache = new Map();
    /* Where each letter of a string starts, kerning included, for a font size of 100 */
    const layout = (ctx, family, str) => {
        const k = family + "|" + str;
        let l = advCache.get(k);
        if (l) return l;
        ctx.fontFamily = family; ctx.fontSize = 100;
        const xs = [0];
        for (let i = 1; i <= str.length; i++) xs.push(ctx.measureText(str.slice(0, i)).width);
        l = { xs, width: xs[str.length] };
        advCache.set(k, l);
        return l;
    };
    /* Sets a line of text letter by letter. o: { font, size, color, alpha, align (0 left, 0.5 center, 1 right),
       tracking (units per letter), fx(i, n, ch) -> { dx, dy, a, s, sx, sy, r, color } for each letter }.
       Returns the width of the line. */
    const type = (ctx, str, x, y, o) => {
        const size = o.size || 32, family = o.font || Paper.font.serif, track = o.tracking || 0;
        const l = layout(ctx, family, str), k = size / 100, n = str.length;
        const width = l.width * k + track * (n - 1);
        let x0 = x - width * (o.align === undefined ? 0.5 : o.align);
        ctx.fontFamily = family; ctx.fontSize = size;
        ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
        const alpha = o.alpha === undefined ? 1 : o.alpha, color = o.color || Paper.paper;
        if (alpha <= 0.003) return width;
        if (!o.fx && !track) {
            ctx.fillStyle = rgba(color, alpha);
            ctx.fillText(str, x0, y);
            return width;
        }
        for (let i = 0; i < n; i++) {
            const ch = str[i];
            if (ch == " ") continue;
            const cx = x0 + l.xs[i] * k + track * i, w = (l.xs[i + 1] - l.xs[i]) * k;
            const f = o.fx ? o.fx(i, n, ch) : null;
            if (!f) {
                ctx.fillStyle = rgba(color, alpha);
                ctx.fillText(ch, cx, y);
                continue;
            }
            const a = alpha * (f.a === undefined ? 1 : f.a);
            if (a <= 0.003) continue;
            ctx.fillStyle = rgba(f.color || color, a);
            const sx = (f.sx === undefined ? 1 : f.sx) * (f.s === undefined ? 1 : f.s);
            const sy = (f.sy === undefined ? 1 : f.sy) * (f.s === undefined ? 1 : f.s);
            if (sx == 1 && sy == 1 && !f.r) {
                ctx.fillText(ch, cx + (f.dx || 0), y + (f.dy || 0));
                continue;
            }
            // Around the middle of the foot of the letter
            ctx.save();
            ctx.translate(cx + w / 2 + (f.dx || 0), y + (f.dy || 0));
            if (f.r) ctx.rotate(f.r);
            ctx.scale(sx, sy);
            ctx.fillText(ch, -w / 2, 0);
            ctx.restore();
        }
        return width;
    };

    /* The voice of the piece: a sentence that rises letter by letter, stays, and leaves as one */
    const caption = (ctx, str, t, a, b, o = {}) => {
        if (t < a || t > b) return;
        const out = 1 - seg(t, b - 0.5, b);
        type(ctx, str, o.x === undefined ? 800 : o.x, (o.y || 770) - (1 - out) * 6, {
            font: o.font || Paper.font.serif, size: o.size || 38, color: o.color || Paper.paper, alpha: out * (o.alpha || 0.94),
            align: o.align, tracking: o.tracking || 0.4,
            fx: (i) => {
                const u = E.outCubic(seg(t, a + i * 0.022, a + i * 0.022 + 0.45));
                return { a: u, dy: (1 - u) * 14 };
            }
        });
    };

    /* The mark of a chapter, bottom left: its number, a rule that draws itself, its name */
    const mark = (ctx, num, name, t, dur) => {
        // Not under the transport
        const a = win(t, 0.4, dur - 0.3, 0.6, 0.7) * (1 - (Paper.transport ? Paper.transport.show : 0));
        if (a <= 0) return;
        const u = E.outExpo(seg(t, 0.4, 1.6));
        type(ctx, num, 80, 846, { font: Paper.font.serif, size: 22, align: 0, alpha: a * 0.95, color: Paper.red });
        ctx.fillStyle = rgba(Paper.paper, a * 0.6);
        ctx.fillRect(118, 838, 46 * u, 1.5);
        type(ctx, name, 178, 844, {
            font: Paper.font.sans, size: 13, align: 0, alpha: a * 0.85, tracking: 5,
            fx: (i) => ({ a: seg(t, 0.7 + i * 0.05, 1.0 + i * 0.05) })
        });
    };

    return { clamp, sat, lerp, seg, smooth, win, E, key, ring, bounce, hash, hash2, noise, fbm, rgb, rgba, mixc, layout, type, caption, mark };
})();

/* Vectors are arrays of 3 numbers, matrices Float32Array(16) in the order of OpenGL (columns) */
Paper.M = (() => {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = (a) => Math.sqrt(dot(a, a));
    const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const perspective = (fovy, aspect, near, far) => {
        const f = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
        m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = 2 * far * near / (near - far);
        return m;
    };
    const ortho = (l, r, b, t, n, f) => {
        const m = new Float32Array(16);
        m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
        m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); m[15] = 1;
        return m;
    };
    const lookAt = (eye, target, up) => {
        const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x), m = new Float32Array(16);
        m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[12] = -dot(x, eye);
        m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[13] = -dot(y, eye);
        m[2] = z[0]; m[6] = z[1]; m[10] = z[2]; m[14] = -dot(z, eye);
        m[15] = 1;
        return m;
    };
    const mul = (a, b) => {
        const m = new Float32Array(16);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
            m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        return m;
    };
    return { sub, add, scale, mix, dot, cross, len, norm, perspective, ortho, lookAt, mul };
})();
