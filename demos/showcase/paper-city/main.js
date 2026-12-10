/*
 * Paper City: a pop-up book that unfolds, all in WebGL 2, drawn live. See README.md.
 *
 * Arguments: --t=<seconds> starts there, --hold stays there (for screenshots), --loop plays again at the
 * end, --stats logs the frame rate every 2 s, --hud keeps the transport on screen, --no-warmup starts at once
 * (see stage.js), --quit closes the window at the end, --end=<seconds> at that time, --no-dof and --samples=<n> change the
 * picture, --selftest drives the transport and quits, --bench logs what a frame costs (use it with --hold),
 * --size=<w>x<h> resizes the window.
 */
"use strict";

(() => {
    const arg = (name, def) => {
        const a = process.argv.find((s) => s.startsWith("--" + name + "="));
        return a ? parseFloat(a.split("=")[1]) : def;
    };
    const flag = (name) => process.argv.indexOf("--" + name) != -1;
    Paper.t0 = arg("t", 0);
    Paper.hold = flag("hold");
    Paper.loop = flag("loop");
    Paper.stats = flag("stats");
    Paper.noDof = flag("no-dof");
    Paper.samples = arg("samples", 4);
    Paper.showHud = flag("hud");
    Paper.noWarm = flag("no-warmup");
    // --end=<seconds>: leaves at that time of the piece (to measure a part of it)
    const end = arg("end", 0);
    if (end) { let done = false; Paper.on("frame", (t) => { if (t >= end && !done) { done = true; setTimeout(() => window.quit(), 50); } }); }
    // --quit: leaves at the end of the piece (measures: the log is only complete when the process ends by itself)
    if (flag("quit")) Paper.on("pause", (t) => { if (t > Paper.duration - 0.1) setTimeout(() => window.quit(), 300); });

    /* The faces of the piece are files of Windows; elsewhere the families of the system stand in */
    const face = (key, file, name) => {
        try {
            if (document.loadFont({ file: "C:/Windows/Fonts/" + file, name })) Paper.font[key] = name;
        } catch (e) {}
    };
    face("serif", "georgiai.ttf", "paper-serif");
    face("light", "segoeuil.ttf", "paper-light");
    face("sans", "segoeuisl.ttf", "paper-sans");

    /* Drives the transport with simulated mouse events and logs what it did */
    const selftest = () => {
        const S = Paper, bar = (t) => 150 + (window.innerWidth - 230) * t / S.duration, y = window.innerHeight - 44;
        const steps = [
            [2500, () => window.simulateMouse("move", 700, 500), () => "transport shows: " + (S.transport.target == 1)],
            [3200, () => { window.simulateMouse("move", bar(24), y); window.simulateMouse("down", bar(24), y, 0); }, () => "scrub to 24: t = " + S.t.toFixed(2)],
            [3400, () => window.simulateMouse("move", bar(36), y), () => "drag to 36: t = " + S.t.toFixed(2)],
            [3600, () => window.simulateMouse("up", bar(36), y, 0), () => "released, playing: " + S.playing],
            [4200, () => { window.simulateMouse("move", bar(17), y - 22); window.simulateMouse("down", bar(17), y - 22, 0); window.simulateMouse("up", bar(17), y - 22, 0); },
                () => "click on the name of chapter III (starts at 15): t = " + S.t.toFixed(2)],
            [4800, () => { window.simulateMouse("move", 800, 300); window.simulateMouse("down", 800, 300, 0); window.simulateMouse("up", 800, 300, 0); }, () => "click on the stage, playing: " + S.playing + " at " + S.t.toFixed(2)],
            [5600, () => {}, () => "still at " + S.t.toFixed(2) + ", transport " + S.transport.show.toFixed(2)],
            // The keys: the listener of the stage is called as a key of the system would call it
            [5800, () => window.emit("keydown", { keyCode: 39 }), () => "right (next chapter: IV, 26.5): t = " + S.t.toFixed(2)],
            [6000, () => window.emit("keydown", { keyCode: 38 }), () => "up (one second more): t = " + S.t.toFixed(2)],
            [6200, () => window.emit("keydown", { keyCode: 37 }), () => "left (previous chapter): t = " + S.t.toFixed(2)],
            [6400, () => window.emit("keydown", { keyCode: 36 }), () => "home: t = " + S.t.toFixed(2)],
            [6600, () => window.emit("keydown", { keyCode: 32 }), () => "space, playing: " + S.playing + " at " + S.t.toFixed(2)]
        ];
        setTimeout(() => window.quit(), 7400);
        for (const [at, act, say] of steps) setTimeout(() => { act(); setTimeout(() => S.log("selftest: " + say()), 150); }, at);
    };

    /* --bench: what a frame costs, whatever the display and the other programs do. Every 3 s of the piece, the
       same frame is drawn 24 times and the GPU waited for; the best of 4 such rounds is logged */
    const bench = () => {
        const S = Paper, gl = S.gfx.gl, times = [];
        for (let t = 1.5; t < S.duration; t += 3) times.push(t);
        let worst = 0;
        const next = () => {
            if (!times.length) { S.log("bench: worst " + worst.toFixed(2) + " ms a frame (" + (1000 / worst).toFixed(0) + " fps)"); return window.quit(); }
            const t = times.shift();
            let best = 1e9;
            for (let round = 0; round < 4; round++) {
                gl.finish();
                const t0 = performance.now();
                for (let i = 0; i < 24; i++) S.gfx.frame(t);
                gl.finish();
                best = Math.min(best, (performance.now() - t0) / 24);
            }
            worst = Math.max(worst, best);
            S.log("bench: t " + t.toFixed(1) + "  " + best.toFixed(2) + " ms");
            setTimeout(next, 30);
        };
        setTimeout(next, 3500);
    };

    window.addEventListener("ready", () => {
        Paper.setup();
        if (flag("bench")) bench();
        // --size=<width>x<height>: the window takes this size once the piece is ready (the picture follows)
        const size = process.argv.find((s) => s.startsWith("--size="));
        if (size) { const [sw, sh] = size.slice(7).split("x").map(Number); if (sw > 0 && sh > 0) setTimeout(() => window.setSize(sw, sh), 1200); }
        if (size) setTimeout(() => Paper.log("size: window " + window.innerWidth + "x" + window.innerHeight + ", root " + document.canvas.width + "x" + document.canvas.height +
            ", gl " + Paper.gfx.canvas.width + "x" + Paper.gfx.canvas.height + " (" + Paper.gfx.w + "x" + Paper.gfx.h + "), stage " + Paper.stage.width + "x" + Paper.stage.height), 2500);
        if (flag("selftest")) selftest();
        Paper.log("ready, " + Paper.duration + " s, " + Paper.scenes.length + " scenes, fonts " + JSON.stringify(Paper.font));
    });
})();
