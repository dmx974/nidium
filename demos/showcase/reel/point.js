/*
 * I. Point. A dot wakes up on an empty stage, blinks, looks around, is given time (a clock of ticks
 * gathers around it, then falls into it) and lets go: it becomes a line, which rings like a string.
 */
"use strict";

(() => {
    const { seg, key, E, rgba, caption, mark, ring, lerp } = Reel.fn;
    const CX = 800, CY = 450;

    /* Where the dot is: two glances, left then right, and back */
    const dotX = (t) => key(t, [3.0, CX], [3.4, 748, E.outCubic], [3.85, 748], [4.4, 858, E.inOutCubic], [4.8, 858], [5.3, CX, E.inOutCubic]);

    Reel.scene({
        num: "I", name: "POINT", dur: 9,
        kicks: [[6.2, 0.7]],
        mood: "Near silence. One small presence in a large dark room: intimate, curious, a held breath until the line is let go at 6.2",
        cues: [
            [0.7, "appear", { dur: 0.8, intensity: 0.4, note: "the point is born, with a small overshoot" }],
            [1.5, "text", { dur: 0.8, intensity: 0.3, note: "This is a point." }],
            [2.05, "blink", { intensity: 0.2 }], [2.42, "blink", { intensity: 0.2 }],
            [3.0, "move", { dur: 0.4, intensity: 0.25, x: 0.47, note: "a glance to the left" }],
            [3.85, "move", { dur: 0.55, intensity: 0.3, x: 0.54, note: "a glance to the right" }],
            [4.8, "move", { dur: 0.5, intensity: 0.2, note: "back to the middle" }],
            [4.9, "text", { dur: 0.6, intensity: 0.3, note: "Give it time," }],
            [4.9, "ticks", { dur: 1.05, intensity: 0.5, count: 48, note: "48 ticks of a clock set one after the other around the point, every 4th stronger" }],
            [5.3, "tension", { dur: 0.9, intensity: 0.7, note: "the point gathers itself" }],
            [5.95, "swallow", { dur: 0.25, intensity: 0.6, note: "the ticks fall into the point" }],
            [6.2, "release", { dur: 0.5, intensity: 1, note: "the point lets go: a line shoots out to both sides (the first big moment)" }],
            [6.3, "ring", { dur: 2.2, intensity: 0.8, freq: 2.6, decay: 2.4, note: "the line rings like a plucked string: 2.6 swings a second, amplitude e^(-2.4 t)" }],
            [7.0, "text", { dur: 0.9, intensity: 0.3, note: "and it draws a line." }]
        ],
        draw(c, t) {
            mark(c, "I", "POINT", t, 9);
            caption(c, "This is a point.", t, 1.5, 4.5);
            caption(c, "Give it time,", t, 4.9, 6.9);
            caption(c, "and it draws a line.", t, 7.0, 9.0);

            const born = E.outBack(seg(t, 0.7, 1.5));
            if (born <= 0) return;

            // The clock: 48 ticks set one after the other, then swallowed
            const ticks = seg(t, 4.9, 5.95), gulp = E.inBack(seg(t, 5.95, 6.2));
            if (ticks > 0 && gulp < 1) {
                c.lineCap = "round";
                for (let i = 0; i < 48; i++) {
                    const on = seg(ticks * 48, i, i + 1.5);
                    if (on <= 0) break;
                    const a = -Math.PI / 2 + i / 48 * Math.PI * 2, big = i % 4 == 0;
                    const r0 = lerp(46, 0, gulp) + (1 - E.outBack(on)) * 10, r1 = r0 + (big ? 13 : 7) * (1 - gulp);
                    c.strokeStyle = rgba(Reel.paper, (big ? 0.9 : 0.5) * on);
                    c.lineWidth = big ? 2 : 1.3;
                    c.beginPath();
                    c.moveTo(CX + Math.cos(a) * r0, CY + Math.sin(a) * r0);
                    c.lineTo(CX + Math.cos(a) * r1, CY + Math.sin(a) * r1);
                    c.stroke();
                }
            }

            // The line: let go at 6.2, it overshoots its length, and rings
            const out = seg(t, 6.2, 7.5);
            if (out > 0) {
                const half = 600 * E.spring(out);
                const wave = 34 * ring(t - 6.3, 2.6, 2.4) * Math.sin(Math.PI * 2 * 2.6 * (t - 6.3) + 1.2);
                c.strokeStyle = Reel.paper;
                c.lineWidth = lerp(13, 5, E.outCubic(seg(t, 6.2, 6.9)));
                c.lineCap = "round"; c.lineJoin = "round";
                c.beginPath();
                for (let i = 0; i <= 48; i++) {
                    const u = i / 48, x = CX - half + 2 * half * u;
                    const y = CY + wave * Math.sin(Math.PI * u) + wave * 0.35 * Math.sin(Math.PI * 3 * u);
                    if (i) c.lineTo(x, y); else c.moveTo(x, y);
                }
                c.stroke();
            }

            // The point itself: it blinks, stretches with its speed, gathers itself before letting go
            const x = dotX(t), v = (dotX(t + 0.008) - dotX(t - 0.008)) / 0.016;
            const blink = Math.exp(-Math.pow((t - 2.05) / 0.06, 2)) + Math.exp(-Math.pow((t - 2.42) / 0.06, 2));
            const gather = key(t, [5.3, 0], [6.15, 1, E.inOutCubic], [6.3, 0, E.outExpo]);
            const stretch = 1 + Math.min(0.6, Math.abs(v) / 700);
            const breath = 1 + 0.06 * Math.sin(t * 2.4);
            const r = 9 * born * breath * (1 - 0.3 * gather) + 3 * Math.exp(-Math.pow((t - 6.25) / 0.1, 2));
            const wy = t > 6.3 ? 34 * ring(t - 6.3, 2.6, 2.4) * Math.sin(Math.PI * 2 * 2.6 * (t - 6.3) + 1.2) : 0;
            c.save();
            c.translate(x, CY + wy);
            c.scale(stretch * (1 + 0.45 * gather), (1 / stretch) * (1 - 0.9 * Math.min(1, blink)) * (1 - 0.35 * gather));
            c.fillStyle = Reel.red;
            c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill();
            c.restore();
            return { glow: 0.7 };
        }
    });
})();
