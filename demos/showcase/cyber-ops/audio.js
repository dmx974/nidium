/*
 * Cyber operations: the sound. Nothing is recorded: the machine room, the chatter of the attacks, the breach, the
 * hosts that fall and the music that follows the threat level are computed by the procedural engine of nidium
 * (require("Sound")) from what soc.js says through window.sfx(name, data).
 *
 * Key: M mutes. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // a build without audio, or no device
    const music = process.argv.indexOf("--no-music") == -1;

    Sound.bus("music", 0.4);            // a bed under the room
    Sound.ambience("data-center", { level: 0.8 });
    let attackAt = 0, highAt = 0, infectAt = 0, level = -1, side = 1;

    const SFX = {
        // an attack leaves for its target: there are many, a few are heard
        attack() {
            const now = Date.now();
            if (now - attackAt < 160) return;
            attackAt = now; side = -side;
            Sound.ui("data", { count: 2 + (Math.random() * 3 | 0), pan: side * (0.3 + 0.6 * Math.random()), gain: 0.6 });
        },
        "attack-high"() {
            const now = Date.now();
            if (now - highAt < 260) return;
            highAt = now;
            Sound.ui("zap", { note: 64 + (Math.random() * 12 | 0), intensity: 0.35, pan: (Math.random() * 2 - 1) * 0.8, rev: 0.3 });
        },
        stage() { Sound.ui("notify"); },
        timeline() { Sound.ui("select"); },
        // 0 (quiet) to 4 (critical)
        level(d) {
            if (d.level === level) return;
            const up = d.level > level;
            level = d.level;
            if (music) Sound.score("tension", 0.15 + 0.2 * level, { fade: 2 });
            if (up && level >= 3) Sound.ui("alarm", { severity: level >= 4 ? 1 : 0.5 });
        },
        // the first host
        breach() {
            Sound.ui("alarm", { severity: 1 });
            Sound.hit("subdrop", { intensity: 0.9 });
            Sound.hit("riser", { dur: 2.5, note: 40, intensity: 0.4, rev: 0.4 });
        },
        infect() {
            const now = Date.now();
            if (now - infectAt < 120) return;
            infectAt = now;
            const pan = (Math.random() * 2 - 1) * 0.7;
            Sound.ui("static", { dur: 0.16, intensity: 0.5, pan: pan });
            Sound.ui("beep", { note: 46 + (Math.random() * 5 | 0), dur: 0.14, intensity: 0.5, pan: pan });
        },
        // a host is cut from the network
        isolate() {
            Sound.hit("impact", { material: "metal", size: 0.3, intensity: 0.45, rev: 0.3, bus: "ui" });
            Sound.ui("blip", { note: 88, intensity: 0.4 });
        },
        // a host is clean again
        recover() { Sound.ui("confirm"); }
    };

    window.sfx = function(name, data) {
        const fn = SFX[name];
        if (fn) fn(data || {});
    };
})();
