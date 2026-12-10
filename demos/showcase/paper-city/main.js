/*
 * Paper City: a pop-up book that unfolds, all in WebGL 2, drawn live. See README.md.
 *
 * Arguments: --t=<seconds> starts there, --hold stays there (for screenshots), --loop plays again at the
 * end, --stats logs the frame rate every 2 s, --hud keeps the transport on screen, --no-warmup starts at once
 * (see stage.js), --quit closes the window at the end, --end=<seconds> at that time, --no-dof and --samples=<n> change the
 * picture, --selftest drives the transport and quits, --bench logs what a frame costs (use it with --hold),
 * --size=<w>x<h> resizes the window, --shots=<t1>,<t2>... --save holds each time in turn and saves the picture
 * as private://shot-<t>.png (with --orbit=<degrees around>,<degrees up>,<distance factor>, from the camera of
 * the viewer).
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
            // The picture: a click does nothing, a drag turns the camera of the viewer, the wheel moves it, and the film plays on
            [4800, () => { window.simulateMouse("move", 800, 300); window.simulateMouse("down", 800, 300, 0); window.simulateMouse("up", 800, 300, 0); },
                () => "click on the picture, playing: " + S.playing + ", camera of the viewer: " + S.orbit.w.toFixed(2)],
            [5400, () => { yaw0 = Math.atan2(S.camera(S.t).eye[0] - S.camera(S.t).target[0], S.camera(S.t).eye[2] - S.camera(S.t).target[2]); t0 = S.t;
                window.simulateMouse("down", 800, 300, 0); window.simulateMouse("move", 900, 320); window.simulateMouse("move", 1000, 340); },
                () => "drag of 200 px: camera of the viewer " + S.orbit.w.toFixed(2) + ", turned by " + ((S.orbit.yaw - yaw0) * 180 / Math.PI).toFixed(1) + " degrees, playing: " + S.playing],
            [5700, () => { window.simulateMouse("up", 1000, 340, 0); d0 = S.orbit.dist; window.simulateMouse("wheel", 1000, 340, 0, 128); },
                () => "wheel, two steps towards the viewer: distance " + d0.toFixed(0) + " to " + S.orbit.dist.toFixed(0) + ", film went on: " + (S.t - t0).toFixed(2) + " s"],
            [6000, () => { for (let i = 0; i < 4; i++) window.simulateMouse("wheel", 1000, 340, 0, -64); }, () => "wheel, four steps away: distance " + S.orbit.dist.toFixed(0)],
            [6300, () => { for (let i = 0; i < 2; i++) { window.simulateMouse("down", 1000, 340, 0); window.simulateMouse("up", 1000, 340, 0); } },
                () => "double click: going back " + S.orbit.back + ", " + S.orbit.w.toFixed(2)],
            [8000, () => {}, () => "1.7 s later, camera of the viewer: " + S.orbit.w.toFixed(2)],
            // Space, as the keyboard of the system gives it; the other keys through the listener of the stage
            [8200, () => { window._systemEvent("keydown", 32); window._systemEvent("keyup", 32); }, () => "space (a key of the system), playing: " + S.playing + " at " + S.t.toFixed(2)],
            [8700, () => {}, () => "still at " + S.t.toFixed(2) + ", transport " + S.transport.show.toFixed(2)],
            [8900, () => { window.simulateMouse("down", 700, 300, 0); window.simulateMouse("move", 760, 300); window.simulateMouse("up", 760, 300, 0); },
                () => "drag while paused: camera of the viewer " + S.orbit.w.toFixed(2) + ", playing: " + S.playing],
            [9100, () => window.emit("keydown", { keyCode: 39 }), () => "right (next chapter): t = " + S.t.toFixed(2)],
            [9300, () => window.emit("keydown", { keyCode: 38 }), () => "up (one second more): t = " + S.t.toFixed(2)],
            [9500, () => window.emit("keydown", { keyCode: 37 }), () => "left (previous chapter): t = " + S.t.toFixed(2)],
            [9700, () => window.emit("keydown", { keyCode: 36 }), () => "home: t = " + S.t.toFixed(2)],
            [9900, () => { window._systemEvent("keydown", 32); window._systemEvent("keyup", 32); }, () => "space, playing: " + S.playing + " at " + S.t.toFixed(2)],
            // Left alone while the film plays, the view goes back by itself
            [10100, () => { window.simulateMouse("down", 700, 300, 0); window.simulateMouse("move", 780, 320); window.simulateMouse("up", 780, 320, 0); },
                () => "drag while playing: camera of the viewer " + S.orbit.w.toFixed(2)],
            [12600, () => {}, () => "2.5 s without input: " + S.orbit.w.toFixed(2)],
            [15300, () => {}, () => "5.2 s without input: " + S.orbit.w.toFixed(2) + ", playing: " + S.playing]
        ];
        let yaw0 = 0, t0 = 0, d0 = 0;
        setTimeout(() => window.quit(), 15800);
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
        // --shots=<t1>,<t2>...: holds each time in turn; with --save each picture is saved as private://shot-<t>.png
        const shots = process.argv.find((s) => s.startsWith("--shots="));
        if (shots) {
            const ts = shots.slice(8).split(",").map(Number);
            ts.forEach((t, i) => {
                setTimeout(() => {
                    if (Paper.playing) Paper.toggle();
                    Paper.seek(t);
                    // --orbit=<degrees around>,<degrees up>,<distance, 1 for the one of the film>: the camera of the viewer
                    const orbit = process.argv.find((s) => s.startsWith("--orbit="));
                    if (orbit) {
                        const [yaw, pitch, dist] = orbit.slice(8).split(",").map(Number), O = Paper.orbit;
                        O.w = 0; O.take(); O.yaw += yaw * Math.PI / 180; O.pitch = pitch * Math.PI / 180; O.dist *= dist || 1; Paper.dirty = true;
                    }
                }, 900 + i * 900);
                setTimeout(() => {
                    if (flag("save")) {
                        const png = document.toDataArray(), f = new File("private://shot-" + t + ".png");
                        f.openSync("w+"); f.writeSync(png.data.buffer); f.close();
                    }
                    Paper.log("shot " + i + " " + t);
                }, 900 + i * 900 + 450);
            });
            setTimeout(() => window.quit(), 900 + ts.length * 900 + 300);
        }
        Paper.log("ready, " + Paper.duration + " s, " + Paper.scenes.length + " scenes, fonts " + JSON.stringify(Paper.font));
    });
})();
