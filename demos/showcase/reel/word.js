/*
 * The name: "nidium" as one weight of line, stems and arches, each letter a few Path2D strokes in the
 * coordinates of the stage. The 2D context draws them progressively (trimmed()), the particles of the sky
 * take their places along them (getPointAtLength()).
 */
"use strict";

Reel.word = (() => {
    const K = 1.14, H = 190, R = 62, RX = 66, RM = 54, GAP = 50, WIDTH = 30;
    const letters = [];
    let x = 0;
    const X = (v) => ox + v * K, Y = (v) => oy + v * K;
    const total = (2 * R) + 0 + (2 * RX) + 0 + (2 * R) + (4 * RM) + 5 * GAP;
    const ox = 800 - total * K / 2, oy = 470 + H * K / 2 - 20;

    const stem = (lx, y0, y1) => { const p = new Path2D(); p.moveTo(X(lx), Y(y0)); p.lineTo(X(lx), Y(y1)); return p; };
    const arch = (lx, r) => {
        const p = new Path2D();
        p.moveTo(X(lx), Y(-(H - r)));
        p.arc(X(lx + r), Y(-(H - r)), r * K, Math.PI, Math.PI * 2);
        p.lineTo(X(lx + 2 * r), Y(0));
        return p;
    };
    const add = (strokes, w, dot) => { letters.push({ strokes, lens: strokes.map((s) => s.getLength()), dot: dot === undefined ? null : [X(dot), Y(-H - 62)] }); x += w + GAP; };

    add([stem(x, -H, 0), arch(x, R)], 2 * R);                                   // n
    add([stem(x, -H, 0)], 0, x);                                                // i
    {                                                                           // d
        const bowl = new Path2D();
        bowl.ellipse(X(x + RX), Y(-H / 2), RX * K, H / 2 * K, 0, 0, Math.PI * 2);
        add([bowl, stem(x + 2 * RX, -H - 100, 0)], 2 * RX);
    }
    add([stem(x, -H, 0)], 0, x);                                                // i
    {                                                                           // u
        const cup = new Path2D();
        cup.moveTo(X(x), Y(-H)); cup.lineTo(X(x), Y(-R));
        cup.arc(X(x + R), Y(-R), R * K, Math.PI, 0, true);
        cup.lineTo(X(x + 2 * R), Y(-H));
        add([cup, stem(x + 2 * R, -H, 0)], 2 * R);
    }
    add([stem(x, -H, 0), arch(x, RM), arch(x + 2 * RM, RM)], 4 * RM);           // m

    // Every stroke with its length, to spread points evenly along the name
    const all = [];
    let length = 0;
    for (const l of letters) for (const s of l.strokes) { const len = s.getLength(); all.push({ path: s, len, at: length }); length += len; }
    const dots = letters.filter((l) => l.dot).map((l) => l.dot);

    return {
        letters, dots, width: WIDTH, length, top: oy - (H + 62) * K, bottom: oy, left: ox, right: ox + total * K,
        /* A point of the name: u in 0..1 along all the strokes; a few fall on the dots of the i */
        sample(u, v) {
            if (v < 0.035) { const d = dots[v < 0.0175 ? 0 : 1], a = u * 6.2832; return [d[0] + Math.cos(a) * 9, d[1] + Math.sin(a) * 9]; }
            const at = u * length;
            for (const s of all) {
                if (at <= s.at + s.len) { const p = s.path.getPointAtLength(at - s.at); return [p.x, p.y]; }
            }
            return [ox, oy];
        },
        /* Draws the name: each letter starts 0.116 after the one before and takes 0.42 of the progress.
           `heads` receives where the line is being drawn right now: [x, y, letter]. The color can be a gradient */
        draw(c, progress, color, alpha, heads) {
            c.lineWidth = WIDTH; c.lineCap = "round"; c.lineJoin = "round";
            c.strokeStyle = typeof color == "string" ? Reel.fn.rgba(color, alpha) : color;
            letters.forEach((l, i) => {
                const u = Reel.fn.sat((progress * (0.42 + 5 * 0.116) - i * 0.116) / 0.42);
                if (u <= 0) return;
                const n = l.strokes.length;
                l.strokes.forEach((s, j) => {
                    const v = Reel.fn.E.inOutCubic(Reel.fn.sat(u * n - j * 0.75));
                    if (v <= 0) return;
                    c.stroke(v >= 1 ? s : s.trimmed(0, v));
                    if (heads && v < 1) { const p = s.getPointAtLength(l.lens[j] * v); heads.push([p.x, p.y, i]); }
                });
            });
        }
    };
})();
