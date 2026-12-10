/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* The procedural sound library (src/Embed/lib/Sound.js and SoundCore.js). Played at 2 % of the volume */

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
