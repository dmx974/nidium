/*
 * III. Fold. The line has closed into a sheet of paper. Three folds make a hat, a pull makes a boat, and
 * a sea of lines rises around it: islands stand up like the pages of a pop-up book, the boat sails to a shore.
 *
 * A fold is a flap turning around its crease: seen from above, its points keep their place along the
 * crease and their distance to it is multiplied by the cosine of the angle (1, then 0 on edge, then -1).
 */
"use strict";

(() => {
    const { seg, sat, key, E, rgba, mixc, caption, mark, lerp, hash, noise, win } = Reel.fn;
    const S = 190, CX = 800, CY = 450, WATER = 600;
    const FRONT = "#f3ead9", BACK = "#cfc3ab";

    /* The points of a flap, turned by u (0 flat, 1 folded over) around the crease a-b */
    const fold = (pts, a, b, u) => {
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
        const c = Math.cos(Math.PI * u);
        return pts.map((p) => {
            const d = (p[0] - a[0]) * nx + (p[1] - a[1]) * ny;
            return [p[0] + nx * d * (c - 1), p[1] + ny * d * (c - 1)];
        });
    };
    const poly = (c, pts, fill, stroke, w) => {
        c.beginPath();
        c.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
        c.closePath();
        if (fill) { c.fillStyle = fill; c.fill(); }
        if (stroke) { c.strokeStyle = stroke; c.lineWidth = w || 2; c.stroke(); }
    };
    /* A flap in the light: bright when flat, dark on edge, and its other side once over */
    const flap = (c, pts, a, b, u, w) => {
        const shade = Math.sin(Math.PI * u);
        poly(c, fold(pts, a, b, u), mixc(u < 0.5 ? FRONT : BACK, "#5d5546", shade * 0.55), rgba(Reel.ink, 0.55), w || 1.5);
    };
    const mixp = (a, b, u) => a.map((p, i) => [lerp(p[0], b[i][0], u), lerp(p[1], b[i][1], u)]);

    const B = 0.72 * S, BR = 0.44 * S;         // where the corners are folded to, the top of the brim
    const HAT_BAND = [[-S, BR], [S, BR], [S, B], [-S, B]];
    const HAT_TOP = [[0, 0], [S * BR / B, BR], [-S * BR / B, BR]];
    const HULL = [[-1.3 * S, 0.40 * S], [1.3 * S, 0.40 * S], [0.72 * S, 0.80 * S], [-0.72 * S, 0.80 * S]];
    const SAIL = [[0, -0.22 * S], [0.46 * S, 0.40 * S], [-0.46 * S, 0.40 * S]];

    /* The sheet being folded, in its own coordinates (the fold line of the first fold is y = 0) */
    const paper = (c, t) => {
        const a = E.inOutCubic(seg(t, 0.7, 1.7)), b1 = E.inOutCubic(seg(t, 2.0, 2.9)), b2 = E.inOutCubic(seg(t, 2.2, 3.1));
        const d = E.inOutCubic(seg(t, 3.3, 4.2)), pull = seg(t, 4.5, 5.5);
        const edge = rgba(Reel.ink, 0.55);
        if (pull > 0) {
            // The hat is pulled open into a boat: a pinch, then it springs to its shape
            const u = E.spring(pull);
            // The sail has two faces, one in the light; the hull a fold along its length
            const s = mixp(HAT_TOP, SAIL, u), h = mixp(HAT_BAND, HULL, u), my = lerp(BR, 0.40 * S, u);
            poly(c, [s[0], s[1], [0, my]], mixc(FRONT, BACK, 0.2 + 0.8 * sat(u)), null);
            poly(c, [s[0], [0, my], s[2]], FRONT, null);
            poly(c, h, FRONT, null);
            const lip = lerp(0.3, 0.42, sat(u));
            poly(c, [mixp([h[0]], [h[3]], lip)[0], mixp([h[1]], [h[2]], lip)[0], h[2], h[3]], mixc(FRONT, BACK, 0.75 * sat(u)), null);
            return;
        }
        if (a <= 0) return poly(c, [[-S, -S], [S, -S], [S, S], [-S, S]], FRONT, edge, 1.5);
        if (a < 1) {
            // The lower half, and the upper half coming down on it
            poly(c, [[-S, 0], [S, 0], [S, S], [-S, S]], FRONT, edge, 1.5);
            flap(c, [[-S, -S], [S, -S], [S, 0], [-S, 0]], [-S, 0], [S, 0], a);
            return;
        }
        // Folded in two: the two top corners come down to the middle, then the brim comes up
        const body = [[0, 0], [S, B], [S, S], [-S, S], [-S, B]];
        if (d < 1) poly(c, [[-S, B], [S, B], [S, S], [-S, S]], BACK, edge, 1.5);
        poly(c, [[0, 0], [S, B], [-S, B]], BACK, edge, 1.5);
        if (b1 < 1) flap(c, [[-S, 0], [0, 0], [-S, B]], [0, 0], [-S, B], b1 * 0.999);
        else poly(c, fold([[-S, 0], [0, 0], [-S, B]], [0, 0], [-S, B], 1), mixc(FRONT, BACK, 0.25), edge, 1.5);
        if (b2 < 1) flap(c, [[S, 0], [0, 0], [S, B]], [0, 0], [S, B], b2 * 0.999);
        else poly(c, fold([[S, 0], [0, 0], [S, B]], [0, 0], [S, B], 1), mixc(FRONT, BACK, 0.25), edge, 1.5);
        if (d > 0) {
            const shade = Math.sin(Math.PI * d);
            poly(c, fold([[-S, B], [S, B], [S, S], [-S, S]], [-S, B], [S, B], d), mixc(d < 0.5 ? BACK : FRONT, "#5d5546", shade * 0.5), edge, 1.5);
        }
    };

    /* The sea: five lines, each a sum of two swells. The nearer, the bigger and the faster */
    const swell = (layer, x, t, amp) => {
        const k = 0.006 + layer * 0.0011, sp = 0.7 + layer * 0.28;
        return amp * (9 + layer * 4.5) * (Math.sin(x * k + t * sp + layer * 1.7) + 0.45 * Math.sin(x * k * 2.3 - t * sp * 1.4 + layer));
    };
    const waveY = (layer) => WATER - 78 + layer * 26;
    const sea = (c, layer, t, amp, reveal, scroll, xmax) => {
        // It rises from under the stage, the far lines first
        const y0 = waveY(layer) + (1 - reveal) * (340 + layer * 40), x0 = -20, x1 = Math.min(1620, xmax === undefined ? 1620 : xmax);
        if (x1 <= x0 || reveal <= 0) return;
        c.beginPath();
        for (let x = x0; x <= x1 + 1; x += 16) {
            const y = y0 + swell(layer, x + scroll * (0.35 + layer * 0.16), t, amp);
            if (x == x0) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.strokeStyle = rgba(Reel.paper, (0.28 + layer * 0.15) * reveal); c.lineWidth = 1.2 + layer * 0.45;
        c.stroke();
        c.lineTo(x1, 920); c.lineTo(x0, 920); c.closePath();
        const g = c.createLinearGradient(0, y0 - 30, 0, 900);
        g.addColorStop(0, mixc("#2b3f78", Reel.ink, 0.1 + layer * 0.17, 1));
        g.addColorStop(0.55, Reel.ink);
        c.fillStyle = g;
        c.fill();
    };

    /* Islands: two faces of folded paper that stand up from the horizon */
    const island = (c, x, w, h, up) => {
        if (up <= 0) return;
        const y = waveY(0) + 4, hh = h * up;
        poly(c, [[x - w * 0.55, y], [x + w * 0.08, y - hh], [x + w * 0.12, y]], rgba("#6f779a", 0.8), null);
        poly(c, [[x + w * 0.12, y], [x + w * 0.08, y - hh], [x + w * 0.5, y]], rgba("#3b4468", 0.9), null);
    };

    /* Where the boat is on screen, how the camera sees the scene */
    const boatX = (t) => key(t, [5.3, CX], [7.2, 520, E.inOutCubic], [11.2, 620], [13.0, 905, E.inOutCubic]);
    const scrollAt = (t) => key(t, [6.2, 0], [8, 260, E.inCubic], [11.5, 1340, E.linear], [13.2, 1700, E.outCubic]);
    Reel.landing = { x: 905, y: WATER };

    Reel.scene({
        num: "III", name: "FOLD", dur: 14, post: 2.6,
        mood: "Paper, then open air. The folds are dry, close and tactile (0 to 5.5); then the world opens: a wide, calm sea at sunrise, wonder, a slow swell, gulls. Warm and hopeful",
        cues: [
            [0.5, "text", { dur: 0.6, intensity: 0.3, note: "Fold it," }],
            [0.7, "fold", { dur: 1.0, intensity: 0.7, note: "the sheet folds in two, top onto bottom; it lands at 1.7" }],
            [1.7, "crease", { intensity: 0.5 }],
            [2.0, "fold", { dur: 0.9, intensity: 0.5, x: 0.44, note: "left corner down" }], [2.9, "crease", { intensity: 0.4, x: 0.44 }],
            [2.2, "fold", { dur: 0.9, intensity: 0.5, x: 0.56, note: "right corner down" }], [3.1, "crease", { intensity: 0.4, x: 0.56 }],
            [3.3, "fold", { dur: 0.9, intensity: 0.6, note: "the brim comes up" }], [4.2, "crease", { intensity: 0.5 }],
            [4.5, "pop", { dur: 1.0, intensity: 0.9, note: "the hat is pulled open and springs into a boat" }],
            [5.3, "swell", { dur: 1.6, intensity: 0.8, note: "the sea rises from under the stage, five lines; the boat shrinks into the scene" }],
            [5.3, "bed", { dur: 11.3, intensity: 0.5, note: "sea ambience until the scene has left the stage (2.6 s into the next chapter)" }],
            [5.6, "text", { dur: 0.9, intensity: 0.3, note: "and it holds the wind." }],
            [6.0, "rise", { dur: 3.5, intensity: 0.6, x: 0.75, note: "the sun comes up behind the horizon" }],
            [6.6, "pop", { dur: 0.8, intensity: 0.4, x: 0.39, note: "an island stands up, like a page of a pop-up book" }],
            [7.0, "pop", { dur: 0.8, intensity: 0.5, x: 0.85, note: "another island" }],
            [7.2, "gulls", { dur: 6, intensity: 0.3, x: 0.9, note: "four gulls cross from the right" }],
            [8.6, "pop", { dur: 0.8, intensity: 0.3, x: 0.9 }], [9.6, "pop", { dur: 0.8, intensity: 0.4, x: 0.95 }],
            [9.0, "text", { dur: 1.1, intensity: 0.3, note: "The sea is only more lines." }],
            [11.2, "approach", { dur: 1.8, intensity: 0.5, x: 0.6, note: "a shore comes from the right" }],
            [13.0, "land", { intensity: 0.6, x: 0.57, note: "the hull touches the beach" }],
            [13.2, "morph", { dur: 0.8, intensity: 0.6, x: 0.57, note: "the boat closes up into a standing line" }]
        ],
        draw(c, t) {
            // After its end the scene is still there, leaving to the left as the walker sets off
            const cam = t > 14 && Reel.walkCam ? Reel.walkCam(t - 14) : 0;
            if (t < 14) {
                mark(c, "III", "FOLD", t, 14);
                caption(c, "Fold it,", t, 0.5, 3.4);
                caption(c, "and it holds the wind.", t, 5.6, 8.6);
                caption(c, "The sea is only more lines.", t, 9.0, 12.2);
            }
            c.translate(-cam, 0);
            const world = seg(t, 5.3, 6.9), amp = E.outCubic(seg(t, 5.6, 7.6)), scroll = scrollAt(t);
            const tw = t;

            if (world > 0) {
                // The sun, drawn by one stroke, and its rings
                const sunUp = E.outCubic(seg(t, 6.0, 9.5));
                const sx = 1210 - scroll * 0.05, sy = waveY(0) + 60 - 300 * sunUp;
                c.fillStyle = rgba(Reel.gold, 0.16 * sunUp);
                c.beginPath(); c.arc(sx, sy, 150, 0, Math.PI * 2); c.fill();
                c.fillStyle = rgba(Reel.gold, 0.9 * sunUp);
                c.beginPath(); c.arc(sx, sy, 62, 0, Math.PI * 2); c.fill();
                c.strokeStyle = rgba(Reel.gold, 0.5 * sunUp); c.lineWidth = 1.5;
                for (let i = 0; i < 3; i++) {
                    const a0 = tw * (0.25 + i * 0.1) + i * 2.1, r = 86 + i * 22;
                    c.beginPath(); c.arc(sx, sy, r, a0, a0 + 1.4 + i * 0.5); c.stroke();
                }
                // Islands of the horizon
                const isl = [[620, 230, 110, 6.6], [1460, 330, 160, 7.0], [2300, 200, 90, 8.6], [2950, 380, 180, 9.6]];
                for (const [ix, w, h, at] of isl) island(c, ix - scroll * 0.3, w, h, E.outBack(seg(t, at, at + 0.8)));
                // Gulls: two strokes that flap
                for (let i = 0; i < 4; i++) {
                    const gx = 1750 + i * 190 - (t - 7.2) * (120 + i * 22), gy = 250 + i * 37 + 12 * Math.sin(t * 1.3 + i);
                    const f = Math.sin(t * 7 + i * 1.9) * 9;
                    c.strokeStyle = rgba(Reel.paper, 0.7); c.lineWidth = 1.8; c.lineCap = "round";
                    c.beginPath(); c.moveTo(gx - 16, gy - f); c.quadraticCurveTo(gx - 7, gy - 6 - f * 0.3, gx, gy);
                    c.quadraticCurveTo(gx + 7, gy - 6 - f * 0.3, gx + 16, gy - f); c.stroke();
                }
            }
            for (let l = 0; l < 4; l++) if (world > 0) sea(c, l, tw, amp, E.outCubic(sat(world * 1.3 - l * 0.075)), scroll);

            const shoreX = 760 + (1700 - scroll);
            // The paper: folded in the middle of the stage, then a boat on the fourth wave
            const small = E.inOutCubic(seg(t, 5.3, 7.0));
            const bx = boatX(t), k = lerp(1, 0.6, small);
            const wy = waveY(3) + swell(3, bx + scroll * (0.35 + 3 * 0.16), tw, amp);
            const slope = (swell(3, bx + 14 + scroll * 0.83, tw, amp) - swell(3, bx - 14 + scroll * 0.83, tw, amp)) / 28;
            const landed = E.inOutCubic(seg(t, 12.4, 13.2));
            const stand = E.inOutCubic(seg(t, 13.2, 14.0));
            const fa = E.inOutCubic(seg(t, 0.7, 1.7));
            const by = lerp(lerp(CY - S / 2 * fa, wy - 0.62 * S * k, small), WATER - 0.8 * S * k, landed);
            if (stand < 1) {
                c.save();
                c.translate(bx, by);
                c.rotate(Math.atan(slope) * 0.5 * small * (1 - landed) + 0.05 * Math.sin(t * 1.7) * small * (1 - landed));
                c.scale(k * (1 - stand * 0.97), k);
                c.globalAlpha = 1;
                paper(c, t);
                c.restore();
            }
            // The mast is the line itself, and the point is its light: at the end only they are left, standing
            if (stand > 0 && t < 14) {
                c.strokeStyle = Reel.paper; c.lineWidth = 5; c.lineCap = "round";
                c.beginPath(); c.moveTo(bx, lerp(by - 0.22 * S * k, WATER - 150, stand)); c.lineTo(bx, lerp(by + 0.8 * S * k, WATER, stand)); c.stroke();
            }
            // The point stays on top of the paper: on its upper edge, then at the head of the mast
            const top = fa < 0.5 ? -S * Math.cos(Math.PI * fa) : lerp(0, -0.22 * S, E.spring(seg(t, 4.5, 5.5)));
            const py = lerp(by + k * top - 13 * small, WATER - 168, stand);
            c.fillStyle = rgba(Reel.red, t < 14 ? 1 : 0);
            c.beginPath(); c.arc(bx, py, lerp(9, 7, small) + 2 * stand, 0, Math.PI * 2); c.fill();

            // The nearest wave passes in front of the hull
            if (world > 0) sea(c, 4, tw, amp, E.outCubic(sat(world * 1.3 - 0.3)), scroll, shoreX + 110 + cam);
            // The shore: land that comes from the right and stops under the boat, its beach going under the sea
            if (world > 0 && shoreX < 1700 + cam) {
                c.beginPath();
                c.moveTo(shoreX - 420, 920);
                c.bezierCurveTo(shoreX - 200, WATER + 60, shoreX - 60, WATER, shoreX + 110, WATER);
                c.lineTo(5000, WATER); c.lineTo(5000, 920); c.closePath();
                c.fillStyle = Reel.ink; c.fill();
                c.beginPath();
                c.moveTo(shoreX - 330, WATER + 170);
                c.bezierCurveTo(shoreX - 190, WATER + 52, shoreX - 60, WATER, shoreX + 110, WATER);
                c.lineTo(5000, WATER);
                const lg = c.createLinearGradient(shoreX - 330, 0, shoreX - 60, 0);
                lg.addColorStop(0, rgba(Reel.paper, 0)); lg.addColorStop(1, rgba(Reel.paper, 0.85));
                c.strokeStyle = lg; c.lineWidth = 2.5; c.stroke();
            }
            return { glow: lerp(0.12, 0.4, world) };
        }
    });
})();
