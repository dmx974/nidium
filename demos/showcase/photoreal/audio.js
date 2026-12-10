/*
 * Photoreal: the sound of the five demos, in one file (each loads it with <script src="../audio.js">), and of
 * Extrude, which is built on the same application. Nothing is recorded: the places, the weather and the music are
 * computed by the procedural engine of nidium (require("Sound")), from the events of the demos
 * (globalThis.Photoreal.on(name, fn), see lib/app.js).
 *
 * The demo is known by the title of its window. Key: M mutes (not in Extrude, where M is the next material and
 * the letters are typed in the word).
 * Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start()) return;         // false: a build without audio, or no device
    const music = process.argv.indexOf("--no-music") == -1;
    const score = (name, level) => { if (music) Sound.score(name, level, { fade: 4 }); };
    Sound.bus("music", 0.35);           // a bed: these are places to look at

    const SCENES = {
        /* A studio in Paris, in the morning: the room, the city behind the windows */
        atelier(on) {
            Sound.ambience("room", { level: 1 });
            Sound.loop("traffic", { level: 0.25, gain: 0.35, bus: "amb", pan: -0.4 });
            score("calm", 0.35);
            let hum = null, clock = null;
            on("lamps", (e) => {
                Sound.hit("impact", { material: "plastic", size: 0.2, intensity: 0.4, bus: "ui" });
                if (e.on && !hum) hum = Sound.loop("hum", { freq: 50, level: 0.25, buzz: 0.5, gain: 0.4, bus: "amb", fade: 0.3 });
                else if (!e.on && hum) { hum.stop(0.3); hum = null; }
            });
            // the day goes by: a clock that runs fast
            on("timelapse", (e) => {
                Sound.hit(e.on ? "riser" : "fall", { dur: 0.6, note: 69, intensity: 0.2, bus: "ui" });
                if (clock) { clearInterval(clock); clock = null; }
                if (e.on) { let n = 0; clock = setInterval(() => Sound.ui("tick", { note: n++ & 1 ? 86 : 91, intensity: 0.25, pan: n & 1 ? -0.2 : 0.2 }), 125); }
            });
        },

        /* A clearing at dawn: birds, leaves, and the wind when it rises */
        forest(on) {
            Sound.ambience("forest", { level: 1 });
            const wind = Sound.loop("wind", { speed: 0.18, gain: 0.7, bus: "amb" });
            const leaves = Sound.loop("cloth", { motion: 0.08, gain: 0.5, bus: "amb" });
            score("wonder", 0.3);
            let timer = null;
            on("gust", (e) => {
                const k = Math.min(1, e.strength || 1);
                wind.set({ speed: 0.35 + 0.5 * k });
                leaves.set({ motion: 0.3 + 0.6 * k });
                Sound.hit("whoosh", { dur: 1.8, intensity: 0.35 * k, pan: -0.5 });
                if (timer) clearTimeout(timer);
                timer = setTimeout(() => { wind.set({ speed: 0.18 }); leaves.set({ motion: 0.08 }); timer = null; }, 2200);
            });
        },

        /* A street at night in the rain: the city, the rain on the asphalt, the neon tubes, the thunder */
        "night city"(on) {
            Sound.ambience("city-night", { level: 0.8 });
            Sound.loop("hum", { freq: 60, level: 0.3, buzz: 0.9, gain: 0.3, bus: "amb", pan: 0.5 });
            score("space", 0.4);
            let rain = Sound.loop("rain", { level: 0.8, gain: 0.7, bus: "amb" });        // it rains when the demo starts
            on("rain", (e) => {
                if (e.on && !rain) rain = Sound.loop("rain", { level: 0.8, gain: 0.7, bus: "amb", fade: 2 });
                else if (!e.on && rain) { rain.stop(3); rain = null; }
            });
            // the flash, then the thunder: it is a kilometer away
            on("lightning", (e) => {
                const k = Math.min(1, e.strength || 1);
                Sound.hit("static", { dur: 0.08, intensity: 0.25 * k, bus: "sfx" });
                setTimeout(() => Sound.hit("thunder", { intensity: 0.9 * k, pan: -0.3, rev: 0.7 }), 900 + Math.random() * 900);
            });
            let last = 0;
            on("flicker", (e) => {
                const now = Date.now();
                if (now - last < 60) return;
                last = now;
                Sound.hit("zap", { note: e.on ? 91 : 84, intensity: 0.12, pan: 0.5, rev: 0.3 });
            });
        },

        /* A dark gallery: the machine that scans, a ping at each pass */
        scan(on) {
            Sound.ambience("lab", { level: 1 });
            score("space", 0.3);
            let scanner = null;
            on("specimen", () => { Sound.hit("whoosh", { dur: 0.5, intensity: 0.25 }); Sound.ui("confirm"); });
            on("scanner", (e) => {
                Sound.ui("toggle", { on: !!e.on });
                if (e.on && !scanner) scanner = [Sound.loop("emotor", { rpm: 1800, load: 0.2, gain: 0.25, doppler: false }), Sound.loop("static", { level: 0.2, tone: 4200, gain: 0.4 })];
                else if (!e.on && scanner) { for (const l of scanner) l.stop(0.5); scanner = null; }
            });
            on("scan", (e) => Sound.ui("ping", { note: 76 + (e.pass % 4) * 3, intensity: 0.4 }));
        },

        /* A studio: the turntable, and a chord when the product changes */
        showroom(on) {
            Sound.ambience("room", { level: 0.8 });
            score("calm", 0.4);
            const table = Sound.loop("emotor", { rpm: 400, load: 0.05, gain: 0.08, doppler: false });
            on("turntable", (e) => table.set({ rpm: 200 + 1800 * Math.min(1, (e.speed || 0) / 0.6), gain: e.speed > 0 ? 0.08 : 0 }));
            on("product", () => {
                Sound.hit("whoosh", { dur: 0.7, intensity: 0.3 });
                Sound.hit("chord", { patch: "epiano", notes: [62, 69, 74, 78], strum: 0.07, vel: 0.4, dur: 1.2, bus: "ui", rev: 0.5 });
            });
            let step = 0;
            on("variant", () => Sound.hit("note", { patch: "bell", note: [74, 78, 81, 86][step++ & 3], vel: 0.4, bus: "ui", rev: 0.5 }));
            on("environment", () => { Sound.hit("whoosh", { dur: 1, intensity: 0.2 }); Sound.ui("select"); });
        },

        /*
            A workshop: a shape is pressed out of a sheet of metal in 1.4 s (the mesh grows from flat), piece after
            piece, and rings in what it is made of once it stands.
        */
        extrude(on) {
            const RING = { CHROME: ["metal", 620], GLASS: ["glass", 1250], GOLD: ["bell", 520], PAINT: ["plastic", 700], OBSIDIAN: ["stone", 420] };
            let material = "CHROME", timers = [];
            const ring = (gain) => {
                const r = RING[material] || RING.CHROME;
                Sound.hit("ring", { material: r[0], pitch: r[1], intensity: 0.5 * gain, decay: 1.6, rev: 0.5 });
            };
            Sound.ambience("room", { level: 0.8 });
            score("calm", 0.3);
            on("logo", (e) => {
                for (const t of timers) clearTimeout(t);
                timers = [];
                // the press: the servo that pushes, the pieces that lock one after the other, then the piece rings
                const servo = Sound.loop("emotor", { rpm: 700, load: 0.5, gain: 0.12, doppler: false, fade: 0.1 });
                Sound.hit("riser", { dur: 1.4, note: 43, intensity: 0.22, rev: 0.3 });
                // a piece per mesh of the shape (a layer, a letter)
                const pieces = e.meshes > 0 ? Math.min(12, e.meshes | 0) : 3;
                for (let i = 0; i < pieces; i++) {
                    const k = (i + 1) / pieces;
                    timers.push(setTimeout(() => {
                        servo.set({ rpm: 700 + 1900 * k });
                        Sound.hit("impact", { material: "metal", size: 0.45 - 0.3 * k, intensity: 0.3 + 0.25 * k, pan: -0.5 + k, rev: 0.35 });
                    }, 180 + 1150 * k * k));
                }
                timers.push(setTimeout(() => { servo.stop(0.25); ring(1); }, 1420));
            });
            on("material", (e) => {
                material = String(e.name || "").toUpperCase();
                Sound.hit("whoosh", { dur: 0.35, intensity: 0.2 });
                ring(0.8);
            });
            on("environment", () => { Sound.hit("whoosh", { dur: 1, intensity: 0.2 }); Sound.ui("select"); });
        }
    };

    /* What all of them have: the camera cuts, the controls of the overlay */
    function common(on) {
        let last = 0;
        on("cut", () => Sound.hit("whoosh", { dur: 0.4, intensity: 0.12, bus: "ui" }));
        // a slider that is dragged says it at each frame
        on("control", () => {
            const now = Date.now();
            if (now - last < 70) return;
            last = now;
            Sound.ui("tick", { note: 88, intensity: 0.3 });
        });
        on("hud", (e) => Sound.ui("toggle", { on: !!e.visible }));
        on("mode", () => Sound.ui("select"));
    }

    // the demos are modules: their application exists a little after this script
    let tries = 0;
    const wait = setInterval(() => {
        const P = globalThis.Photoreal;
        if (!P && ++tries < 600) return;
        clearInterval(wait);
        if (!P) return;
        const title = String(window.title || "").toLowerCase();
        const on = (name, fn) => P.on(name, fn);
        if (title.indexOf("extrude") == -1) Sound.muteKey("M");
        common(on);
        for (const name in SCENES) if (title.indexOf(name) != -1) SCENES[name](on);
    }, 50);
})();
