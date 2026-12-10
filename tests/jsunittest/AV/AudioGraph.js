/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The order of the nodes of the graph, and its loops : a wire that closes a
    loop gives the block of the round before (a delay of one block, as the
    DelayNode of the Web Audio API does), so the loop runs.

    The source plays an impulse (1 on the first sample of its first block),
    "probe" reports the first samples it outputs, block after block.

    Each test takes the context of the moment, and creates its target there :
    the suites before may have created another context (getContext() with
    other parameters), which deletes the nodes of the previous one.
*/
var graphDsp = null;
var graphTarget = null;

function graphSetup() {
    graphDsp = Audio.getContext();
    graphDsp.volume = 0;
    graphTarget = graphDsp.createNode("target", 2, 0);
    return graphDsp;
}

function impulseSource() {
    var source = graphDsp.createNode("custom-source", 0, 1);
    source.assignProcessor(function(frames, scope) {
        var out = frames.data[0];
        out.fill(0);
        if (!this.done) {
            out[0] = 1;
            this.done = true;
        }
    });
    return source;
}

/* A node that passes its input through, and sends its first |count| blocks */
function probeNode(count) {
    var probe = graphDsp.createNode("custom", 1, 1);
    probe.assignProcessor(function(frames, scope) {
        this.blocks = this.blocks || 0;
        if (this.blocks < this.get("count")) {
            var data = frames.data[0];
            var peak = 0, peakAt = -1;
            for (var i = 0; i < data.length; i++) {
                if (Math.abs(data[i]) > peak) {
                    peak = Math.abs(data[i]);
                    peakAt = i;
                }
            }
            this.send({ block: this.blocks, first: data[0], peak: peak, peakAt: peakAt, size: data.length });
        }
        this.blocks++;
    });
    probe.set("count", count);
    return probe;
}

function scaleNode(factor) {
    var node = graphDsp.createNode("custom", 1, 1);
    node.assignProcessor(function(frames, scope) {
        var data = frames.data[0];
        var factor = this.get("factor");
        for (var i = 0; i < data.length; i++) {
            data[i] *= factor;
        }
    });
    node.set("factor", factor);
    return node;
}

/* Collect the messages of |probe| until |count| blocks arrived */
function collect(probe, count, done) {
    var blocks = [];
    probe.addEventListener("message", function(ev) {
        blocks.push(ev.data);
        if (blocks.length == count) {
            probe.removeEventListener("message");
            done(blocks);
        }
    });
}

Tests.registerAsync("AudioGraph loop without delay node : one block of delay", function(next) {
    var dsp = graphSetup();
    var target = graphTarget;
    var source = impulseSource();
    var probe = probeNode(4);
    var half = scaleNode(0.5);

    // source -> probe -> target, and probe -> half -> probe
    dsp.connect(source.output[0], probe.input[0]);
    dsp.connect(probe.output[0], target.input[0]);
    dsp.connect(probe.output[0], half.input[0]);
    dsp.connect(half.output[0], probe.input[0]);

    collect(probe, 4, function(blocks) {
        source.stop();
        dsp.disconnect(source.output[0], probe.input[0]);
        dsp.disconnect(probe.output[0], target.input[0]);
        dsp.disconnect(probe.output[0], half.input[0]);
        dsp.disconnect(half.output[0], probe.input[0]);

        // The impulse, then what came back through the loop, one block later each time
        var expected = [1, 0.5, 0.25, 0.125];
        for (var i = 0; i < 4; i++) {
            Assert(Math.abs(blocks[i].first - expected[i]) < 1e-6,
                "Block " + i + " starts with " + blocks[i].first + ", expected " + expected[i]);
            Assert.equal(blocks[i].peakAt, 0, "Block " + i + " has its peak at " + blocks[i].peakAt);
        }
        next();
    });

    source.play();
}, 5000);

Tests.registerAsync("AudioGraph loop with a delay node", function(next) {
    var dsp = graphSetup();
    var target = graphTarget;
    var source = impulseSource();
    var probe = probeNode(40);
    var delay = dsp.createNode("delay", 1, 1);
    var gain = dsp.createNode("gain", 1, 1);

    delay.set("delay", 20);     // ms
    delay.set("wet", 1);
    delay.set("feedback", 0);
    gain.set("gain", 0.5);

    // source -> probe -> target, and probe -> delay -> gain -> probe
    dsp.connect(source.output[0], probe.input[0]);
    dsp.connect(probe.output[0], target.input[0]);
    dsp.connect(probe.output[0], delay.input[0]);
    dsp.connect(delay.output[0], gain.input[0]);
    dsp.connect(gain.output[0], probe.input[0]);

    collect(probe, 40, function(blocks) {
        source.stop();
        dsp.disconnect(source.output[0], probe.input[0]);
        dsp.disconnect(probe.output[0], target.input[0]);
        dsp.disconnect(probe.output[0], delay.input[0]);
        dsp.disconnect(delay.output[0], gain.input[0]);
        dsp.disconnect(gain.output[0], probe.input[0]);

        // The loop runs : every block arrives, finite, and what was played comes back (and fades)
        Assert.equal(blocks[0].first, 1, "The impulse");
        var back = 0;
        for (var i = 0; i < blocks.length; i++) {
            Assert(isFinite(blocks[i].peak) && blocks[i].peak <= 1, "Block " + i + " : peak " + blocks[i].peak);
            if (i > 0 && blocks[i].peak > 0) back++;
        }
        Assert(back > 0, "Nothing came back through the loop");
        Assert(blocks[blocks.length - 1].peak < 0.5, "The loop doesn't fade : " + blocks[blocks.length - 1].peak);
        next();
    });

    source.play();
}, 5000);

Tests.registerAsync("AudioGraph a node mixing two branches runs once per block", function(next) {
    // source -> a -> mix, source -> b -> mix : mix gets both, once
    var dsp = graphSetup();
    var target = graphTarget;
    var source = impulseSource();
    var a = scaleNode(0.25);
    var b = scaleNode(0.5);
    var probe = probeNode(2);

    dsp.connect(source.output[0], a.input[0]);
    dsp.connect(source.output[0], b.input[0]);
    dsp.connect(a.output[0], probe.input[0]);
    dsp.connect(b.output[0], probe.input[0]);
    dsp.connect(probe.output[0], target.input[0]);

    collect(probe, 2, function(blocks) {
        source.stop();
        dsp.disconnect(source.output[0], a.input[0]);
        dsp.disconnect(source.output[0], b.input[0]);
        dsp.disconnect(a.output[0], probe.input[0]);
        dsp.disconnect(b.output[0], probe.input[0]);
        dsp.disconnect(probe.output[0], target.input[0]);

        Assert(Math.abs(blocks[0].first - 0.75) < 1e-6, "The mix starts with " + blocks[0].first);
        Assert.equal(blocks[1].peak, 0, "The second block isn't silent");
        next();
    });

    source.play();
}, 5000);

/*
    Wires removed leave holes in the slots of a node : a node destroyed must
    still unlink every wire to it, or the others keep a pointer to it (a
    crash at the teardown of the context, after many nodes were created,
    wired and unwired).
*/
Tests.registerAsync("AudioGraph many nodes wired and unwired, then the context destroyed", function(next) {
    var dsp = Audio.getContext(1024, 2);
    dsp.volume = 0;
    var target = dsp.createNode("target", 2, 0);
    var types = ["gain", "eq", "filter", "chorus"];
    var nodes = [], wires = [], seed = 7;
    function rnd(n) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % n;
    }
    for (var i = 0; i < 200; i++) {
        nodes.push(dsp.createNode(types[i % types.length], 2, 2));
    }
    /* Several inputs per node, so that removing some leaves holes before the others */
    for (var i = 0; i < 600; i++) {
        var a = nodes[rnd(nodes.length)], b = nodes[rnd(nodes.length)], ch = rnd(2);
        if (a === b) continue;
        try {
            dsp.connect(a.output[ch], b.input[ch]);
            wires.push([a.output[ch], b.input[ch]]);
        } catch (e) {
            /* A full input */
        }
    }
    dsp.connect(nodes[0].output[0], target.input[0]);
    dsp.connect(nodes[0].output[1], target.input[1]);
    for (var i = 0; i < wires.length; i += 2) {
        dsp.disconnect(wires[i][0], wires[i][1]);
    }
    setTimeout(function() {
        /* Other parameters : the context and all its nodes are destroyed */
        graphSetup();
        Assert(typeof graphDsp.createNode === "function", "A new context");
        next();
    }, 200);
}, 10000);
