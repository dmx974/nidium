/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The procedural sound library: src/Embed/lib/Sound.js, its native engine (src/AV/SoundEngine.cpp) and the one
    it's the port of, SoundCore.js. Played at 2 % of the volume. NIDIUM_JS_SOUND=1 runs Sound.js on SoundCore.js
*/

var Sound = require("Sound");
var SoundCore = require("SoundCore");

/* Renders seconds of an engine on this thread: { peak, invalid, sum } */
function soundRender(engine, seconds) {
    var l = new Float32Array(512), r = new Float32Array(512);
    var out = { peak: 0, invalid: 0, sum: 0 };
    for (var b = 0; b < seconds * 44100 / 512; b++) {
        engine.process(l, r, 512, 0);
        for (var i = 0; i < 512; i++) {
            if (!isFinite(l[i]) || !isFinite(r[i])) out.invalid++;
            out.peak = Math.max(out.peak, Math.abs(l[i]), Math.abs(r[i]));
            out.sum += l[i] * (i + 1) + r[i];
        }
    }
    return out;
}

Tests.register("SoundCore renders without audio, under the ceiling of the limiter", function() {
    var engine = SoundCore(44100, { seed: 7 });
    Assert.equal(soundRender(engine, 0.2).peak, 0, "Silence when nothing plays");

    // far more than the mix can take: the limiter holds it
    for (var i = 0; i < 6; i++) engine.cmd({ op: "hit", name: "explosion", p: { intensity: 1 } });
    engine.cmd({ op: "loop", id: "e", name: "engine", p: { type: "v8", rpm: 6000, load: 1 } });
    engine.cmd({ op: "score", name: "action", level: 1 });
    var out = soundRender(engine, 2);
    Assert.equal(out.invalid, 0, "No invalid sample");
    // the limiter stops at -1 dBFS, then the output level of the master is -6 dB
    Assert(out.peak > 0.2, "It should be loud, the peak is " + out.peak);
    Assert(out.peak <= 0.4457, "The peak is over -7 dBFS: " + out.peak);
    Assert.equal(engine.meter().panics, 0);
});

Tests.register("SoundCore gives the same samples for the same seed", function() {
    var render = function(seed) {
        var engine = SoundCore(44100, { seed: seed });
        engine.cmd({ op: "hit", name: "impact", p: { intensity: 0.8, material: "glass" } });
        engine.cmd({ op: "amb", name: "city-night", p: {} });
        engine.cmd({ op: "score", name: "drive", level: 0.7, p: { seed: seed } });
        return soundRender(engine, 1.5).sum;
    };
    var a = render(11), b = render(11), c = render(12);
    Assert.equal(a, b, "Two renders with the same seed differ");
    Assert(a != c, "Two seeds give the same samples");
});

Tests.register("SoundCore holds no note for ever", function() {
    var engine = SoundCore(44100, {});
    // patches that sustain, without a duration
    for (var i = 0; i < 12; i++) engine.cmd({ op: "note", patch: i & 1 ? "arp" : "epiano", note: 60 + i });
    // the meter counts what the last block rendered
    soundRender(engine, 0.05);
    Assert.equal(engine.meter().voices, 12);
    soundRender(engine, 5);
    Assert.equal(engine.meter().voices, 0, "Notes are still held after 5 s");
});

Tests.register("SoundCore ends a loop stopped as it starts", function() {
    var engine = SoundCore(44100, { seed: 7 });
    engine.cmd({ op: "loop", id: "a", name: "wind", p: { speed: 0.5, fade: 2 } });
    engine.cmd({ op: "stop", id: "a", fade: 2 });
    // two places asked by the same script: the first one never played
    engine.cmd({ op: "amb", name: "room", p: { fade: 2 } });
    engine.cmd({ op: "amb", name: "ocean", p: { fade: 2 } });
    soundRender(engine, 3);
    Assert.equal(engine.meter().loops, 2, "Only the two loops of the ocean should be left");
    engine.cmd({ op: "amb", name: null, p: { fade: 0.5 } });
    soundRender(engine, 1);
    Assert.equal(engine.meter().loops, 0);
});

/* {{{ The native engine against SoundCore.js: the same commands at the same time, and the samples compared */

/*
    Two samples are the same under this. They are equal to the last bit on macOS arm64, where these tests were
    written: what can differ elsewhere is the last bit of the sin(), pow()... of the C library, V8 has its own.
*/
var SOUND_TOLERANCE = 1e-5;
var SOUND_RATE = 24000, SOUND_BLOCK = 256;

/* cues: [seconds, command], in order. The commands are given to each engine as a clone, SoundCore.js changes them */
function soundCompare(seconds, cues, seed) {
    var js = SoundCore(SOUND_RATE, { seed: 7 }), native = new SoundEngine(SOUND_RATE, { seed: seed || 7 });
    var a = [new Float32Array(SOUND_BLOCK), new Float32Array(SOUND_BLOCK)], b = [new Float32Array(SOUND_BLOCK), new Float32Array(SOUND_BLOCK)];
    var out = { worst: 0, at: -1, peak: 0, silent: 0 }, next = 0;
    for (var block = 0; block * SOUND_BLOCK < seconds * SOUND_RATE; block++) {
        var t = block * SOUND_BLOCK / SOUND_RATE;
        for (; next < cues.length && cues[next][0] <= t; next++) {
            js.cmd(structuredClone(cues[next][1]));
            native.cmd(structuredClone(cues[next][1]));
        }
        js.process(a[0], a[1], SOUND_BLOCK, 0);
        native.process(b[0], b[1], SOUND_BLOCK, 0);
        for (var c = 0; c < 2; c++) {
            for (var i = 0; i < SOUND_BLOCK; i++) {
                var d = Math.abs(a[c][i] - b[c][i]);
                // not d > worst: a NaN has to be seen
                if (!(d <= out.worst)) {
                    if (!(out.worst > SOUND_TOLERANCE)) out.at = t;
                    out.worst = d;
                }
                out.peak = Math.max(out.peak, Math.abs(a[c][i]));
            }
        }
    }
    out.js = js.meter();
    out.native = native.meter();
    return out;
}

function soundSame(seconds, cues) {
    var out = soundCompare(seconds, cues);
    Assert(out.peak > 0.001, "Nothing plays");
    Assert(out.worst <= SOUND_TOLERANCE, "The engines differ by " + out.worst + ", from " + out.at.toFixed(2) + " s: " +
        JSON.stringify(cues.filter(function(c) { return c[0] <= out.at; }).pop()));
    ["time", "peak", "rms", "voices", "loops", "panics", "reduction", "limiting", "timeline", "level"].forEach(function(k) {
        Assert(Math.abs(out.js[k] - out.native[k]) < 1e-3, "meter()." + k + ": " + out.js[k] + " and " + out.native[k]);
    });
    Assert.equal(out.js.score, out.native.score);
    for (var i = 0; i < 16; i++) Assert(Math.abs(out.js.bands[i] - out.native.bands[i]) < 1e-3, "meter().bands[" + i + "]");
}

/* One thing after the other, |gap| seconds apart */
function soundRow(names, gap, make) {
    var cues = [];
    names.forEach(function(name, i) { [].concat(make(name, i)).forEach(function(c) { cues.push([i * gap, c]); }); });
    return cues;
}

var soundNames = SoundCore(SOUND_RATE, {}).names();

Tests.register("SoundEngine has the names of SoundCore", function() {
    var native = new SoundEngine(SOUND_RATE);
    Assert.equal(JSON.stringify(native.names()), JSON.stringify(soundNames));
    Assert.equal(native.latency, SoundCore(SOUND_RATE, {}).latency);
    Assert.equal(native.sampleRate, SOUND_RATE);
});

Tests.register("SoundEngine: the comparison sees another seed", function() {
    var cues = [[0, { op: "hit", name: "impact", p: {} }]];
    Assert(soundCompare(0.2, cues, 8).worst > 0.001, "Two seeds give the same samples");
});

Tests.register("SoundEngine gives the samples of SoundCore: every hit", function() {
    soundSame(soundNames.hits.length * 0.35 + 1, soundRow(soundNames.hits, 0.35, function(name, i) {
        return { op: "hit", name: name, p: i & 1 ? { intensity: 0.9, size: 0.2, dur: 0.3 } : { x: 3, y: 1, z: -4, rev: 0.2 } };
    }));
});

Tests.register("SoundEngine gives the samples of SoundCore: every material", function() {
    soundSame(soundNames.materials.length * 0.8 + 1, soundRow(soundNames.materials, 0.8, function(name) {
        return [{ op: "hit", name: "impact", p: { material: name, intensity: 0.9, size: 0.3 } },
                { op: "hit", name: "ring", p: { material: name, pan: -0.5 } }];
    }));
});

Tests.register("SoundEngine gives the samples of SoundCore: every patch", function() {
    soundSame(soundNames.patches.length * 0.3 + 1, soundRow(soundNames.patches, 0.3, function(name) {
        return [{ op: "note", patch: name, note: 57, vel: 0.8, dur: 0.2 },
                { op: "note", patch: name, note: { f: 330 }, ov: { cut: 900, wave: "sq", d: 0.2 }, p: { pan: 0.5, del: 0.2 } }];
    }));
});

/* A few at a time: one that stays still, one that moves with its parameters */
function soundLoops(names) {
    var from = { speed: 0, level: 0.2, motion: 0, flow: 0, splash: 0, slip: 0, mode: 0, rpm: 800, load: 0, density: 5 };
    var to = { speed: 1, level: 1, motion: 1, flow: 1, splash: 1, slip: 1, mode: 2, rpm: 7000, load: 1, density: 60 };
    var cues = [];
    names.forEach(function(l) {
        var name = l.name || l;
        cues.push([0, { op: "loop", id: l.id || name, name: name, p: Object.assign({ x: -20, y: 0, z: -5, fade: 0.05 }, l.p) }]);
        cues.push([0, { op: "loop", id: (l.id || name) + "-still", name: name, p: Object.assign({ pan: 0.4 }, l.p) }]);
    });
    for (var i = 1; i < 16; i++) {
        var p = { x: -20 + i * 2.6, kind: i >> 2 };
        for (var k in from) p[k] = from[k] + (to[k] - from[k]) * i / 16;
        names.forEach(function(l) {
            var name = l.name || l, q = Object.assign({}, p);
            if (name == "tires" || name == "emotor") q.speed *= 50;
            cues.push([i * 0.1, { op: "set", id: l.id || name, p: q }]);
        });
    }
    names.forEach(function(l) { cues.push([1.7, { op: "stop", id: l.id || l.name || l, fade: 0.1 }]); });
    return cues;
}

for (var soundFirst = 0; soundFirst < soundNames.loops.length; soundFirst += 4) (function(names) {
    Tests.register("SoundEngine gives the samples of SoundCore: loops " + names.join(", "), function() {
        soundSame(2.2, soundLoops(names));
    });
})(soundNames.loops.slice(soundFirst, soundFirst + 4));

Tests.register("SoundEngine gives the samples of SoundCore: every motor, every grain", function() {
    soundSame(2.2, soundLoops(["i4", "i6", "v8", "v12", "moto", "truck"].map(function(type) {
        return { id: type, name: "engine", p: { type: type, whine: 0.3, gain: 0.3 } };
    })));
    soundSame(2.2, soundLoops(["strings", "metal", "glass", "water", "paper", "voice"].map(function(table) {
        return { id: table, name: "grains", p: { table: table, gain: 0.3 } };
    })));
});

Tests.register("SoundEngine gives the samples of SoundCore: every ambience", function() {
    // long enough for what comes at random, each one fades in the next
    soundSame(soundNames.ambiences.length * 3.5, soundRow(soundNames.ambiences, 3.5, function(name) {
        return { op: "amb", name: name, p: { fade: 0.5 } };
    }));
});

[0.3, 1].forEach(function(level) {
    Tests.register("SoundEngine gives the samples of SoundCore: every score at " + level, function() {
        soundSame(soundNames.scores.length * 6, soundRow(soundNames.scores, 6, function(name, i) {
            return { op: "score", name: name, level: level, p: { seed: i + 1, fade: 0.3 } };
        }));
    });
});

Tests.register("SoundEngine gives the samples of SoundCore: the other commands", function() {
    soundSame(9, [
        [0, { op: "listener", p: { x: 1, y: 0, z: 0, fx: 0.3, fy: 0, fz: -1, unit: 2 } }],
        [0, { op: "score", name: "drive", level: 0.8 }],
        [0.5, { op: "fx", name: "reverb", p: { time: 3, size: 1.4, mix: 0.5 } }],
        [0.5, { op: "fx", name: "chorus", p: { rate: 2, depth: 0.004 } }],
        [0.8, { op: "patch", name: "mine", def: { kind: "wt", table: "vox", uni: 3, a: 0.1, mod: [["lfo1", "pitch", 0.3], ["env2", "pos", 0.5]] } }],
        [1, { op: "note", patch: "mine", note: 50, dur: 2, ov: { l1w: "sh" } }],
        [1.2, { op: "seed", seed: 99 }],
        [1.5, { op: "hit", name: "chord", p: { patch: "mine", notes: [50, { f: 200 }, 60], strum: 0.1, ov: { a: 0.3 } } }],
        [2, { op: "batch", list: [{ op: "hit", name: "glass", p: { x: 3, y: 0, z: 1 } }, { op: "duck", amount: 1 }] }],
        [2.5, { op: "bus", name: "music", gain: 0.2 }],
        [3, { op: "hit", name: "zap", p: { intensity: NaN, gain: NaN, bus: "ui" } }],
        [3, { op: "note", patch: "bell", note: NaN }],
        [3, { op: "hit", name: "no such hit", p: {} }],
        [3, { op: "loop", id: "x", name: "no such loop", p: {} }],
        [3.5, { op: "stopAll", fade: 0.4 }],
        [4.5, { op: "hit", name: "boom" }],
        [4.8, { op: "panic" }],
        [5, { op: "score", name: "action", level: 0.9 }],
        [6, { op: "master", gain: 0.3 }],
        // more notes than there are voices
        [6.5, { op: "batch", list: soundNames.patches.concat(soundNames.patches).map(function(n, i) { return { op: "note", patch: n, note: 40 + i, dur: 1 }; }) }]
    ]);
});

Tests.register("SoundEngine gives the samples of SoundCore: a timeline that is moved and paused", function() {
    var cues = [[0, { op: "cues", list: [
        { t: 1, c: { op: "note", patch: "pad", note: 50, dur: 8, vel: 0.5, p: { bus: "music" } } },
        { t: 0, c: { op: "amb", name: "lab", p: {} } },
        { t: 0, c: { op: "score", name: "calm", level: 0.6 } },
        { t: 0.5, c: { op: "loop", id: "w", name: "wind", p: { speed: 0.4 } } },
        { t: 0.5, c: { op: "loop", id: "3", name: "hum", p: {} } },
        { t: 0.6, c: { op: "loop", id: "1", name: "siren", p: { x: 3, y: 0, z: 0 } } },
        { t: 1.5, c: { op: "set", id: "w", p: { speed: 1 } } },
        { t: 1.623, c: { op: "hit", name: "impact", p: { material: "wood" } } },
        { t: 2.5, c: { op: "fx", name: "delay", p: { fb: 0.6 } } },
        { t: 3, c: { op: "stop", id: "3" } },
        { t: 3.5, c: { op: "hit", name: "explosion" } }] }]];
    for (var i = 0; i < 360; i++) {
        var t = i / 60;
        // plays, is paused for a second, goes on two seconds further, then comes back
        cues.push([t, { op: "sync", t: t < 2 ? t : t < 3 ? 2 : t < 5 ? t + 1 : t - 3, playing: t < 2 || t >= 3 }]);
    }
    soundSame(6.2, cues);
});

Tests.register("SoundEngine refuses what isn't a rate nor two arrays", function() {
    var engine = new SoundEngine(SOUND_RATE), l = new Float32Array(64);
    var throws = function(fn) { try { fn(); } catch (e) { return true; } return false; };
    Assert(throws(function() { new SoundEngine(0); }));
    Assert(throws(function() { new SoundEngine(NaN); }));
    Assert(throws(function() { engine.process(l, l, 65, 0); }));
    Assert(throws(function() { engine.process(l, l, 64, 1); }));
    Assert(throws(function() { engine.process(l, l, -1, 0); }));
    Assert(throws(function() { engine.process([], [], 1, 0); }));
    engine.cmd(null);
    engine.cmd({});
    engine.cmd([1, null, { op: "nothing" }, { op: "hit" }, { op: "loop" }, { op: "cues" }, { op: "sync" }, { op: "patch", name: "a" }]);
    engine.cmd({ op: "cues", list: [null, { t: 1 }, { t: "a", c: { op: "hit" } }] });
    engine.process(l, l, 64, 0);
});

Tests.register("SoundEngine costs a part of what SoundCore does", function() {
    var cost = function(engine) {
        var l = new Float32Array(256), r = new Float32Array(256), blocks = 250;
        engine.cmd({ op: "score", name: "drive", level: 0.7 });
        engine.cmd({ op: "amb", name: "city-day", p: {} });
        for (var i = 0; i < 2; i++) engine.cmd({ op: "loop", id: "c" + i, name: "engine", p: { type: "i4", rpm: 2500 + i * 300, load: 0.4 } });
        for (i = 0; i < 4; i++) engine.cmd({ op: "hit", name: "impact", p: { intensity: 0.8 } });
        var start = performance.now();
        for (i = 0; i < blocks; i++) engine.process(l, r, 256, 0);
        return (performance.now() - start) / (blocks * 256 / 48000 * 1000) * 100;
    };
    var js = cost(SoundCore(48000, { seed: 7 })), native = cost(new SoundEngine(48000, { seed: 7 }));
    console.log("The sound of a game takes " + native.toFixed(1) + " % of a core, " + js.toFixed(1) + " % in JS");
    Assert(native < js, "The native engine takes " + native.toFixed(1) + " % of a core, SoundCore " + js.toFixed(1) + " %");
});

/* }}} */

Tests.registerAsync("Sound.start", function(next) {
    Sound.onready = function() {
        Sound.onready = null;
        Assert(Sound.ready);
        Assert(Sound.names.hits.indexOf("impact") != -1);
        Assert(Sound.names.loops.indexOf("engine") != -1);
        Assert(Sound.latency > 0);
        next();
    };
    Assert(Sound.start({ volume: 0.02, seed: 3 }), "Sound.start() failed: " + Sound.error);
    Assert(Sound.available);
}, 5000);

Tests.registerAsync("Sound.hit is played by the audio thread", function(next) {
    var off = Sound.onmeter(function(m) {
        if (m.peak > 0 && m.voices > 0) {
            off();
            next();
        }
    });
    Sound.hit("impact", { intensity: 1, material: "metal", pan: -0.5 });
}, 5000);

Tests.registerAsync("Sound.loop, set and stop", function(next) {
    var loop = Sound.loop("engine", { type: "i4", rpm: 2000, load: 0.5 }), seen = false;
    var off = Sound.onmeter(function(m) {
        if (!seen && m.loops >= 1) {
            seen = true;
            loop.set({ rpm: 4000 });
            loop.stop(0.05);
            Assert(!loop.playing);
        } else if (seen && m.loops == 0) {
            off();
            next();
        }
    });
}, 5000);

Tests.registerAsync("Sound.mute silences the output, the engine goes on", function(next) {
    var loop = Sound.loop("hum", { level: 1 }), start = Date.now();
    Sound.mute(true);
    Assert(Sound.muted);
    var off = Sound.onmeter(function(m) {
        // the volume is smoothed over one block, and a report covers 50 ms
        if (Date.now() - start < 300) return;
        off();
        loop.stop(0.05);
        Sound.mute(false);
        Assert(!Sound.muted);
        Assert.equal(m.loops, 1, "The loop should still run");
        Assert.equal(m.peak, 0, "Nothing should be heard");
        next();
    });
}, 5000);

Tests.register("Sound.muteKey mutes and unmutes with a key", function() {
    Sound.muteKey("m");
    window.simulateKey("down", 77);
    Assert(Sound.muted, "M should mute");
    window.simulateKey("up", 77);
    window.simulateKey("down", 77, { repeat: true });
    Assert(Sound.muted, "A key that repeats isn't pressed again");
    window.simulateKey("down", 77, { ctrl: true });
    Assert(Sound.muted, "Ctrl+M is another key");
    window.simulateKey("down", 78);
    Assert(Sound.muted, "N is another key");
    window.simulateKey("press", 77);
    Assert(!Sound.muted, "M should unmute");
    Sound.muteKey(0);
    window.simulateKey("press", 77);
    Assert(!Sound.muted, "No key anymore");
});

Tests.registerAsync("Sound.timeline follows Sound.sync", function(next) {
    var start = Date.now(), done = false;
    Sound.timeline([Sound.cue.note(0.3, "bell", 72, { vel: 0.8 })]);
    var timer = setInterval(function() { Sound.sync((Date.now() - start) / 1000, true); }, 16);
    var off = Sound.onmeter(function(m) {
        var t = (Date.now() - start) / 1000;
        if (done || t < 0.7) return;
        done = true;
        off();
        clearInterval(timer);
        Sound.sync(0, false);
        // the timeline is ahead by the latency of the output, and the report is up to 50 ms old
        Assert(Math.abs(m.timeline - t) < 0.2, "The timeline is at " + m.timeline + " after " + t + " s");
        Assert(m.voices > 0, "The cue wasn't played");
        next();
    });
}, 5000);

Tests.registerAsync("Sound: no error, no invalid sample, blocks on time", function(next) {
    var off = Sound.onmeter(function(m) {
        off();
        Assert.equal(Sound.error, null);
        Assert.equal(m.panics, 0);
        Assert(m.blockMaxMs < m.blockFrames / Sound.sampleRate * 1000, "A block took " + m.blockMaxMs + " ms");
        Sound.stopAll(0);
        Sound.suspend();
        next();
    });
}, 5000);
