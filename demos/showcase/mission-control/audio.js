/*
 * Mission control: the sound. Nothing is recorded: the room, the countdown, the engines, the alarms and the music
 * are computed by the procedural engine of nidium (require("Sound")) from what mission.js says through
 * window.sfx(name, data).
 *
 * Key: M mutes. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // a build without audio, or no device
    const music = process.argv.indexOf("--no-music") == -1;

    Sound.bus("music", 0.4);            // a bed under the room
    Sound.ambience("control-room", { level: 1 });
    // the engines, heard from the room: the whole building at liftoff, then less and less
    const rumble = Sound.loop("rumble", { level: 0, gain: 0.5, rev: 0.3 });
    const alarms = {};                  // name -> loop, for the critical ones
    let score = "", scoreLevel = -1, scoreAt = 0, scrubAt = 0, goes = 0;
    const GO = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93];

    function setScore(name, level) {
        level = Math.round(level * 20) / 20;
        if (!music || (name == score && level == scoreLevel)) return;
        score = name; scoreLevel = level;
        Sound.score(name, level, { fade: 2 });
    }

    const EVENTS = {
        "IGNITION SEQUENCE START"() { Sound.hit("riser", { dur: 9.5, intensity: 0.45, note: 38, rev: 0.4 }); Sound.ui("notify"); },
        "MAX Q"() { Sound.hit("whoosh", { dur: 1.6, intensity: 0.7 }); Sound.ui("notify"); },
        "MAIN ENGINE CUTOFF"() { Sound.hit("fall", { dur: 1.4, note: 60, intensity: 0.5 }); Sound.hit("subdrop", { intensity: 0.5 }); },
        "STAGE SEPARATION"() { Sound.hit("impact", { material: "metal", size: 0.75, intensity: 0.8, rev: 0.5 }); Sound.hit("whoosh", { dur: 0.7, intensity: 0.5 }); },
        "SECOND ENGINE START"() { Sound.hit("boom", { intensity: 0.45 }); },
        "FAIRING SEPARATION"() { Sound.hit("impact", { material: "metal", size: 0.5, intensity: 0.6, pan: -0.4, rev: 0.5 }); Sound.hit("impact", { material: "metal", size: 0.55, intensity: 0.6, pan: 0.4, rev: 0.5 }); },
        "SECOND ENGINE CUTOFF"() { Sound.hit("fall", { dur: 1.8, note: 55, intensity: 0.4 }); },
        "PAYLOAD DEPLOY"() { Sound.hit("ring", { material: "bell", pitch: 660, intensity: 0.5, rev: 0.6 }); Sound.ui("confirm"); }
    };

    const SFX = {
        ui(d) { Sound.ui(d.name == "grab" ? "tick" : "click", { note: 72 }); },
        scrub() {
            // the time was moved by hand: what was ringing doesn't hold anymore
            for (const k in alarms) { alarms[k].stop(0.1); delete alarms[k]; }
            goes = 0;
            const now = Date.now();
            if (now - scrubAt > 120) { scrubAt = now; Sound.ui("static", { dur: 0.1, intensity: 0.35 }); }
        },
        // the last ten seconds
        tick(d) { Sound.ui("beep", { note: d.t >= -3 ? 88 : 81, dur: d.t >= -3 ? 0.12 : 0.07, intensity: 0.55, rev: 0.2 }); },
        liftoff() {
            Sound.ui("beep", { note: 93, dur: 0.5, intensity: 0.6, rev: 0.3 });
            Sound.hit("boom", { intensity: 1 });
            Sound.hit("thunder", { intensity: 0.7 });
        },
        event(d) { (EVENTS[d.name] || (() => Sound.ui("notify")))(); },
        alarm(d) {
            Sound.ui("alarm", { severity: d.severity / 2 });
            if (d.severity >= 2 && !alarms[d.name]) alarms[d.name] = Sound.loop("alarm", { kind: 3, level: 0.3, pitch: 1, gain: 0.6, bus: "ui", fade: 0.6 });
        },
        "alarm-clear"(d) {
            if (alarms[d.name]) { alarms[d.name].stop(0.2); delete alarms[d.name]; }
            Sound.ui("blip", { note: 72, intensity: 0.4 });
        },
        poll() { Sound.ui("tick", { note: 84, intensity: 0.4 }); },
        // each console that answers GO is one note higher
        go() { Sound.ui("blip", { note: GO[goes++ % GO.length], intensity: 0.5, rev: 0.25 }); },
        nogo() { Sound.ui("deny"); },
        // every frame: level 0 to 1, t the time of the mission
        thrust(d) {
            if (typeof d.t !== "number") return;
            const away = d.t < 0 ? 1 : Math.max(0.22, 1 - d.t / 140);
            rumble.set({ level: (d.level || 0) * away });
            const now = Date.now();
            if (now - scoreAt < 400) return;
            scoreAt = now;
            if (d.t < 0) setScore("tension", d.t < -10 ? 0.35 : 0.45 + 0.55 * (1 + d.t / 10));
            else if (d.t < 165) setScore("action", 0.75);
            else setScore("space", 0.6);
        }
    };

    window.sfx = function(name, data) {
        const fn = SFX[name];
        if (fn) fn(data || {});
    };
})();
