/*
 * Reel: a self-running animated piece, drawn live. See README.md.
 *
 * Arguments: --t=<seconds> starts there, --hold stays there (for screenshots), --loop plays again at the
 * end, --stats logs the frame rate every 2 s, --no-post removes the film look, --hud keeps the transport on screen,
 * --no-warmup starts at once (see stage.js), --selftest drives the transport and quits.
 */
"use strict";

(() => {
    const arg = (name, def) => {
        const a = process.argv.find((s) => s.startsWith("--" + name + "="));
        return a ? parseFloat(a.split("=")[1]) : def;
    };
    const flag = (name) => process.argv.indexOf("--" + name) != -1;
    Reel.t0 = arg("t", 0);
    Reel.hold = flag("hold");
    Reel.loop = flag("loop");
    Reel.stats = flag("stats");
    Reel.noPost = flag("no-post");
    Reel.showHud = flag("hud");
    Reel.noWarm = flag("no-warmup");
    // --quit: leaves at the end of the piece (measures: the log is only complete when the process ends by itself)
    if (flag("quit")) Reel.on("pause", (t) => { if (t > Reel.duration - 0.1) setTimeout(() => window.quit(), 300); });

    /* The faces of the piece are files of Windows; elsewhere the families of the system stand in */
    const face = (key, file, name) => {
        try {
            if (document.loadFont({ file: "C:/Windows/Fonts/" + file, name })) Reel.font[key] = name;
        } catch (e) {}
    };
    face("serif", "georgiai.ttf", "reel-serif");
    face("light", "segoeuil.ttf", "reel-light");
    face("sans", "segoeuisl.ttf", "reel-sans");

    /* Drives the transport with simulated mouse events and logs what it did */
    const selftest = () => {
        const S = Reel, bar = (t) => 150 + (window.innerWidth - 230) * t / S.duration, y = window.innerHeight - 44;
        const steps = [
            [2500, () => window.simulateMouse("move", 700, 500), () => "transport shows: " + (S.transport.target == 1)],
            [3200, () => { window.simulateMouse("move", bar(40), y); window.simulateMouse("down", bar(40), y, 0); }, () => "scrub to 40: t = " + S.t.toFixed(2)],
            [3400, () => window.simulateMouse("move", bar(60), y), () => "drag to 60: t = " + S.t.toFixed(2)],
            [3600, () => window.simulateMouse("up", bar(60), y, 0), () => "released, playing: " + S.playing],
            [4200, () => { window.simulateMouse("move", bar(25), y - 22); window.simulateMouse("down", bar(25), y - 22, 0); window.simulateMouse("up", bar(25), y - 22, 0); },
                () => "click on the name of chapter III (starts at 22): t = " + S.t.toFixed(2)],
            [4800, () => { window.simulateMouse("move", 800, 300); window.simulateMouse("down", 800, 300, 0); window.simulateMouse("up", 800, 300, 0); }, () => "click on the stage, playing: " + S.playing + " at " + S.t.toFixed(2)],
            [5600, () => {}, () => "still at " + S.t.toFixed(2) + ", transport " + S.transport.show.toFixed(2)],
            // The keys: the listener of the stage is called as a key of the system would call it
            [5800, () => window.emit("keydown", { keyCode: 39 }), () => "right (next chapter: IV, 36): t = " + S.t.toFixed(2)],
            [6000, () => window.emit("keydown", { keyCode: 38 }), () => "up (one second more): t = " + S.t.toFixed(2)],
            [6200, () => window.emit("keydown", { keyCode: 37 }), () => "left (previous chapter): t = " + S.t.toFixed(2)],
            [6400, () => window.emit("keydown", { keyCode: 36 }), () => "home: t = " + S.t.toFixed(2)],
            [6600, () => window.emit("keydown", { keyCode: 32 }), () => "space, playing: " + S.playing + " at " + S.t.toFixed(2)]
        ];
        setTimeout(() => window.quit(), 7400);
        for (const [at, act, say] of steps) setTimeout(() => { act(); setTimeout(() => S.log("selftest: " + say()), 150); }, at);
    };

    window.addEventListener("ready", () => {
        Reel.setup();
        if (flag("selftest")) selftest();
        Reel.log("ready, " + Reel.duration + " s, " + Reel.scenes.length + " scenes, fonts " + JSON.stringify(Reel.font));
    });
})();
