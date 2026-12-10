/*
 * Reel: the score. Nothing is recorded: every sound is computed by the procedural engine of nidium
 * (require("Sound")), and everything is written here from the cues of the piece (Reel.cues: what happens, when,
 * where on the stage), so the music lands on the picture: the ball, the steps of the walker, each letter.
 *
 * The score is a list of commands with their time, given once to the engine (Sound.timeline); each frame tells
 * the time of the piece (Sound.sync), so the cues play at their sample, whatever the frame rate, and the piece can
 * be paused, scrubbed and looped: what lasts at the new time (the sea, a held chord) starts again from there.
 * The same list gives the same sound each time: the random choices come from a generator seeded here.
 *
 * The key is D. The point is one note, the A above (81): born with it, it lands on it as the dot of the i.
 *
 * Key: M mutes. Arguments: the ones of Sound, --volume=<0 to 1> and --mute.
 */
"use strict";

Reel.score = function(cues) {
    const out = [];
    // the random numbers of the score (mulberry32)
    let seed = 0x5eed1e;
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    const pan = (x) => Math.max(-1, Math.min(1, ((x === undefined ? 0.5 : x) - 0.5) * 1.7));

    /* A note of a patch: vel 0 to 1, dur in seconds (0: what the patch lasts), o: pan, rev, gain, ov (overrides) */
    const N = (t, patch, note, vel, dur, o) => {
        o = o || {};
        const p = { bus: o.bus || "music" };
        for (const k of ["pan", "rev", "del", "cho", "gain"]) if (o[k] !== undefined) p[k] = o[k];
        out.push({ t: Math.max(0, t), c: { op: "note", patch, note, vel, dur: dur || 0, ov: o.ov, p } });
    };
    const H = (t, name, p) => out.push({ t: Math.max(0, t), c: { op: "hit", name, p: p || {} } });
    const chord = (t, patch, notes, vel, dur, o) => { for (const n of notes) N(t, patch, n, vel, dur, o); };
    const loop = (t, id, name, p) => out.push({ t, c: { op: "loop", id, name, p } });
    const set = (t, id, p) => out.push({ t, c: { op: "set", id, p } });
    const stop = (t, id, fade) => out.push({ t, c: { op: "stop", id, fade } });

    /* The harmony: what is under each moment, for the sounds that pick a note */
    const D = [50, 57, 62, 66, 69], G = [43, 55, 59, 62, 67], A = [45, 57, 61, 64, 69], Bm = [47, 59, 62, 66, 71];
    const Fsm = [42, 54, 57, 61, 66], Em = [40, 52, 55, 59, 64], Asus = [45, 57, 62, 64, 69];
    const Dm = [38, 50, 57, 62, 65], Bb = [34, 46, 53, 58, 62], F = [41, 53, 57, 60, 65], C = [36, 48, 55, 60, 64];
    const HARMONY = [
        [0, D], [14, G], [17, Bm], [18.25, A], [19.5, D], [30.5, G], [33.2, A], [35, D],
        [39.77, A], [41.32, Bm], [42.87, G], [44.42, Em], [45.97, Asus],
        [50, Dm], [52.9, Bb], [54.2, F], [55.5, C], [58.8, G], [61.5, D], [63.75, Asus], [65.15, D]
    ];
    const harmony = (t) => { let h = D; for (const [at, c] of HARMONY) if (t >= at) h = c; return h; };
    const PENTA = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86];

    /* {{{ What a cue sounds like, by chapter and type. c: { t, dur, intensity, x, ... } */

    const boing = { n: 0 };
    const COMMON = {
        // a sentence sets itself: two soft notes of the chord, the second higher
        text(c) {
            const h = harmony(c.t), v = 0.16 + 0.3 * c.intensity;
            N(c.t, "epiano", h[2] + 12, v, 0.5, { rev: 0.45 });
            N(c.t + Math.min(0.35, c.dur * 0.45), "epiano", h[4] + 12, v * 0.9, 0.7, { rev: 0.45 });
        },
        blink(c) { N(c.t, "blip", 93, 0.16, 0, { ov: { d: 0.03 }, pan: pan(c.x), rev: 0.3 }); },
        // a shape becomes another, with a spring: each time a step higher in the chord
        morph(c) {
            const h = harmony(c.t);
            N(c.t, "boing", h[2 + (boing.n++ % 3)], 0.3 + 0.3 * c.intensity, 0, { pan: pan(c.x), ov: { d: Math.max(0.4, c.dur) } });
        },
        tension(c) { H(c.t, "riser", { dur: c.dur, intensity: 0.2 + 0.4 * c.intensity, note: 50, pan: pan(c.x), bus: "music", rev: 0.3 }); },
        whoosh(c) { H(c.t, "whoosh", { dur: Math.max(0.25, c.dur), intensity: 0.8 * c.intensity, pan: pan(c.x) }); },
        pop(c) {
            H(c.t, "pop", { pitch: 600 + 700 * rnd(), intensity: 0.4 + 0.3 * c.intensity, pan: pan(c.x) });
            N(c.t + 0.02, "pluck", harmony(c.t)[2 + (rnd() * 3 | 0)] + 12, 0.25 + 0.2 * c.intensity, 0, { pan: pan(c.x), rev: 0.4 });
        }
    };

    const CH = {
        I: {
            chapter(c) { loop(c.t, "air", "room", { level: 0.5, gain: 0.3, fade: 1.5 }); },
            // the point is born: its note, from a little above
            appear(c) { N(c.t, "glass", 81, 0.5, 1.4, { rev: 0.6, ov: { pEnv: 2.5, pDec: 0.1 } }); },
            // a glance: the note leans the same way
            move(c) {
                const side = c.x < 0.49 ? -1 : c.x > 0.51 ? 1 : 0;
                H(c.t, "whoosh", { dur: c.dur, intensity: 0.1, pan: side * 0.6 });
                N(c.t, "glass", 81 + side * 2, 0.22, 0.3, { pan: side * 0.5, rev: 0.5 });
            },
            // a clock sets itself around the point, every fourth tick stronger
            ticks(c) {
                for (let i = 0; i < c.count; i++) {
                    const a = i / c.count * Math.PI * 2, strong = i % 4 == 0;
                    H(c.t + c.dur * i / c.count, "tick", { note: strong ? 96 : 91, intensity: strong ? 0.4 : 0.2, pan: Math.sin(a) * 0.85, rev: 0.2 });
                }
            },
            tension(c) { H(c.t, "riser", { dur: c.dur, intensity: 0.45, note: 57, bus: "music", rev: 0.3 }); },
            swallow(c) { H(c.t, "fall", { dur: c.dur, note: 96, intensity: 0.4 }); H(c.t, "whoosh", { dur: c.dur, intensity: 0.35 }); },
            // the first big moment: the line shoots out to both sides
            release(c) {
                H(c.t, "whoosh", { dur: 0.5, intensity: 0.8, pan: -0.85 });
                H(c.t, "whoosh", { dur: 0.5, intensity: 0.8, pan: 0.85 });
                H(c.t, "boom", { intensity: 0.4 });
                N(c.t, "glass", 81, 0.5, 1.5, { rev: 0.7 });
            },
            // and rings like a plucked string, at the rate it swings on screen
            ring(c) {
                const d = 5 / c.decay;
                N(c.t, "string", 38, 0.8, 0, { ov: { l1r: c.freq, d: d }, rev: 0.5 });
                N(c.t, "string", 50, 0.5, 0, { ov: { l1r: c.freq, d: d * 0.8 }, rev: 0.5, pan: -0.3 });
                N(c.t, "string", 57, 0.35, 0, { ov: { l1r: c.freq, d: d * 0.6 }, rev: 0.5, pan: 0.3 });
            }
        },

        II: {
            // a warm bed, hardly there: the movements are the music
            chapter(c) {
                for (const [t, h, d] of [[9.4, D, 4.6], [14, G, 3], [17, Bm, 1.25], [18.25, A, 1.25], [19.5, D, 2.6]]) chord(t, "pad", [h[1], h[2], h[3]], 0.2, d, { rev: 0.5 });
            },
            move(c) { H(c.t, "whoosh", { dur: c.dur, intensity: 0.2, pan: -0.3 }); H(c.t, "fall", { dur: c.dur, note: 74, intensity: 0.15, pan: -0.3, bus: "music" }); },
            // a word comes letter by letter: plucked notes up the scale, from where it stands
            word(c) {
                const n = 6, from = (rnd() * 3) | 0;
                for (let i = 0; i < n; i++) N(c.t + 0.07 * i + 0.1, "pluck", PENTA[from + i], 0.28, 0, { pan: pan(c.x) + (i - 3) * 0.05, rev: 0.35 });
            },
            // slow in, slow out: a breath
            glide(c) {
                H(c.t, "whoosh", { dur: c.dur, intensity: 0.12 + 0.3 * c.intensity, pan: pan(c.x) });
                N(c.t, "tone", harmony(c.t)[3] + 12, 0.14, c.dur * 0.8, { ov: { a: c.dur * 0.4, r: c.dur * 0.4 }, pan: pan(c.x), rev: 0.5 });
            },
            draw(c) { H(c.t, "riser", { dur: c.dur, intensity: 0.2, note: 62, pan: pan(c.x), bus: "music" }); },
            jump(c) { N(c.t, "tone", 74, 0.3, c.dur * 0.6, { ov: { pEnv: -9, pDec: c.dur * 0.6, a: 0.01 }, pan: pan(c.x), rev: 0.3 }); },
            // the ball lands: rubber, a drum and the bass, less each time
            impact(c) {
                H(c.t, "impact", { material: "rubber", size: 0.6, intensity: 0.75 * c.intensity, pan: pan(c.x), rev: 0.2 });
                N(c.t, "tom", 50, 0.75 * c.intensity, 0, { pan: pan(c.x) });
                N(c.t, "pluck", 50, 0.5 * c.intensity, 0, { pan: pan(c.x), rev: 0.3 });
            },
            settle(c) {
                H(c.t - 0.05, "impact", { material: "rubber", size: 0.45, intensity: 0.45, pan: pan(c.x) });
                N(c.t, "boing", 57, 0.4, 0, { pan: pan(c.x), ov: { d: 0.5, l1r: 13 } });
            },
            // the triangle turns, its echoes behind it
            spin(c) {
                const up = [74, 78, 81, 86, 81, 86, 90, 93];
                for (let i = 0; i < up.length; i++) N(c.t + c.dur * i / up.length, "arp", up[i], 0.3, 0, { pan: pan(c.x) + 0.08 * i, del: 0.5, rev: 0.3 });
                H(c.t, "whoosh", { dur: c.dur, intensity: 0.45, pan: pan(c.x) });
            },
            swing(c) { for (let i = 0; i < 12; i++) N(c.t + 0.045 * i + 0.3, "pluck", PENTA[10 - (i % 6) - (i > 5 ? 2 : 0)], 0.2, 0, { pan: pan(c.x) + (i - 6) * 0.03, rev: 0.35 }); },
            // it is a surface now
            fill(c) {
                N(c.t, "paper", 60, 0.5, 0, { ov: { a: c.dur * 0.8, d: 0.3 } });
                chord(c.t, "strings", [50, 57, 62, 66], 0.25, 1.2, { ov: { a: 0.5 }, rev: 0.4 });
            }
        },

        III: {
            // paper, close and dry
            fold(c) { N(c.t, "paper", 60, 0.35 + 0.4 * c.intensity, 0, { ov: { a: c.dur * 0.55, d: c.dur * 0.5, cut: 2600 + 1500 * rnd() }, pan: pan(c.x) * 2, rev: 0.05 }); },
            crease(c) {
                H(c.t, "impact", { material: "plastic", size: 0.15, intensity: 0.3 + 0.3 * c.intensity, pan: pan(c.x) * 2, rev: 0.05 });
                N(c.t, "paper", 60, 0.5, 0, { ov: { a: 0.002, d: 0.05, cut: 5000 }, pan: pan(c.x) * 2, rev: 0.05 });
            },
            pop(c) {
                if (c.intensity > 0.8) {
                    // the hat springs into a boat
                    N(c.t, "paper", 60, 0.8, 0, { ov: { a: 0.02, d: 0.35, cut: 3000 } });
                    N(c.t + 0.05, "boing", 57, 0.55, 0, { ov: { d: 0.8 } });
                    H(c.t, "whoosh", { dur: 0.6, intensity: 0.5 });
                } else COMMON.pop(c);
            },
            // the world opens: the sea rises, and the first wide chord of the piece
            swell(c) {
                chord(c.t, "strings", [38, 50, 57, 66, 69, 76], 0.4, 3.4, { ov: { a: 1.4 }, rev: 0.6 });
                chord(c.t, "choir", [62, 69, 74], 0.25, 3.2, { ov: { a: 1.6 }, rev: 0.7 });
                N(c.t, "sub", 38, 0.4, 3);
                chord(30.5, "strings", [43, 55, 62, 67, 71], 0.33, 2.9, { ov: { a: 0.9 }, rev: 0.6 });
                chord(33.2, "strings", [45, 57, 61, 64, 69], 0.33, 2, { ov: { a: 0.8 }, rev: 0.6 });
                chord(35, "strings", [50, 57, 62, 66], 0.3, 1.6, { ov: { a: 0.4 }, rev: 0.6 });
            },
            bed(c) {
                stop(c.t, "air", 2);
                loop(c.t, "sea", "ocean", { level: 0.2, gain: 0.55, fade: 1.6 });
                set(c.t + 0.4, "sea", { level: 0.75 });
                stop(c.t + c.dur - 2.5, "sea", 2.5);
            },
            // the sun comes up: bells, one after the other, towards it
            rise(c) {
                const up = [62, 69, 74, 76, 78, 81, 86];
                for (let i = 0; i < up.length; i++) N(c.t + c.dur * i / up.length, "bell", up[i], 0.3 + 0.03 * i, 0, { pan: pan(c.x) * (i / up.length), rev: 0.6 });
            },
            // four gulls, from the right
            gulls(c) {
                for (let g = 0; g < 4; g++) {
                    const t = c.t + 0.3 + g * 1.25 + rnd() * 0.3, x = 0.85 - 0.75 * (g * 1.25 / c.dur) - 0.1 * rnd();
                    const n = 88 + (rnd() * 5 | 0);
                    N(t, "gull", n, 0.3, 0.22, { pan: x, rev: 0.6 });
                    N(t + 0.3, "gull", n - 1, 0.24, 0.3, { pan: x - 0.05, rev: 0.6 });
                    if (g & 1) N(t + 0.68, "gull", n - 2, 0.17, 0.32, { pan: x - 0.1, rev: 0.6 });
                }
            },
            approach(c) { H(c.t, "whoosh", { dur: c.dur, intensity: 0.25, pan: 0.5 }); },
            land(c) {
                H(c.t, "impact", { material: "wood", size: 0.7, intensity: 0.5, pan: pan(c.x), rev: 0.3 });
                H(c.t + 0.03, "splash", { intensity: 0.3, pan: pan(c.x) });
            }
        },

        IV: {
            rise(c) { chord(c.t, "pad", [50, 57, 62, 66, 69], 0.3, c.dur, { ov: { a: 1.4 }, rev: 0.5 }); },
            start(c) { H(c.t, "riser", { dur: 0.6, intensity: 0.2, note: 62, bus: "music" }); },
            // something draws itself ahead of the walker: a thin line of sound, up
            grow(c) { N(c.t, "tone", harmony(c.t + 1)[4] + 12, 0.1, c.dur * 0.7, { ov: { a: c.dur * 0.6, r: 0.4, pEnv: -3, pDec: c.dur * 0.5 }, pan: pan(c.x), rev: 0.5 }); },
            // the sky turns red: the strings come in, strongest when it is
            sunset(c) {
                chord(c.t, "strings", [47, 59, 66, 74], 0.42, c.dur * 0.7, { ov: { a: 1.9, r: 1.6 }, rev: 0.6 });
                N(c.t + 0.5, "choir", 78, 0.2, c.dur * 0.6, { ov: { a: 1.5, r: 1.5 }, rev: 0.7 });
            },
            // the stars come out one by one
            night(c) {
                for (let i = 0; i < 10; i++) N(c.t + 0.6 + (c.dur - 0.6) * (i + rnd() * 0.6) / 10, "glass", PENTA[5 + (rnd() * 6 | 0)] + 12, 0.11 + 0.05 * rnd(), 0, { pan: rnd() * 1.6 - 0.8, rev: 0.8 });
                chord(c.t + 1.6, "pad", [40, 52, 59, 64], 0.22, 3, { ov: { a: 1.5 }, rev: 0.6 });
            },
            light(c) { N(c.t, "bell", harmony(c.t)[c.intensity > 0.5 ? 4 : 3] + 12, 0.2 + 0.25 * c.intensity, 0, { pan: pan(c.x), rev: 0.6 }); },
            // stillness, and the note of the point, far
            stop(c) {
                chord(c.t, "pad", [45, 57, 62, 64], 0.25, 2.6, { ov: { a: 0.6, r: 1.5 }, rev: 0.7 });
                N(c.t + 0.25, "glass", 81, 0.25, 1.5, { rev: 0.85 });
            },
            gesture(c) { H(c.t, "riser", { dur: c.dur, intensity: 0.3, note: 69, bus: "music", rev: 0.5 }); },
            camera(c) { H(c.t, "whoosh", { dur: c.dur, intensity: 0.3 }); }
        },

        V: {
            // deep, wide and slow under the rush: D minor, B flat, F, C, then the widest moment of the piece in G
            chapter(c) {
                const slow = [[50, Dm, 2.9], [52.9, Bb, 1.3], [54.2, F, 1.3], [55.5, C, 3.3], [58.8, G, 2.7], [61.5, D, 2.25]];
                for (const [t, h, d] of slow) {
                    const wide = t >= 58.8;
                    N(t, "sub", h[0] < 38 ? h[0] + 12 : h[0], wide ? 0.35 : 0.5, d);
                    chord(t, "pad", [h[1], h[2], h[3], h[4]], wide ? 0.24 : 0.26, d, { ov: { a: wide ? 1 : 0.5, r: 1.2 }, rev: 0.6 });
                    chord(t, "strings", [h[1] - 12, h[2], h[4]], wide ? 0.24 : 0.26, d, { ov: { a: wide ? 1.2 : 0.7, r: 1.4 }, rev: 0.6 });
                    if (wide) chord(t, "choir", [h[3], h[4] + 12], 0.17, d, { ov: { a: 1.2, r: 1.6 }, rev: 0.8 });
                }
            },
            launch(c) {
                H(c.t, "whoosh", { dur: c.dur, intensity: 0.55 });
                H(c.t, "riser", { dur: c.dur, intensity: 0.4, note: 38, bus: "music", rev: 0.4 });
            },
            // the flight: the air, and notes of the chord that come faster up to the peak, then slower
            warp(c) {
                const speed = (t) => { const u = (t - c.t) / c.dur, k = c.peak / c.dur; return u < k ? Math.pow(u / k, 1.5) : Math.pow(Math.max(0, 1 - (u - k) / (1 - k)), 1.3); };
                loop(c.t, "warp", "wind", { speed: 0.05, gain: 0.55, fade: 0.8 });
                for (let t = c.t + 0.1; t < c.t + c.dur; t += 0.1) set(t, "warp", { speed: 0.05 + 1.05 * speed(t) });
                stop(c.t + c.dur, "warp", 1.6);
                let t = c.t + 0.2, i = 0;
                while (t < c.t + c.dur - 0.2) {
                    const s = speed(t), h = harmony(t);
                    N(t, "arp", h[1 + (i * 3) % 4] + 12 * (1 + ((i >> 2) & 1)), 0.14 + 0.2 * s, 0, { pan: (i & 1 ? 1 : -1) * (0.2 + 0.6 * s), del: 0.4, rev: 0.35 });
                    t += 0.2 - 0.125 * s; i++;
                }
                // what passes close
                for (let k = 0; k < 9; k++) {
                    const at = c.t + 0.9 + k * 0.45;
                    H(at, "whoosh", { dur: 0.32 + 0.2 * rnd(), intensity: 0.2 + 0.35 * speed(at), pan: (k & 1 ? 1 : -1) * (0.5 + 0.45 * rnd()) });
                }
            },
            // the stars gather into a galaxy
            gather(c) {
                chord(c.t, "choir", [60, 67, 72], 0.22, c.dur, { ov: { a: 2, r: 1.5 }, rev: 0.8 });
                for (let i = 0; i < 12; i++) N(c.t + c.dur * Math.pow(i / 12, 0.7), "glass", C[1 + i % 4] + 24, 0.13, 0, { pan: Math.sin(i * 1.9) * 0.8, rev: 0.8 });
            },
            // the galaxy turns: slow notes, far, all around
            bed(c) {
                for (let i = 0; i * 0.45 < c.dur - 0.5; i++) {
                    const t = c.t + 0.2 + i * 0.45, h = harmony(t);
                    N(t, "glass", h[1 + (i * 2) % 4] + 24, 0.16, 0, { pan: Math.sin(i * 0.9) * 0.85, rev: 0.85, del: 0.3 });
                }
            },
            // it falls into its core, faster and faster, up to the burst
            implode(c) {
                H(c.t, "riser", { dur: c.dur, intensity: 0.85, note: 45, bus: "music", rev: 0.4 });
                chord(c.t, "strings", [45, 57, 62, 64, 69, 76], 0.4, c.dur - 0.05, { ov: { a: c.dur * 0.9, r: 0.08 }, rev: 0.4 });
                let t = c.t, i = 0;
                while (t < c.t + c.dur - 0.03) {
                    const u = (t - c.t) / c.dur;
                    N(t, "arp", Asus[1 + i % 4] + 12 + 12 * Math.floor(u * 2.5), 0.15 + 0.3 * u, 0, { pan: Math.sin(i * 2.4) * (1 - u), rev: 0.3 });
                    t += 0.13 - 0.1 * u; i++;
                }
            }
        },

        VI: {
            // the core bursts: everything at once, in D major
            burst(c) {
                H(c.t, "explosion", { intensity: 1 });
                H(c.t, "subdrop", { intensity: 0.8 });
                chord(c.t, "strings", [38, 45, 50, 57, 62, 66, 69], 0.5, 3.6, { ov: { a: 0.02, r: 2 }, rev: 0.6 });
                chord(c.t, "choir", [62, 66, 69, 74], 0.36, 3.4, { ov: { a: 0.05, r: 2 }, rev: 0.8 });
                chord(c.t, "stab", [62, 66, 69, 74], 0.5, 0, { rev: 0.5 });
                N(c.t, "bell", 74, 0.6, 0, { rev: 0.7 });
            },
            // every point is thrown to its place, sparkling
            swarm(c) {
                for (let i = 0; i < 46; i++) {
                    const u = Math.pow(i / 46, 1.6);
                    N(c.t + 0.05 + c.dur * u, "glass", PENTA[(rnd() * 11) | 0] + 12, 0.22 * (1 - 0.6 * u), 0, { pan: rnd() * 1.8 - 0.9, rev: 0.7 });
                }
                H(c.t + 0.05, "whoosh", { dur: 1.2, intensity: 0.5 });
            },
            write(c) { chord(c.t, "pad", [50, 57, 62, 66], 0.26, c.dur + 0.6, { ov: { a: 0.6, r: 1.2 }, rev: 0.5 }); },
            // n i d i u m: six notes up the chord, each where its letter is
            letter(c) {
                const i = Math.max(0, Math.min(5, Math.round((c.x - 0.25) * 10)));
                const n = [62, 66, 69, 74, 76, 78][i];
                N(c.t, "epiano", n, 0.55, 0.9, { pan: pan(c.x), rev: 0.5 });
                N(c.t, "bell", n + 12, 0.25, 0, { pan: pan(c.x), rev: 0.6 });
                N(c.t, "pluck", n - 12, 0.4, 0, { pan: pan(c.x), rev: 0.4 });
            },
            fall(c) { H(c.t, "fall", { dur: c.dur, note: 98, intensity: 0.45, pan: pan(c.x), bus: "music", rev: 0.3 }); },
            pop(c) { H(c.t, "pop", { pitch: 1250, intensity: 0.5, pan: pan(c.x) }); N(c.t, "glass", 86, 0.3, 0, { pan: pan(c.x), rev: 0.6 }); },
            // the landing: the point is home, on its note
            impact(c) {
                const k = c.intensity;
                H(c.t, "impact", { material: "rubber", size: 0.5, intensity: 0.7 * k, pan: pan(c.x), rev: 0.25 });
                N(c.t, "glass", 81, 0.2 + 0.5 * k, 0, { pan: pan(c.x), rev: 0.7 });
                if (k < 0.9) return;
                H(c.t, "boom", { intensity: 0.55 });
                N(c.t, "bell", 81, 0.75, 0, { rev: 0.75 });
                N(c.t, "sub", 38, 0.6, 4.5);
                chord(c.t, "strings", [38, 50, 57, 62, 66, 69, 74], 0.42, 5.2, { ov: { a: 0.03, r: 1.8 }, rev: 0.65 });
                chord(c.t, "choir", [62, 66, 69], 0.26, 5, { ov: { a: 0.3, r: 1.8 }, rev: 0.8 });
                chord(c.t, "pad", [50, 57, 62, 66], 0.3, 5.4, { ov: { a: 0.1, r: 1.6 }, rev: 0.6 });
            },
            // the credits: three small gestures that end at home
            text(c) {
                const k = c.t < 71.5 ? 0 : c.t < 72.5 ? 1 : 2;
                const ns = [[74, 78, 81], [71, 74, 79], [69, 73, 74]][k];
                for (let i = 0; i < 3; i++) N(c.t + 0.14 * i, "epiano", ns[i], 0.32, 0.9, { pan: (i - 1) * 0.25, rev: 0.55 });
                if (k == 2) chord(c.t + 0.3, "pad", [50, 57, 62, 66], 0.2, 2.6, { ov: { a: 0.8, r: 1.4 }, rev: 0.6 });
            },
            // as at the beginning
            blink(c) { N(c.t, "blip", 93, 0.16, 0, { ov: { d: 0.03 }, pan: pan(c.x), rev: 0.3 }); N(c.t + 0.02, "glass", 81, 0.14, 0, { pan: pan(c.x), rev: 0.8 }); }
        }
    };

    /* }}} */

    for (const c of cues) {
        if (c.type == "step") continue;
        const fn = (CH[c.chapter] && CH[c.chapter][c.type]) || COMMON[c.type];
        if (fn) fn(c);
    }

    /* The walk: the steps are the beat. Each one is a foot on the ground, the bass on the first of four, and a
       plucked note of the chord; a soft hat between two steps by day. The night is slower in its notes, not its feet */
    const steps = cues.filter((c) => c.type == "step");
    steps.forEach((c, i) => {
        const h = harmony(c.t), night = c.t > 44.4, last = i >= steps.length - 2;
        const next = steps[i + 1] ? steps[i + 1].t - c.t : 0.39;
        H(c.t, "impact", { material: "wood", size: c.foot == "near" ? 0.4 : 0.3, intensity: (night ? 0.2 : 0.3) * (0.6 + c.intensity), pan: pan(c.x), rev: night ? 0.35 : 0.15 });
        if (i % 4 == 0) N(c.t, "bass", h[0], night ? 0.4 : 0.55, next * 2.5);
        else if (i % 4 == 2 && !night) N(c.t, "bass", h[0] + 7, 0.4, next * 0.9);
        const turn = [2, 4, 3, 4][i % 4];
        if (!night) {
            N(c.t, "pluck", h[turn] + 12, 0.36, 0, { pan: (i & 1 ? 0.35 : -0.35), rev: 0.35 });
            if (!last) N(c.t + next / 2, "hat", 60, 0.16, 0, { pan: 0.2 });
            if (i % 8 == 4) N(c.t, "epiano", h[4] + 12, 0.3, next * 3, { rev: 0.45, pan: -0.2 });
        } else if (i % 2 == 0 || last) {
            N(c.t, "epiano", h[turn] + 12, 0.24, next * 1.8, { pan: (i & 2 ? 0.3 : -0.3), rev: 0.6 });
        }
    });

    out.sort((a, b) => a.t - b.t);
    return out;
};

/* The voices the piece adds to the ones of the engine */
Reel.patches = {
    // the line, plucked: it swings in loudness and a little in pitch, at the rate given (l1r)
    string: { wave: "saw", wave2: "saw", mix2: 0.5, det2: 8, sub: 0.3, a: 0.003, d: 2, s: 0, r: 0.4, cut: 700, envAmt: 3, fd: 0.9, res: 1.1, gain: 0.34, rev: 0.4, mod: [["lfo1", "amp", 0.45], ["lfo1", "pitch", 0.12]], l1r: 2.6 },
    // a shape that springs into another: the pitch comes from below and wobbles
    boing: { wave: "tri", wave2: "sin", mix2: 0.5, semi2: 12, a: 0.004, d: 0.7, s: 0, r: 0.2, pEnv: -7, pDec: 0.09, gain: 0.3, rev: 0.3, mod: [["lfo1", "pitch", 0.7], ["env1", "pitch", 0.4]], l1r: 10, bus: "music" },
    // paper that moves: a dry noise, grainy
    paper: { level: 0, noise: 1, a: 0.3, d: 0.4, s: 0, r: 0.1, ft: "bp", cut: 3200, res: 0.6, gain: 0.5, mod: [["lfo1", "amp", 0.6], ["lfo2", "cut", 0.5]], l1w: "sh", l1r: 70, l2w: "sh", l2r: 23 },
    // a gull: a cry that falls, with a break in it
    gull: { wave: "saw", a: 0.03, d: 0.3, s: 0.6, r: 0.15, ft: "bp", cut: 2600, res: 2.5, key: 0.5, pEnv: 5, pDec: 0.12, gain: 0.2, rev: 0.6, mod: [["lfo1", "pitch", 0.5], ["env2", "pitch", -2]], l1r: 17, fa: 0.01, fd: 0.3, fs: 0, bus: "amb" }
};

(function() {
    const Sound = require("Sound");
    // the burst and the landing are more than 40 notes at once
    if (!Sound.start({ voices: 64, muteKey: "M" })) return;         // false: a build without audio, or no device
    for (const name in Reel.patches) Sound.patch(name, Reel.patches[name]);
    Sound.fx("reverb", { time: 2.8, mix: 1 });

    let sent = false;
    Reel.on("frame", (t, dt, playing) => {
        // the cues are complete once every scene is declared: the first frame is after that
        if (!sent) { sent = true; Sound.timeline(Reel.score(Reel.cues)); }
        Sound.sync(t, playing && !Reel.hold);
    });
})();
