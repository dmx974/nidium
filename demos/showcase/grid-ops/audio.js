/*
 * Grid operations: the sound. Nothing is recorded: the hum of the network (its pitch is the frequency of the grid,
 * so a sag is heard before it is read), the breakers, the lines that trip and the cities that go dark are computed
 * by the procedural engine of nidium (require("Sound")) from what grid.js says through window.sfx(name, data).
 *
 * Key: M mutes. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // a build without audio, or no device

    Sound.bus("music", 0.35);           // a bed under the room
    Sound.ambience("control-room", { level: 1 });
    const music = process.argv.indexOf("--no-music") == -1;
    if (music) Sound.score("tension", 0.25, { fade: 4 });
    const hum = Sound.loop("hum", { freq: 50, level: 0.4, buzz: 0.2, gain: 0.7, bus: "amb" });
    let logAt = 0, alarmAt = 0, level = 0.25, levelAt = 0;
    const clack = (k, size) => Sound.hit("impact", { material: "metal", size: size, intensity: k, rev: 0.25, bus: "ui" });

    const SFX = {
        ui() { Sound.ui("click"); },
        log() {
            const now = Date.now();
            if (now - logAt > 90) { logAt = now; Sound.ui("tick", { note: 91, intensity: 0.35 }); }
        },
        alarm() {
            const now = Date.now();
            if (now - alarmAt > 700) { alarmAt = now; Sound.ui("alarm", { severity: 0.8 }); }
        },
        // a breaker moved by hand
        breaker(d) { clack(0.5, 0.3); Sound.ui("toggle", { on: !!d.closed }); },
        close() { clack(0.6, 0.35); Sound.hit("riser", { dur: 0.5, note: 50, intensity: 0.3, bus: "ui" }); },
        // a line opens under load: the arc, the breaker, and what it carried is missing
        trip(d) {
            const k = Math.min(1, 0.4 + (d.mw || 0) / 1500);
            Sound.hit("zap", { note: 58, intensity: k });
            clack(0.8, 0.45);
            Sound.hit("subdrop", { intensity: 0.35 + 0.4 * k });
        },
        blackout() { Sound.hit("fall", { dur: 1.6, note: 62, intensity: 0.5 }); Sound.hit("subdrop", { intensity: 0.8 }); },
        restored() { Sound.hit("chord", { patch: "bell", notes: [72, 76, 79, 84], strum: 0.06, vel: 0.4, dur: 1.2, bus: "ui", rev: 0.4 }); },
        // every frame: the frequency, and how much of the demand is shed
        grid(d) {
            const shed = d.demand > 0 ? Math.min(1, d.shed / d.demand * 4) : 0;
            // 0.1 Hz of deviation is a semitone
            hum.set({ freq: 50 * Math.pow(2, (d.freq - 50) * 10 / 12), level: 0.35 + 0.25 * shed, buzz: 0.15 + 0.85 * shed });
            const now = Date.now();
            if (!music || now - levelAt < 500) return;
            levelAt = now;
            const want = Math.round((0.25 + 0.7 * Math.max(shed, Math.min(1, Math.abs(d.freq - 50) * 2))) * 10) / 10;
            if (want != level) { level = want; Sound.score("tension", level); }
        }
    };

    window.sfx = function(name, data) {
        const fn = SFX[name];
        if (fn) fn(data || {});
    };
})();
