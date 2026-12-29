/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.register("Audio.getContext()", function() {
    var ctx = Audio.getContext();
    Assert(ctx instanceof AudioContext);
});

Tests.register("AudioContext defaults", function() {
    var ctx = Audio.getContext();

    Assert.equal(ctx.bufferSize, 1024);
    Assert.equal(ctx.channels, 2);
    // The rate of the output device
    Assert(ctx.sampleRate >= 22050 && ctx.sampleRate <= 96000, "sample rate " + ctx.sampleRate);
    Assert(ctx.backend.indexOf("cubeb/") == 0 || ["portaudio", "wasapi", "audiounit"].indexOf(ctx.backend) >= 0, "backend " + ctx.backend);
    // Nothing waits, only what the device takes if it's opened
    Assert(ctx.latency >= 0 && ctx.latency < 1, "latency " + ctx.latency);
    Assert.equal(ctx.underruns, 0);
});

Tests.register("Audio.getContext() with params", function() {
    var ctx = Audio.getContext(1024, 2, 22050);

    Assert(ctx instanceof AudioContext);

    Assert.equal(ctx.bufferSize, 1024);
    Assert.equal(ctx.channels, 2);
    Assert.equal(ctx.sampleRate, 22050);
});

Tests.register("Audio.getContext() with invalid buffer size", function() {
    try {
        var ctx = Audio.getContext(-1024);
    } catch (e) {
        Assert(e.message.indexOf("Unsupported buffer size") == 0);
        return;
    }

    Assert(false, "Exception was expected");
});

Tests.register("Audio.getContext() with invalid channels", function() {
    try {
        var ctx = Audio.getContext(1024, 64);
    } catch (e) {
        Assert(e.message.indexOf("Unsupported channels number") == 0);
        return;
    }

    Assert(false, "Exception was expected");
});

Tests.register("Audio.getContext() with invalid sample rate", function() {
    try {
        var ctx = Audio.getContext(1024, 32, 11025);
    } catch (e) {
        Assert(e.message.indexOf("Unsupported sample rate") == 0);
        return;
    }

    Assert(false, "Exception was expected");
});

Tests.register("AudioContext.disconnect (invalid arguments)", function() {
    var ctx = Audio.getContext();

    Assert.throws(function() { ctx.disconnect({}, {}); });
    Assert.throws(function() { ctx.disconnect(1, 2); });
});

Tests.register("AudioNode.set (index as name)", function() {
    var node = Audio.getContext().createNode("gain", 2, 2);

    Assert.throws(function() { node.set({1: 2}); });
});

Tests.register("AudioContext.latency and underruns", function() {
    var ctx = Audio.getContext(256, 2, 48000);
    var target = ctx.createNode("target", 2, 0);

    // What the graph keeps ready and the latency of the system, in seconds
    Assert.equal(typeof ctx.latency, "number");
    Assert(ctx.latency > 0 && ctx.latency < 1, "Unexpected latency " + ctx.latency);
    Assert.equal(typeof ctx.underruns, "number");
});

// A library reads the context of its application this way: it must not get another one, the nodes of the first would be gone
Tests.register("Audio.getContext() without arguments is the context that exists", function() {
    var ctx = Audio.getContext(256, 2, 48000);

    Assert.equal(ctx.bufferSize, 256);
    Assert.strictEqual(Audio.getContext(), ctx, "no argument");
    Assert.strictEqual(Audio.getContext(0, 2), ctx, "a block size of 0 and the channels it has");
    Assert.strictEqual(Audio.getContext(0, 0, 48000), ctx, "the sample rate it has");
    Assert.equal(Audio.getContext().bufferSize, 256);

    var other = Audio.getContext(512, 2, 48000);
    Assert.notStrictEqual(other, ctx, "another block size is another context");
    Assert.equal(other.bufferSize, 512);
    Assert.strictEqual(Audio.getContext(), other);
});

// With NIDIUM_V8_FLAGS=--expose-gc: the links of a node are native objects of their own, the node deleted them a second time
Tests.register("AudioNode : links collected before their node", function() {
    var ctx = Audio.getContext(256, 2, 48000);
    var nodes = [];

    (function() {
        for (var i = 0; i < 50; i++) {
            var node = ctx.createNode("gain", 2, 2);
            node.input.length = 0;
            node.output.length = 0;
            nodes.push(node);
        }
    })();

    if (typeof gc == "function") {
        gc();
    }

    // Another context: the nodes of the first are deleted
    var other = Audio.getContext(512, 2, 48000);
    var gain = other.createNode("gain", 2, 2);
    Assert.equal(gain.input.length, 2);
    Assert(gain.output[1] instanceof AudioNodeLink);
});
