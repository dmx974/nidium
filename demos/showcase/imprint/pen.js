/*
 * Imprint, chapter I: the line.
 *
 * The word is not a picture of text: ctx.textPath() gives the outlines of its glyphs as Path2D objects. A red
 * point draws them with one line (Path2D.trimmed() gives the part of an outline that is drawn so far,
 * getPointAtLength() where the pen is), each letter takes its ink when its outline closes, and the pen comes
 * to rest after the word, as its full stop: the mark of the piece.
 */
"use strict";

(() => {
    const S = Imprint, { seg, sat, lerp, win, E, rgba, type, face, layout } = S.fn;
    const REF = 1000;                         // the glyphs are kept at this size, baseline on y = 0
    S.WORD = "nidium";
    S.title = { size: 330, x: 151, y: 548 };  // the word of the title: size, left, baseline (stage units)

    /* Where the contours of a path start and end along its length: the point jumps from one to the next */
    const contours = (p) => {
        const L = p.getLength(), cuts = [0], step = 2;
        let prev = p.getPointAtLength(0);
        for (let s = step; s < L; s += step) {
            const q = p.getPointAtLength(s);
            if (Math.hypot(q.x - prev.x, q.y - prev.y) > step * 4) {
                // (the jump is between s - step and s: closer)
                let a = s - step, b = s;
                for (let i = 0; i < 12; i++) {
                    const m = (a + b) / 2, pm = p.getPointAtLength(m), pa = p.getPointAtLength(a);
                    if (Math.hypot(pm.x - pa.x, pm.y - pa.y) > (m - a) * 4 + 0.01) b = m; else a = m;
                }
                cuts.push(b);
            }
            prev = q;
        }
        cuts.push(L);
        const list = [];
        for (let i = 0; i + 1 < cuts.length; i++) list.push({ s0: cuts[i], s1: cuts[i + 1] - (i + 2 < cuts.length ? 0.05 : 0) });
        return list;
    };
    /* The point of a shape that is the farthest from its outline, and how far: where a camera can go through */
    const inscribed = (p, b) => {
        let best = { r: 0, x: b.left + b.width / 2, y: b.top + b.height / 2 };
        const N = 22;
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
            const x = b.left + (i + 0.5) * b.width / N, y = b.top + (j + 0.5) * b.height / N;
            if (!p.isPointInPath(x, y)) continue;
            let r = 5;
            scan: for (; r < 300; r += 5) for (let a = 0; a < 12; a++) if (!p.isPointInPath(x + r * Math.cos(a * Math.PI / 6), y + r * Math.sin(a * Math.PI / 6))) break scan;
            if (r - 5 > best.r) best = { r: r - 5, x, y };
        }
        return best;
    };

    /* The glyphs of the word, once: S.glyph[ch] = { path, bounds, contours, length, hole }, S.adv[i] the
       position of the i-th letter (kerning included), S.metrics the lines of the face */
    S.prepare = (c) => {
        if (S.glyph) return;
        const t0 = S.now ? S.now() : 0;
        const l = layout(c, S.font.serif, S.WORD, 700);
        S.adv = l.xs.map((x) => x * REF / 100);
        face(c, S.font.serif, REF, 700);
        c.textAlign = "left"; c.textBaseline = "alphabetic";
        S.glyph = {};
        for (const ch of new Set(S.WORD)) {
            const path = c.textPath(ch, 0, 0), bounds = path.getBounds();
            S.glyph[ch] = { path, bounds, contours: contours(path), length: path.getLength(), hole: inscribed(path, bounds) };
        }
        S.metrics = { x: -S.glyph.u.bounds.top, asc: -S.glyph.d.bounds.top, dot: -S.glyph.i.bounds.top };
        // The full stop: a disc on the baseline, after the word
        const k = S.title.size / REF, r = 23;
        S.stop = { x: S.title.x + S.adv[S.WORD.length] * k + 16 + r, y: S.title.y - r, r };

        /* The way of the pen: every contour of every letter in order, a hop between two of them, and a last
           hop to the place of the full stop. Lengths in stage units. */
        const way = [];
        let total = 0, at = null;
        const HOP = 150;
        for (let i = 0; i < S.WORD.length; i++) {
            const g = S.glyph[S.WORD[i]], ox = S.title.x + S.adv[i] * k, oy = S.title.y;
            const pt = (s) => { const q = g.path.getPointAtLength(s); return { x: ox + q.x * k, y: oy + q.y * k }; };
            for (const ct of g.contours) {
                const a = pt(ct.s0);
                if (at) { way.push({ hop: true, a: at, b: a, w0: total, w1: total + HOP }); total += HOP; }
                const len = (ct.s1 - ct.s0) * k;
                way.push({ letter: i, g, s0: ct.s0, s1: ct.s1, pt, w0: total, w1: total + len });
                total += len;
                at = pt(ct.s1);
            }
        }
        way.push({ hop: true, last: true, a: at, b: { x: S.stop.x, y: S.stop.y }, w0: total, w1: total + HOP * 2.2 });
        total += HOP * 2.2;
        S.way = way; S.wayLength = total;
        // When each letter is closed (the time its last contour ends), for its ink
        S.closed = [];
        for (let i = 0; i < S.WORD.length; i++) {
            let w = 0;
            for (const it of way) if (it.letter === i) w = it.w1;
            let a = PEN0, b = PEN1;
            for (let n = 0; n < 30; n++) { const m = (a + b) / 2; if (travel(m) < w) a = m; else b = m; }
            S.closed.push(b);
            // (a cue for the score: known once the glyphs are measured, so it is added here, before the piece plays)
            const q = { t: +b.toFixed(3), type: "ink", chapter: "I", dur: 0.5, intensity: 0.5, x: +((S.title.x + S.adv[i] * k) / S.W).toFixed(2), note: "the letter " + S.WORD[i] + " is closed and takes its ink" };
            S.cues.push(q); S.timeline[0].cues.push(q);
        }
        S.cues.sort((a, b) => a.t - b.t); S.timeline[0].cues.sort((a, b) => a.t - b.t);
        if (S.now) S.log("glyphs: " + Object.keys(S.glyph).map((ch) => ch + " " + S.glyph[ch].contours.length).join(", ") + " contours, a line of " +
            Math.round(total) + " px, prepared in " + (S.now() - t0).toFixed(1) + " ms");
    };

    /* The pen leaves at PEN0 and arrives at PEN1: slow at both ends, steady in between */
    const PEN0 = 1.15, PEN1 = 6.35;
    const travel = (t) => { const u = seg(t, PEN0, PEN1); return (0.55 * u + 0.45 * E.inOutCubic(u)) * S.wayLength; };
    S.penTimes = { start: PEN0, end: PEN1 };

    /* The camera of a cut through a letter: the picture grows around a point of the letter (p0, on the stage)
       while this point goes to the middle of the stage, until the inside of the letter covers everything.
       u in 0..1, s0 and s1 the sizes of the letter at both ends. */
    S.camera = (u, p0, s0, s1) => {
        const z = Math.pow(s1 / s0, E.inOutCubic(u)), e = E.outCubic(u);
        return { z, x: lerp(p0.x, S.W / 2, e), y: lerp(p0.y, S.H / 2, e), x0: p0.x, y0: p0.y };
    };
    S.applyCamera = (c, cam) => { c.translate(cam.x, cam.y); c.scale(cam.z, cam.z); c.translate(-cam.x0, -cam.y0); };
    S.REF = REF;

    /* What frames every chapter: its number and name bottom left, the call that draws it top left, and the
       running head. fg is the color of the text on this ground. */
    S.chrome = (c, tl, dur, num, name, code, fg, x = 80) => {
        const a = win(tl, 0.3, dur - 0.2, 0.6, 0.5);
        if (a <= 0) return;
        const hud = 1 - (S.transport ? S.transport.show : 0);
        type(c, num, x, 846, { font: S.font.serif, size: 22, weight: 700, align: 0, alpha: a * hud, color: S.red });
        c.fillStyle = rgba(fg, a * 0.5 * hud);
        c.fillRect(x + 38, 838, 46 * E.outExpo(seg(tl, 0.3, 1.5)), 1.5);
        type(c, name, x + 98, 844, { font: S.font.sans, size: 13, weight: 600, align: 0, alpha: a * 0.85 * hud, tracking: 5, color: fg,
            fx: (i) => ({ a: seg(tl, 0.6 + i * 0.05, 0.9 + i * 0.05) }) });
        if (code) type(c, code, x, 74, { font: S.font.mono, size: 14, align: 0, alpha: a * 0.62, color: fg });
        type(c, "NIDIUM   TITLE SEQUENCE", 1520, 73, { font: S.font.sans, size: 12, weight: 600, align: 1, alpha: a * 0.5, tracking: 4, color: fg });
    };

    S.scene({
        num: "I", name: "LINE", dur: 8,
        mood: "Silence, paper. One point, one line: a pen that never stops, slow at first, steady, letter after letter. Each letter takes its ink with a soft thud when it closes. The point lands after the word and stays.",
        cues: [
            [0.45, "appear", { note: "the red point appears on blank paper", intensity: 0.4, x: 0.12 }],
            [PEN0, "draw", { dur: PEN1 - PEN0, note: "the pen draws the outline of the word, left to right", intensity: 0.5, x: 0.15 }],
            [PEN1, "hop", { dur: 0.5, note: "the pen leaves the last letter", intensity: 0.5, x: 0.85 }],
            [PEN1 + 0.5, "land", { note: "the pen lands as the full stop of the word", intensity: 0.9, x: 0.9 }],
            [7.2, "zoom", { dur: 0.8, note: "the camera dives into the letter n", intensity: 0.8, x: 0.15 }]
        ],
        kicks: [[PEN1 + 0.5, 0.35]],
        draw(c, tl) {
            S.prepare(c);
            const T = S.title, k = T.size / REF, M = S.metrics;
            const cam = S.introCamera ? S.introCamera(tl) : null;
            if (cam) S.applyCamera(c, cam);
            const w = travel(tl);

            // The lines of the face, as a typesetter rules them before the word
            const ga = win(tl, 0.15, 7.0, 0.5, 0.6);
            if (ga > 0) {
                const gu = E.outExpo(seg(tl, 0.15, 1.3));
                const rule = (y, name, i) => {
                    c.fillStyle = rgba(S.ink, ga * 0.16);
                    c.fillRect(80, Math.round(T.y - y * k) - 0.5, 1440 * E.outExpo(seg(tl, 0.15 + i * 0.12, 1.3 + i * 0.12)), 1);
                    type(c, name, 80, Math.round(T.y - y * k) - 8, { font: S.font.mono, size: 11, align: 0, alpha: ga * 0.5 * gu, color: S.ink });
                };
                rule(M.asc, "ascender", 2); rule(M.x, "x-height", 1); rule(0, "baseline", 0);
                type(c, "Georgia Bold  " + T.size, 1520, Math.round(T.y) + 22, { font: S.font.mono, size: 11, align: 1, alpha: ga * 0.5 * gu, color: S.ink });
            }

            // The letters: the part of the outline that is drawn, then the ink
            c.lineJoin = "round"; c.lineCap = "round";
            for (let i = 0; i < S.WORD.length; i++) {
                const g = S.glyph[S.WORD[i]];
                let drawn = 0, seen = false;
                for (const it of S.way) if (it.letter === i) { seen = true; drawn += sat((w - it.w0) / (it.w1 - it.w0)) * (it.s1 - it.s0); }
                if (drawn <= 0) continue;
                const closed = S.closed[i], ink = E.outCubic(seg(tl, closed, closed + 0.5));
                c.save();
                c.translate(T.x + S.adv[i] * k, T.y); c.scale(k, k);
                const line = 1 - seg(tl, closed + 0.25, closed + 0.75);
                if (line > 0) {
                    c.strokeStyle = rgba(S.ink, line);
                    c.lineWidth = 2.2 / k;
                    c.stroke(drawn >= g.length - 0.5 ? g.path : g.path.trimmed(0, drawn / g.length));
                }
                if (ink > 0) {
                    // The ink rises from the foot of the letter
                    const b = g.bounds, h = (b.height + 40) * ink;
                    c.beginPath(); c.rect(b.left - 20, b.bottom + 20 - h, b.width + 40, h); c.clip();
                    c.fillStyle = S.ink;
                    c.fill(g.path);
                }
                c.restore();
            }

            // The pen
            let px = S.way[0].pt(S.way[0].s0).x, py = S.way[0].pt(S.way[0].s0).y, pr = 8 * E.spring(seg(tl, 0.45, 1.25)), lift = 0;
            if (tl < 0.45) pr = 0;
            for (const it of S.way) {
                if (w < it.w0) break;
                const u = sat((w - it.w0) / (it.w1 - it.w0));
                if (it.hop) {
                    // A hop: the pen leaves the paper and comes back
                    const e = it.last ? E.inOutCubic(u) : u, h = Math.sin(Math.PI * u);
                    const d = Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y);
                    px = lerp(it.a.x, it.b.x, e); py = lerp(it.a.y, it.b.y, e) - h * (it.last ? 150 : Math.min(60, 14 + d * 0.12));
                    lift = h;
                } else { const q = it.pt(lerp(it.s0, it.s1, u)); px = q.x; py = q.y; lift = 0; }
            }
            if (tl >= PEN1) {
                // Landed: the point takes the size of a full stop, and settles
                const u = seg(tl, PEN1, PEN1 + 0.9);
                px = S.stop.x; py = S.stop.y; pr = lerp(8, S.stop.r, E.spring(u)); lift = 0;
            } else if (lift > 0) pr *= 1 + 0.35 * lift;
            if (pr > 0) {
                c.fillStyle = S.red;
                c.beginPath(); c.arc(px, py, pr, 0, Math.PI * 2); c.fill();
            }
            S.pen = { x: px, y: py, r: pr };

            const f = sat(w / (S.wayLength - 330));
            S.chrome(c, tl, 7.4, "I", "LINE", tl < PEN0 ? 'ctx.textPath("nidium")' : 'ctx.textPath("nidium").trimmed(0, ' + f.toFixed(2) + ")", S.ink);
        }
    });
})();
