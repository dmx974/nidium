/*
 * Imprint: a title sequence for nidium, set in type and drawn live. See README.md.
 *
 * Arguments: --t=<seconds> starts there, --hold stays there (for screenshots), --loop plays again at the
 * end, --stats logs the frame rate every 2 s, --hud keeps the transport on screen, --no-warmup starts at once
 * (see stage.js), --quit closes the window at the end, --selftest drives the transport and quits,
 * --shots=<t1>,<t2>... holds each time in turn for a script that captures the window (with --save the piece
 * saves each picture itself, as private://shot-<t>.png), --bench (with --hold)
 * measures what a picture costs every second of the piece, --cues prints the cues and quits, --trace logs the pictures
 * that take more than 4 ms of script,
 * --size=<w>x<h> resizes the window.
 */
"use strict";

(() => {
    const arg = (name, def) => {
        const a = process.argv.find((s) => s.startsWith("--" + name + "="));
        return a ? parseFloat(a.split("=")[1]) : def;
    };
    const flag = (name) => process.argv.indexOf("--" + name) != -1;
    Imprint.t0 = arg("t", 0);
    Imprint.hold = flag("hold");
    Imprint.loop = flag("loop");
    Imprint.stats = flag("stats");
    Imprint.showHud = flag("hud");
    Imprint.noWarm = flag("no-warmup");
    // --quit: leaves at the end of the piece (measures: the log is only complete when the process ends by itself)
    if (flag("quit")) Imprint.on("pause", (t) => { if (t > Imprint.duration - 0.1) setTimeout(() => window.quit(), 300); });

    /* Drives the transport with simulated mouse events and keys, and logs what it did */
    const selftest = () => {
        const S = Imprint, bar = (t) => 150 + (window.innerWidth - 230) * t / S.duration, y = window.innerHeight - 44;
        const at = S.duration * 0.45, to = S.duration * 0.8, third = S.scenes[Math.min(2, S.scenes.length - 1)];
        const steps = [
            [2500, () => window.simulateMouse("move", 700, 500), () => "transport shows: " + (S.transport.target == 1)],
            [3200, () => { window.simulateMouse("move", bar(at), y); window.simulateMouse("down", bar(at), y, 0); }, () => "scrub to " + at.toFixed(1) + ": t = " + S.t.toFixed(2)],
            [3400, () => window.simulateMouse("move", bar(to), y), () => "drag to " + to.toFixed(1) + ": t = " + S.t.toFixed(2)],
            [3600, () => window.simulateMouse("up", bar(to), y, 0), () => "released, playing: " + S.playing],
            [4200, () => { const x = bar(third.start + 1); window.simulateMouse("move", x, y - 22); window.simulateMouse("down", x, y - 22, 0); window.simulateMouse("up", x, y - 22, 0); },
                () => "click on the name of chapter " + third.num + " (starts at " + third.start + "): t = " + S.t.toFixed(2)],
            [4800, () => { window.simulateMouse("move", 800, 300); window.simulateMouse("down", 800, 300, 0); window.simulateMouse("up", 800, 300, 0); }, () => "click on the stage, playing: " + S.playing + " at " + S.t.toFixed(2)],
            [5600, () => {}, () => "still at " + S.t.toFixed(2) + ", transport " + S.transport.show.toFixed(2)],
            // The keys: the listener of the stage is called as a key of the system would call it
            [5800, () => window.emit("keydown", { keyCode: 37 }), () => "left (start of the chapter, or the one before): t = " + S.t.toFixed(2)],
            [6000, () => window.emit("keydown", { keyCode: 38 }), () => "up (one second more): t = " + S.t.toFixed(2)],
            [6200, () => window.emit("keydown", { keyCode: 36 }), () => "home: t = " + S.t.toFixed(2)],
            [6400, () => window.emit("keydown", { keyCode: 39 }), () => "right (next chapter): t = " + S.t.toFixed(2)],
            [6600, () => window.emit("keydown", { keyCode: 32 }), () => "space, playing: " + S.playing + " at " + S.t.toFixed(2)]
        ];
        setTimeout(() => window.quit(), 7400);
        for (const [when, act, say] of steps) setTimeout(() => { act(); setTimeout(() => S.log("selftest: " + say()), 150); }, when);
    };

    /* --shots=<t1>,<t2>...: holds each of these times in turn (0.9 s each) and logs a line when its picture is
       on screen, for a script that captures the window; then quits */
    const shots = () => {
        const list = process.argv.find((s) => s.startsWith("--shots=")).split("=")[1].split(",").map(parseFloat);
        list.forEach((t, i) => {
            setTimeout(() => Imprint.seek(t), 700 + i * 900);
            setTimeout(() => {
                // --save: the picture of the window as a PNG in the private directory of the application
                if (flag("save")) {
                    const png = document.toDataArray(), f = new File("private://shot-" + t + ".png");
                    f.openSync("w+"); f.writeSync(png.data.buffer); f.close();
                }
                Imprint.log("shot " + i + " " + t);
            }, 700 + i * 900 + 350);
        });
        setTimeout(() => window.quit(), 700 + list.length * 900 + 400);
    };

    /* --bench (with --hold): what a picture costs, every second of the piece: the script, what Skia does with
       what it drew, and the GPU. Reading a pixel back after each picture makes Skia and the GPU finish it
       (gl.finish() for the chapter in WebGL), so the time has all of it plus the reading. Best of 8. */
    const bench = () => {
        const S = Imprint, out = [];
        let worst = 0, at = 0, worstJs = 0;
        for (let t = 0.5; t < S.duration; t += 1) {
            let best = 1e9, js = 1e9;
            for (let round = 0; round < 8; round++) {
                const t0 = S.now();
                S.render(t + round * 0.004);
                const t1 = S.now();
                S.ctx.getImageData(0, 0, 1, 1);
                if (S.depth && S.depth.shown) S.depth.gl.finish();
                best = Math.min(best, S.now() - t0); js = Math.min(js, t1 - t0);
            }
            out.push(t.toFixed(1) + ": " + best.toFixed(2) + " (" + js.toFixed(2) + ")");
            if (best > worst) { worst = best; at = t; }
            worstJs = Math.max(worstJs, js);
        }
        S.log("bench, ms per picture, all of it (the script alone): " + out.join("  "));
        S.log("bench: worst " + worst.toFixed(2) + " ms at " + at.toFixed(1) + " s, the script at most " + worstJs.toFixed(2) + " ms; a frame at 165 Hz is 6.06 ms");
        setTimeout(() => window.quit(), 300);
    };

    window.addEventListener("ready", () => {
        if (flag("bench")) setTimeout(bench, 1500);
        if (process.argv.some((s) => s.startsWith("--shots="))) { Imprint.hold = true; setTimeout(shots, 0); }
        Imprint.setup();
        // --size=<w>x<h>: gives the window this size at once (to check that the picture follows)
        const size = process.argv.find((s) => s.startsWith("--size="));
        if (size) { const [w, h] = size.split("=")[1].split("x").map(Number); window.setSize(w, h); setTimeout(() => Imprint.log("size: window " + window.innerWidth + "x" + window.innerHeight + ", stage scale " + Imprint.k.toFixed(3)), 600); }
        if (flag("selftest")) selftest();
        // --trace: logs each picture whose script takes more than 4 ms, with the share of each scene
        if (flag("trace")) {
            const S = Imprint, spent = {};
            for (const sc of S.scenes) { const draw = sc.draw; sc.draw = function (...a) { const t0 = S.now(); const r = draw.apply(this, a); spent[sc.num] = (spent[sc.num] || 0) + S.now() - t0; return r; }; }
            const render = S.render;
            S.render = (t) => {
                for (const k in spent) spent[k] = 0;
                const t0 = S.now(); render(t); const all = S.now() - t0;
                if (all > 4) S.log("trace " + t.toFixed(3) + ": " + all.toFixed(1) + " ms  " + Object.keys(spent).map((k) => k + " " + spent[k].toFixed(1)).join("  "));
            };
        }
        // --cues: the cues of the piece as the rows of a table (the one of the README), then quits
        if (flag("cues")) {
            for (const q of Imprint.cues) Imprint.log("cue | " + q.t.toFixed(2) + " | " + q.chapter + " | " + q.type + " | " + (q.dur ? +q.dur.toFixed(2) : "") + " | " + q.intensity + " | " + q.x + " | " + (q.note || "") + " |");
            setTimeout(() => window.quit(), 200);
        }
        Imprint.log("ready, " + Imprint.duration + " s, " + Imprint.scenes.length + " scenes");
    });
})();
