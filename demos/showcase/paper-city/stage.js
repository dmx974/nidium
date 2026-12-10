/*
 * Paper City: the stage and the transport (the ones of Reel).
 *
 * Layers, from the bottom: the WebGL canvas of the film, a 2D canvas for the few words of the piece (it also
 * gets the mouse), a slate while the piece gets ready, and the transport (timeline, chapters), which only
 * shows when the mouse moves.
 */
"use strict";

Paper.setup = function() {
    const { seg, sat, rgba, type, E } = Paper.fn;
    const S = Paper;
    const w = window.innerWidth, h = window.innerHeight;
    const make = (cw, ch) => {
        const c = new Canvas(cw, ch);
        Object.assign(c, { position: "absolute", left: 0, top: 0, pointerEvents: false });
        document.canvas.add(c);
        return c;
    };
    S.ok = S.gfx.init(make(w, h));
    S.stage = make(w, h);
    S.stage.pointerEvents = true;
    S.ctx = S.stage.getContext("2d");

    // Shown while the piece warms up, see frame()
    S.cover = make(w, h);
    const slate = (u) => {
        const c = S.cover.getContext("2d"), cw = window.innerWidth, ch = window.innerHeight;
        c.fillStyle = S.ink; c.fillRect(0, 0, cw, ch);
        type(c, "PAPER CITY", cw / 2, ch / 2, { font: S.font.sans, size: 15, tracking: 14, alpha: 0.75 * Math.min(1, u * 6) * Math.min(1, (1 - u) * 5) });
        c.fillStyle = rgba(S.paper, 0.25 * Math.min(1, (1 - u) * 5)); c.fillRect(cw / 2 - 60, ch / 2 + 22, 120, 1);
        c.fillStyle = rgba(S.red, Math.min(1, (1 - u) * 5)); c.fillRect(cw / 2 - 60, ch / 2 + 22, 120 * u, 1);
    };
    slate(0);
    S.hud = make(w, 120);
    S.hud.top = h - 120;
    S.hudCtx = S.hud.getContext("2d");
    S.hud.hide();

    S.fit = () => {
        const cw = window.innerWidth, ch = window.innerHeight;
        S.k = Math.min(cw / S.W, ch / S.H);
        S.ox = (cw - S.W * S.k) / 2; S.oy = (ch - S.H * S.k) / 2;
        for (const c of [S.stage, S.cover]) if (c && (c.width != cw || c.height != ch)) { c.width = cw; c.height = ch; }
        S.gfx.resize(cw, ch);
        if (S.hud.width != cw) S.hud.width = cw;
        S.hud.top = ch - 120;
        S.vw = cw; S.vh = ch;
        if (S.onresize) S.onresize(cw, ch);
    };
    S.fit();

    /* ---------------------------------------------------------------------------------------- The clock
       The time of the piece is S.t, in seconds. What follows it from outside (the score) listens:
       Paper.on("frame", (t, dt, playing) => ...) at each frame, "seek" when the time jumps (scrub, chapter, loop),
       "play" and "pause", and "cue" for each entry of Paper.cues the time passes while playing. */
    S.now = typeof performance != "undefined" && performance.now ? () => performance.now() : () => Date.now();
    S.playing = !S.hold;
    S.t = S.t0 || 0;
    S.origin = S.now() - S.t * 1000;
    S.seek = (t) => {
        S.t = Math.max(0, Math.min(S.duration - 0.001, t));
        S.origin = S.now() - S.t * 1000;
        S.dirty = true;
        S.cueAt = S.t;
        S.emit("seek", S.t);
        S.kick();
    };
    S.toggle = () => {
        S.playing = !S.playing;
        S.origin = S.now() - S.t * 1000;
        S.dirty = true;
        S.emit(S.playing ? "play" : "pause", S.t);
        S.kick();
    };
    S.chapter = (d) => {
        // The start of the next or of the previous scene (of the current one when it is well under way)
        const i = S.scenes.findIndex((s) => S.t < s.end);
        if (d > 0) return S.seek(i + 1 < S.scenes.length ? S.scenes[i + 1].start : 0);
        S.seek(S.t - S.scenes[i].start > 1.5 || i == 0 ? S.scenes[i].start : S.scenes[i - 1].start);
    };

    /* -------------------------------------------------------------------------------------- Transport */
    const T = S.transport = { show: 0, target: 0, last: 0, drag: false, mx: -1, my: -1 };
    const barX0 = () => 150, barX1 = () => S.vw - 80, barY = 76;
    const drawHud = () => {
        const c = S.hudCtx, cw = S.vw;
        c.clearRect(0, 0, cw, 120);
        const a = T.show;
        const g = c.createLinearGradient(0, 0, 0, 120);
        g.addColorStop(0, "rgba(5,6,10,0)");
        g.addColorStop(1, "rgba(5,6,10," + (0.86 * a).toFixed(3) + ")");
        c.fillStyle = g;
        c.fillRect(0, 0, cw, 120);
        const x0 = barX0(), x1 = barX1(), len = x1 - x0;
        // Play / pause
        c.fillStyle = rgba(S.paper, a * 0.92);
        if (S.playing) {
            c.fillRect(84, barY - 9, 5, 18); c.fillRect(94, barY - 9, 5, 18);
        } else {
            c.beginPath(); c.moveTo(85, barY - 10); c.lineTo(101, barY); c.lineTo(85, barY + 10); c.closePath(); c.fill();
        }
        // The chapters: a segment each, their name above
        for (let i = 0; i < S.scenes.length; i++) {
            const s = S.scenes[i];
            const sx0 = x0 + len * s.start / S.duration + 2, sx1 = x0 + len * s.end / S.duration - 2;
            const on = S.t >= s.start && S.t < s.end;
            const hover = T.my > S.vh - 90 && T.mx >= sx0 && T.mx < sx1;
            c.fillStyle = rgba(S.paper, a * (hover ? 0.42 : 0.22));
            c.fillRect(sx0, barY - 1.5, sx1 - sx0, 3);
            if (S.t > s.start) {
                c.fillStyle = rgba(S.paper, a * 0.95);
                c.fillRect(sx0, barY - 1.5, Math.min(1, (S.t - s.start) / s.dur) * (sx1 - sx0), 3);
            }
            type(c, s.num + "   " + s.name, sx0, barY - 18, {
                font: S.font.sans, size: 12, align: 0, tracking: 2.5, alpha: a * (on ? 0.95 : hover ? 0.75 : 0.4),
                color: on ? S.red : S.paper
            });
        }
        const px = x0 + len * S.t / S.duration;
        c.fillStyle = rgba(S.red, a);
        c.beginPath(); c.arc(px, barY, T.drag ? 7 : 5, 0, Math.PI * 2); c.fill();
        const mm = (t) => Math.floor(t / 60) + ":" + ("0" + Math.floor(t % 60)).slice(-2);
        type(c, mm(S.t) + " / " + mm(S.duration), x0, barY + 26, { font: S.font.sans, size: 12, align: 0, tracking: 1, alpha: a * 0.6 });
        type(c, "space  pause      ← →  chapters      ↑ ↓  one second      click the bar to scrub", x1, barY + 26,
            { font: S.font.sans, size: 12, align: 1, tracking: 0.6, alpha: a * 0.38 });
    };
    const timeAt = (x) => sat((x - barX0()) / (barX1() - barX0())) * S.duration;
    S.stage.on("mousemove", (e) => {
        T.mx = e.x; T.my = e.y; T.last = S.now(); T.target = 1;
        if (T.drag) S.seek(timeAt(e.x));
        S.kick();
    });
    S.stage.on("mousedown", (e) => {
        T.last = S.now(); T.target = 1;
        if (e.y > S.vh - 90 && T.show > 0.3) {
            if (e.x < 120) return S.toggle();
            // The name of a chapter starts it; the bar goes anywhere
            if (e.y < S.vh - 120 + barY - 10) {
                const at = timeAt(e.x), sc = S.scenes.find((s) => at < s.end);
                return S.seek(sc ? sc.start : 0);
            }
            T.drag = true;
            return S.seek(timeAt(e.x));
        }
        S.toggle();
    });
    const up = () => { T.drag = false; };
    S.stage.on("mouseup", up);
    window.on("keydown", (e) => {
        T.last = S.now();
        if (e.keyCode == 32) S.toggle();
        else if (e.keyCode == 39) S.chapter(1);
        else if (e.keyCode == 37) S.chapter(-1);
        else if (e.keyCode == 38) S.seek(S.t + 1);
        else if (e.keyCode == 40) S.seek(S.t - 1);
        else if (e.keyCode == 36) S.seek(0);
    });

    /* ------------------------------------------------------------------------------------------ Frames */
    let frames = 0, statT = S.now(), worst = 0, prev = 0, running = false, lastT = S.t, lastRecord = 0;
    S.cueAt = S.t;
    S.cues.sort((a, b) => a.t - b.t);
    /* Before the first frame a few moments of the piece are drawn behind a slate: the first use of each program,
       of each texture and of each letter costs a late frame */
    const warm = [];
    if (!S.hold && !S.noWarm) for (let t = S.duration - 0.5; t > 0; t -= 2.1) warm.push(t);
    // (then a few frames of the beginning, while the GPU ends what the warm-up asked)
    if (warm.length) for (let i = 0; i < 30; i++) warm.unshift(S.t);
    const warmCount = warm.length;
    if (!warm.length) S.cover.hide();
    const frame = () => {
        if (warm.length) {
            S.render(warm.pop());
            slate(1 - warm.length / warmCount);
            if (!warm.length) { S.cover.hide(); S.origin = S.now() - S.t * 1000; S.dirty = true; statT = S.now(); S.emit("seek", S.t); if (S.playing) S.emit("play", S.t); }
            return requestAnimationFrame(frame);
        }
        const now = S.now();
        if (S.playing) {
            S.t = (now - S.origin) / 1000;
            if (S.t >= S.duration) {
                if (S.loop) { S.origin = now; S.t = 0; S.cueAt = 0; S.emit("seek", 0); }
                else { S.t = S.duration - 0.001; S.playing = false; T.target = 1; T.last = now; S.emit("pause", S.t); }
            }
            // The cues the time went over since the last frame
            if (S.listeners.cue) for (const q of S.cues) { if (q.t > S.t) break; if (q.t > S.cueAt) S.emit("cue", q); }
            S.cueAt = S.t;
        }
        S.emit("frame", S.t, S.t - lastT, S.playing);
        lastT = S.t;
        // (a canvas that changed size shows what is drawn in it from the next frame on: the picture is drawn again)
        if (window.innerWidth != S.vw || window.innerHeight != S.vh) { S.fit(); S.again = 3; }
        if (S.again > 0) { S.again--; S.dirty = true; }
        if (S.playing || S.dirty) {
            S.dirty = false;
            S.render(S.t);
        }
        // The transport fades in when the mouse moves, out 2.5 s after it stopped (never while paused over it)
        if (T.target && !T.drag && now - T.last > 2500 && S.playing && !S.showHud) T.target = 0;
        const d = T.target - T.show;
        const moving = Math.abs(d) > 0.004;
        if (moving) T.show += d * 0.16; else T.show = T.target;
        if (T.show > 0.004) { S.hud.show(); drawHud(); } else S.hud.hide();

        if (S.stats) {
            frames++;
            const dt = prev ? now - prev : 0;
            worst = Math.max(worst, dt);
            prev = now;
            // A late frame, with what the engine measured for the frames since the last one that was looked at
            if (dt > 12 && S.playing) {
                let what = "";
                if (document.getFrameRecords) {
                    const rs = document.getFrameRecords(lastRecord);
                    let top = null, cost = (r) => r.js + r.layout + r.layerize + r.comp + r.draw + r.flush + r.events + r.gcMs;
                    for (const r of rs) { if (!top || cost(r) > cost(top)) top = r; lastRecord = r.frame; }
                    if (top) what = "  engine: js " + top.js.toFixed(1) + " draw " + top.draw.toFixed(1) + " flush " + top.flush.toFixed(1) + " gc " + top.gcMs.toFixed(1) + " (of " + rs.length + " frames)";
                }
                S.log("hitch t " + S.t.toFixed(2) + "  " + dt.toFixed(1) + " ms" + what);
            } else if (document.getFrameRecords && frames % 60 == 0) {
                const rs = document.getFrameRecords(lastRecord);
                if (rs.length) lastRecord = rs[rs.length - 1].frame;
            }
            if (now - statT >= 2000) {
                S.log("t " + S.t.toFixed(1) + "  " + (frames * 1000 / (now - statT)).toFixed(0) + " fps  worst " + worst.toFixed(1) + " ms  js " +
                    (S.jsMs / Math.max(1, S.jsFrames)).toFixed(2) + " ms");
                frames = 0; statT = now; worst = 0; S.jsMs = 0; S.jsFrames = 0;
            }
        }
        // At rest (paused, the transport settled) nothing asks for another frame
        if (S.playing || moving || S.dirty || S.again > 0) requestAnimationFrame(frame);
        else running = false;
    };
    S.kick = () => { if (!running) { running = true; requestAnimationFrame(frame); } };
    // A window resized while the piece is at rest: a frame, which fits the picture to it
    document.canvas.on("resize", () => { S.dirty = true; S.kick(); });

    S.jsMs = 0; S.jsFrames = 0;
    S.render = (t) => {
        const t0 = S.stats ? S.now() : 0;
        S.gfx.frame(t);
        // The words, on the canvas over the film
        const c = S.ctx;
        let words = false;
        for (const s of S.scenes) if (s.draw && t >= s.start && t < s.end) words = true;
        if (words || S.hadWords) {
            c.clearRect(0, 0, S.vw, S.vh);
            c.save();
            c.translate(S.ox, S.oy);
            c.scale(S.k, S.k);
            for (const s of S.scenes) if (s.draw && t >= s.start && t < s.end) { c.save(); s.draw(c, t - s.start, t); c.restore(); }
            c.restore();
        }
        S.hadWords = words;
        if (S.stats) { S.jsMs += S.now() - t0; S.jsFrames++; }
    };
    if (S.showHud) { T.target = 1; T.show = 1; }
    S.dirty = true;
    S.kick();
};
