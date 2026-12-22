/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The "input" node, on the virtual device (no microphone needed) : the
    level and the purity of a sine through the resampler, the conversion of
    the rate of the device, a device whose clock runs fast (the drift the
    node measures and corrects), bypass, the channel modes.

    input -> probe -> target : the probe sends its blocks to the main thread.
*/
var inCtx = null;

function inSetup() {
    inCtx = Audio.getContext();
    inCtx.volume = 0;
    return inCtx;
}

/* A sine of |freq| Hz at |amp| for the virtual device at |rate|, one second, |channels| interleaved */
function inSine(freq, amp, rate, channels, rightAmp) {
    var n = rate, ch = channels || 1;
    var data = new Float32Array(n * ch);
    for (var i = 0; i < n; i++) {
        var v = Math.sin(2 * Math.PI * freq * i / rate);
        data[i * ch] = amp * v;
        if (ch == 2) data[i * ch + 1] = (rightAmp === undefined ? amp : rightAmp) * v;
    }
    return data;
}

/*
    Plays the device |id| (the loop |signal| of |channels| channels) through
    an input node, calls done(samples { l, r }, node, meters) once |samples|
    samples arrived after the first |skip| ones, then closes everything. before(node) runs
    before the device is opened.
*/
function inRun(id, signal, channels, skip, samples, done, before) {
    var node = inCtx.createNode("input", 0, 2);
    var probe = inCtx.createNode("custom", 2, 2);
    var target = inCtx.createNode("target", 2, 0);
    /* Sends every block (the main thread skips the first |skip| samples) */
    probe.assignProcessor(function(frames, scope) {
        this.send({ l: Array.from(frames.data[0]), r: Array.from(frames.data[1]) });
    });
    var wires = [
        [node.output[0], probe.input[0]], [node.output[1], probe.input[1]],
        [probe.output[0], target.input[0]], [probe.output[1], target.input[1]]
    ];
    wires.forEach(function(w) { inCtx.connect(w[0], w[1]); });

    var got = { l: [], r: [] }, finished = false, seen = 0;
    probe.addEventListener("message", function(ev) {
        if (finished) return;
        var len = ev.data.l.length;
        seen += len;
        if (seen <= skip) return;
        Array.prototype.push.apply(got.l, ev.data.l);
        Array.prototype.push.apply(got.r, ev.data.r);
        if (got.l.length >= samples) {
            finished = true;
            probe.removeEventListener("message");
            var meters = node.meters;
            node.close();
            wires.forEach(function(w) { inCtx.disconnect(w[0], w[1]); });
            done(got, node, meters);
        }
    });
    if (before) before(node);
    node.open(id);
    if (signal) {
        Assert(node.inject(signal, channels, true), "inject() into the virtual device");
    }
    return node;
}

/* Level of |freq| in |x| (16384 samples from |from|), dB of the amplitude : Blackman-Harris window */
function inLevelAt(x, freq, from) {
    var n = 16384, re = 0, im = 0, sw = 0, w = 2 * Math.PI * freq / inCtx.sampleRate;
    for (var i = 0; i < n; i++) {
        var t = 2 * Math.PI * i / (n - 1);
        var win = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
        var v = x[from + i] * win;
        re += v * Math.cos(w * i);
        im -= v * Math.sin(w * i);
        sw += win;
    }
    return 20 * Math.log10(2 * Math.sqrt(re * re + im * im) / sw + 1e-20);
}

/*
    What isn't the sine : |x| minus the best sine near |freq| (least squares on
    pieces of 2048 samples, |n| samples from |from|), in dB under the sine.
    The noise and distortion of the resampler. A device on another clock
    plays the sine a little higher or lower (the drift) : the frequency of
    each piece is found too, from the phases of its two halves.
*/
function inFit(x, p, len, w) {
    var ss = 0, sc = 0, s2 = 0, c2 = 0, cs = 0;
    for (var i = 0; i < len; i++) {
        var s = Math.sin(w * i), c = Math.cos(w * i), v = x[p + i];
        ss += v * s; sc += v * c; s2 += s * s; c2 += c * c; cs += s * c;
    }
    var det = s2 * c2 - cs * cs;
    return { a: (ss * c2 - sc * cs) / det, b: (sc * s2 - ss * cs) / det };
}

function inResidual(x, freq, from, n) {
    var piece = 2048, half = piece / 2, err = 0, sig = 0;
    for (var p = from; p + piece <= from + n; p += piece) {
        var w = 2 * Math.PI * freq / inCtx.sampleRate;
        for (var iter = 0; iter < 3; iter++) {
            var f1 = inFit(x, p, half, w), f2 = inFit(x, p + half, half, w);
            var d = Math.atan2(f2.b, f2.a) - Math.atan2(f1.b, f1.a) - w * half;
            d = Math.atan2(Math.sin(d), Math.cos(d));
            w += d / half;
        }
        var fit = inFit(x, p, piece, w);
        for (var i = 0; i < piece; i++) {
            var y = fit.a * Math.sin(w * i) + fit.b * Math.cos(w * i);
            err += (x[p + i] - y) * (x[p + i] - y);
            sig += y * y;
        }
    }
    return 10 * Math.log10(err / sig + 1e-30);
}

function inClose(a, b, tol, what) {
    Assert(Math.abs(a - b) <= tol, what + " : " + a.toFixed(3) + ", expected " + b + " ± " + tol);
}

Tests.register("AudioInput : Audio.inputs() lists the devices", function() {
    var list = Audio.inputs();
    Assert(Array.isArray(list), "an array");
    var virt = list.filter(function(d) { return d.id == "virtual"; });
    Assert.equal(virt.length, 1, "the virtual device is listed");
    list.forEach(function(d) {
        Assert(typeof d.id == "string" && typeof d.name == "string", "id and name");
        Assert(typeof d.isDefault == "boolean", "isDefault");
    });
    var defaults = list.filter(function(d) { return d.isDefault; });
    Assert(defaults.length <= 1, "one default at most");
    if (defaults.length) {
        Assert(list[0].isDefault, "the default one first");
    }
});

Tests.register("AudioInput : createNode, parameters, meters", function() {
    var ctx = inSetup();
    var node = ctx.createNode("input", 0, 2);
    Assert(node instanceof AudioNodeDSP, "a DSP node");
    Assert.equal(node.type, "input");
    var names = node.params().map(function(p) { return p.name; });
    Assert(names.indexOf("gain") >= 0 && names.indexOf("mode") >= 0, "gain and mode");
    ["latency", "drift", "fill", "underruns", "overruns", "resyncs", "glitches", "rate"].forEach(function(m) {
        Assert(typeof node.meters[m] == "number", "meter " + m);
    });
    Assert.equal(node.device(), null, "no device before open()");
    var info = node.open("virtual:rate=44100,channels=1,period=441");
    Assert.equal(info.backend, "virtual");
    Assert.equal(info.sampleRate, 44100);
    Assert.equal(info.channels, 1);
    Assert.equal(node.device().period, 441);
    node.close();
    Assert.equal(node.device(), null, "closed");

    var threw = false;
    try {
        ctx.createNode("input", 2, 2);
    } catch (e) {
        threw = true;
    }
    Assert(threw, "an input has no inputs");
    threw = false;
    try {
        ctx.createNode("input", 0, 2).open("no such device");
    } catch (e) {
        threw = true;
    }
    Assert(threw, "an unknown device throws");
});

/* A 1 kHz sine at -6 dBFS, at the rate of the graph : the same level, nothing else */
Tests.registerAsync("AudioInput : a sine through the input, same rate", function(next) {
    var ctx = inSetup();
    var sr = ctx.sampleRate;
    inRun("virtual:rate=" + sr, inSine(1000, 0.5, sr), 1, 72000, 40000, function(got, node, meters) {
        inClose(inLevelAt(got.l, 1000, 4096), -6.02, 0.05, "level of the sine (dB)");
        inClose(inLevelAt(got.r, 1000, 4096), -6.02, 0.05, "level of the right channel (dB)");
        var res = inResidual(got.l, 1000, 4096, 16384);
        Assert(res < -80, "noise and distortion : " + res.toFixed(1) + " dB under the sine");
        Assert.equal(meters.underruns, 0, "underruns");
        /* Made of blocks of the graph, which last longer at a lower rate */
        Assert(meters.latency > 0 && meters.latency < 60 * 48000 / sr, "latency " + meters.latency.toFixed(1) + " ms");
        next();
    });
}, 15000);

/* The device at 44.1 kHz, the graph at its rate : the sine keeps its frequency and its level */
Tests.registerAsync("AudioInput : rate conversion 44.1 kHz to the graph", function(next) {
    var ctx = inSetup();
    inRun("virtual:rate=44100,period=441", inSine(1000, 0.5, 44100), 1, 72000, 40000, function(got, node, meters) {
        inClose(inLevelAt(got.l, 1000, 4096), -6.02, 0.1, "level of the sine (dB)");
        Assert(inLevelAt(got.l, 1100, 4096) < -90, "no other frequency near it");
        var res = inResidual(got.l, 1000, 4096, 16384);
        Assert(res < -75, "noise and distortion : " + res.toFixed(1) + " dB under the sine");
        Assert.equal(meters.rate, 44100, "rate of the device");
        next();
    });
}, 15000);

/*
    A device whose clock is 1000 ppm fast (or slow) : without correction its
    ring would gain (or lose) 48 samples a second, 8 ms over the test. The
    node finds the drift and keeps the ring at its target, without a gap.
    The drift is measured against the clock of the output, which has its own
    offset to the one of the virtual device (the clock of the system) : the
    tolerance covers it.
*/
[1000, -1000].forEach(function(ppm) {
    Tests.registerAsync("AudioInput : a device " + Math.abs(ppm) + " ppm " + (ppm > 0 ? "fast" : "slow"), function(next) {
        var ctx = inSetup();
        var sr = ctx.sampleRate;
        var fills = [];
        var node = inRun("virtual:ppm=" + ppm + ",period=480,rate=" + sr, inSine(440, 0.25, sr), 1, 0, sr * 8, function(got, node, meters) {
            clearInterval(timer);
            console.log("[input] " + ppm + " ppm : drift " + meters.drift.toFixed(0) + " ppm, fill " + fills.slice(-6).map(function(f) { return f.toFixed(2); }).join(" ") +
                " ms, residual " + inResidual(got.l, 440, got.l.length - 20480, 16384).toFixed(1) + " dB, latency " + meters.latency.toFixed(1) + " ms, underruns " + meters.underruns);
            inClose(meters.drift, ppm, 300, "drift measured (ppm)");
            Assert.equal(meters.underruns, 0, "underruns");
            Assert.equal(meters.resyncs, 0, "resyncs");
            Assert.equal(meters.overruns, 0, "overruns");
            var late = fills.slice(-6);
            var spread = Math.max.apply(null, late) - Math.min.apply(null, late);
            Assert(spread < 2, "the ring stays at its target : " + late.map(function(f) { return f.toFixed(2); }).join(", ") + " ms");
            var res = inResidual(got.l, 440, got.l.length - 20480, 16384);
            Assert(res < -70, "noise and distortion while it corrects : " + res.toFixed(1) + " dB");
            next();
        });
        var timer = setInterval(function() { fills.push(node.meters.fill); }, 500);
    }, 20000);
});

Tests.registerAsync("AudioInput : bypass gives silence, mode 1 gives the left channel to both", function(next) {
    var ctx = inSetup();
    var sr = ctx.sampleRate;
    inRun("virtual:channels=2,rate=" + sr, inSine(1000, 0.5, sr, 2, 0), 2, 72000, 20000, function(got, node) {
        Assert(inLevelAt(got.l, 1000, 0) > -7, "left");
        Assert(inLevelAt(got.r, 1000, 0) < -100, "the right is silent");
        node.set("mode", 1);
        inRun("virtual:channels=2,rate=" + sr, inSine(1000, 0.5, sr, 2, 0), 2, 72000, 20000, function(got2) {
            inClose(inLevelAt(got2.r, 1000, 0), -6.02, 0.1, "mode 1 : the right gets the left (dB)");
            inRun("virtual:rate=" + sr, inSine(1000, 0.5, sr), 1, 72000, 20000, function(got3) {
                var peak = 0;
                for (var i = 0; i < got3.l.length; i++) peak = Math.max(peak, Math.abs(got3.l[i]));
                Assert.equal(peak, 0, "bypassed : silence");
                next();
            }, function(n) {
                n.set("bypass", 1);
            });
        }, function(n) {
            n.set("mode", 1);
        });
    });
}, 25000);
