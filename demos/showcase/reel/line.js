/*
 * II. Line. The line closes into a circle and takes four lessons of animation: ease, bounce, anticipate,
 * follow through. Each word moves the way it says, a small graph draws the curve at work, and the shape
 * obeys it. The shapes are Path2D morphed into each other (interpolate()): a line, a circle, a square and
 * a triangle built with the same four curves. The red point rides the outline (getPointAtLength()).
 */
"use strict";

(() => {
    const { seg, sat, key, E, rgba, caption, mark, bounce, lerp, type, win, ring } = Reel.fn;
    const R = 118, GROUND = 612;

    /* Four anchors, clockwise from the top left; straight sides unless `round` */
    const shape = (a, round) => {
        const p = new Path2D();
        p.moveTo(a[0][0], a[0][1]);
        for (let i = 0; i < 4; i++) {
            const p0 = a[i], p1 = a[(i + 1) % 4];
            if (round) {
                // A quarter of a circle around the origin
                const k = 0.5523;
                p.bezierCurveTo(p0[0] - p0[1] * k, p0[1] + p0[0] * k, p1[0] + p1[1] * k, p1[1] - p1[0] * k, p1[0], p1[1]);
            } else {
                p.bezierCurveTo(lerp(p0[0], p1[0], 1 / 3), lerp(p0[1], p1[1], 1 / 3), lerp(p0[0], p1[0], 2 / 3), lerp(p0[1], p1[1], 2 / 3), p1[0], p1[1]);
            }
        }
        return p;
    };
    const q = R * Math.SQRT1_2;
    const LONG = shape([[-600, 0], [600, 0], [600, 0], [-600, 0]]);
    const SHORT = shape([[-260, 0], [260, 0], [260, 0], [-260, 0]]);
    const CIRCLE = shape([[-q, -q], [q, -q], [q, q], [-q, q]], true);
    const SQUARE = shape([[-R, -R], [R, -R], [R, R], [-R, R]]);
    const TRI = shape([[0, -R * 1.12], [0, -R * 1.12], [R * 1.2, R], [-R * 1.2, R]]);
    const SHEET = shape([[-190, -190], [190, -190], [190, 190], [-190, 190]]);
    Reel.sheet = 190;

    const morph = (a, b, u) => u <= 0 ? a : (a.interpolate(b, u) || (u < 0.5 ? a : b));

    /* The lessons: a word, when it is on screen, the curve of its graph */
    const LESSONS = [
        { word: "ease", a: 2.5, b: 5.1, fn: E.inOutQuint, m0: 2.7, m1: 4.9 },
        { word: "bounce", a: 5.2, b: 7.9, fn: E.outBounce, m0: 5.75, m1: 7.5 },
        { word: "anticipate", a: 8.0, b: 10.5, fn: E.inOutBack, m0: 8.5, m1: 9.9 },
        { word: "follow through", a: 10.6, b: 12.0, fn: E.softSpring, m0: 10.9, m1: 12.3 }
    ];

    /* The whole state of the shape at a time: which path, where, how it is deformed */
    const state = (t) => {
        const s = { x: 560, y: 450, rot: 0, sx: 1, sy: 1, skew: 0, hit: -9, power: 0 };
        // What it is
        if (t < 1.3) s.path = morph(LONG, SHORT, E.inOutCubic(seg(t, 0, 1.2)));
        else if (t < 7.9) s.path = morph(SHORT, CIRCLE, E.spring(seg(t, 1.3, 2.5)));
        else if (t < 10.5) s.path = morph(CIRCLE, SQUARE, E.spring(seg(t, 7.9, 8.6)));
        else if (t < 12.2) s.path = morph(SQUARE, TRI, E.spring(seg(t, 10.5, 11.2)));
        else s.path = morph(TRI, SHEET, E.inOutCubic(seg(t, 12.2, 13)));
        s.x = key(t, [0, 800], [1.2, 560],
            // ease: a glide there and back
            [2.7, 560], [3.75, 770, E.inOutQuint], [4.9, 410, E.inOutQuint], [5.5, 560],
            // anticipate: back a little, slowly, then gone at once, and it settles
            [8.5, 560], [9.25, 505, E.outCubic], [9.55, 715, E.outBack], [9.9, 715], [10.5, 560],
            [12.2, 560], [13, 800]);
        // bounce: up (after a little crouch), then the fall
        if (t >= 5.2 && t < 7.9) {
            const top = 270;
            const crouch = key(t, [5.2, 0], [5.4, 1, E.outCubic], [5.55, 0, E.inCubic]);
            const b = bounce(t - 5.95, top);
            const y = t < 5.95 ? key(t, [5.5, 0], [5.95, top, E.outCubic]) : b.y;
            s.y = GROUND - R - 4 - y;
            const impact = b.power * Math.exp(-Math.pow((t - 5.95 - b.hit) / 0.055, 2));
            const stretch = Math.min(0.22, Math.abs(b.v) / 5200);
            s.sy = (1 - 0.32 * impact - 0.16 * crouch) * (1 + stretch);
            s.sx = 1 / s.sy;
            s.foot = true;
            s.hit = 5.95 + b.hit; s.power = b.power;
            // It leaves the ground lesson by rising back to the middle
            const back = E.inOutCubic(seg(t, 7.45, 7.9));
            s.y = lerp(s.y, 450, back);
        }
        if (t >= 5.0 && t < 5.2) s.y = lerp(450, GROUND - R - 4, E.inOutCubic(seg(t, 5.0, 5.2)));
        // anticipate: it leans away from where it is going, then throws itself forward
        s.skew = key(t, [8.5, 0], [9.25, 0.28, E.outCubic], [9.4, -0.5, E.inCubic], [9.9, 0, E.softSpring]);
        s.foot = s.foot || (t >= 8.5 && t < 10.0);
        // follow through: one turn and a third, which brings a triangle back on itself
        s.rot = key(t, [10.95, 0], [11.9, Math.PI * 2 * (4 / 3), E.inOutBack], [12.2, Math.PI * 2 * (4 / 3)]);
        if (t >= 12.2) s.rot = 0;
        s.y += -70 * Math.sin(Math.PI * seg(t, 10.95, 11.9)) * (t < 12.2 ? 1 : 0);
        return s;
    };

    const place = (c, s) => {
        c.translate(s.x, s.y);
        if (s.foot) {
            // Squash, stretch and lean from the foot of the shape
            c.translate(0, R);
            c.transform(1, 0, -s.skew, 1, 0, 0);
            c.scale(s.sx, s.sy);
            c.translate(0, -R);
        }
        if (s.rot) c.rotate(s.rot);
    };

    const graph = (c, l, t) => {
        const a = win(t, l.a + 0.25, l.b - 0.1, 0.4, 0.3);
        if (a <= 0) return;
        const x0 = 1040, y0 = 650, w = 220, h = 84;
        c.strokeStyle = rgba(Reel.paper, 0.22 * a); c.lineWidth = 1;
        c.beginPath(); c.moveTo(x0, y0 - h - 26); c.lineTo(x0, y0); c.lineTo(x0 + w + 16, y0); c.stroke();
        const drawn = E.outCubic(seg(t, l.a + 0.3, l.a + 1.1));
        c.strokeStyle = rgba(Reel.paper, 0.75 * a); c.lineWidth = 2; c.lineJoin = "round"; c.lineCap = "round";
        c.beginPath();
        for (let i = 0; i <= 60 * drawn; i++) {
            const u = i / 60, x = x0 + u * w, y = y0 - l.fn(u) * h;
            if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.stroke();
        const u = seg(t, l.m0, l.m1);
        c.fillStyle = rgba(Reel.red, a);
        c.beginPath(); c.arc(x0 + u * w, y0 - l.fn(u) * h, 5, 0, Math.PI * 2); c.fill();
    };

    /* How the letters of each word arrive: the way the word says */
    const wordFx = [
        // ease: every letter glides in from the right, the last ones from further
        (t, l) => (i, n) => { const u = E.inOutQuint(seg(t, l.a + i * 0.05, l.a + 0.9 + i * 0.05)); return { dx: (1 - u) * (140 + i * 30), a: u }; },
        // bounce: they fall and bounce, and jump again when the ball lands
        (t, l) => (i, n) => {
            const u = seg(t, l.a + i * 0.07, l.a + 0.75 + i * 0.07);
            return { dy: -(1 - E.outBounce(u)) * 260, a: seg(u, 0, 0.15), sy: 1 + 0.25 * Math.sin(Math.PI * seg(u, 0.3, 0.42)) * -1 };
        },
        // anticipate: the word leans back with the square, then snaps forward
        (t, l) => (i, n) => {
            const u = E.outCubic(seg(t, l.a + i * 0.03, l.a + 0.5 + i * 0.03));
            const lean = key(t, [8.5, 0], [9.25, -0.16, E.outCubic], [9.42, 0.2, E.inCubic], [9.95, 0, E.softSpring]);
            const push = key(t, [8.5, 0], [9.25, -14, E.outCubic], [9.45, 22, E.inCubic], [9.95, 0, E.softSpring]);
            return { a: u, dy: (1 - u) * 20, r: lean, dx: push * (0.4 + i / n) };
        },
        // follow through: the letters swing one after the other, each later and longer than the one before
        (t, l) => (i, n) => {
            const u = E.outCubic(seg(t, l.a + i * 0.025, l.a + 0.4 + i * 0.025));
            const d = t - 11.0 - i * 0.045;
            return { a: u, dy: (1 - u) * 20 + 16 * ring(d, 1.6, 3.2) * (d > 0 ? 1 : 0) * Math.sin(Math.PI * seg(d, 0, 0.2)), r: 0.22 * ring(d, 1.6, 3.2) * Math.sin(Math.PI * seg(d, 0, 0.2)) };
        }
    ];

    /* What happens when, for the score. The landings of the ball come from the same function that moves it */
    const CUES = [
        [0, "move", { dur: 1.2, intensity: 0.3, note: "the line shortens and slides to the left" }],
        [0.4, "text", { dur: 0.8, intensity: 0.3, note: "A line can learn." }],
        [1.3, "morph", { dur: 1.2, intensity: 0.6, x: 0.35, note: "the line opens into a circle, with a spring" }],
        [2.5, "word", { dur: 1.1, intensity: 0.5, x: 0.72, note: "ease: the letters glide in from the right" }],
        [2.7, "glide", { dur: 1.05, intensity: 0.4, x: 0.48, note: "the circle glides right, slow in and out" }],
        [3.75, "glide", { dur: 1.15, intensity: 0.4, x: 0.26, note: "and back left" }],
        [5.05, "draw", { dur: 0.55, intensity: 0.3, x: 0.35, note: "the ground draws itself" }],
        [5.2, "word", { dur: 1.2, intensity: 0.5, x: 0.72, note: "bounce: six letters fall and bounce, 70 ms apart" }],
        [5.2, "tension", { dur: 0.35, intensity: 0.4, x: 0.35, note: "the circle crouches" }],
        [5.5, "jump", { dur: 0.45, intensity: 0.5, x: 0.35 }],
        [7.9, "morph", { dur: 0.7, intensity: 0.6, x: 0.35, note: "circle into square" }],
        [8.0, "word", { dur: 0.8, intensity: 0.5, x: 0.72, note: "anticipate" }],
        [8.5, "tension", { dur: 0.75, intensity: 0.7, x: 0.33, note: "the square leans back, slowly" }],
        [9.25, "whoosh", { dur: 0.3, intensity: 1, x: 0.42, note: "and throws itself forward" }],
        [9.55, "settle", { dur: 0.4, intensity: 0.5, x: 0.45, note: "it overshoots and wobbles back upright" }],
        [9.9, "glide", { dur: 0.6, intensity: 0.2, x: 0.35 }],
        [10.5, "morph", { dur: 0.7, intensity: 0.6, x: 0.35, note: "square into triangle" }],
        [10.6, "word", { dur: 0.8, intensity: 0.5, x: 0.72, note: "follow through" }],
        [10.95, "spin", { dur: 0.95, intensity: 0.8, x: 0.35, note: "the triangle hops and turns 480 degrees, echoes trailing behind it" }],
        [11.0, "swing", { dur: 1.2, intensity: 0.4, x: 0.72, note: "the letters swing one after the other, 45 ms apart, and settle" }],
        [12.2, "morph", { dur: 0.8, intensity: 0.7, note: "triangle into a square sheet, moving to the middle" }],
        [12.45, "fill", { dur: 0.55, intensity: 0.6, note: "the sheet fills with paper: it is a surface now" }]
    ];
    {
        let last = -9;
        for (let t = 5.95; t < 7.5; t += 0.002) {
            const b = bounce(t - 5.95, 270);
            if (b.hit > last + 0.01 && b.power > 0.12) { CUES.push([+(5.95 + b.hit).toFixed(3), "impact", { intensity: +b.power.toFixed(2), x: 0.35, note: "the ball lands" }]); last = b.hit; }
        }
    }

    Reel.scene({
        num: "II", name: "LINE", dur: 13,
        mood: "Playful and precise, a lesson with a smile. Four short movements (ease, bounce, anticipate, follow through), each with its own character; light, rhythmic, never heavy",
        cues: CUES,
        kicks: CUES.filter((q) => q[1] == "impact").map((q) => [q[0], q[2].intensity * 0.45]).concat([[9.5, 0.35]]),
        draw(c, t) {
            mark(c, "II", "LINE", t, 13);
            caption(c, "A line can learn.", t, 0.4, 2.7);

            // The ground of the bounce and of the dash: it draws itself, and leaves the same way
            const g = E.outCubic(seg(t, 5.05, 5.6)) - E.inCubic(seg(t, 10.1, 10.5));
            if (g > 0) {
                c.strokeStyle = rgba(Reel.paper, 0.35); c.lineWidth = 1.5; c.lineCap = "round";
                c.beginPath(); c.moveTo(560 - 330 * g, GROUND); c.lineTo(560 + 330 * g, GROUND); c.stroke();
            }

            const s = state(t);
            // Dust of each landing: short strokes thrown to the sides
            const since = t - s.hit;
            if (s.power > 0.15 && since >= 0 && since < 0.32) {
                const u = since / 0.32, e = E.outCubic(u);
                c.strokeStyle = rgba(Reel.paper, (1 - u) * 0.8 * s.power); c.lineWidth = 2;
                for (const d of [-1, 1]) for (let i = 0; i < 3; i++) {
                    const ang = -0.15 - i * 0.32, len = (60 + i * 24) * s.power;
                    const x0 = s.x + d * (R * 0.9 + e * len * Math.cos(ang)), y0 = GROUND - 3 + e * len * Math.sin(ang);
                    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + d * 16 * (1 - u) * Math.cos(ang), y0 + 16 * (1 - u) * Math.sin(ang)); c.stroke();
                }
            }
            // Speed lines of the dash
            const dash = seg(t, 9.25, 9.75);
            if (dash > 0 && dash < 1) {
                c.strokeStyle = rgba(Reel.paper, 0.6 * (1 - dash)); c.lineWidth = 2;
                for (let i = 0; i < 4; i++) {
                    const y = s.y - R * 0.7 + i * R * 0.46, x1 = s.x - R - 30 - i % 2 * 30, len = 150 * Math.sin(Math.PI * dash) + 30;
                    c.beginPath(); c.moveTo(x1, y); c.lineTo(x1 - len, y); c.stroke();
                }
            }

            // The echoes of the follow through: where the shape was a moment ago
            c.lineJoin = "round"; c.lineCap = "round";
            if (t > 10.9 && t < 12.3) {
                for (let i = 6; i >= 1; i--) {
                    const e = state(t - i * 0.05);
                    c.save(); place(c, e);
                    c.strokeStyle = rgba(i % 2 ? Reel.teal : Reel.paper, 0.34 * (1 - i / 7)); c.lineWidth = 2.5;
                    c.stroke(e.path);
                    c.restore();
                }
            }
            c.save();
            place(c, s);
            const fill = seg(t, 12.45, 13);
            if (fill > 0) { c.fillStyle = rgba(Reel.paper, fill); c.fill(s.path); }
            c.strokeStyle = Reel.paper; c.lineWidth = 5;
            c.stroke(s.path);
            // The point rides the outline: once around every 4 seconds, faster when the shape hurries
            const len = s.path.getLength();
            const along = t < 1.3 ? 0.25 : (0.25 + (t - 1.3) * 0.21 + 0.1 * Math.sin(t * 1.3)) % 1;
            const p = s.path.getPointAtLength(len * (t < 1.3 ? 0.25 : along));
            // At the end it goes to the middle of the top edge, where the next chapter finds it
            const home = E.inOutCubic(seg(t, 12.2, 13));
            if (home > 0) { p.x = lerp(p.x, 0, home); p.y = lerp(p.y, s.path.getBounds().top, home); }
            c.fillStyle = fill > 0 ? rgba(Reel.red, 1) : Reel.red;
            c.beginPath(); c.arc(p.x, p.y, 9, 0, Math.PI * 2); c.fill();
            c.restore();

            // The lessons
            LESSONS.forEach((l, i) => {
                if (t < l.a || t > l.b + 0.5) return;
                const out = seg(t, l.b, l.b + 0.4);
                type(c, l.word, 1150, 470 + E.inCubic(out) * 40, {
                    font: Reel.font.light, size: l.word.length > 10 ? 84 : 112, alpha: 1 - out, tracking: 1,
                    fx: wordFx[i](t, l)
                });
                type(c, "0" + (i + 1), 1040, 340, { font: Reel.font.sans, size: 13, align: 0, tracking: 4, color: Reel.red, alpha: win(t, l.a, l.b, 0.4) * 0.9 });
                graph(c, l, t);
            });
            return { glow: lerp(0.6, 0.12, seg(t, 12.3, 13)) };
        }
    });
})();
