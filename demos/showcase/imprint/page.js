/*
 * Imprint, chapter III: the page.
 *
 * A page about nidium, set by TextLayout: justified paragraphs poured into three frames (setFrames()). The
 * mark crosses it as an exclusion (updateExclusion() at every frame): the lines it touches are set again
 * around it, the others are kept. Then the word rises into the text, an exclusion too, made of the outlines
 * of its glyphs: the lines part around each letter. The text drains away and leaves the word.
 */
"use strict";

(() => {
    const S = Imprint, { seg, sat, lerp, clamp, E, key, rgba, type } = S.fn;
    const DUR = 11, REF = S.REF, LINE = 30, ROWS = 18;
    const COL = { x: [80, 580, 1080], y: 260, w: 440 };
    // The word of the end of the chapter (and of the next one): size, left, baseline, and its full stop
    const W = S.finalWord = { size: 300, x: 208, y: 606 };      // (x is set when the word is measured)
    const BODY = "#d9d3c6";

    /* The text. A ~ is a place where a word may be cut (a soft hyphen: TextLayout cuts nowhere else). */
    const TEXT = [
        { dropCap: 3, text: "There is no brow~ser here. nidium is a run~time for ap~pli~ca~tions writ~ten in Java~Script: no DOM, no HTML, no web view un~der~neath. An ap~pli~ca~tion is a tree of can~vases, laid out by Yoga with the flex~box rules ev~ery~one knows, and paint~ed by Skia, the 2D li~brary of Chrome and An~droid. Its scripts are run by Spi~der~Mon~key, the en~gine of Fire~fox." },
        "Ev~ery el~e~ment on screen is a can~vas, and most of them own no pix~els at all: what they draw is re~cord~ed, and the frame plays the re~cords straight on~to the win~dow. A frame is on~ly drawn when some~thing vis~i~ble changed. An ap~pli~ca~tion at rest draws noth~ing.",
        "Text is set by the en~gine it~self. Harf~Buzz shapes the glyphs; para~graphs are bro~ken in~to lines, jus~ti~fied and poured in~to frames, around any shape put in their way. When a shape moves, on~ly the lines it touch~es are set again. This page is such a text, and the red mark cross~ing it is such a shape, moved at ev~ery frame.",
        "Shad~ers writ~ten for WebGL run on the graph~ics card through AN~GLE. Sound is a graph of nodes on its own thread; vid~eo is de~cod~ed by FFmpeg, on the GPU when the card can, and its frames nev~er leave it. Win~dows, keys and the mouse come from SDL. Sock~ets, HTTP, Web~Sock~et and TLS are part of the run~time, on one event loop, and the same core runs with~out a screen, as a serv~er.",
        "Noth~ing in this se~quence was ren~dered in ad~vance. Each pic~ture is com~put~ed from the time of the piece by an or~di~nary nidium ap~pli~ca~tion, at the re~fresh rate of the dis~play."
    ].map((p) => typeof p == "string" ? { indent: 22, text: p.replace(/~/g, "­") } : Object.assign(p, { text: p.text.replace(/~/g, "­") }));

    /* A smooth way through points (Catmull-Rom), u in 0..1 */
    const through = (pts, u) => {
        const n = pts.length - 1, f = clamp(u, 0, 1) * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
        const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
        const h = (a, b, c2, d) => 0.5 * (2 * b + (c2 - a) * t + (2 * a - 5 * b + 4 * c2 - d) * t * t + (3 * b - a - 3 * c2 + d) * t * t * t);
        return { x: h(p0[0], p1[0], p2[0], p3[0]), y: h(p0[1], p1[1], p2[1], p3[1]) };
    };
    const WAY = [[250, 540], [430, 380], [690, 590], [900, 700], [1130, 520], [1330, 360], [1250, 300]];

    /* Where everything is at a time of the chapter: the mark (x, y, r), the baseline of the word, how much of
       the frames is open to the text */
    const state = (tl) => {
        const wordY = lerp(1300, W.y, E.outCubic(seg(tl, 6.1, 8.1)));
        const stop = { x: W.stop.x, y: wordY - W.stop.r, r: W.stop.r };
        // The mark: it gives the frame back (see the end of the cast), then travels, swells, and joins the word
        const back = E.outCubic(seg(tl, 0, 0.95));
        let r = tl < 0.95 ? 64 * Math.pow(2100 / 64, 1 - back) : key(tl, [0.95, 64], [2.7, 64], [3.7, 140], [4.7, 140], [5.7, 72]);
        const u = seg(tl, 1.1, 6.6), p = through(WAY, 0.5 * u + 0.5 * E.inOutCubic(u));
        let x = lerp(S.W / 2, p.x, E.inOutCubic(seg(tl, 0, 0.95))), y = lerp(S.H / 2, p.y, E.inOutCubic(seg(tl, 0, 0.95)));
        const dock = E.inOutCubic(seg(tl, 6.3, 7.7));
        x = lerp(x, stop.x, dock); y = lerp(y, stop.y, dock); r = lerp(r, stop.r, dock);
        const open = Math.min(E.outCubic(seg(tl, 0.35, 1.9)), 1 - E.inOutCubic(seg(tl, 9.0, 10.2)));
        // The first two columns are short until the word needs the room: the third one takes what the mark pushes
        const rows = Math.round(lerp(13, ROWS, seg(tl, 5.7, 6.9)));
        return { x, y, r, wordY, stop, open, rows };
    };

    let text = null, markId = 0, wordId = 0, wordPath = null, framesKey = "";
    const prepare = S.preparePage = (c) => {
        S.prepare(c);
        if (text) return;
        /* The word is a text too: one line set by TextLayout, and outline() gives the shape of its glyphs.
           wordPath has its origin on the left of the baseline; W.path is the same on the stage. */
        const line = new TextLayout({ font: S.font.serif, size: W.size, weight: 700, width: 4000 });
        line.setContent(S.WORD);
        const base = line.lineInfo(0).baseline, raw = line.outline(), left = raw.getBounds().left;
        wordPath = raw.transformed(1, 0, 0, 1, -left, -base);
        const wide = wordPath.getBounds().right, r = 21;
        W.x = Math.round((S.W - (wide + 20 + 2 * r)) / 2);
        W.wordPath = wordPath;
        W.path = wordPath.transformed(1, 0, 0, 1, W.x, W.y);
        W.stop = { x: W.x + wide + 20 + r, y: W.y - r, r };
        text = new TextLayout({ font: S.font.serif, size: 20, lineHeight: LINE / 20, align: "justify", color: BODY });
        text.setContent(TEXT);
        text.minPieceWidth = 70;
        markId = text.addExclusion({ type: "ellipse", x: -500, y: -500, width: 10, height: 10, margin: 13 });
        wordId = text.addExclusion({ type: "path", path: wordPath, x: W.x, y: 3000, margin: 10 });
        S.pageText = text;
    };
    /* Puts the layout in the state of a time: the frames open to the text and the two exclusions */
    const set = (st) => {
        const hs = COL.x.map((x, j) => Math.min(j < 2 ? st.rows : ROWS, Math.round(clamp(st.open * 3 - j, 0, 1) * ROWS)) * LINE);
        const fk = hs.join(",");
        if (fk != framesKey) {
            framesKey = fk;
            const frames = [];
            hs.forEach((h, j) => { if (h > 0) frames.push({ x: COL.x[j], y: COL.y, width: COL.w, height: h }); });
            text.setFrames(frames.length ? frames : [{ x: COL.x[0], y: COL.y, width: COL.w, height: 1 }]);
        }
        const r = Math.min(st.r, 2200);
        text.updateExclusion(markId, { x: st.x - r, y: st.y - r, width: 2 * r, height: 2 * r });
        text.updateExclusion(wordId, { y: st.wordY });
        text.layout();
    };

    S.scene({
        num: "III", name: "PAGE", dur: DUR, pre: 0.8,
        bg: () => S.ink,
        mood: "Night ground, quiet. The red swallows the frame and gives it back; a page of text pours in, line by line, like fast typesetting. The mark wanders through it and the lines shuffle around it, a soft dry rustle that follows its speed, heavier when it swells. Then something large rises under the text and the lines part around it: the word. The text drains away; the word stays alone.",
        cues: [
            [-0.8, "iris", { dur: 0.8, note: "the red mark grows until it covers the frame", intensity: 0.9, x: 0.55 }],
            [0, "open", { dur: 0.95, note: "the red shrinks back to a point and uncovers a dark page", intensity: 0.8, x: 0.3 }],
            [0.35, "pour", { dur: 1.55, note: "the text pours into three columns, line by line", intensity: 0.5, x: 0.5 }],
            [1.1, "travel", { dur: 5.5, note: "the mark crosses the page, left to right: the lines it touches are set again around it", intensity: 0.4, x: 0.2 }],
            [2.7, "swell", { dur: 1, note: "the mark grows to more than twice its size: more lines move", intensity: 0.6, x: 0.45 }],
            [4.7, "shrink", { dur: 1, note: "the mark comes back to its size", intensity: 0.4, x: 0.7 }],
            [6.1, "rise", { dur: 2, note: "the word rises from under the page, the lines part around each of its letters", intensity: 0.8, x: 0.5 }],
            [7.7, "dock", { note: "the mark joins the word as its full stop", intensity: 0.6, x: 0.85 }],
            [9.0, "drain", { dur: 1.2, note: "the text drains away, last line first; the word stays alone", intensity: 0.5, x: 0.5 }]
        ],
        kicks: [[0, 0.5]],
        draw(c, tl) {
            prepare(c);
            if (tl < 0) {
                // The end of the cast: its mark takes the whole frame
                const e = S.castExit(), u = seg(tl, -0.8, 0), r = e.r * Math.pow(2100 / e.r, E.inCubic(u)), m = E.inOutCubic(u);
                c.fillStyle = S.red;
                c.beginPath(); c.arc(lerp(e.x, S.W / 2, m), lerp(e.y, S.H / 2, m), r, 0, Math.PI * 2); c.fill();
                return;
            }
            const st = state(tl);
            /* The layout goes through the state of the frame before (a 165th of a second earlier) and then
               through this one: how many lines the step set again only depends on the time */
            set(state(tl - 1 / 165));
            set(st);
            const moved = text.layoutLines;
            if (text.overflow >= 0 && st.open >= 1 && !S.overflowed) { S.overflowed = true; S.log("page: the text overflows its frames at " + tl.toFixed(2) + " (position " + text.overflow + " of " + text.length + ")"); }

            // The head of the page
            const ha = 1 - seg(tl, 8.9, 9.6);
            if (ha > 0) {
                type(c, "WHAT IT IS", 82, 128, { font: S.font.sans, size: 13, weight: 600, align: 0, tracking: 5, color: S.red, alpha: ha * seg(tl, 0.5, 0.9) });
                type(c, "Applications in JavaScript, without a browser.", 78, 200, { font: S.font.serif, size: 60, weight: 700, align: 0, color: S.paper, alpha: ha, tracking: -0.6,
                    fx: (i) => { const u = E.outCubic(seg(tl, 0.45 + i * 0.012, 0.95 + i * 0.012)); return { a: u, dy: (1 - u) * 26 }; } });
                c.fillStyle = rgba(S.paper, 0.4 * ha);
                c.fillRect(80, 230, 1440 * E.outExpo(seg(tl, 0.5, 1.7)), 1);
            }
            if (st.open > 0) text.draw(c, 0, 0);

            // The word, under the text it pushes away
            if (st.wordY < 1290) {
                c.save();
                c.translate(W.x, st.wordY);
                c.fillStyle = S.paper;
                c.fill(wordPath);
                c.restore();
            }
            c.fillStyle = S.red;
            c.beginPath(); c.arc(st.x, st.y, st.r, 0, Math.PI * 2); c.fill();

            S.chrome(c, tl, DUR - 0.9, "III", "PAGE", "text.updateExclusion(mark, { x, y })    " + (moved < 10 ? " " : "") + moved + " lines set again", S.paper);
        }
    });
})();
