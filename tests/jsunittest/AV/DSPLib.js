/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* src/Embed/lib/DSP.js : the blocks by numbers, offline, then injected in a custom node */

var DSP = require("DSP");

function libLevel(D, x, freq) {
    /* dB of the amplitude of |freq| in |x| (its length a power of 2), Blackman-Harris window */
    var n = x.length, fft = D.fft(n), w = fft.window("blackman-harris");
    var buf = new Float32Array(n), re = new Float64Array(n / 2 + 1), im = new Float64Array(n / 2 + 1);
    var sw = 0;
    for (var i = 0; i < n; i++) { buf[i] = x[i] * w[i]; sw += w[i]; }
    fft.real(buf, re, im);
    var bin = Math.round(freq * n / D.sampleRate), best = 0;
    for (var b = Math.max(0, bin - 2); b <= Math.min(n / 2, bin + 2); b++) {
        best = Math.max(best, Math.sqrt(re[b] * re[b] + im[b] * im[b]) * 2 / sw);
    }
    return 20 * Math.log10(best + 1e-20);
}

Tests.register("DSP.js fft : against a direct DFT, and back", function() {
    var D = DSP.create(48000), n = 256, fft = D.fft(n);
    var re = new Float64Array(n), im = new Float64Array(n), x = [];
    var noise = D.noise(3);
    for (var i = 0; i < n; i++) { x[i] = noise.next(); re[i] = x[i]; }
    fft.forward(re, im);
    var err = 0;
    [0, 1, 17, 100, 128].forEach(function(k) {
        var r = 0, s = 0;
        for (var i = 0; i < n; i++) { r += x[i] * Math.cos(2 * Math.PI * k * i / n); s -= x[i] * Math.sin(2 * Math.PI * k * i / n); }
        err = Math.max(err, Math.abs(r - re[k]), Math.abs(s - im[k]));
    });
    Assert(err < 1e-9, "DFT error " + err);
    fft.inverse(re, im);
    var back = 0;
    for (var i = 0; i < n; i++) back = Math.max(back, Math.abs(re[i] - x[i]), Math.abs(im[i]));
    Assert(back < 1e-12, "Round trip " + back);
});

Tests.register("DSP.js osc : polyBLEP saw, less aliasing than the naive one", function() {
    var D = DSP.create(48000), n = 16384;
    var saw = D.osc("saw", 2950), out = new Float32Array(n), naive = new Float32Array(n);
    saw.process(out);
    for (var i = 0, p = 0; i < n; i++) { naive[i] = 2 * p - 1; p += 2950 / 48000; if (p >= 1) p -= 1; }
    /* The 15th harmonic (44250 Hz) folds to 3750 Hz */
    var f = libLevel(D, out, 2950), a = libLevel(D, out, 48000 - 15 * 2950), an = libLevel(D, naive, 48000 - 15 * 2950);
    Assert(Math.abs(f - 20 * Math.log10(2 / Math.PI)) < 0.3, "Fundamental " + f.toFixed(2));
    Assert(a < an - 15, "Alias " + a.toFixed(1) + " dB, naive " + an.toFixed(1) + " dB");
    ["sine", "square", "triangle"].forEach(function(shape) {
        var o = D.osc(shape, 1000), b = new Float32Array(4800), peak = 0;
        o.process(b);
        for (var i = 0; i < b.length; i++) peak = Math.max(peak, Math.abs(b[i]));
        Assert(peak > 0.9 && peak < 1.2, shape + " peak " + peak);
    });
});

Tests.register("DSP.js adsr : times and levels", function() {
    var D = DSP.create(48000);
    var e = D.adsr(0.01, 0.1, 0.5, 0.2);
    e.gate(true);
    var n = 0;
    while (e.stage === "attack") { e.next(); n++; }
    Assert(Math.abs(n - 480) <= 2, "Attack " + n + " samples");
    for (var i = 0; i < 48000 * 0.5; i++) e.next();
    Assert.equal(e.stage, "sustain");
    Assert(Math.abs(e.value - 0.5) < 1e-6, "Sustain " + e.value);
    /* The release time is the one from the full level */
    var r = D.adsr(0, 0, 1, 0.2);
    r.gate(true);
    r.next();
    r.gate(false);
    n = 0;
    while (r.stage !== "idle") { r.next(); n++; }
    Assert(Math.abs(n - 9600) <= 2, "Release " + n + " samples");
});

Tests.register("DSP.js svf : the response of the native filter", function() {
    var D = DSP.create(48000), n = 8192;
    var f = D.svf("lowpass", 1000, 0.7071), h = new Float32Array(n);
    h[0] = 1;
    f.process(h);
    function gain(freq) {
        var re = 0, im = 0;
        for (var i = 0; i < n; i++) { re += h[i] * Math.cos(2 * Math.PI * freq * i / 48000); im -= h[i] * Math.sin(2 * Math.PI * freq * i / 48000); }
        return 10 * Math.log10(re * re + im * im);
    }
    Assert(Math.abs(gain(100)) < 0.05, "Pass band " + gain(100));
    Assert(Math.abs(gain(1000) + 3.01) < 0.05, "Cutoff " + gain(1000));
    Assert(Math.abs(gain(4000) + 24.1) < 0.6, "Two octaves over " + gain(4000));
    var bell = D.svf("bell", 2000, 1, 6);
    var b = new Float32Array(n);
    b[0] = 1;
    bell.process(b);
    h = b;
    Assert(Math.abs(gain(2000) - 6) < 0.05, "Bell " + gain(2000));
});

Tests.register("DSP.js delay, allpass", function() {
    var D = DSP.create(48000), d = D.delay(0.1), out = [];
    for (var i = 0; i < 200; i++) out.push(d.process(i === 0 ? 1 : 0, 100));
    Assert.equal(out.indexOf(1), 100, "An impulse 100 samples later");
    var frac = D.delay(0.1);
    for (var i = 0; i < 50; i++) frac.write(i);
    Assert(Math.abs(frac.read(10.5) - 38.5) < 1e-9, "Cubic between samples of a ramp : " + frac.read(10.5));
    /* An all-pass keeps the energy */
    var ap = D.allpass(37, 0.6), e = 0;
    for (var i = 0; i < 48000; i++) { var y = ap.next(i === 0 ? 1 : 0); e += y * y; }
    Assert(Math.abs(e - 1) < 1e-6, "All-pass energy " + e);
});

Tests.register("DSP.js voices : allocation and stealing", function() {
    var D = DSP.create(48000);
    var v = D.voices(3, function(i) { return { id: i }; });
    var a = v.noteOn(60), b = v.noteOn(64), c = v.noteOn(67);
    Assert(a !== b && b !== c && a !== c, "Three voices");
    var d = v.noteOn(72);
    Assert(d === a && d.stolen, "The oldest is stolen");
    v.noteOff(64);
    var e = v.noteOn(76);
    Assert(e === b && !e.stolen, "A released voice is free");
    Assert(v.noteOn(76) === e, "The same note : the same voice");
    Assert.equal(v.noteOff(99), null);
    var m = D.midi([0x91, 60, 0]);
    Assert(m.type === "noteoff" && m.channel === 1 && m.note === 60, "noteon at 0 is a noteoff");
    Assert.equal(D.midi([0xE0, 0, 64]).bend, 0);
});

Tests.registerAsync("DSP.js injected : the same samples on the audio thread", function(next) {
    var dsp = Audio.getContext();
    dsp.volume = 0;
    var sr = dsp.sampleRate;
    var target = dsp.createNode("target", 2, 0);
    var node = dsp.createNode("custom-source", 0, 2);
    DSP.inject(node);
    node.assignProcessor(function(frames, scope) {
        if (!this.osc) {
            this.osc = scope.DSP.osc("saw", 440);
            this.f = scope.DSP.svf("lowpass", 2000, 0.7071);
            this.sent = 0;
        }
        var l = frames.data[0];
        this.osc.process(l);
        this.f.process(l);
        frames.data[1].set(l);
        if (this.sent++ < 4) this.send(Array.from(l));
    });
    var got = [];
    node.addEventListener("message", function(ev) {
        Array.prototype.push.apply(got, ev.data);
        if (got.length < 4 * dsp.bufferSize) return;
        node.stop();
        dsp.disconnect(node.output[0], target.input[0]);
        dsp.disconnect(node.output[1], target.input[1]);
        var D = DSP.create(sr), o = D.osc("saw", 440), f = D.svf("lowpass", 2000, 0.7071);
        var ref = new Float32Array(got.length);
        o.process(ref);
        f.process(ref);
        var diff = 0;
        for (var i = 0; i < got.length; i++) diff = Math.max(diff, Math.abs(got[i] - ref[i]));
        Assert(diff < 1e-6, "Off by " + diff);
        next();
    });
    dsp.connect(node.output[0], target.input[0]);
    dsp.connect(node.output[1], target.input[1]);
    node.play();
}, 5000);
