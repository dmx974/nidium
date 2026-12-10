/*
 * Imprint, chapter II: the cast.
 *
 * Six letters, six libraries. Each card is a letter of the word set so large that the frame crops it, and
 * the letter is a window: what its library does is drawn behind it and only shows through it (ctx.clip()
 * with the Path2D of the glyph). The mark and the letter cut into each other: Path2D.op() gives each one
 * without the other.
 * The way from a card to the next goes through a letter too: the camera dives into the next letter of the
 * small word at the bottom, which is a window on the next card, until its inside covers the frame.
 */
"use strict";

(() => {
    const S = Imprint, { seg, sat, lerp, E, rgba, type, face, fbm, hash } = S.fn;
    const SEG = 2.0, ZOOM = 0.8, REF = S.REF;
    S.castTimes = { seg: SEG, zoom: ZOOM };
    // hero: size, left of the origin, baseline. mark: x, y, radius.
    const CAST = [
        { ch: "n", name: "SpiderMonkey", ver: "153 ESR", role: "THE JAVASCRIPT ENGINE", hero: [1480, -96, 876], mark: [770, 262, 116] },
        { ch: "i", name: "Skia", ver: "m159", role: "EVERY PIXEL OF THE 2D", hero: [1300, 250, 902], mark: [742, 610, 132] },
        { ch: "d", name: "Yoga", ver: "3.2", role: "FLEXBOX LAYOUT", hero: [1180, 70, 874], mark: [180, 250, 124] },
        { ch: "i", name: "SDL", ver: "3.4", role: "THE WINDOW, THE KEYS, THE MOUSE", hero: [1300, 400, 902], mark: [470, 590, 128] },
        { ch: "u", name: "FFmpeg", ver: "9.1", role: "SOUND AND MOVING PICTURES", hero: [1560, -190, 872], mark: [770, 700, 112] },
        { ch: "m", name: "ANGLE", ver: "WebGL 2", role: "SHADERS ON THE GPU", hero: [1060, -120, 806], mark: [870, 250, 104] }
    ];
    S.cast = CAST;
    const RUN = { size: 60, right: 1520, y: 838 };
    const runX = (i) => RUN.right - (S.adv[S.WORD.length] - S.adv[i]) * RUN.size / REF;

    /* The window a card is entered through: a letter of the word (of the title for the first card, of the
       small word of the card before for the others), where it is and how large it must get */
    const windowOf = (j) => {
        const G = S.glyph[S.WORD[j]], T = S.title;
        const size = j == 0 ? T.size : RUN.size, ox = j == 0 ? T.x : runX(j), oy = j == 0 ? T.y : RUN.y, k = size / REF;
        return { G, s0: size, s1: 1000 * REF / G.hole.r, ox, oy, p0: { x: ox + G.hole.x * k, y: oy + G.hole.y * k } };
    };
    /* Where the mark of the last card is when the chapter ends */
    S.castExit = () => {
        const m = CAST[5].mark, push = 1.02;
        return { x: S.W / 2 + (m[0] - S.W / 2) * push, y: S.H / 2 + (m[1] - S.H / 2) * push, r: m[2] * push };
    };
    S.introCamera = (tl) => {
        const u = seg(tl, 8 - ZOOM, 8);
        if (u <= 0) return null;
        const w = windowOf(0);
        return S.camera(u, w.p0, w.s0, w.s1);
    };

    /* ------------------------------------------------------------------------------- What the libraries do
       Each one draws on the whole left of the stage, in the color of the ground: the letter in front of it
       is the only place it shows. tt is a time that started before the card. */
    const CODE = [
        "const word = ctx.textPath(\"nidium\", x, baseline);",
        "const length = word.getLength();",
        "// the part of the outline the pen has drawn so far",
        "ctx.stroke(word.trimmed(0, travel(t) / length));",
        "const pen = word.getPointAtLength(travel(t));",
        "ctx.arc(pen.x, pen.y, 8, 0, Math.PI * 2); ctx.fill();",
        "// a letter is a window: what is drawn next shows through it",
        "ctx.save(); ctx.clip(letter); cast[k].draw(ctx, t); ctx.restore();",
        "const cut = letter.op(mark, \"difference\");",
        "requestAnimationFrame(frame);",
        "// the page: every line the mark touches is set again",
        "text.updateExclusion(mark, { x: at.x - r, y: at.y - r });",
        "text.draw(ctx, margin, top);",
        "const mesh = Extrude.mesh(text.outline(), { depth: 60, bevel: 5 });",
        "// every picture is a function of the time of the piece",
        "const ink = E.outCubic(seg(t, closed, closed + 0.5));"
    ];
    // An icosahedron cut twice: the points and the edges of a sphere of 320 triangles
    const BALL = (() => {
        const p = (1 + Math.sqrt(5)) / 2, V = [], F = [], E2 = new Map();
        for (const [a, b] of [[-1, p], [1, p], [-1, -p], [1, -p]]) { V.push([a, b, 0], [0, a, b], [b, 0, a]); }
        const v = V.map((q) => { const l = Math.hypot(q[0], q[1], q[2]); return [q[0] / l, q[1] / l, q[2] / l]; });
        // (the faces: every three points at the distance of an edge from each other)
        const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        let edge = 9;
        for (let i = 1; i < 12; i++) edge = Math.min(edge, d(v[0], v[i]));
        for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++)
            if (d(v[i], v[j]) < edge * 1.01 && d(v[j], v[k]) < edge * 1.01 && d(v[i], v[k]) < edge * 1.01) F.push([i, j, k]);
        const pts = v.slice(), mid = new Map(), edges = [];
        const m = (i, j) => {
            const key = i < j ? i * 1000 + j : j * 1000 + i;
            if (!mid.has(key)) { const q = [pts[i][0] + pts[j][0], pts[i][1] + pts[j][1], pts[i][2] + pts[j][2]], l = Math.hypot(q[0], q[1], q[2]); pts.push([q[0] / l, q[1] / l, q[2] / l]); mid.set(key, pts.length - 1); }
            return mid.get(key);
        };
        const add = (i, j) => { const key = i < j ? i * 1000 + j : j * 1000 + i; if (!E2.has(key)) { E2.set(key, 1); edges.push([i, j]); } };
        let faces = F;
        for (let pass = 0; pass < 2; pass++) {
            const cut = [];
            for (const [a, b, c] of faces) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); cut.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
            faces = cut;
        }
        for (const t of faces) { add(t[0], t[1]); add(t[1], t[2]); add(t[2], t[0]); }
        return { pts, edges, faces };
    })();
    const DEMO = [
        /* SpiderMonkey: the script of this piece, scrolling. (The card grows slowly: each line is placed by
           that scale and drawn at its own size, so the glyphs keep one size from a frame to the next.) */
        (c, tt, g, f, push) => {
            face(c, S.font.mono, 27, 700);
            c.textAlign = "left"; c.textBaseline = "alphabetic";
            const lh = 41, n = CODE.length, off = tt * 46;
            for (let j = 0; j < 2 * n + 4; j++) {
                const y = 30 + j * lh - off;
                if (y < -10 || y > 930) continue;
                const line = CODE[j % n];
                c.fillStyle = line[0] == "/" ? S.red : g;
                c.save(); c.translate(-138 + (j % 3) * 22, y); c.scale(1 / push, 1 / push); c.fillText(line, 0, 0); c.restore();
            }
        },
        /* Skia: a rosette of ellipses that turn, as the lathe of an engraver draws them */
        (c, tt, g) => {
            /* (all the ellipses of a color are one path, stroked once: a path this large is drawn by the
               CPU, 0.15 ms each time. The path keeps the shape the matrix gave it when it was built, so the
               line is as wide everywhere.) */
            const ox = 470, oy = 470, N = 30, R = 600;
            for (const red of [false, true]) {
                c.beginPath();
                for (let i = 0; i < N; i++) {
                    if ((i % 10 == 4) != red) continue;
                    const a = i * Math.PI / N + tt * 0.22, e = 0.34 + 0.2 * Math.sin(tt * 0.9 + i * 0.21);
                    c.save();
                    c.translate(ox, oy); c.rotate(a); c.scale(1, e);
                    c.moveTo(R, 0); c.arc(0, 0, R, 0, Math.PI * 2);
                    c.restore();
                }
                c.strokeStyle = red ? S.red : g; c.lineWidth = red ? 6 : 3.5;
                c.stroke();
            }
        },
        /* Yoga: rows of boxes that share the width as their weights change */
        (c, tt, g) => {
            const H = 86, gap = 12;
            c.lineWidth = 5; c.strokeStyle = g;
            for (let r = 0; r < 10; r++) {
                const n = 4 + (r % 3), y = 14 + r * (H + gap);
                let total = 0;
                const w = [];
                for (let j = 0; j < n; j++) { const v = 1.15 + Math.sin(tt * 1.7 + r * 1.3 + j * 2.1) + (j == (r * 2) % n ? 1.2 * (0.5 + 0.5 * Math.sin(tt * 2.3 + r)) : 0); w.push(v); total += v; }
                let x = 30;
                const room = 1010 - gap * (n - 1);
                for (let j = 0; j < n; j++) {
                    const bw = room * w[j] / total;
                    if (j == (r * 2) % n) { c.fillStyle = S.red; c.fillRect(x, y, bw, H); }
                    else c.strokeRect(x + 2.5, y + 2.5, bw - 5, H - 5);
                    x += bw + gap;
                }
            }
        },
        /* SDL: keys, pressed one after the other */
        (c, tt, g) => {
            const K = 70, gap = 12, step = Math.floor(tt * 11);
            c.lineWidth = 5; c.strokeStyle = g;
            for (let r = 0; r < 11; r++) for (let i = -1; i < 14; i++) {
                const x = i * (K + gap) + (r % 2) * 41 - 8, y = 8 + r * (K + gap);
                let down = 0;
                for (let s = 0; s < 3; s++) if (Math.floor(hash(step - s) * 14) - 1 == i && Math.floor(hash((step - s) * 1.7 + 5) * 11) == r) down = 1;
                // (and the column the letter stands on is typed all the time)
                if (!down && i == 5 && (step + r * 3) % 7 == 0) down = 1;
                if (down) { c.fillStyle = S.red; c.fillRect(x, y, K, K); }
                else c.strokeRect(x + 2.5, y + 2.5, K - 5, K - 5);
            }
        },
        /* FFmpeg: a sound wave under a play head */
        (c, tt, g) => {
            const head = ((tt * 260) % 1000);
            for (let i = 0; i < 52; i++) {
                const x = i * 20 - 14, h = 70 + 640 * Math.abs(fbm(i * 0.21 + tt * 1.5)) * (0.55 + 0.45 * Math.sin(i * 0.5 + tt * 2.2));
                c.fillStyle = Math.abs(x + 6 - head) < 10 ? S.red : g;
                c.fillRect(x, 470 - h / 2, 12, h);
            }
        },
        /* ANGLE: triangles in space */
        (c, tt, g) => {
            const ay = tt * 0.7, ax = 0.45, cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
            const R = 590, ox = 400, oy = 520;
            const P = BALL.pts.map((q) => {
                const x = q[0] * cy + q[2] * sy, z0 = -q[0] * sy + q[2] * cy, y = q[1] * cx - z0 * sx, z = q[1] * sx + z0 * cx, w = 1 / (1 - z * 0.22);
                return [ox + x * R * w, oy + y * R * w, z];
            });
            // One triangle is lit, a new one every third of a second
            const lit = BALL.faces.filter((f) => P[f[0]][2] + P[f[1]][2] + P[f[2]][2] > 1.2);
            c.fillStyle = S.red;
            for (let n = 0; n < 5 && lit.length; n++) {
                const f = lit[Math.floor(hash(Math.floor(tt * 4 + n * 0.37) + n * 17) * lit.length)];
                c.beginPath(); c.moveTo(P[f[0]][0], P[f[0]][1]); c.lineTo(P[f[1]][0], P[f[1]][1]); c.lineTo(P[f[2]][0], P[f[2]][1]); c.closePath(); c.fill();
            }
            c.strokeStyle = g; c.lineCap = "round";
            for (const pass of [0, 1]) {
                c.lineWidth = pass ? 4 : 1.5;
                c.beginPath();
                for (const [i, j] of BALL.edges) {
                    const front = P[i][2] + P[j][2] > 0;
                    if (front != !!pass) continue;
                    c.moveTo(P[i][0], P[i][1]); c.lineTo(P[j][0], P[j][1]);
                }
                c.stroke();
            }
        }
    ];

    /* ---------------------------------------------------------------------------------------- A card
       tl is its own time (below 0 while it is only seen through the window that leads to it), T the time
       of the chapter, fade what is drawn of it but its ground. */
    const heroPaths = [];
    const card = (c, k, tl, T, fade) => {
        const m = CAST[k], dark = k % 2 == 0, g = dark ? S.ink : S.paper, f = dark ? S.paper : S.ink;
        c.fillStyle = g;
        c.fillRect(-400, -400, S.W + 800, S.H + 800);
        if (fade <= 0) return;
        c.globalAlpha = fade;
        const [hs, hx, hy] = m.hero, G = S.glyph[m.ch];
        if (!heroPaths[k]) heroPaths[k] = G.path.transformed(hs / REF, 0, 0, hs / REF, hx, hy);
        const hero = heroPaths[k];
        c.save();
        // (a slow push in, around the middle of the stage)
        const push = 1 + 0.02 * (tl / SEG);
        c.translate(S.W / 2, S.H / 2); c.scale(push, push); c.translate(-S.W / 2, -S.H / 2);
        /* The mark and the letter cut into each other: what they share belongs to neither and shows the
           ground. Each of the two pieces is drawn alone (Path2D.op), so no edge has another color under it. */
        const [mx, my, mr] = m.mark, r = mr * E.spring(seg(tl, -0.25, 0.75)), ma = tl * 0.9 + k * 2;
        let letter = hero;
        if (r > 1) {
            const disc = new Path2D();
            // (the mark of the last card comes to rest: the next chapter starts from it)
            const sway = k == 5 ? 1 - seg(tl, 0.8, 1.2) : 1;
            disc.arc(mx + 16 * sway * Math.cos(ma), my + 12 * sway * Math.sin(ma * 1.3), r, 0, Math.PI * 2);
            letter = hero.op(disc, "difference");
            c.fillStyle = S.red;
            c.fill(disc.op(hero, "difference"));
        }
        c.fillStyle = f;
        c.fill(letter);
        c.save();
        c.clip(letter);
        DEMO[k](c, tl + 1 + k * 3.1, g, f, push);
        c.restore();
        c.restore();

        // The name
        const X = 984, Y = 468, a = seg(tl, 0, 0.01);
        if (a > 0) {
            const ru = E.outExpo(seg(tl, 0.0, 0.7));
            type(c, "0" + (k + 1) + " / 06", X + 2, Y - 108, { font: S.font.mono, size: 15, align: 0, color: S.red, alpha: seg(tl, 0.05, 0.3) });
            c.fillStyle = rgba(f, 0.55);
            c.fillRect(X + 2, Y - 92, 250 * ru, 1.5);
            type(c, m.name, X, Y, { font: S.font.serif, size: 74, weight: 700, align: 0, color: f, tracking: -1,
                fx: (i) => { const u = E.outCubic(seg(tl, 0.04 + i * 0.028, 0.42 + i * 0.028)); return { a: u, dy: (1 - u) * 34 }; } });
            type(c, m.ver, X + 2, Y + 50, { font: S.font.serif, size: 27, italic: true, align: 0, color: f, alpha: 0.75 * seg(tl, 0.3, 0.6) });
            type(c, m.role, X + 3, Y + 96, { font: S.font.sans, size: 13, weight: 600, align: 0, color: f, tracking: 4.5, alpha: 0.8,
                fx: (i) => ({ a: seg(tl, 0.42 + i * 0.014, 0.62 + i * 0.014) }) });
        }
        // The word, small: the letter of this card in red, and the next one is the way out
        const rk = RUN.size / REF;
        for (let i = 0; i < S.WORD.length; i++) {
            c.fillStyle = i == k ? S.red : i < k ? rgba(f, 0.35) : f;
            c.save(); c.translate(runX(i), RUN.y); c.scale(rk, rk); c.fill(S.glyph[S.WORD[i]].path); c.restore();
        }
        S.chrome(c, T, 6 * SEG, "II", "CAST", 'letter.op(mark, "difference")', f, X + 2);
        c.globalAlpha = 1;
    };

    const cues = [], kicks = [];
    CAST.forEach((m, k) => {
        cues.push([k * SEG, "card", { dur: SEG, note: m.name + " (" + m.role.toLowerCase() + "): the letter " + m.ch + ", " + (k % 2 ? "ink on paper" : "paper on night"), intensity: 0.8, x: 0.3 }]);
        if (k < 5) cues.push([(k + 1) * SEG - ZOOM, "zoom", { dur: ZOOM, note: "the camera dives into the next letter", intensity: 0.6, x: 0.9 }]);
        kicks.push([k * SEG, 0.3]);
    });
    S.scene({
        num: "II", name: "CAST", dur: 6 * SEG, pre: ZOOM,
        mood: "Six cards, two seconds each, hard on the beat: the ground flips between night and paper at every card. A rush into each letter (a rising sweep of 0.8 s), an impact when the next card lands, then its texture: typing, strings, clicks, keys, a wave, glass.",
        cues, kicks,
        draw(c, T) {
            S.prepare(c);
            const k = Math.max(-1, Math.min(5, Math.floor(T / SEG))), tl = T - k * SEG, u = k < 5 ? seg(tl, SEG - ZOOM, SEG) : 0;
            const w = u > 0 ? windowOf(k + 1) : null, cam = w ? S.camera(u, w.p0, w.s0, w.s1) : null;
            if (k >= 0) {
                c.save();
                if (cam) S.applyCamera(c, cam);
                card(c, k, tl, T, 1);
                c.restore();
            }
            if (!cam) return;
            // The next card, through its letter
            const s = cam.z * w.s0 / REF;
            c.save();
            c.clip(w.G.path.transformed(s, 0, 0, s, cam.x + (w.ox - cam.x0) * cam.z, cam.y + (w.oy - cam.y0) * cam.z));
            const z = lerp(1.12, 1, E.outCubic(u));
            c.translate(S.W / 2, S.H / 2); c.scale(z, z); c.translate(-S.W / 2, -S.H / 2);
            card(c, k + 1, tl - SEG, T, seg(u, 0.3, 0.8));
            c.restore();
        }
    });
})();
