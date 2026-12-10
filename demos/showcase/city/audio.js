/*
 * Neon Bay: the sound. Nothing is recorded: the engine, the tires, the wind, the rain, the city and the music are
 * computed by the procedural engine of nidium (require("Sound")) from what the simulation says at each frame
 * (Neon.audio, filled by main.js) and from the events of the car (collision, gear).
 *
 * Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute. Key: M (music on and off).
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start()) return;         // false: a build without audio, or no device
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
    };

    window.on("keydown", (e) => {
        if (e.keyCode == 77) { music = !music; clock = 0; }
    });
})();
