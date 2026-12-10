/*
 * The launcher: the sound of its intro. The pieces of the mark are metal: each one clinks when it lands, higher
 * from the outline to the eye, then the letters from left to right, and the whole rings once when the light
 * crosses it. Computed by the procedural engine of nidium (require("Sound")), nothing is recorded.
 *
 * It plays each time the launcher opens: two seconds, quiet. The intro says when its pieces land
 * (LauncherIntro.onplay, intro.js); nothing is heard when it is skipped (a click, a key, --no-intro).
 * Arguments: the ones of Sound, --volume=<0 to 1> and --mute.
 */
"use strict";

(function() {
    if (typeof LauncherIntro === "undefined" || process.argv.indexOf("--no-intro") != -1 || globalThis.LAUNCHER_DRY) return;
    const Sound = require("Sound");
    // no meter: its reports would wake up a launcher that is at rest
    if (!Sound.start({ volume: 0.5, meter: 0 })) return;        // false: a build without audio, or no device
    Sound.fx("reverb", { time: 1.6, mix: 0.8 });

    // D major, from the low A: the mark climbs it, the letters end on the D above
    const SCALE = [57, 62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86];
    const hz = (note) => 440 * Math.pow(2, (note - 69) / 12);

    /* e: { pieces: [{ land (seconds from the first frame), letter (its index, for a letter), layer, x }], assemble } */
    LauncherIntro.onplay = function(e) {
        const t0 = Date.now(), cues = [], pieces = (e.pieces || []).filter((p) => p.land >= 0).sort((a, b) => a.land - b.land);
        let xMin = Infinity, xMax = -Infinity;
        for (const p of pieces) { xMin = Math.min(xMin, +p.x || 0); xMax = Math.max(xMax, +p.x || 0); }
        const letters = pieces.filter((p) => p.letter !== undefined).length, marks = pieces.length - letters;
        let m = 0;
        for (const p of pieces) {
            const pan = xMax > xMin ? (((+p.x || 0) - xMin) / (xMax - xMin) * 2 - 1) * 0.6 : 0;
            if (p.letter === undefined) {
                // a piece of the mark: a small plate of metal, higher and lighter each time
                const k = marks > 1 ? m / (marks - 1) : 0;
                m++;
                cues.push(Sound.cue.hit(p.land, "ring", { material: "metal", pitch: hz(SCALE[Math.round(k * 5)] + 12), intensity: 0.5 - 0.15 * k, decay: 0.5, pan: pan, rev: 0.4, bus: "ui" }));
                cues.push(Sound.cue.hit(p.land, "impact", { material: "metal", size: 0.3 - 0.2 * k, intensity: 0.35, pan: pan, rev: 0.3, bus: "ui" }));
            } else {
                // a letter: a bell tick, up the scale, the last one on the D
                const last = p.letter >= letters - 1;
                cues.push(Sound.cue.hit(p.land, "ring", { material: "bell", pitch: hz(last ? 86 : SCALE[6 + (p.letter % 5)]), intensity: last ? 0.55 : 0.4, decay: last ? 0.7 : 0.4, pan: pan, rev: 0.5, bus: "ui" }));
            }
        }
        // the light crosses the metal once it is assembled
        const done = e.assemble || (pieces.length ? pieces[pieces.length - 1].land : 2);
        cues.push(Sound.cue.note(Math.max(0, done - 0.75), "glass", 93, { vel: 0.26, rev: 0.7, pan: -0.3, bus: "ui" }));
        cues.push(Sound.cue.note(Math.max(0, done - 0.45), "glass", 98, { vel: 0.22, rev: 0.7, pan: 0.3, bus: "ui" }));

        // the engine may still be starting: the time that went by is given with the cues
        const go = () => { Sound.timeline(cues); Sound.sync((Date.now() - t0) / 1000, true); };
        if (Sound.ready) go(); else Sound.onready = go;
    };

    // skipped: what rings fades at once, nothing more comes
    LauncherIntro.onskip = function() {
        Sound.onready = null;
        Sound.sync(0, false);
    };
})();
