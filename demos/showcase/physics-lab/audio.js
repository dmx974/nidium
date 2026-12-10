/*
 * Physics lab: the sound. Nothing is recorded: each impact is a struck object computed by the procedural engine of
 * nidium (require("Sound")), by its material, its size and the speed of the contact, where it happens in the view.
 * The cloth, the fluid and what rolls are loops that follow what the scenes say at each frame (Lab.audioState).
 *
 * Key: M mutes. Arguments: --volume=<0 to 1>, --mute (the ones of Sound).
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // a build without audio, or no device

    // cloth that tears: a noise chopped by a fast saw, which falls as the fibers give
    Sound.patch("rip", {
        level: 0, noise: 1, a: 0.002, d: 0.16, s: 0, ft: "bp", cut: 3200, res: 0.9, envAmt: -1.2, fd: 0.14, gain: 0.5, rev: 0.1,
        mod: [["lfo1", "amp", 0.85]], l1w: "saw", l1r: 130
    });

    // how big what is hit sounds, 0 (small, high) to 1 (big, low)
    const SIZE = { floor: 0.85, ground: 0.9, wall: 0.7, peg: 0.12, blob: 0.55, brick: 0.45, ball: 0.8, box: 0.5 };
    const KNOWN = { metal: 1, wood: 1, glass: 1, stone: 1, rubber: 1, plastic: 1, bell: 1 };

    /* The events of a frame wait here: the loudest ones play, so a wall that falls is 6 sounds, not 200 */
    let pending = [];
    const MAX_PER_TICK = 6;

    Lab.on("impact", (e) => {
        if (e.intensity > 0.015) pending.push(e);
    });
    Lab.on("break", (e) => {
        const k = Math.min(1, 0.25 + e.intensity);
        pending.push({ type: "break", intensity: k, pan: e.pan });
    });
    Lab.on("tear", (e) => {
        const k = Math.min(1, 0.35 + e.count * 0.08);
        Sound.note("rip", 60, { vel: k, pan: e.pan, ov: { d: 0.08 + 0.05 * Math.min(6, e.count), l1r: 90 + Math.random() * 90 } });
    });
    Lab.on("splash", (e) => {
        if (e.amount > 0.04) pending.push({ type: "splash", intensity: Math.min(1, e.amount * 1.2), pan: e.pan });
    });
    Lab.on("spawn", (e) => Sound.hit("pop", { pitch: e.kind == "blob" ? 520 : 780, intensity: 0.5, pan: e.pan }));

    function play(e) {
        if (e.type == "splash") Sound.hit("splash", { intensity: e.intensity, pan: e.pan });
        else if (e.type == "break") {
            // a brick leaves the wall: a crack, and the grit that follows
            Sound.hit("impact", { intensity: e.intensity, material: "stone", size: 0.3, pan: e.pan, rev: 0.25 });
            Sound.hit("impact", { intensity: e.intensity * 0.5, material: "stone", size: 0.75, pan: e.pan });
        } else {
            const k = Math.min(1, e.intensity * 1.15);
            const size = SIZE[e.kind] === undefined ? 0.5 : SIZE[e.kind];
            Sound.hit("impact", { intensity: k, material: KNOWN[e.material] ? e.material : "rubber", size: size, pan: e.pan, rev: 0.12 + 0.2 * k });
            // the wrecking ball: the ground answers
            if (e.kind == "ball" && k > 0.55) Sound.hit("boom", { intensity: (k - 0.4) * 0.7, pan: e.pan * 0.5 });
        }
    }

    /* The loops of the scenes: what they are made of is heard while it moves */
    let scene = "", loops = {};
    const stop = () => { for (const k in loops) loops[k].stop(0.4); loops = {}; };
    function enter(id) {
        stop();
        scene = id;
        if (id == "cloth") loops.cloth = Sound.loop("cloth", { motion: 0, gain: 0.8 });
        else if (id == "fluid") loops.fluid = Sound.loop("fluid", { flow: 0, splash: 0, gain: 0.9 });
        else if (id == "destroy") loops.air = Sound.loop("wind", { speed: 0, gain: 0.5 });
    }
    Lab.on("scene", (e) => {
        Sound.ui("select");
        pending = [];
    });

    let splash = 0;
    setInterval(() => {
        const a = Lab.audioState;
        if (a.scene != scene) enter(a.scene);
        if (loops.cloth) loops.cloth.set({ motion: a.motion });
        // the ball of the destruction scene cuts the air
        if (loops.air) loops.air.set({ speed: Math.min(0.8, a.motion * 0.9) });

        if (pending.length) {
            if (pending.length > MAX_PER_TICK) pending.sort((p, q) => q.intensity - p.intensity);
            const n = Math.min(MAX_PER_TICK, pending.length);
            for (let i = 0; i < n; i++) {
                if (pending[i].type == "splash") splash = Math.max(splash, pending[i].intensity);
                play(pending[i]);
            }
            pending = [];
        }
        if (loops.fluid) loops.fluid.set({ flow: a.flow || 0, splash: splash });
        splash *= 0.8;
    }, 33);

    Sound.ambience("lab", { level: 1 });
})();
