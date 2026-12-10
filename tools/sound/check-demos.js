/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Checks the sound scripts of the demos without running the demos (node only) :

        node tools/sound/check-demos.js

    Each script (demos/showcase/<demo>/audio.js) is loaded with stubs of what its demo gives it, every event it
    listens to is fired with plausible and with missing data, and what it asks goes to a real engine
    (SoundCore.js) through a Sound that checks it : names of hits, loops, ambiences, scores, patches, materials,
    buses and effects that exist, numbers that are finite. Fails on an exception, on such a mistake, on an
    invalid sample, a peak over the ceiling of the limiter or a reset of the engine. The last line checks that
    the engine ignores the NaN an application could give it.

    The score of the reel is not here : it needs the cues of the piece (demos/showcase/reel).
*/
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "../..").replace(/\\/g, "/") + "/";
const SoundCore = require(ROOT + "src/Embed/lib/SoundCore.js");
let problems = 0;
const bad = (m) => { problems++; console.log("  PROBLEM: " + m); };

function makeSound(label) {
    const E = SoundCore(44100, { seed: 5 }), names = E.names(), count = {};
    const BUS = { sfx: 1, ui: 1, music: 1, amb: 1 }, MAT = new Set(names.materials);
    const patches = new Set(names.patches);
    const mix = (p, what) => {
        if (!p) return;
        if (p.bus !== undefined && !BUS[p.bus]) bad(label + ": bus " + p.bus + " in " + what);
        for (const k of ["gain", "pan", "rev", "x", "y", "z", "intensity", "rpm", "load", "speed", "level", "note", "dur", "freq"]) if (p[k] !== undefined && !Number.isFinite(p[k])) bad(label + ": " + k + " = " + p[k] + " in " + what);
        if (p.material !== undefined && !MAT.has(p.material)) bad(label + ": material " + p.material + " in " + what);
    };
    const send = (c) => { count[c.op] = (count[c.op] || 0) + 1; E.cmd(JSON.parse(JSON.stringify(c))); };
    let seq = 1;
    const S = {
        E, count, available: true, ready: true, names, meter: null, error: null, latency: 0.05,
        start: () => true,
        hit(name, p) { if (!names.hits.includes(name)) bad(label + ": hit " + name); mix(p, "hit " + name); if (name == "note" && !patches.has(p.patch)) bad(label + ": patch " + p.patch); send({ op: "hit", name, p: p || {} }); },
        ui(name, p) { p = p || {}; p.bus = "ui"; S.hit(name, p); },
        loop(name, p) {
            if (!names.loops.includes(name)) bad(label + ": loop " + name);
            mix(p, "loop " + name);
            const id = "l" + seq++; let alive = true;
            send({ op: "loop", id, name, p: p || {} });
            return { id, name, set(q) { mix(q, "set " + name); if (alive) send({ op: "set", id, p: q }); return this; }, stop(fade) { if (alive) { alive = false; send({ op: "stop", id, fade }); } }, get playing() { return alive; } };
        },
        note(patch, note, p) { if (!patches.has(patch)) bad(label + ": patch " + patch); p = p || {}; mix(p, "note " + patch); send({ op: "note", patch, note, vel: p.vel, dur: p.dur, ov: p.ov, p }); },
        ambience(name, p) { if (name && !names.ambiences.includes(name)) bad(label + ": ambience " + name); send({ op: "amb", name: name || null, p: p || {} }); },
        score(name, level, p) { if (name && !names.scores.includes(name)) bad(label + ": score " + name); if (name && !Number.isFinite(level)) bad(label + ": score level " + level); send({ op: "score", name: name || null, level, p }); },
        listener(p) { mix(p, "listener"); send({ op: "listener", p }); },
        patch(name, def) { patches.add(name); send({ op: "patch", name, def }); },
        volume() {}, mute() {}, seed() {}, onmeter() { return () => {}; },
        bus(name, gain) { if (!BUS[name]) bad(label + ": bus " + name); send({ op: "bus", name, gain }); },
        fx(name, p) { if (!E.fx[name]) bad(label + ": fx " + name); for (const k in p) if (typeof E.fx[name][k] !== "number") bad(label + ": fx " + name + "." + k); send({ op: "fx", name, p }); },
        stopAll(fade) { send({ op: "stopAll", fade }); },
        timeline(list) { send({ op: "cues", list }); }, sync(t, playing) { send({ op: "sync", t, playing: playing !== false }); }
    };
    return S;
}

function render(S, seconds, label) {
    const l = new Float32Array(512), r = new Float32Array(512);
    let peak = 0, invalid = 0;
    for (let b = 0; b < seconds * 44100 / 512; b++) {
        S.E.process(l, r, 512, 0);
        for (let i = 0; i < 512; i++) { if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) invalid++; peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i])); }
    }
    if (invalid) bad(label + ": " + invalid + " invalid samples");
    if (peak > 0.8913) bad(label + ": peak " + peak);
    if (S.E.meter().panics) bad(label + ": panics");
    return peak;
}

function run(label, file, globals, drive) {
    const S = makeSound(label), keys = [];
    const timers = new Map(); let timerId = 1;
    const g = Object.assign({
        require: (n) => { if (n != "Sound") throw new Error("require " + n); return S; },
        process: { argv: [] }, console, Math, Date, JSON, Object, Array, String, Number, Map, Set, isNaN,
        setInterval: (fn) => { timers.set(timerId, [fn, false]); return timerId++; }, clearInterval: (id) => timers.delete(id),
        setTimeout: (fn) => { timers.set(timerId, [fn, true]); return timerId++; }, clearTimeout: (id) => timers.delete(id),
        window: { on: (n, fn) => { if (n == "keydown") keys.push(fn); }, addEventListener() {}, title: "" }
    }, globals);
    g.globalThis = g;
    vm.createContext(g);
    let peak = 0;
    try {
        vm.runInContext(fs.readFileSync(ROOT + file, "utf8"), g, { filename: file });
        const tick = (n) => { for (let i = 0; i < (n || 1); i++) for (const [id, [fn, once]] of Array.from(timers)) { if (!timers.has(id)) continue; if (once) timers.delete(id); fn(); } };
        drive(g, { S, tick, keys, play: (s) => { peak = Math.max(peak, render(S, s, label)); } });
        peak = Math.max(peak, render(S, 2, label));
    } catch (e) { bad(label + ": " + e.stack.split("\n").slice(0, 3).join(" | ")); }
    console.log(label.padEnd(26) + " peak " + peak.toFixed(3) + "  commands " + JSON.stringify(S.count));
}

/* city */
{
    const handlers = {};
    const Neon = { player: { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); } } };
    run("city", "demos/showcase/city/audio.js", { Neon, flag: () => false, arg: (n, d) => d }, (g, T) => {
        const a = { player: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, rpm: 900, gear: 1, throttle: 0, slip: 0, brake: 0, handbrake: false, onGround: true },
            listener: { x: 0, y: 3, z: 8, vx: 0, vy: 0, vz: 0, fx: 0, fy: -0.2, fz: -1 }, traffic: [], env: { hour: 12, night: 0, rain: 0, wind: 0.3, tunnel: false } };
        for (let f = 0; f < 600; f++) {
            const P = a.player;
            P.speed = Math.min(50, f * 0.15); P.rpm = 900 + (f * 37) % 6000; P.throttle = (f % 100) / 100; P.z = -f * 0.5; a.listener.z = P.z + 8;
            P.slip = f > 200 && f < 260 ? 0.9 : 0.05; P.handbrake = f > 220 && f < 250; P.onGround = !(f > 300 && f < 330);
            a.env.rain = f > 100 && f < 400 ? 0.8 : 0; a.env.night = f > 300 ? 1 : 0; a.env.tunnel = f > 450 && f < 500;
            a.traffic = f > 150 ? [0, 1, 2, 3, 4, 5, 6].map((i) => ({ id: i, x: 4 * (i % 2 ? 1 : -1), y: 0, z: P.z - 60 + i * 20 + (f - 150) * 0.8, vx: 0, vz: 20 })).concat([{ id: "bus", x: 300, y: 0, z: 0, vx: 0, vz: 0 }]) : [];
            g.Neon.onAudioFrame(a);
            if (f == 120) for (const fn of handlers.collision) fn({ impulse: 20000, speed: 15, intensity: 0.8, x: 2, y: 0.5, z: P.z });
            if (f == 130) for (const fn of handlers.collision) fn({ impulse: 2000, speed: 1, intensity: 0.08, x: 2, y: 0.5, z: P.z });
            if (f % 90 == 0) for (const fn of handlers.gear) fn({ gear: 2 });
            if (f == 350) for (const fn of T.keys) fn({ keyCode: 77 });
            if (f % 6 == 0) T.play(0.1);
        }
    });
}

/* physics lab */
{
    const handlers = {};
    const Lab = { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); }, audioState: { scene: "cloth", motion: 0.5 } };
    const emit = (type, d) => { d.type = type; d.pan = d.pan === undefined ? 0.2 : d.pan; if (d.speed !== undefined && d.intensity === undefined) d.intensity = Math.min(1, d.speed / 1500); for (const fn of handlers[type] || []) fn(d); };
    run("physics-lab", "demos/showcase/physics-lab/audio.js", { Lab }, (g, T) => {
        for (const scene of ["cloth", "soft", "fluid", "destroy", "tower"]) {
            Lab.audioState = { scene, motion: 0.6, flow: 0.7, x: 100, torn: 2, awake: 3, rolling: 0 };
            emit("scene", { x: 0, y: 0, id: scene });
            T.tick(2);
            for (const kind of ["floor", "wall", "peg", "blob", "brick", "ball", "ground", "unknown"]) for (const material of ["rubber", "glass", "metal", "stone", "wood", "cloth", "water", undefined]) emit("impact", { x: 10, y: 10, speed: 200 + 1400 * Math.random(), kind, material });
            emit("impact", { x: 0, y: 0, speed: 1500, kind: "ball", material: "metal" });
            emit("break", { x: 5, y: 5, speed: 900 }); emit("tear", { x: 5, y: 5, count: 4 }); emit("splash", { x: 5, y: 5, speed: 2000, amount: 0.7 }); emit("spawn", { x: 1, y: 1, kind: "blob" }); emit("spawn", { x: 1, y: 1, kind: "ball" });
            T.tick(3); T.play(0.6);
        }
    });
}

/* control rooms */
const ROOMS = {
    "mission-control": [["ui", { name: "grab" }], ["ui", { name: "click" }], ["tick", { t: -9 }], ["tick", { t: -2 }], ["thrust", { level: 0, t: -20, speed: 1, q: 0 }], ["thrust", { level: 0.5, t: -5, speed: 1, q: 0 }],
        ["poll", { console: "FLIGHT" }], ["go", { console: "FLIGHT" }], ["nogo", { console: "WEATHER" }], ["alarm", { severity: 0, name: "A" }], ["alarm", { severity: 1, name: "B" }], ["alarm", { severity: 2, name: "C" }],
        ["liftoff", { name: "LIFTOFF", t: 0 }], ["thrust", { level: 1, t: 30, speed: 4, q: 20 }], ["alarm-clear", { severity: 2, name: "C" }], ["alarm-clear", { severity: 1, name: "B" }],
        ...["IGNITION SEQUENCE START", "MAX Q", "MAIN ENGINE CUTOFF", "STAGE SEPARATION", "SECOND ENGINE START", "FAIRING SEPARATION", "SECOND ENGINE CUTOFF", "PAYLOAD DEPLOY", "SOMETHING NEW"].map((n) => ["event", { name: n, t: 100 }]),
        ["thrust", { level: 0.55, t: 300, speed: 8, q: 1 }], ["alarm", { severity: 2, name: "D" }], ["scrub", { t: 40 }], ["thrust", { level: 0, t: 499, speed: 8, q: 0 }], ["unknown-event", {}]],
    "air-traffic": [["ui", { name: "grab" }], ["ui", { name: "drop" }], ["ui", { name: "select" }], ["ui", { name: "other" }], ["sweep", { period: 4.2 }], ["blip", { bearing: 1.2, range: 0.4, kind: "jet", id: 3 }], ["blip", { bearing: -2.5, range: 1.4, kind: "prop", id: 4 }],
        ["conflict", { a: "AF12", b: "BA7", tc: 40 }], ["conflict", { a: "X", b: "Y", tc: 10 }], ["clear", { call: "AF12" }], ["clear", { call: "X" }], ["clear", { call: "Z" }]],
    "grid-ops": [["ui", { name: "click" }], ["log", { severity: 0, text: "x" }], ["alarm", { severity: 2, text: "y" }], ["breaker", { closed: true }], ["breaker", { closed: false }], ["close", { line: "A-B" }], ["trip", { line: "A-B", mw: 900 }], ["trip", { line: "C-D" }],
        ["blackout", { city: "X" }], ["restored", { city: "X" }], ["grid", { freq: 50, gen: 1000, demand: 1000, shed: 0, hour: 3 }], ["grid", { freq: 49.6, gen: 800, demand: 1000, shed: 200, hour: 3 }], ["grid", { freq: 50.1, gen: 0, demand: 0, shed: 0, hour: 4 }]],
    "cyber-ops": [["attack", { type: "DDoS", severity: 0 }], ["attack-high", { type: "RCE", severity: 2 }], ["stage", { index: 1, name: "RECON" }], ["timeline", { name: "x" }], ["level", { level: 0, rate: 1 }], ["level", { level: 2, rate: 5 }], ["level", { level: 4, rate: 9 }],
        ["level", { level: 4, rate: 9 }], ["level", { level: 1, rate: 2 }], ["breach", { host: "db-1" }], ["infect", { host: "db-2" }], ["isolate", { host: "db-2" }]]
};
for (const room in ROOMS) {
    run(room, "demos/showcase/" + room + "/audio.js", {}, (g, T) => {
        if (typeof g.window.sfx !== "function") { bad(room + ": no window.sfx"); return; }
        const real = Date.now; let now = real();
        g.Date.now = () => now;
        for (let pass = 0; pass < 2; pass++) for (const [name, data] of ROOMS[room]) { now += 450; g.window.sfx(name, data); T.play(0.12); }
        g.window.sfx("thrust");         // no data at all
        g.Date.now = real;
    });
}

/* photoreal */
const PHOTO = {
    "PHOTOREAL // Atelier": [["lamps", { on: true }], ["lamps", { on: false }], ["timelapse", { on: true }], ["timelapse", { on: false }], ["time", { angle: 0.3 }]],
    "PHOTOREAL // Forest": [["gust", { strength: 1 }], ["gust", {}], ["time", { hour: 7 }]],
    "PHOTOREAL // Night City": [["rain", { on: false }], ["rain", { on: true }], ["lightning", { strength: 1 }], ["flicker", { sign: "BAR", on: true }], ["flicker", { sign: "BAR", on: false }]],
    "PHOTOREAL // Scan": [["specimen", { name: "bust", triangles: 5 }], ["scanner", { on: true }], ["scan", { pass: 1 }], ["scan", { pass: 6 }], ["scanner", { on: false }], ["light", { yaw: 1, pitch: 0.5 }]],
    "PHOTOREAL // Showroom": [["product", { name: "car" }], ["variant", { name: "red" }], ["variant", { name: "blue" }], ["environment", { name: "studio" }], ["turntable", { speed: 0.3 }], ["turntable", { speed: 0 }]]
};
for (const title in PHOTO) {
    const handlers = {};
    const Photoreal = { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); } };
    run(title.toLowerCase(), "demos/showcase/photoreal/audio.js", { Photoreal }, (g, T) => {
        g.window.title = title;
        T.tick(1);
        const before = Object.keys(handlers).length;
        if (before < 5) bad(title + ": only " + before + " events listened to: " + Object.keys(handlers));
        const real = Date.now; let now = real();
        g.Date.now = () => now;
        const all = PHOTO[title].concat([["cut", { name: "wide", time: 3 }], ["control", { panel: "p", label: "SUN", value: 1 }], ["control", { label: "x" }], ["hud", { visible: false }], ["mode", { cinematic: true }]]);
        for (const [name, data] of all) { now += 300; if (!handlers[name] && name != "time" && name != "light") bad(title + ": nobody listens to " + name); for (const fn of handlers[name] || []) fn(data); T.tick(1); T.play(0.15); }
        g.Date.now = real;
    });
}
{
    // straight to the engine : the Sound of this file would complain
    const S = makeSound("nan");
    S.E.cmd({ op: "loop", id: "e", name: "engine", p: { type: "v8", rpm: NaN, load: 0.5, gain: NaN, x: NaN } });
    S.E.cmd({ op: "set", id: "e", p: { rpm: Infinity, load: NaN, x: 1, y: NaN, z: -Infinity, pan: NaN } });
    S.E.cmd({ op: "loop", id: "w", name: "wind", p: { speed: NaN } });
    S.E.cmd({ op: "set", id: "w", p: { speed: NaN, gain: NaN, rev: NaN } });
    S.E.cmd({ op: "hit", name: "impact", p: { intensity: NaN, size: NaN, pan: NaN, material: "metal" } });
    S.E.cmd({ op: "hit", name: "riser", p: { dur: NaN, note: NaN } });
    S.E.cmd({ op: "note", patch: "bell", note: NaN });
    S.E.cmd({ op: "note", patch: "bell", note: 60, vel: NaN, dur: NaN, ov: { cut: NaN, d: NaN }, p: { pan: NaN } });
    S.E.cmd({ op: "listener", p: { x: NaN, fx: NaN, fy: NaN, fz: NaN } });
    S.E.cmd({ op: "score", name: "drive", level: NaN });
    S.E.cmd({ op: "amb", name: "city-night", p: { level: NaN, fade: NaN } });
    S.E.cmd({ op: "bus", name: "music", gain: NaN }); S.E.cmd({ op: "master", gain: NaN }); S.E.cmd({ op: "fx", name: "reverb", p: { time: NaN } });
    S.E.cmd({ op: "sync", t: NaN, playing: true }); S.E.cmd({ op: "duck", amount: NaN });
    S.E.cmd({ op: "master", gain: 1 });
    let invalid = 0, peak = 0; const a = new Float32Array(512), b = new Float32Array(512);
    for (let i = 0; i < 300; i++) { S.E.process(a, b, 512, 0); for (let k = 0; k < 512; k++) { if (!Number.isFinite(a[k])) invalid++; peak = Math.max(peak, Math.abs(a[k])); } }
    console.log("commands with NaN".padEnd(26) + " peak " + peak.toFixed(3) + "  invalid samples " + invalid + "  panics " + S.E.meter().panics);
    if (invalid || S.E.meter().panics || !(peak > 0.01)) problems += 100;
}
console.log(problems + " problem(s)");
process.exit(problems ? 1 : 0);
