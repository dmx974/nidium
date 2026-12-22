/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The native DSP nodes, by numbers : null tests (bypassed, or mixed at 0,
    a node gives its input exactly), frequency responses measured on the
    impulse response, levels, sample accurate automation.

    A source plays a signal on 2 channels, "in" captures it before the node,
    "out" after it, both send their blocks to the main thread.
*/
var dspCtx = null;

function dspSetup() {
    dspCtx = Audio.getContext();
    dspCtx.volume = 0;
    return dspCtx;
}

/* kind : "impulse", "sine", "noise" (the same on each run), "dc" */
function dspSignal(kind, freq, amp) {
    var source = dspCtx.createNode("custom-source", 0, 2);
    source.assignProcessor(function(frames, scope) {
        var kind = this.get("kind"), freq = this.get("freq"), amp = this.get("amp");
        var l = frames.data[0], r = frames.data[1];
        this.n = this.n || 0;
        this.seed = this.seed || 12345;
        var sr = this.get("sr");
        for (var i = 0; i < l.length; i++, this.n++) {
            var v = 0;
            if (kind == "impulse") {
                v = this.n == 0 ? amp : 0;
            } else if (kind == "sine") {
                v = amp * Math.sin(2 * Math.PI * freq * this.n / sr + (this.get("phase") || 0));
            } else if (kind == "noise") {
                this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
                v = amp * (this.seed / 0x40000000 - 1);
            } else {
                v = amp;
            }
            l[i] = v;
            r[i] = v;
        }
    });
    source.set("kind", kind);
    source.set("freq", freq || 1000);
    source.set("amp", amp === undefined ? 1 : amp);
    source.set("sr", dspCtx.sampleRate);
    return source;
}

/* Passes through, sends a copy of its first |count| blocks (both channels) */
function dspProbe(count) {
    var probe = dspCtx.createNode("custom", 2, 2);
    probe.assignProcessor(function(frames, scope) {
        this.blocks = this.blocks || 0;
        if (this.blocks++ < this.get("count")) {
            this.send({ l: Array.from(frames.data[0]), r: Array.from(frames.data[1]) });
        }
    });
    probe.set("count", count);
    return probe;
}

/*
    source -> in -> node -> out -> target. Calls done(input, output) with the
    captured samples ({ l: [], r: [] }) once |blocks| blocks arrived, then
    disconnects everything. |before(node)| runs before the source plays.
*/
function dspRun(source, node, blocks, done, before) {
    var target = dspCtx.createNode("target", 2, 0);
    var pin = dspProbe(blocks), pout = dspProbe(blocks);
    var wires = [
        [source.output[0], pin.input[0]], [source.output[1], pin.input[1]],
        [pin.output[0], node.input[0]], [pin.output[1], node.input[node.input.length > 1 ? 1 : 0]],
        [node.output[0], pout.input[0]], [node.output[node.output.length > 1 ? 1 : 0], pout.input[1]],
        [pout.output[0], target.input[0]], [pout.output[1], target.input[1]]
    ];
    if (node.input.length == 1) {
        wires.splice(3, 1);
    }
    wires.forEach(function(w) { dspCtx.connect(w[0], w[1]); });

    var got = { in: { l: [], r: [] }, out: { l: [], r: [] } }, n = { in: 0, out: 0 };
    function collect(probe, key) {
        probe.addEventListener("message", function(ev) {
            Array.prototype.push.apply(got[key].l, ev.data.l);
            Array.prototype.push.apply(got[key].r, ev.data.r);
            if (++n[key] == blocks) {
                probe.removeEventListener("message");
            }
            if (n.in >= blocks && n.out >= blocks) {
                source.stop();
                wires.forEach(function(w) { dspCtx.disconnect(w[0], w[1]); });
                done(got.in, got.out);
            }
        });
    }
    collect(pin, "in");
    collect(pout, "out");
    if (before) before(node);
    source.play();
}

/* Gain of the response |h| at |freq| Hz, in dB (a DFT at one frequency) */
function dspGainAt(h, freq) {
    var re = 0, im = 0, w = 2 * Math.PI * freq / dspCtx.sampleRate;
    for (var i = 0; i < h.length; i++) {
        re += h[i] * Math.cos(w * i);
        im -= h[i] * Math.sin(w * i);
    }
    return 10 * Math.log10(re * re + im * im);
}

/* Level of |freq| in |x| (from |from|, 16384 samples), dB of the amplitude : Blackman-Harris window */
function dspLevelAt(x, freq, from) {
    var n = 16384, re = 0, im = 0, sw = 0, w = 2 * Math.PI * freq / dspCtx.sampleRate;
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

function dspPeak(a, from) {
    var p = 0;
    for (var i = from || 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
    return p;
}

function dspClose(a, b, tol, what) {
    Assert(Math.abs(a - b) <= tol, what + " : " + a.toFixed(3) + ", expected " + b + " ± " + tol);
}

/* The response starts where the impulse does */
function dspImpulseResponse(input, output, len) {
    var start = input.l.indexOf(1);
    Assert(start >= 0, "No impulse in the input");
    return output.l.slice(start, start + len);
}

Tests.register("DSP createNode : every type, its parameters", function() {
    var ctx = dspSetup();
    ["eq", "filter", "ladder", "compressor", "limiter", "chorus", "flanger", "ensemble",
     "phaser", "convolver", "analyser", "stereo-delay", "tape-delay", "saturator", "bitcrusher"].forEach(function(type) {
        var node = ctx.createNode(type, 2, 2);
        Assert(node instanceof AudioNodeDSP, type);
        Assert.equal(node.type, type);
        var params = node.params();
        Assert(params.length >= 1 && params[0].name == "bypass", type + " has parameters");
    });
    var reverb = ctx.createNode("fdn-reverb", 2, 2);
    Assert.equal(reverb.type, "fdn-reverb");
    var threw = false;
    try {
        ctx.createNode("eq", 2, 3);
    } catch (e) {
        threw = true;
    }
    Assert(threw, "eq with 2 inputs and 3 outputs");
    threw = false;
    try {
        ctx.createNode("eq", 2, 2).set("nothing", 1);
    } catch (e) {
        threw = true;
    }
    Assert(threw, "an unknown parameter");
});

/* Bypassed, or at mix 0 : the input, exactly */
["eq", "filter", "ladder", "compressor", "chorus", "flanger", "phaser", "fdn-reverb",
 "stereo-delay", "tape-delay", "saturator", "bitcrusher"].forEach(function(type) {
    Tests.registerAsync("DSP null test : " + type, function(next) {
        dspSetup();
        var node = dspCtx.createNode(type, 2, 2);
        dspRun(dspSignal("noise", 0, 0.5), node, 20, function(input, output) {
            var bypassed = 0;
            for (var i = 0; i < input.l.length; i++) {
                bypassed = Math.max(bypassed, Math.abs(input.l[i] - output.l[i]), Math.abs(input.r[i] - output.r[i]));
            }
            Assert.equal(bypassed, 0, type + " bypassed changes the signal");
            next();
        }, function(node) {
            node.set("bypass", 1);
        });
    }, 5000);
});

["chorus", "flanger", "phaser", "fdn-reverb", "filter", "stereo-delay", "tape-delay", "bitcrusher"].forEach(function(type) {
    Tests.registerAsync("DSP mix 0 : " + type, function(next) {
        dspSetup();
        var node = dspCtx.createNode(type, 2, 2);
        dspRun(dspSignal("noise", 0, 0.5), node, 20, function(input, output) {
            var diff = 0;
            for (var i = 0; i < input.l.length; i++) {
                diff = Math.max(diff, Math.abs(input.l[i] - output.l[i]));
            }
            Assert.equal(diff, 0, type + " at mix 0 changes the signal");
            next();
        }, function(node) {
            node.set("mix", 0);
        });
    }, 5000);
});

Tests.registerAsync("DSP eq : a bell of +12 dB at 1 kHz", function(next) {
    dspSetup();
    var eq = dspCtx.createNode("eq", 2, 2);
    dspRun(dspSignal("impulse"), eq, 30, function(input, output) {
        var h = dspImpulseResponse(input, output, 8192);
        dspClose(dspGainAt(h, 1000), 12, 0.1, "Gain at 1 kHz");
        dspClose(dspGainAt(h, 100), 0, 0.3, "Gain at 100 Hz");
        dspClose(dspGainAt(h, 10000), 0, 0.3, "Gain at 10 kHz");
        /* Q = 1 : the bandwidth of the bell, +6 dB about half an octave away */
        var g = dspGainAt(h, 1000 * Math.pow(2, 0.5));
        Assert(g > 3 && g < 9, "Gain half an octave above : " + g.toFixed(2));
        next();
    }, function(eq) {
        eq.set({ "b3.on": 1, "b3.type": "bell", "b3.freq": 1000, "b3.gain": 12, "b3.q": 1 });
    });
}, 5000);

Tests.registerAsync("DSP eq : shelves", function(next) {
    dspSetup();
    var eq = dspCtx.createNode("eq", 2, 2);
    dspRun(dspSignal("impulse"), eq, 30, function(input, output) {
        var h = dspImpulseResponse(input, output, 8192);
        dspClose(dspGainAt(h, 30), -6, 0.3, "Low shelf, far under");
        dspClose(dspGainAt(h, 18000), 6, 0.3, "High shelf, far over");
        dspClose(dspGainAt(h, 1500), 0, 0.3, "Between");
        next();
    }, function(eq) {
        eq.set({ "b0.on": 1, "b0.freq": 120, "b0.gain": -6, "b7.on": 1, "b7.freq": 6000, "b7.gain": 6 });
    });
}, 5000);

Tests.registerAsync("DSP filter : low pass 12 and 24 dB/octave", function(next) {
    dspSetup();
    var f = dspCtx.createNode("filter", 2, 2);
    dspRun(dspSignal("impulse"), f, 30, function(input, output) {
        var h = dspImpulseResponse(input, output, 8192);
        dspClose(dspGainAt(h, 100), 0, 0.1, "Pass band");
        /* Two butterworth sections at 1 kHz : -6 dB at the cutoff, -48 dB two octaves over */
        dspClose(dspGainAt(h, 1000), -6.02, 0.2, "At the cutoff");
        dspClose(dspGainAt(h, 4000), -48.5, 1.5, "Two octaves over");
        next();
    }, function(f) {
        f.set({ type: "lowpass", freq: 1000, q: 0.7071, slope: 2 });
    });
}, 5000);

Tests.registerAsync("DSP compressor : 4:1 over -18 dB", function(next) {
    dspSetup();
    var comp = dspCtx.createNode("compressor", 2, 2);
    dspRun(dspSignal("sine", 1000, 0.5), comp, 60, function(input, output) {
        /* -6 dBFS in : 12 dB over, 9 dB of reduction, -15 dBFS out */
        var tail = output.l.slice(output.l.length - 4800);
        var out = 20 * Math.log10(dspPeak(tail));
        dspClose(out, -15, 1.2, "Output level");
        dspClose(comp.meter("reduction"), 9, 1.2, "Reduction meter");
        next();
    }, function(comp) {
        comp.set({ threshold: -18, ratio: 4, knee: 0, attack: 1, release: 200 });
    });
}, 5000);

Tests.registerAsync("DSP limiter : nothing over the ceiling", function(next) {
    dspSetup();
    var lim = dspCtx.createNode("limiter", 2, 2);
    dspRun(dspSignal("sine", 220, 2), lim, 40, function(input, output) {
        var ceiling = Math.pow(10, -1 / 20);
        var peak = Math.max(dspPeak(output.l), dspPeak(output.r));
        Assert(peak <= ceiling + 1e-6, "Over the ceiling : " + peak);
        var tail = output.l.slice(output.l.length - 4800);
        dspClose(20 * Math.log10(dspPeak(tail)), -1, 0.3, "Level held at the ceiling");
        next();
    }, function(lim) {
        lim.set({ threshold: -1, lookahead: 5, release: 50 });
    });
}, 5000);

Tests.registerAsync("DSP convolver : the impulse response is the impulse", function(next) {
    dspSetup();
    var conv = dspCtx.createNode("convolver", 2, 2);
    var block = dspCtx.bufferSize;
    /* Taps across 3 partitions */
    var ir = new Float32Array(block * 2 + 300);
    var taps = [[0, 0.25], [block + 17, -0.5], [block * 2 + 299, 0.125]];
    taps.forEach(function(t) { ir[t[0]] = t[1]; });
    dspRun(dspSignal("impulse"), conv, 12, function(input, output) {
        var h = dspImpulseResponse(input, output, ir.length + 100);
        var err = 0;
        for (var i = 0; i < h.length; i++) {
            err = Math.max(err, Math.abs(h[i] - (i < ir.length ? ir[i] : 0)));
        }
        Assert(err < 1e-5, "The response differs from the impulse by " + err);
        next();
    }, function(conv) {
        conv.setImpulse([ir, ir]);
    });
}, 5000);

Tests.registerAsync("DSP convolver : an impulse changed at every block keeps the tail", function(next) {
    dspSetup();
    var conv = dspCtx.createNode("convolver", 2, 2);
    var block = dspCtx.bufferSize;
    var ir = new Float32Array(block * 3 + 100);
    for (var i = 0; i < ir.length; i++) ir[i] = Math.sin(i * 0.37) * Math.exp(-i / block);
    var timer = null, swaps = 0;
    dspRun(dspSignal("impulse"), conv, 12, function(input, output) {
        clearInterval(timer);
        var h = dspImpulseResponse(input, output, ir.length + 100);
        var err = 0;
        for (var i = 0; i < h.length; i++) {
            err = Math.max(err, Math.abs(h[i] - (i < ir.length ? ir[i] : 0)));
        }
        Assert(swaps > 5, "Impulses given : " + swaps);
        Assert(err < 1e-5, "The response differs from the impulse by " + err);
        next();
    }, function(conv) {
        conv.setImpulse([ir, ir]);
        /* The same impulse again and again : what is heard mustn't change */
        timer = setInterval(function() { conv.setImpulse([ir, ir]); swaps++; }, 1);
    });
}, 5000);

Tests.registerAsync("DSP convolver : a new impulse fades in over one block", function(next) {
    dspSetup();
    var conv = dspCtx.createNode("convolver", 2, 2);
    var block = dspCtx.bufferSize;
    dspRun(dspSignal("dc", 0, 1), conv, 16, function(input, output) {
        var l = output.l, maxStep = 0, last = l[l.length - 1];
        for (var i = 1; i < l.length; i++) maxStep = Math.max(maxStep, Math.abs(l[i] - l[i - 1]));
        dspClose(last, 0.5, 1e-5, "The new gain");
        Assert(maxStep <= 0.5 / block + 1e-5, "A step of " + maxStep + " (a fade over one block : " + (0.5 / block) + ")");
        next();
    }, function(conv) {
        conv.setImpulse([new Float32Array([1])]);
        setTimeout(function() { conv.setImpulse([new Float32Array([0.5])]); }, 60);
    });
}, 5000);

/* A long impulse (a head and a tail of bigger partitions), checked against a direct convolution */
function dspLongImpulse(seconds) {
    var sr = dspCtx.sampleRate, ir = new Float32Array(Math.round(sr * seconds)), seed = 7;
    for (var i = 0; i < ir.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        ir[i] = (seed / 0x40000000 - 1) * Math.exp(-3 * i / ir.length);
    }
    return ir;
}

function dspCheckConvolution(input, output, ir, last) {
    var x = input.l, y = output.l, err = 0, peak = 0;
    for (var n = y.length - last; n < y.length; n++) {
        var acc = 0;
        for (var j = 0, m = Math.min(ir.length, n + 1); j < m; j++) acc += ir[j] * x[n - j];
        err = Math.max(err, Math.abs(acc - y[n]));
        peak = Math.max(peak, Math.abs(acc));
    }
    return err / peak;
}

Tests.registerAsync("DSP convolver : a long impulse, head and tail", function(next) {
    dspSetup();
    var conv = dspCtx.createNode("convolver", 2, 2);
    var ir = dspLongImpulse(0.8);
    var blocks = Math.ceil(ir.length * 1.3 / dspCtx.bufferSize);
    dspRun(dspSignal("noise", 0, 0.5), conv, blocks, function(input, output) {
        var err = dspCheckConvolution(input, output, ir, 1500);
        Assert(err < 1e-4, "The output differs from the convolution by " + err.toExponential(2) + " of its peak");
        next();
    }, function(conv) {
        conv.setImpulse([ir]);
    });
}, 10000);

Tests.registerAsync("DSP convolver : a long impulse given again and again", function(next) {
    dspSetup();
    var conv = dspCtx.createNode("convolver", 2, 2);
    var ir = dspLongImpulse(0.8);
    var blocks = Math.ceil(ir.length * 1.3 / dspCtx.bufferSize);
    var timer = null, swaps = 0;
    dspRun(dspSignal("noise", 0, 0.5), conv, blocks, function(input, output) {
        clearInterval(timer);
        var err = dspCheckConvolution(input, output, ir, 1500);
        Assert(swaps > 5, "Impulses given : " + swaps);
        Assert(err < 1e-4, "The output differs from the convolution by " + err.toExponential(2) + " of its peak");
        next();
    }, function(conv) {
        conv.setImpulse([ir]);
        timer = setInterval(function() { conv.setImpulse([ir]); swaps++; }, 37);
    });
}, 10000);

Tests.registerAsync("DSP reverb : decays as its RT60, stereo", function(next) {
    dspSetup();
    var rev = dspCtx.createNode("fdn-reverb", 2, 2);
    var sr = dspCtx.sampleRate;
    dspRun(dspSignal("impulse"), rev, Math.ceil(sr * 1.6 / dspCtx.bufferSize), function(input, output) {
        var start = input.l.indexOf(1);
        function energy(from, to) {
            var e = 0;
            for (var i = start + from; i < start + to; i++) e += output.l[i] * output.l[i];
            return e;
        }
        /* Decay between two windows of 100 ms, 0.5 s apart : -30 dB for an RT60 of 1 s */
        var w = Math.round(sr * 0.1);
        var d = 10 * Math.log10(energy(Math.round(sr * 0.9), Math.round(sr * 0.9) + w) / energy(Math.round(sr * 0.4), Math.round(sr * 0.4) + w));
        dspClose(d, -30, 4, "Decay over 0.5 s");
        var lr = 0, ll = 0, rr = 0;
        for (var i = start; i < output.l.length; i++) {
            lr += output.l[i] * output.r[i];
            ll += output.l[i] * output.l[i];
            rr += output.r[i] * output.r[i];
        }
        Assert(Math.abs(lr / Math.sqrt(ll * rr)) < 0.5, "Left and right are too alike");
        Assert(isFinite(ll) && ll > 0, "No tail");
        next();
    }, function(rev) {
        rev.set({ decay: 1, mix: 1, predelay: 0, damping: 20000, modulation: 0 });
    });
}, 8000);

Tests.registerAsync("DSP analyser : levels, loudness, spectrum", function(next) {
    dspSetup();
    var an = dspCtx.createNode("analyser", 2, 2);
    var blocks = Math.ceil(dspCtx.sampleRate * 0.8 / dspCtx.bufferSize);
    dspRun(dspSignal("sine", 1000, 0.5), an, blocks, function(input, output) {
        var m = an.meters;
        dspClose(m.peak, -6.02, 0.1, "Peak");
        dspClose(m.rms, -9.03, 0.1, "RMS");
        dspClose(m.correlation, 1, 0.001, "Correlation");
        /* BS.1770 : a 1 kHz sine at -6 dBFS on 2 channels reads -6 LUFS */
        dspClose(m.lufsM, -6.0, 0.3, "Momentary loudness");

        var spectrum = new Float32Array(4096);
        Assert(an.getSpectrum(spectrum), "getSpectrum");
        var best = 0;
        for (var k = 1; k < spectrum.length; k++) if (spectrum[k] > spectrum[best]) best = k;
        var freq = best * dspCtx.sampleRate / (spectrum.length * 2);
        dspClose(freq, 1000, dspCtx.sampleRate / (spectrum.length * 2), "Frequency of the peak");
        dspClose(spectrum[best], -6.02, 1, "Level of the peak");
        Assert(spectrum[Math.round(best * 3)] < -80, "Leakage far from the peak : " + spectrum[Math.round(best * 3)]);

        var scope = new Float32Array(512);
        Assert(an.getScope(scope, 0, true), "getScope");
        Assert(scope[0] >= 0 && scope[0] < 0.1 && scope[1] > scope[0], "The scope starts at a rising zero crossing");
        next();
    });
}, 5000);

Tests.registerAsync("DSP automation : sample accurate", function(next) {
    dspSetup();
    var eq = dspCtx.createNode("eq", 2, 2);
    var sr = dspCtx.sampleRate;
    dspRun(dspSignal("dc", 0, 1), eq, 40, function(input, output) {
        /* -6.0206 dB from t to t + 0.01 s : exactly round(0.01 * sr) samples at 0.5 */
        var low = 0, first = -1;
        for (var i = 0; i < output.l.length; i++) {
            if (Math.abs(output.l[i] - 0.5) < 1e-4) {
                if (first < 0) first = i;
                low++;
            }
        }
        Assert(first > 0, "The step never came");
        Assert.equal(low, Math.round(0.01 * sr), "Samples at the low value");
        Assert(Math.abs(output.l[first - 1] - 1) < 1e-4, "The value before the step");
        next();
    }, function(eq) {
        /* Not on a block boundary */
        var t = dspCtx.currentTime + 0.1 + 37 / sr;
        eq.setAt("output", 20 * Math.log10(0.5), t);
        eq.setAt("output", 0, t + 0.01);
    });
}, 5000);

Tests.registerAsync("DSP automation : a linear ramp", function(next) {
    dspSetup();
    var eq = dspCtx.createNode("eq", 2, 2);
    var sr = dspCtx.sampleRate;
    var dbLow = -20;
    dspRun(dspSignal("dc", 0, 1), eq, 40, function(input, output) {
        /* The gain in dB goes down linearly : the differences of dB are constant */
        var db = output.l.map(function(v) { return 20 * Math.log10(v); });
        var start = db.findIndex(function(v) { return v < -0.001; });
        var end = db.findIndex(function(v) { return v <= dbLow + 0.001; });
        Assert(start > 0 && end > start, "No ramp : " + start + ", " + end);
        dspClose(end - start + 1, Math.round(0.05 * sr), 2, "Length of the ramp");
        var step = (db[end] - db[start - 1]) / (end - start + 1);
        for (var i = start; i <= end; i++) {
            Assert(Math.abs(db[i] - db[i - 1] - step) < 1e-3, "Not linear at " + i);
        }
        next();
    }, function(eq) {
        var t = dspCtx.currentTime + 0.1;
        eq.rampTo("output", dbLow, t + 0.05, t);
    });
}, 5000);

Tests.registerAsync("DSP stereo-delay : echoes, ping-pong", function(next) {
    dspSetup();
    var d = dspCtx.createNode("stereo-delay", 2, 2);
    var sr = dspCtx.sampleRate;
    var T = Math.round(0.05 * sr);
    dspRun(dspSignal("impulse"), d, Math.ceil(3.5 * T / 512) + 2, function(input, output) {
        var start = input.l.indexOf(1);
        /* The first echo on the left, exactly, nothing on the right */
        dspClose(output.l[start + T], 1, 1e-5, "First echo, left");
        dspClose(output.r[start + T], 0, 1e-5, "First echo, right");
        /* The second one on the right, through the loop filters */
        var r2 = dspPeak(output.r.slice(start + 2 * T - 2, start + 2 * T + 8));
        dspClose(r2, 0.5, 0.06, "Second echo, right");
        dspClose(dspPeak(output.l.slice(start + 2 * T - 2, start + 2 * T + 8)), 0, 1e-4, "Second echo, left");
        Assert(dspPeak(output.l.slice(start + 3 * T - 2, start + 3 * T + 8)) > 0.15, "Third echo, left");
        next();
    }, function(d) {
        d.set({ time: 50, feedback: 0.5, pingpong: 1, mix: 1, tone: 20000, lowcut: 10 });
    });
}, 5000);

Tests.registerAsync("DSP tape-delay : bounded with feedback over 1", function(next) {
    dspSetup();
    var d = dspCtx.createNode("tape-delay", 2, 2);
    dspRun(dspSignal("noise", 0, 0.5), d, 200, function(input, output) {
        var peak = dspPeak(output.l), late = dspPeak(output.l, output.l.length - 4096);
        Assert(peak < 1.5, "Peak : " + peak.toFixed(3));
        Assert(late > 0.05, "Still repeating : " + late.toFixed(3));
        for (var i = 0; i < output.l.length; i++) {
            if (!isFinite(output.l[i])) throw new Error("Not finite at " + i);
        }
        next();
    }, function(d) {
        d.set({ time: 80, feedback: 1.2, drive: 0.5, wow: 1, flutter: 1, mix: 0.5 });
    });
}, 8000);

/* The 7th harmonic of a 5 kHz sine folds back : at 13 kHz with 48 kHz, 9.1 kHz with 44.1 */
function dspAliasRun(factor, done) {
    dspSetup();
    var s = dspCtx.createNode("saturator", 2, 2);
    var sr = dspCtx.sampleRate;
    dspRun(dspSignal("sine", 5000, 0.5), s, Math.ceil(20000 / dspCtx.bufferSize) + 2, function(input, output) {
        var from = output.l.length - 16384 - 16;
        done(dspLevelAt(output.l, 5000, from), dspLevelAt(output.l, Math.abs(sr - 35000), from));
    }, function(s) {
        s.set({ shape: "soft", drive: 12, oversample: factor });
    });
}

Tests.registerAsync("DSP saturator : oversampling removes the aliasing", function(next) {
    dspAliasRun(1, function(f1, a1) {
        dspAliasRun(4, function(f4, a4) {
            dspAliasRun(8, function(f8, a8) {
                Assert(a1 - f1 > -60, "Aliasing without oversampling : " + (a1 - f1).toFixed(1) + " dB");
                Assert(a4 - f4 < -85, "Aliasing at 4x : " + (a4 - f4).toFixed(1) + " dB");
                Assert(a8 - f8 < -85, "Aliasing at 8x : " + (a8 - f8).toFixed(1) + " dB");
                dspClose(f4, f1, 0.5, "The fundamental at 4x");
                next();
            });
        });
    });
}, 15000);

Tests.registerAsync("DSP saturator : latency, dry aligned", function(next) {
    dspSetup();
    var s = dspCtx.createNode("saturator", 2, 2);
    dspRun(dspSignal("sine", 1000, 0.5), s, 20, function(input, output) {
        var lat = s.meter("latency");
        Assert.equal(lat, 31, "Latency at 2x");
        var diff = 0;
        for (var i = 4096; i < output.l.length; i++) {
            diff = Math.max(diff, Math.abs(output.l[i] - input.l[i - lat]));
        }
        Assert(diff < 1e-3, "Mix 0 : the input " + lat + " samples later, off by " + diff);
        next();
    }, function(s) {
        s.set({ oversample: 2, mix: 0, drive: 24 });
    });
}, 5000);

Tests.registerAsync("DSP saturator : tube and bias, even harmonics, no DC", function(next) {
    dspSetup();
    var s = dspCtx.createNode("saturator", 2, 2);
    dspRun(dspSignal("sine", 1000, 0.5), s, 50, function(input, output) {
        var from = output.l.length - 16384 - 16;
        var f = dspLevelAt(output.l, 1000, from), h2 = dspLevelAt(output.l, 2000, from);
        Assert(h2 - f > -40, "Second harmonic : " + (h2 - f).toFixed(1) + " dB");
        var mean = 0;
        for (var i = from; i < from + 16384; i++) mean += output.l[i];
        mean /= 16384;
        Assert(Math.abs(mean) < 0.01, "DC : " + mean);
        var threw = false;
        try { s.set("shape", "nothing"); } catch (e) { threw = true; }
        Assert(threw, "An unknown shape");
        next();
    }, function(s) {
        s.set({ shape: "tube", drive: 12, bias: 0.3 });
    });
}, 5000);

Tests.registerAsync("DSP bitcrusher : levels and hold", function(next) {
    dspSetup();
    var b = dspCtx.createNode("bitcrusher", 2, 2);
    var sr = dspCtx.sampleRate;
    dspRun(dspSignal("noise", 0, 0.9), b, 10, function(input, output) {
        var runs = 0, len = 1, off = 0;
        for (var i = 1000; i < output.l.length; i++) {
            var q = output.l[i] / 0.125;
            off = Math.max(off, Math.abs(q - Math.round(q)));
            if (output.l[i] == output.l[i - 1]) {
                len++;
            } else {
                /* Two holds can give the same step : a multiple of 4 */
                if (len % 4 != 0 && i - len > 1000) runs++;
                len = 1;
            }
        }
        Assert(off < 1e-5, "Not on the 4 bit steps : " + off);
        Assert.equal(runs, 0, "Holds that aren't 4 samples");
        next();
    }, function(b) {
        b.set({ bits: 4, rate: sr / 4 });
    });
}, 5000);

/* A sine at a quarter of the rate, 45 degrees off : its samples are at -3 dB of its true peak */
function dspInterSample(node, done, before) {
    var src = dspSignal("sine", dspCtx.sampleRate / 4, 1);
    src.set("phase", Math.PI / 4);
    dspRun(src, node, 20, done, before);
}

Tests.registerAsync("DSP limiter : true peak", function(next) {
    dspSetup();
    var off = dspCtx.createNode("limiter", 2, 2);
    dspInterSample(off, function(input, output) {
        dspClose(dspPeak(output.l, 4096), Math.SQRT1_2, 1e-3, "Sample peak mode : the samples untouched");
        dspClose(off.meter("truePeak"), 0, 0.2, "Its output true peak (dBTP)");
        dspSetup();
        var on = dspCtx.createNode("limiter", 2, 2);
        dspInterSample(on, function(input, output) {
            var tp = on.meter("truePeak");
            Assert(tp <= -0.9 && tp > -1.5, "True peak mode : output at " + tp.toFixed(2) + " dBTP, ceiling -1");
            dspClose(on.meter("reduction"), 1, 0.3, "Reduction");
            next();
        }, function(on) {
            on.set({ threshold: -1, truePeak: 1 });
        });
    }, function(off) {
        off.set({ threshold: -1 });
    });
}, 8000);

Tests.registerAsync("DSP analyser : true peak", function(next) {
    dspSetup();
    var a = dspCtx.createNode("analyser", 2, 2);
    dspInterSample(a, function() {
        dspClose(a.meter("peak"), -3.01, 0.05, "Sample peak");
        dspClose(a.meter("truePeak"), 0, 0.2, "True peak");
        next();
    });
}, 5000);

Tests.registerAsync("DSP clip : played from its sample, shared by several nodes", function(next) {
    dspSetup();
    var sound = new Float32Array(3000);
    for (var i = 0; i < sound.length; i++) sound[i] = (i + 1) / 4096;

    var first = dspCtx.createNode("clip", 0, 2), second = dspCtx.createNode("clip", 0, 2);
    var probe = dspProbe(24), target = dspCtx.createNode("target", 2, 0);
    first.setSamples([sound, sound.map(function(x) { return -x; })]);
    second.setSamples(first);
    for (var ch = 0; ch < 2; ch++) {
        dspCtx.connect(first.output[ch], probe.input[ch]);
        dspCtx.connect(second.output[ch], probe.input[ch]);
        dspCtx.connect(probe.output[ch], target.input[ch]);
    }

    /* Nothing else plays : what waits for its time makes the graph run */
    var at = dspCtx.currentTime + 2 * dspCtx.bufferSize / dspCtx.sampleRate, gap = 5000;
    first.setAt("play", 1, at);
    second.setAt("play", 1, at + gap / dspCtx.sampleRate);

    var l = [], r = [];
    probe.addEventListener("message", function(ev) {
        Array.prototype.push.apply(l, ev.data.l);
        Array.prototype.push.apply(r, ev.data.r);
        /* The graph stops with the last one that plays */
        var start = l.findIndex(function(x) { return x != 0; });
        if (start < 0 || l.length < start + gap + sound.length) return;
        probe.removeEventListener("message");
        dspCtx.disconnect(probe.output[0], target.input[0]);
        dspCtx.disconnect(probe.output[1], target.input[1]);

        for (var i = 0; i < start + gap + sound.length; i++) {
            var n = i - start, expected = n < 0 ? 0 : sound[n] || (n >= gap ? sound[n - gap] : 0);
            if (l[i] != expected || r[i] != -expected) {
                Assert(false, "Sample " + n + " : " + l[i] + ", " + r[i] + " instead of " + expected);
            }
        }
        next();
    });
}, 5000);

Tests.register("DSP clip : what it refuses", function() {
    dspSetup();
    var clip = dspCtx.createNode("clip", 0, 1), eq = dspCtx.createNode("eq", 2, 2);
    [undefined, 4, [], [1], new Float32Array(0), new Float64Array(4), eq].forEach(function(samples) {
        Assert.throws(function() { clip.setSamples(samples); });
    });
    Assert.throws(function() { clip.setSamples(new Float32Array(4), 0); });
    Assert.throws(function() { eq.setSamples(new Float32Array(4)); });
    Assert.throws(function() { dspCtx.createNode("clip", 1, 1); });
    clip.setSamples(null);
});

Tests.registerAsync("DSP analyser : the spectrum the audio thread keeps", function(next) {
    dspSetup();
    var a = dspCtx.createNode("analyser", 2, 2), bin = 64, bins = 512;
    var kept = new Float32Array(bins), asked = new Float32Array(bins);
    a.keepSpectrum(bins);
    Assert.equal(a.getSpectrum(kept), false, "Nothing was made yet");
    dspRun(dspSignal("sine", bin * dspCtx.sampleRate / (2 * bins), 0.5), a, 8, function() {
        Assert(a.getSpectrum(kept), "It was made");
        dspClose(kept[bin], -6.02, 0.05, "The sine, by the audio thread");
        Assert(a.getSpectrum(asked, -1), "Asked");
        dspClose(asked[bin], -6.02, 0.05, "The sine, by the main thread");
        Assert(Math.max.apply(null, kept.subarray(bin + 8)) < -90, "Nothing else over it");

        a.keepSpectrum(0);
        kept.fill(7);
        Assert(a.getSpectrum(kept) && kept[bin] != 7, "Without one, it's made when it's asked");
        [3, -1, 1, 16384].forEach(function(n) {
            Assert.throws(function() { a.keepSpectrum(n); });
        });
        next();
    });
}, 5000);
