/*
 * Neon Bay: the sound. Nothing is recorded: the engine, the tires, the wind, the rain, the city and the music are
 * computed by the procedural engine of nidium (require("Sound")) from what the simulation says at each frame
 * (Neon.audio, filled by main.js), from the events of the car (collision, gear) and from the ones of the city
 * (horn, siren, crash, rain).
 *
 * Keys: M mutes, N turns the music on and off. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>,
 * --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // false: a build without audio, or no device
    Sound.bus("music", 0.45);           // under the engine

    // 1 unit is 1 meter. The chase camera is 6 to 9 m from the car: no attenuation up to there.
    Sound.listener({ unit: 1, ref: 8, rolloff: 1.2 });

    const engine = Sound.loop("engine", { type: "v8", rpm: 900, load: 0, gain: 0.5, doppler: false });
    const tires = Sound.loop("tires", { speed: 0, slip: 0, gain: 0.55 });
    const wind = Sound.loop("wind", { speed: 0, gain: 0.5 });
    let rain = null, ambience = "", music = !flag("no-music"), level = -1, hooked = false;
    let wasOnGround = true, fall = 0, wasHandbrake = false, clock = 0, tunnel = false;
    const traffic = new Map();           // id -> { loop, seen }

    function hook(player) {
        hooked = true;
        player.on("collision", (e) => {
            const k = Math.min(1, e.intensity * 1.2 + 0.1);
            Sound.hit("impact", { intensity: k, material: "metal", size: 0.85, x: e.x, y: e.y, z: e.z, rev: 0.2 });
            if (k > 0.45) Sound.hit("glass", { intensity: k * 0.5, x: e.x, y: e.y, z: e.z });
        });
        // the clunk of the gearbox, under the engine
        player.on("gear", () => Sound.hit("impact", { intensity: 0.22, material: "metal", size: 0.25, gain: 0.5 }));
    }

    Neon.onAudioFrame = function(a) {
        const P = a.player, L = a.listener, env = a.env;
        if (!hooked && Neon.player) hook(Neon.player);
        clock++;

        Sound.listener({ x: L.x, y: L.y, z: L.z, fx: L.fx, fy: L.fy, fz: L.fz });

        // the engine follows the car, so it moves in the image when the camera turns around it
        engine.set({ rpm: P.rpm, load: P.throttle, x: P.x, y: P.y + 0.5, z: P.z });

        // the simulation gives slip from 0 (grip) to about 1 (sliding): nothing is heard under 0.15
        const slip = P.onGround ? Math.max(0, Math.min(1, (P.slip - 0.15) * 1.7)) : 0;
        tires.set({ speed: P.onGround ? P.speed : 0, slip: P.handbrake ? Math.max(slip, Math.min(1, P.speed / 25)) : slip });
        wind.set({ speed: Math.min(1, P.speed / 60) * 0.9 + 0.08 * (env.wind || 0) });

        // back on its wheels: a thud, by how long it fell
        if (!P.onGround) fall += 1;
        else if (!wasOnGround && fall > 6) Sound.hit("impact", { intensity: Math.min(1, fall / 40), material: "rubber", size: 1 });
        if (P.onGround) fall = 0;
        wasOnGround = P.onGround;
        if (P.handbrake && !wasHandbrake) Sound.hit("tick", { note: 70, intensity: 0.6, bus: "sfx" });
        wasHandbrake = P.handbrake;

        // the rain: on the road, and on the roof
        if (env.rain > 0.02 && !rain) rain = Sound.loop("rain", { level: env.rain, gain: 0.7, bus: "amb" });
        else if (rain && env.rain <= 0.02) { rain.stop(2); rain = null; }
        if (rain) rain.set({ level: env.rain });

        // the city: not the same by day and by night
        const want = env.night > 0.5 ? "city-night" : "city-day";
        if (want !== ambience) { ambience = want; Sound.ambience(want, { fade: 4 }); }

        // under a roof everything rings longer
        if (!!env.tunnel !== tunnel) {
            tunnel = !!env.tunnel;
            Sound.fx("reverb", { time: tunnel ? 3.6 : 2.2, mix: tunnel ? 1.3 : 0.9 });
            engine.set({ rev: tunnel ? 0.5 : 0.08 });
        }

        // the music follows the speed, slowly: twice per second is enough
        if (clock % 30 === 1) {
            const l = music ? Math.round((0.25 + 0.7 * Math.min(1, P.speed / 45)) * 20) / 20 : -1;
            if (l !== level) {
                level = l;
                Sound.score(l < 0 ? null : "drive", l);
            }
        }

        // the other cars: the five nearest have an engine, heard with the Doppler effect when they pass
        const near = [];
        for (const c of a.traffic) {
            const d = Math.hypot(c.x - L.x, c.y - L.y, c.z - L.z);
            if (d < 110) near.push([d, c]);
        }
        near.sort((p, q) => p[0] - q[0]);
        for (let i = 0; i < near.length && i < 5; i++) {
            const c = near[i][1], v = Math.hypot(c.vx || 0, c.vz || 0);
            let t = traffic.get(c.id);
            if (!t) {
                t = { loop: Sound.loop("engine", { type: ((typeof c.id === "number" ? c.id : i) & 1) ? "i4" : "v6", gain: 0.45, maxDistance: 120, fade: 0.4, x: c.x, y: c.y, z: c.z }) };
                traffic.set(c.id, t);
            }
            t.seen = clock;
            t.loop.set({ rpm: 1100 + v * 110, load: 0.35 + Math.min(0.5, v / 60), x: c.x, y: c.y + 0.5, z: c.z });
        }
        for (const [id, t] of traffic) {
            if (t.seen !== clock) { t.loop.stop(0.4); traffic.delete(id); }
        }

        // the horns and the sirens follow their car (the one of the player has the id -1)
        if (horns.size || sirens.size) {
            const now = Date.now();
            for (const c of a.traffic) {
                const h = horns.get(c.id), s = sirens.get(c.id);
                if (h) h.loop.set({ x: c.x, y: c.y, z: c.z });
                if (s) s.loop.set({ x: c.x, y: c.y + 0.6, z: c.z });
            }
            const mine = horns.get(-1);
            if (mine) mine.loop.set({ x: P.x, y: P.y + 0.6, z: P.z });
            // an "off" that never came (the car left the city)
            for (const [id, h] of horns) if (now > h.until) { h.loop.stop(0.08); horns.delete(id); }
            for (const [id, s] of sirens) if (now > s.until) { s.loop.stop(1); sirens.delete(id); }
        }
    };

    /* The events of the city (Neon.on, main.js) */
    const horns = new Map(), sirens = new Map();        // id -> { loop, until }
    if (Neon.on) {
        // each car has its horn: lower for the big ones, always the same for a car
        Neon.on("horn", (e) => {
            const id = e.id === undefined ? -1 : e.id, old = horns.get(id);
            if (old) { old.loop.stop(0.06); horns.delete(id); }
            if (!e.on) return;
            const mine = e.source == "player";
            horns.set(id, {
                loop: Sound.loop("horn", { pitch: mine || typeof id !== "number" ? 1 : 0.8 + ((id * 7) % 10) * 0.045, level: 0.7, gain: mine ? 0.5 : 0.6, fade: 0.02,
                    doppler: !mine, maxDistance: 200, rev: 0.25, x: e.x, y: e.y, z: e.z }),
                until: Date.now() + (e.duration > 0 ? e.duration * 1000 + 300 : 8000)
            });
        });
        Neon.on("siren", (e) => {
            const old = sirens.get(e.id);
            if (old) { old.loop.stop(1.5); sirens.delete(e.id); }
            if (!e.on) return;
            sirens.set(e.id, {
                loop: Sound.loop("siren", { mode: 0, level: 0.7, gain: 0.55, fade: 0.6, maxDistance: 260, rev: 0.35, x: e.x, y: e.y, z: e.z }),
                until: Date.now() + 60000
            });
        });
        // the other car of a crash: its bodywork, a moment after the one of the player (the "collision" above)
        Neon.on("crash", (e) => {
            if (!e.traffic) return;
            const k = Math.min(1, (e.intensity || 0) * 1.2 + 0.1), at = { x: e.x, y: e.y, z: e.z };
            setTimeout(() => Sound.hit("impact", Object.assign({ intensity: k * 0.8, material: "plastic", size: 0.7, rev: 0.2 }, at)), 50);
            if (k > 0.6) setTimeout(() => Sound.hit("glass", Object.assign({ intensity: k * 0.4 }, at)), 140);
        });
        // the rain comes with a thunder far away
        let raining = false;
        Neon.on("rain", (e) => {
            const on = e.target > 0.5;
            if (on && !raining) Sound.hit("thunder", { intensity: 0.5, pan: -0.4, rev: 0.8, gain: 0.7 });
            raining = on;
        });
    }

    window.on("keydown", (e) => {
        if (e.keyCode == 78) { music = !music; clock = 0; }         // N
    });
})();
