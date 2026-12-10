/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Renders the sounds of the engine (src/Embed/lib/SoundCore.js) to WAV files, without an audio device :

        bin/nidium-server tools/sound/render.js [--out dir] [--only hits,stress] [--rate 44100] [--block 1024]
        node tools/sound/render.js ...           (the same code, to iterate faster)

    The files are 32 bits float, so that a sample out of range or invalid is still there to be found by
    tools/sound/analyze.py. A scene is a list of commands with their time : the same list always gives the
    same file. It also prints the time taken per block, which has to stay far under the duration of a block.
*/

const isNode = typeof process !== "undefined" && process.versions && process.versions.node;
const SoundCore = require("../../src/Embed/lib/SoundCore.js");
const clock = () => performance.now();

const args = (typeof process !== "undefined" && process.argv) ? Array.from(process.argv) : [];
function arg(name, def) {
    const i = args.indexOf("--" + name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
}

const OUT = arg("out", "sound-out");
const RATE = parseInt(arg("rate", "44100"));
const BLOCK = parseInt(arg("block", "1024"));
const ONLY = arg("only", "") ? arg("only", "").split(",") : null;

function writeFile(path, buffer) {
    if (isNode) {
        require("fs").mkdirSync(require("path").dirname(path), { recursive: true });
        require("fs").writeFileSync(path, Buffer.from(buffer));
    } else {
        const f = new File(path, { encoding: null });
        f.openSync("w");
        f.writeSync(buffer);
        f.closeSync();
    }
}

function wav(left, right, rate) {
    const n = left.length, buf = new ArrayBuffer(44 + n * 8), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + n * 8, true); str(8, "WAVE"); str(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 2, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 8, true); v.setUint16(32, 8, true); v.setUint16(34, 32, true);
    str(36, "data"); v.setUint32(40, n * 8, true);
    const f = new Float32Array(buf, 44);
    for (let i = 0; i < n; i++) { f[i * 2] = left[i]; f[i * 2 + 1] = right[i]; }
    return buf;
}

/*
    Scenes : { dur, cues: [[time, command]...] }. The commands are the ones of engine.cmd().
*/
const scenes = {};
const probe = SoundCore(RATE);
const names = probe.names();

// every hit, one per second and a half, then the impacts by material and intensity
scenes.hits = (() => {
    const cues = [];
    let t = 0.1;
    for (const name of names.hits) { cues.push([t, { op: "hit", name: name, p: {} }]); t += 1.5; }
    for (const m of names.materials) {
        for (const k of [0.15, 0.5, 1]) { cues.push([t, { op: "hit", name: "impact", p: { material: m, intensity: k, size: 0.5 } }]); t += 0.8; }
    }
    for (const sz of [0, 0.5, 1]) { cues.push([t, { op: "hit", name: "impact", p: { material: "metal", intensity: 0.7, size: sz } }]); t += 1.5; }
    return { dur: t + 2, cues: cues, marks: cues.map((c) => [c[0], c[1].name + (c[1].p.material ? ":" + c[1].p.material + ":" + c[1].p.intensity : "")]) };
})();

// every loop, 4 seconds each, its parameters going from low to high
scenes.loops = (() => {
    const sweep = {
        wind: (x) => ({ speed: x }), tires: (x) => ({ speed: x * 50, slip: x > 0.6 ? (x - 0.6) * 2.5 : 0 }),
        rumble: (x) => ({ level: x }), rain: (x) => ({ level: x }), fire: (x) => ({ level: x }), ocean: (x) => ({ level: 0.3 + 0.7 * x }),
        hum: (x) => ({ freq: 49 + 2 * x, level: 0.6, buzz: x }), room: (x) => ({ level: x }), traffic: (x) => ({ level: x }),
        cloth: (x) => ({ motion: x }), fluid: (x) => ({ flow: x, splash: x > 0.7 ? 1 : 0 }),
        alarm: (x) => ({ kind: Math.floor(x * 3.99), level: 0.6 }), siren: (x) => ({ mode: Math.floor(x * 2.99), level: 0.6 }),
        emotor: (x) => ({ rpm: x * 12000, load: 0.3 + 0.7 * x }), radar: (x) => ({ period: 1, level: 0.8 }), static: (x) => ({ level: x }),
        engine: (x) => ({ rpm: 800 + 6000 * x, load: x < 0.8 ? 0.2 + x : 0 }),
        grains: (x) => ({ density: 5 + 60 * x, pitch: 0.5 + x, level: 0.5 })
    };
    const cues = [], marks = [];
    let t = 0.1;
    for (const name of names.loops) {
        const f = sweep[name] || ((x) => ({ level: x }));
        marks.push([t, name]);
        cues.push([t, { op: "loop", id: name, name: name, p: f(0) }]);
        for (let i = 1; i <= 40; i++) cues.push([t + i * 0.1, { op: "set", id: name, p: f(i / 40) }]);
        cues.push([t + 4.2, { op: "stop", id: name, fade: 0.3 }]);
        t += 5;
    }
    return { dur: t, cues: cues, marks: marks };
})();

for (const type of ["i4", "v8", "v6", "truck", "twin"]) {
    // an engine going through the gears, then the throttle is released
    const cues = [[0, { op: "loop", id: "e", name: "engine", p: { type: type, rpm: 800, load: 0.1 } }]];
    let rpm = 900, load = 0, t = 1;
    for (let gear = 0; gear < 4; gear++) {
        for (let i = 0; i < 25; i++) {
            rpm += (6500 - rpm) * (0.09 - gear * 0.012);
            cues.push([t, { op: "set", id: "e", p: { rpm: rpm, load: 0.9 } }]);
            t += 0.06;
        }
        cues.push([t, { op: "set", id: "e", p: { rpm: rpm * 0.62, load: 0.1 } }]);
        rpm *= 0.62;
        t += 0.12;
    }
    for (let i = 0; i < 40; i++) { rpm += (900 - rpm) * 0.08; cues.push([t, { op: "set", id: "e", p: { rpm: rpm, load: 0 } }]); t += 0.06; }
    scenes["engine-" + type] = { dur: t + 1, cues: cues };
}

for (const name of names.ambiences) {
    scenes["amb-" + name] = { dur: 24, cues: [[0, { op: "amb", name: name, p: { fade: 1 } }], [21, { op: "amb", name: null, p: { fade: 2 } }]] };
}

for (const name of names.scores) {
    // the level goes from 0 to 1 in 40 seconds
    const cues = [[0, { op: "score", name: name, level: 0 }]];
    for (let i = 1; i <= 20; i++) cues.push([i * 2, { op: "score", name: name, level: i / 20 }]);
    cues.push([46, { op: "score", name: null }]);
    scenes["score-" + name] = { dur: 50, cues: cues };
}

// a car and a siren drive past the listener at 30 m/s : the pitch falls as they pass
scenes.doppler = (() => {
    const cues = [[0, { op: "listener", p: { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 } }]];
    cues.push([0, { op: "loop", id: "car", name: "engine", p: { type: "v8", rpm: 4200, load: 0.7, x: -120, y: 0, z: -6 } }]);
    cues.push([8, { op: "loop", id: "siren", name: "siren", p: { mode: 2, level: 0.8, x: -120, y: 0, z: -8 } }]);
    for (let t = 0; t <= 8; t += 1 / 60) cues.push([t, { op: "set", id: "car", p: { x: -120 + 30 * t } }]);
    for (let t = 0; t <= 8; t += 1 / 60) cues.push([8 + t, { op: "set", id: "siren", p: { x: -120 + 30 * t } }]);
    cues.push([8, { op: "stop", id: "car", fade: 0.3 }]);
    return { dur: 17, cues: cues };
})();

scenes.silence = { dur: 3, cues: [] };

// far more than a demo asks : a score, an ambience, 10 engines around the listener, 25 hits per second
scenes.stress = (() => {
    const cues = [[0, { op: "score", name: "action", level: 1 }], [0, { op: "amb", name: "city-night" }]];
    for (let i = 0; i < 10; i++) {
        cues.push([0.05 * i, { op: "loop", id: "e" + i, name: "engine", p: { type: ["v8", "i4", "v6", "truck", "twin"][i % 5], rpm: 1500 + i * 500, load: 0.8, gain: 0.5, x: Math.cos(i) * 20, y: 0, z: Math.sin(i) * 20 } }]);
    }
    cues.push([0, { op: "loop", id: "w", name: "wind", p: { speed: 0.8 } }], [0, { op: "loop", id: "r", name: "rumble", p: { level: 0.9 } }],
        [0, { op: "loop", id: "t", name: "tires", p: { speed: 40, slip: 0.8 } }], [0, { op: "loop", id: "ra", name: "rain", p: { level: 1 } }]);
    const hits = ["impact", "boom", "glass", "confirm", "ping", "zap", "splash", "explosion", "alarm"];
    const mats = names.materials;
    for (let t = 0.5, i = 0; t < 19; t += 0.04, i++) {
        cues.push([t, { op: "hit", name: hits[i % hits.length], p: { intensity: 1, material: mats[i % mats.length], x: Math.cos(i * 1.7) * 10, y: 0, z: Math.sin(i * 1.7) * 10 } }]);
        cues.push([t, { op: "set", id: "e" + (i % 10), p: { x: Math.cos(i * 0.01 + i % 10) * 25, z: Math.sin(i * 0.01 + i % 10) * 25 } }]);
    }
    return { dur: 20, cues: cues };
})();

// what a demo plays : the same, at a sensible density
scenes.typical = (() => {
    const cues = [[0, { op: "score", name: "drive", level: 0.7 }], [0, { op: "amb", name: "city-night" }],
        [0, { op: "loop", id: "e", name: "engine", p: { type: "v8", rpm: 3000, load: 0.6, gain: 0.6 } }],
        [0, { op: "loop", id: "t", name: "tires", p: { speed: 30, slip: 0.1 } }], [0, { op: "loop", id: "w", name: "wind", p: { speed: 0.4 } }]];
    for (let i = 0; i < 4; i++) cues.push([0, { op: "loop", id: "c" + i, name: "engine", p: { type: "i4", rpm: 2500 + i * 300, load: 0.4, gain: 0.5, x: i * 15 - 30, y: 0, z: -10 } }]);
    for (let t = 1; t < 19; t += 0.7) cues.push([t, { op: "hit", name: "impact", p: { intensity: 0.6, material: "metal" } }]);
    return { dur: 20, cues: cues };
})();

function render(name, scene) {
    const E = SoundCore(RATE);
    E.clock = clock;
    E.cmd({ op: "cues", list: scene.cues.map((c) => ({ t: c[0], c: c[1] })) });
    E.cmd({ op: "sync", t: 0 });
    const total = Math.ceil(scene.dur * RATE), L = new Float32Array(total), R = new Float32Array(total);
    let max = 0, sum = 0, blocks = 0, peakVoices = 0;
    const times = [];
    for (let pos = 0; pos < total; pos += BLOCK) {
        const n = Math.min(BLOCK, total - pos), t0 = clock();
        E.process(L, R, n, pos);
        const dt = clock() - t0;
        times.push(dt);
        sum += dt; blocks++;
        if (dt > max) max = dt;
        if ((blocks & 15) === 0) { const m = E.meter(); peakVoices = Math.max(peakVoices, m.voices + m.loops); }
    }
    times.sort((a, b) => a - b);
    const budget = BLOCK / RATE * 1000;
    writeFile(OUT + "/" + name + ".wav", wav(L, R, RATE));
    const info = {
        name: name, seconds: scene.dur, blockMs: +(sum / blocks).toFixed(4), p99Ms: +times[Math.floor(times.length * 0.99)].toFixed(4), maxMs: +max.toFixed(3),
        budgetMs: +budget.toFixed(2), load: +(sum / blocks / budget * 100).toFixed(2), sources: peakVoices, marks: scene.marks || null
    };
    console.log(name.padEnd(20) + " " + String(scene.dur.toFixed(1)).padStart(6) + " s   block " + info.blockMs.toFixed(3).padStart(7) + " ms (p99 " +
        info.p99Ms.toFixed(3) + ", max " + info.maxMs.toFixed(2) + ") of " + budget.toFixed(1) + " ms = " + info.load.toFixed(1).padStart(5) + " %   sources " + peakVoices);
    return info;
}

// nidium-server keeps running after an exception : the script always ends by itself
let failed = 0;
try {
    const report = [];
    for (const name in scenes) {
        if (ONLY && !ONLY.some((o) => name === o || name.startsWith(o + "-"))) continue;
        report.push(render(name, scenes[name]));
    }
    const json = JSON.stringify({ rate: RATE, block: BLOCK, runtime: isNode ? "node" : "nidium-server", scenes: report }, null, 1);
    writeFile(OUT + "/report.json", Uint8Array.from(json, (c) => c.charCodeAt(0) & 0x7f).buffer);
} catch (e) {
    console.log("render.js failed (the directory given to --out must exist) : " + e + "\n" + (e && e.stack));
    failed = 1;
}

if (typeof process !== "undefined" && process.exit) process.exit(failed);
