/*
 * Reel: a self-running animated piece, drawn live. See README.md.
 *
 * Arguments: --t=<seconds> starts there, --hold stays there (for screenshots), --loop plays again at the
 * end, --stats logs the frame rate every 2 s, --no-post removes the film look, --hud keeps the transport on screen.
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

    /* The faces of the piece are files of Windows; elsewhere the families of the system stand in */
    const face = (key, file, name) => {
        try {
            if (document.loadFont({ file: "C:/Windows/Fonts/" + file, name })) Reel.font[key] = name;
        } catch (e) {}
    };
    face("serif", "georgiai.ttf", "reel-serif");
    face("light", "segoeuil.ttf", "reel-light");
    face("sans", "segoeuisl.ttf", "reel-sans");

    window.addEventListener("ready", () => {
        Reel.setup();
        Reel.log("ready, " + Reel.duration + " s, " + Reel.scenes.length + " scenes, fonts " + JSON.stringify(Reel.font));
    });
})();
