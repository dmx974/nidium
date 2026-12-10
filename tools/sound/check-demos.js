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
        start: (o) => { if (o && o.muteKey) S.muteKey(o.muteKey); return true; }, muted: false,
        muteKey(k) { if (k !== "M") bad(label + ": mute key " + k); S.muteKeys = (S.muteKeys || 0) + 1; },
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
        // a score: each command of the list is checked as a call would be
        timeline(list) {
            for (const q of list) {
                const c = q.c || {}, what = "cue at " + q.t;
                if (!Number.isFinite(q.t) || q.t < 0) bad(label + ": time of a cue: " + q.t);
                if (/null|NaN/.test(JSON.stringify(c))) bad(label + ": " + what + ": " + JSON.stringify(c));
                mix(c.p, what);
                if (c.op == "note" && !patches.has(c.patch)) bad(label + ": patch " + c.patch + " in " + what);
                else if (c.op == "hit" && !names.hits.includes(c.name)) bad(label + ": hit " + c.name + " in " + what);
                else if (c.op == "loop" && !names.loops.includes(c.name)) bad(label + ": loop " + c.name + " in " + what);
                else if (c.op == "amb" && c.name && !names.ambiences.includes(c.name)) bad(label + ": ambience " + c.name + " in " + what);
                else if (!["note", "hit", "loop", "set", "stop", "amb", "score", "duck", "fx", "bus"].includes(c.op)) bad(label + ": op " + c.op + " in " + what);
            }
            S.cues = list.length;
            send({ op: "cues", list });
        },
        sync(t, playing) { send({ op: "sync", t, playing: playing !== false }); },
        cue: {
            hit: (t, name, p) => ({ t, c: { op: "hit", name, p: p || {} } }),
            note: (t, patch, note, p) => ({ t, c: { op: "note", patch, note, vel: p && p.vel, dur: p && p.dur, ov: p && p.ov, p: p || { bus: "music" } } })
        }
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
    if (peak > 0.4457) bad(label + ": peak " + peak);      // -7 dBFS: the limiter, then the level of the master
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
    if (S.muteKeys !== 1 && !/extrude|launcher/.test(label)) bad(label + ": " + (S.muteKeys || 0) + " mute keys");
    console.log(label.padEnd(26) + " peak " + peak.toFixed(3) + "  commands " + JSON.stringify(S.count));
}

/* city */
{
    const handlers = {};
    const city = {};
    const Neon = { player: { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); } }, on: (n, fn) => { (city[n] = city[n] || []).push(fn); } };
    const emit = (n, d) => { if (!city[n]) bad("city: nobody listens to " + n); for (const fn of city[n] || []) fn(d); };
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
            if (f == 350) for (const fn of T.keys) fn({ keyCode: 78 });
            // the events of the city: with their data, then with none
            if (f == 160) { emit("horn", { on: true, source: "player", id: -1, x: P.x, y: 0.6, z: P.z, duration: 0 }); emit("horn", { on: true, source: "traffic", id: 3, x: 4, y: 0.6, z: P.z - 20, duration: 1.1 }); emit("siren", { on: true, id: 2, kind: "police", x: -4, y: 1.2, z: P.z - 40 }); }
            if (f == 200) { emit("horn", { on: false, source: "player", id: -1, x: P.x, y: 0.6, z: P.z, duration: 0 }); emit("horn", { on: false, source: "traffic", id: 3, x: 4, y: 0.6, z: 0, duration: 0 }); emit("horn", { on: true, source: "traffic", id: "bus", x: 300, y: 0.6, z: 0, duration: 0.45 }); }
            if (f == 210) { emit("crash", { intensity: 0.9, x: 2, y: 0.5, z: P.z, traffic: true, id: 3 }); emit("crash", { intensity: 0.3, x: 2, y: 0.5, z: P.z, traffic: false, id: -1 }); emit("rain", { intensity: 0, target: 1 }); emit("rain", { intensity: 0.5, target: 1 }); }
            if (f == 215) T.tick(1);
            if (f == 400) { emit("siren", { on: false, id: 2, kind: "police", x: 0, y: 1.2, z: 0 }); emit("rain", { intensity: 0.5, target: 0 }); for (const n of ["horn", "siren", "crash", "rain"]) emit(n, {}); emit("horn", { on: false }); emit("siren", { on: false }); }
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
        ["level", { level: 4, rate: 9 }], ["level", { level: 1, rate: 2 }], ["breach", { host: "db-1" }], ["infect", { host: "db-2" }], ["isolate", { host: "db-2" }], ["recover", { host: "db-2" }]]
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
    "PHOTOREAL // Showroom": [["product", { name: "car" }], ["variant", { name: "red" }], ["variant", { name: "blue" }], ["environment", { name: "studio" }], ["turntable", { speed: 0.3 }], ["turntable", { speed: 0 }]],
    "Extrude": [["logo", { name: "BOLT", meshes: 1 }], ["material", { name: "GOLD" }], ["logo", { name: "WORD", meshes: 40 }], ["logo", { name: "ROCKET" }], ["material", { name: "OBSIDIAN" }], ["material", {}], ["logo", {}], ["environment", { name: "studio" }]]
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
/* Helios Command and Meridian Exchange : the same script on the same bus */
const HELIOS = {
    "helios": [["boot", {}], ["station:depart", { from: "earth", to: "terrain", duration: 2.6 }], ["station:arrive", { id: "terrain" }], ["click", { x: 300, y: 200, target: "station", name: "graph" }],
        ["click", { x: 900, y: 500, target: "object", name: "SAT-12" }], ["click", { x: 1500, y: 80, target: "void" }], ["select", { station: "earth", kind: "satellite", name: "SAT-12", user: true }],
        ["select", { station: "graph", kind: "cluster", name: "ORION" }], ["hover", { station: "earth", kind: "satellite", name: "SAT-3" }], ["alert", { level: "info", station: "earth", text: "x" }],
        ["alert", { level: "warn", station: "terrain", text: "y" }], ["alert", { level: "critical", station: "graph", text: "z" }], ["link:open", { from: "PARIS", to: "TOKYO", color: 0 }],
        ["link:open", { from: "PARIS", to: "LIMA", color: 2 }], ["contact", { name: "H-3", hostile: true, by: "A-1" }], ["contact", { name: "N-1", hostile: false, by: "A-2" }],
        ["cascade", { cluster: "ORION", size: 40 }], ["cascade", { cluster: "VEGA", size: 12, user: true }], ["zoom", { station: "earth", distance: 30 }], ["zoom", { station: "bridge", distance: 200 }],
        ["station:depart", { from: "terrain", to: "bridge", duration: 2.6 }], ["station:arrive", { id: "bridge" }], ["panel:open", { id: "p" }]],
    "meridian": [["boot", {}], ["news", { sym: "ACME", sector: "TECH", wide: false, impact: 0.05, text: "x" }], ["news", { sym: "ENERGY", sector: "ENERGY", wide: true, impact: -0.07, text: "y" }],
        ["trade", { side: "buy", size: 8, price: 101.2 }], ["trade", { side: "sell", size: 30, price: 101.1 }], ["wall", { side: "bid", price: 100, size: 14 }], ["wall", { side: "ask", price: 103, size: 7 }],
        ["wall:break", { side: "bid", price: 100, size: 14 }], ["candle", { up: true, open: 100, close: 101, volume: 12 }], ["candle", { up: false, open: 101, close: 100, volume: 0.3 }],
        ["focus", { sym: "ACME", sector: "TECH", price: 101 }], ["station:depart", { from: "book", to: "globe", duration: 2.6 }], ["station:arrive", { id: "globe" }],
        ["select", { station: "globe", kind: "ticker", name: "ACME", user: true }], ["hover", { station: "globe", kind: "ticker", name: "ZED" }], ["click", { x: 10, y: 10, target: "void" }], ["zoom", { station: "globe", distance: 40 }]]
};
for (const room in HELIOS) {
    const handlers = {};
    const Helios = { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); return fn; } };
    if (room == "meridian") Helios.market = {};
    run(room, "demos/showcase/command-3d/audio.js", { Helios }, (g, T) => {
        g.window.innerWidth = 1600;
        const real = Date.now; let now = real();
        g.Date.now = () => now;
        // every event with its data, then with none
        for (let pass = 0; pass < 2; pass++) {
            for (const [name, data] of HELIOS[room]) {
                now += 400;
                if (!handlers[name] && name != "panel:open") bad(room + ": nobody listens to " + name);
                for (const fn of handlers[name] || []) fn(pass ? {} : Object.assign({}, data));
                T.tick(1); T.play(0.15);
            }
        }
        // a busy second: the bus says many things at once
        for (let i = 0; i < 60; i++) { now += 16; for (const name of room == "meridian" ? ["trade", "candle", "wall", "wall:break", "news"] : ["link:open", "hover", "alert", "cascade", "contact"]) for (const fn of handlers[name]) fn(Object.assign({}, (HELIOS[room].find((e) => e[0] == name) || [0, {}])[1])); T.tick(1); T.play(0.016); }
        g.Date.now = real;
    });
}
/* The intro of the launcher : the pieces of the mark, then six letters; then one that is skipped, and one with nothing */
{
    const LauncherIntro = { active: false };
    run("launcher", "demos/launcher/audio.js", { LauncherIntro, performance }, (g, T) => {
        if (typeof LauncherIntro.onplay !== "function" || typeof LauncherIntro.onskip !== "function") { bad("launcher: no onplay or onskip"); return; }
        const pieces = [];
        for (let i = 0; i < 9; i++) pieces.push({ land: [0, 0.12, 0.28, 0.55, 0.72][i % 5] + (i % 7) * 0.025 + (i % 5 >= 3 ? 0.5 : 0.8), layer: i % 5, x: -120 + i * 30 });
        for (let i = 0; i < 6; i++) pieces.push({ land: 0.75 + i * 0.08 + 0.6, letter: i, layer: 0, x: -150 + i * 60 });
        LauncherIntro.onplay({ pieces, assemble: 2, hold: 0.3, fade: 0.4 });
        if (T.S.cues !== 9 * 2 + 6 + 2) bad("launcher: " + T.S.cues + " cues");
        T.play(8);
        if (T.S.E.meter().voices) bad("launcher: something still plays 6 s after the intro");
        LauncherIntro.onplay({ pieces, assemble: 2 }); T.play(0.9); LauncherIntro.onskip(); T.play(1);
        if (T.S.E.meter().voices) bad("launcher: something still plays 1 s after a skip");
        LauncherIntro.onplay({}); LauncherIntro.onplay({ pieces: [{ land: NaN }, { land: 0.5 }, { land: 0.6, letter: 0, x: NaN }] }); T.play(1);
    });
}

/* Paper City : a score written from the cues of the piece, which core.js and film.js declare */
{
    const g = { Math, console, Float32Array, Map, process: { argv: [] }, window: { addEventListener() {}, on() {} }, document: {} };
    vm.createContext(g);
    const dir = ROOT + "demos/showcase/paper-city/";
    vm.runInContext(["core.js", "film.js"].map((f) => fs.readFileSync(dir + f, "utf8").replace('"use strict";', "")).join("\n;") + "\n; this.__P = Paper;", g, { filename: "paper-city" });
    const Paper = g.__P;
    run("paper-city", "demos/showcase/paper-city/score.js", { Paper, Float32Array }, (g2, T) => {
        const frame = (t, playing) => { for (const fn of Paper.listeners.frame || []) fn(t, 512 / 44100, playing); };
        frame(0, true);
        if (!(T.S.cues > 300)) bad("paper-city: " + T.S.cues + " cues in the score");
        // the whole piece, a frame per audio block, then a jump back into the night and a pause
        for (let t = 0; t < Paper.duration + 1.5; t += 512 / 44100) { frame(Math.min(t, Paper.duration), t < Paper.duration); T.play(512 / 44100); }
        if (T.S.E.meter().loops || T.S.E.meter().voices > 4) bad("paper-city: " + T.S.E.meter().loops + " loops and " + T.S.E.meter().voices + " voices left at the end");
        for (let t = 30; t < 33; t += 512 / 44100) { frame(t, true); T.play(512 / 44100); }
        if (!T.S.E.meter().voices) bad("paper-city: nothing plays after a seek");
        frame(33, false); T.play(1.5);
        if (T.S.E.meter().voices) bad("paper-city: " + T.S.E.meter().voices + " voices left after a pause");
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
