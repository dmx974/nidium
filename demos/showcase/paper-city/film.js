/*
 * Paper City: the film. Where the camera is, where the sun is and what the book does at each time of the
 * piece, and when each place of the city unfolds. Everything here is a function of the time alone.
 */
"use strict";

(() => {
    const { seg, sat, smooth, lerp, key, E, fbm } = Paper.fn, M = Paper.M;

    /* The book: two pages of HX by 2 HZ, the spine on the z axis. Blocks of PITCH with streets between them,
       an avenue of 2 AVENUE along the spine, a plaza around the tower, a river across both pages */
    const B = Paper.BOOK = { HX: 330, HZ: 225, PITCH: 15, BLOCK: 10.5, AVENUE: 4, PLAZA: 46, RIVER: 8 };
    Paper.riverZ = (x) => 84 + 16 * Math.sin(x * 0.011 + 0.6) + 7 * Math.sin(x * 0.031);
    /* The first house, alone in its block at the beginning of the avenue */
    const FIRST = Paper.FIRST = [10.5, -203];
    const T = Paper.T = {
        first: 1.35,          // the first house stands up
        run: 5.2,             // the camera sets off down the avenue,
        arrive: 14.8,         // and reaches the plaza
        tower: 12.4,          // the first tier of the tower; one more every 0.55 s
        spire: 15.5,
        cranes: 17.6,
        windows: 29.6,        // the first windows light up
        lanterns: 29.2,
        fold: [37.0, 40.6],   // the city folds back, from the edges of the pages
        close: [39.8, 43.4]   // and the book closes
    };

    /* The run down the avenue: where the camera is on the z axis */
    const runZ = (t) => { const u = seg(t, T.run, T.arrive); return lerp(-216, -44, u * u * (3 - 2 * u)); };
    const runTime = (z) => {
        if (z <= -216) return T.run;
        if (z >= -44) return T.arrive;
        let a = T.run, b = T.arrive;
        for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (runZ(m) < z) a = m; else b = m; }
        return a;
    };
    /* When the place (x, z) unfolds: a wave that runs 45 units ahead of the camera along the avenue and
       spreads sideways, then one that leaves the plaza in a circle; around the first house, a ripple */
    Paper.openTime = (x, z) => {
        const run = runTime(z - 45) + Math.abs(x) * 0.018;
        const ring = T.tower + 0.5 + Math.max(Math.hypot(x, z) - 46, 0) / 42;
        const d = Math.hypot(x - FIRST[0], z - FIRST[1]);
        const ripple = d < 48 ? 2.5 + d * 0.055 : 99;
        return Math.min(run, ring, ripple);
    };

    /* ------------------------------------------------------------------------------------- The camera
       Five shots, each a path of its own, blended into the next one over a second or two */
    const shots = [
        // The first house, through a long lens
        (t) => ({
            eye: [lerp(-5, -2.5, smooth(t, 0, 6)), lerp(1.3, 2.3, smooth(t, 0, 6)), lerp(-223.5, -221, smooth(t, 0, 6))],
            target: [FIRST[0], lerp(1.8, 2.8, smooth(t, 0.8, 3)), FIRST[1]], fov: 27
        }),
        // Down the avenue, low and fast, behind the wave
        (t) => {
            const z = runZ(t), u = seg(t, T.run, T.arrive);
            return {
                eye: [1.2 * Math.sin(t * 0.9), lerp(2.3, 7, u * u), z],
                target: [0, lerp(4.5, 20, u * u) + 22 * smooth(u, 0.7, 1), z + 60], fov: 64
            };
        },
        // Up around the tower, close to it, then away in a spiral that opens
        (t) => {
            const u = seg(t, 14.5, 27), e = u * u * (3 - 2 * u), a = 5.6 * (0.4 * u + 0.6 * e), out = smooth(u, 0.42, 1);
            const r = lerp(44, 190, out), h = lerp(7, 112, smooth(u, 0, 0.5)) + 58 * out;
            return { eye: [r * Math.sin(a), h, -r * Math.cos(a)], target: [0, key(u, [0, 42], [0.45, 92], [1, 36]), 0], fov: lerp(64, 44, out) };
        },
        // Down again at night, over the roofs, among the lanterns
        (t) => {
            const u = smooth(t, 26, 37.5), v = 1 - u;
            const P = [[-150, 170, -130], [-210, 70, 40], [-80, 48, 130], [90, 58, 80]];
            const b = (i) => v * v * v * P[0][i] + 3 * v * v * u * P[1][i] + 3 * v * u * u * P[2][i] + u * u * u * P[3][i];
            return { eye: [b(0), b(1), b(2)], target: [lerp(0, 20, u * u), lerp(30, 52, u), lerp(0, -20, u * u)], fov: lerp(44, 38, u) };
        },
        // Away: over the city while it folds, then down, to look at the book from the table
        (t) => {
            const u = smooth(t, 36, 44.6), v = 1 - u;
            const P = [[90, 58, 80], [400, 600, -470], [500, 92, -650]];
            const b = (i) => v * v * P[0][i] + 2 * u * v * P[1][i] + u * u * P[2][i];
            return { eye: [b(0), b(1), b(2)], target: [0, key(u, [0, 52], [0.5, 60], [1, 178]), 0], fov: lerp(38, 33, u) };
        }
    ];
    const joints = [[4.7, 6.4], [14.1, 15.7], [25.6, 28.2], [35.6, 38.6]];
    Paper.camera = (t) => {
        let c = shots[0](t);
        for (let i = 0; i < joints.length; i++) {
            const w = smooth(t, joints[i][0], joints[i][1]);
            if (w <= 0) break;
            const n = shots[i + 1](t);
            c = w >= 1 ? n : { eye: M.mix(c.eye, n.eye, w), target: M.mix(c.target, n.target, w), fov: lerp(c.fov, n.fov, w) };
        }
        // A hand holds it
        const k = 0.05 + 0.25 * smooth(t, 5, 8) * (1 - smooth(t, 14, 17));
        c.eye = [c.eye[0] + fbm(t * 0.7 + 3) * k, c.eye[1] + fbm(t * 0.8 + 40) * k * 0.6, c.eye[2] + fbm(t * 0.6 + 90) * k];
        return c;
    };

    /* ------------------------------------------------------------------------- The sun and the rest */
    const DEG = Math.PI / 180;
    const dir = (el, az) => [Math.cos(el * DEG) * Math.sin(az * DEG), Math.sin(el * DEG), Math.cos(el * DEG) * Math.cos(az * DEG)];
    const L = E.linear;
    Paper.state = (t) => {
        const cam = Paper.camera(t);
        const el = key(t, [0, -5], [5, 1.5, L], [9, 8, L], [15, 22, L], [21, 44, L], [26, 26, L], [29.5, 6, L], [32, -5, L], [36, -14, L]);
        // It rises at the end of the avenue, ahead of the run, and sets where the last flight looks
        const az = lerp(14, 128, sat(t / 33));
        const day = smooth(el, -4, 3), night = 1 - smooth(el, -6, 2);
        const high = smooth(el, 2, 26);
        const moon = smooth(t, 32.5, 35.5);
        // The light: the sun, red when it is low, then a moon
        const sun = el > -4.5 ? dir(Math.max(el, 1.2), az) : dir(52, 215);
        const sunCol = el > -4.5
            ? [day * lerp(2.9, 2.6, high), day * lerp(1.25, 2.4, high), day * lerp(0.5, 2.1, high)]
            : [0.24 * moon, 0.34 * moon, 0.62 * moon];
        const mix3 = (a, b, u) => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
        const zenith = mix3(mix3([0.004, 0.007, 0.022], [0.09, 0.13, 0.34], day), [0.16, 0.36, 0.78], high);
        const horizon = mix3(mix3([0.012, 0.018, 0.05], [1.1, 0.52, 0.26], day), [0.74, 0.84, 0.95], high);
        const amb = mix3(mix3([0.012, 0.018, 0.045], [0.20, 0.22, 0.36], day), [0.26, 0.34, 0.52], high);
        const bounce = mix3(mix3([0.006, 0.008, 0.016], [0.16, 0.11, 0.09], day), [0.30, 0.27, 0.22], high);
        // The lanterns light what is over them
        const warm = smooth(t, T.lanterns, T.lanterns + 6);
        bounce[0] += 0.11 * warm; bounce[1] += 0.055 * warm; bounce[2] += 0.02 * warm;
        const closing = seg(t, T.close[0], T.close[1]);
        return {
            t, cam, sun, sunCol, zenith, horizon, amb, bounce, night, el,
            // (thick at sunrise, seen from the street; the evening is seen from above, through much more air)
            fogK: lerp(lerp(0.0009, 0.00042, high), 0.00034, smooth(t, 18, 24)) * (1 - 0.5 * night),
            exposure: key(t, [0, 2.6], [4, 1.8], [9, 1.0], [15, 0.72], [26, 0.78], [30, 1.0], [34, 1.1], [37.5, 0.74], [40.5, 0.85], [43, 1.15], [45, 1.25]),
            // What is sharp, and how much the rest is not
            focus: key(t, [0, M.len(M.sub(cam.eye, [FIRST[0], 2.5, FIRST[1]]))], [4.7, M.len(M.sub(cam.eye, [FIRST[0], 2.5, FIRST[1]]))], [6.5, 60], [14, 70], [16, M.len(M.sub(cam.eye, [0, 40, 0]))],
                [27, 240], [31, 90], [36, 70], [39, 500], [45, 820]),
            aperture: key(t, [0, 1], [4.6, 1], [6.5, 0.12], [14, 0.12], [18, 0.3], [27, 0.3], [30, 0.85], [36, 0.85], [39, 0.25]),
            fold: seg(t, T.fold[0], T.fold[1]),
            // (not quite shut: the light of the city shows between the pages)
            page: 0.986 * Math.PI / 2 * E.inOutCubic(closing),
            // The middle and the half size of what the shadows cover
            shadowAt: [lerp(FIRST[0], 0, smooth(t, 4.6, 6.6)), 0, key(t, [0, FIRST[1]], [4.6, FIRST[1]], [6.6, runZ(6.6) + 70, E.inOutCubic], [14.8, 20, L], [18, 0])],
            shadowR: key(t, [0, 60], [4.6, 60], [6.6, 150], [14.8, 170], [18, 300], [21.5, 420])
        };
    };

    /* ------------------------------------------------------------------------------------- Chapters */
    const { type } = Paper.fn;
    Paper.scene({ num: "I", name: "FOLD", dur: 5.5,
        mood: "Before dawn, a blank page in a dark room. Close, quiet, held: one small house stands up out of the paper (1.35), and its garden after it",
        cues: [
            [1.35, "pop", { intensity: 0.6, note: "the first house swings up from the page, with a wobble" }],
            [2.5, "ripple", { dur: 2.6, intensity: 0.4, note: "trees and the houses around stand up one after the other, a ripple that spreads" }]
        ],
        kicks: [[1.35, 0.35]] });
    Paper.scene({ num: "II", name: "AVENUE", dur: 9.5,
        mood: "Sunrise and speed. The camera runs down the avenue, low; the city stands up on both sides just ahead of it, like a wave it never catches. Joy, momentum, a rising pulse",
        cues: [
            [0, "start", { dur: 1.5, intensity: 0.6, note: "the camera swings onto the avenue and sets off" }],
            [0, "wave", { dur: 9.3, intensity: 0.9, peak: 4.6, note: "hundreds of paper buildings and trees swing up, left and right, ahead of the camera: a continuous rattle of paper, fastest around 10.1 s of the piece" }],
            [T.tower + 0.5 - 5.5, "ring", { dur: 8.4, intensity: 0.6, note: "a second wave leaves the plaza in a circle, around the tower, and reaches the corners of the pages around 21.3 s" }],
            [T.tower - 5.5, "tower", { dur: 3.1, intensity: 0.8, note: "ahead, the tower stacks itself, a tier every 0.55 s (12.4, 12.95, 13.5, 14.05, 14.6)" }]
        ] });
    Paper.scene({ num: "III", name: "TOWER", dur: 11.5,
        mood: "The reveal. The camera spirals up around the tower while the wave reaches the edges: it is a city, then it is a book on a table. Wide, bright, generous; cranes take off",
        cues: [
            [T.spire - 15, "spire", { intensity: 1, note: "the red spire snaps up on top of the tower: the top of the first half" }],
            [T.cranes - 15, "cranes", { dur: 6, intensity: 0.7, note: "thousands of paper cranes take off from the roofs and turn around the tower" }],
            [7, "wide", { dur: 4.5, intensity: 0.5, note: "high up: the whole city, the river, the edges of the book" }]
        ],
        kicks: [[T.spire - 15, 0.6]] });
    Paper.scene({ num: "IV", name: "LANTERNS", dur: 10,
        mood: "Dusk, then night. The sun goes down red, windows light up in a wave from the tower, and lanterns rise by thousands. The camera comes down and glides among them. Warm, slow, wonder",
        cues: [
            [T.windows - 26.5, "windows", { dur: 5, intensity: 0.6, note: "windows light up, from the tower outwards" }],
            [T.lanterns - 26.5, "lanterns", { dur: 11, intensity: 0.9, note: "lanterns leave the streets and rise, a few around the tower first, thousands by 35 s; they stay in the sky to the end" }],
            [3.5, "sunset", { dur: 2.5, intensity: 0.5, note: "the sun touches the horizon (30) and is gone (32.5); the moon after it" }]
        ] });
    Paper.scene({ num: "V", name: "CLOSE", dur: 8.5,
        mood: "The end of the story. The camera pulls away, the city folds back flat from the edges, the book closes on it (the covers meet at 43.4). The lanterns stay in the sky. A last breath",
        cues: [
            [0.5, "fold", { dur: 3.6, intensity: 0.7, note: "the city folds back flat, from the edges of the pages to the spine: the same rattle, backwards" }],
            [3.3, "close", { dur: 3.6, intensity: 0.9, note: "the two pages rise and the book closes" }],
            [6.9, "shut", { intensity: 0.8, note: "the covers meet" }],
            [7.2, "title", { dur: 1.3, intensity: 0.4, note: "Paper City" }]
        ],
        kicks: [[6.9, 0.5]],
        draw(c, t) {
            const a = smooth(t, 7.0, 7.9);
            if (a <= 0) return;
            type(c, "Paper City", 800, 742, { font: Paper.font.serif, size: 54, alpha: a, tracking: 1,
                fx: (i) => { const u = E.outCubic(seg(t, 7.0 + i * 0.04, 7.6 + i * 0.04)); return { a: u, dy: (1 - u) * 18 }; } });
            // (what is drawn: the buildings and the trees, the lanterns, the cranes)
            const pieces = String(Paper.pieceCount || 15000).replace(/(\d)(?=(\d{3})+$)/g, "$1 ");
            type(c, "A POP-UP BOOK OF " + pieces + " PIECES OF PAPER      UNFOLDED LIVE IN WEBGL      NO BROWSER", 800, 790,
                { font: Paper.font.sans, size: 14, alpha: a * 0.75 * smooth(t, 7.5, 8.1), tracking: 4.5 });
        } });
})();
