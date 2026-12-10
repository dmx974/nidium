/*
 * Air traffic: the sound. Nothing is recorded: the room, the sweep of the radar, a blip where each aircraft is
 * (left or right, by its bearing) and the conflict alert are computed by the procedural engine of nidium
 * (require("Sound")) from what air.js says through window.sfx(name, data).
 *
 * Key: M mutes. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // a build without audio, or no device

    Sound.bus("music", 0.4);            // a bed under the room
    Sound.ambience("control-room", { level: 1 });
    if (process.argv.indexOf("--no-music") == -1) Sound.score("space", 0.35, { fade: 4 });
    // the radio, far
    Sound.loop("static", { level: 0.12, tone: 1800, gain: 0.5, bus: "amb", pan: -0.5 });

    let conflicts = 0, alert = null;

    const SFX = {
        ui(d) {
            if (d.name == "grab") Sound.ui("tick", { note: 72 });
            else if (d.name == "drop") Sound.ui("tick", { note: 62, intensity: 0.7 });
            else if (d.name == "select") Sound.ui("select");
            else Sound.ui("click");
        },
        // the beam passes north
        sweep() { Sound.ui("ping", { note: 64, intensity: 0.3 }); },
        // the beam passes an aircraft: where it is, higher when it is near
        blip(d) {
            const range = Math.max(0, Math.min(1, d.range));
            Sound.ui("blip", { note: 79 + Math.round((1 - range) * 4) * 3, intensity: 0.22 + 0.15 * (1 - range), pan: Math.sin(d.bearing) * (0.3 + 0.7 * range), rev: 0.35 });
        },
        conflict() {
            conflicts++;
            Sound.ui("alarm", { severity: 1 });
            if (!alert) alert = Sound.loop("alarm", { kind: 2, level: 0.22, gain: 0.5, bus: "ui", fade: 0.8 });
        },
        clear() {
            conflicts = Math.max(0, conflicts - 1);
            if (!conflicts && alert) { alert.stop(0.3); alert = null; }
            Sound.ui("confirm");
        }
    };

    window.sfx = function(name, data) {
        const fn = SFX[name];
        if (fn) fn(data || {});
    };
})();
