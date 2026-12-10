/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    MIDI input, with the virtual input (no device on the machines of the
    tests) : its messages go the way the ones of a device do.
*/
Tests.register("MIDI.inputs()", function() {
    var inputs = MIDI.inputs();
    Assert(Array.isArray(inputs));
    inputs.forEach(function(i) {
        Assert.equal(typeof i.id, "number");
        Assert.equal(typeof i.name, "string");
    });
    Assert.equal(MIDI.open("no such input"), null);
});

Tests.registerAsync("MIDI virtual input : a message event", function(next) {
    var input = MIDI.open("virtual");
    Assert(input instanceof MIDIInput);
    Assert.equal(input.name, "virtual");
    input.addEventListener("message", function(ev) {
        input.close();
        Assert.equal(ev.data.join(","), "145,60,100");
        Assert.equal(ev.command, 0x90);
        Assert.equal(ev.channel, 1);
        Assert.equal(typeof ev.time, "number");
        Assert(ev.timestamp > 0, "timestamp");
        next();
    });
    input.inject([0x91, 60, 100]);
}, 2000);

Tests.registerAsync("MIDI into a custom node : on its sample", function(next) {
    var dsp = Audio.getContext();
    dsp.volume = 0;
    var sr = dsp.sampleRate;
    var target = dsp.createNode("target", 2, 0);
    var synth = dsp.createNode("custom-source", 0, 2);
    synth.assignProcessor(function(frames, scope) {
        for (var i = 0; i < frames.midi.length; i++) {
            var m = frames.midi[i];
            this.send({ data: m.data, offset: m.offset, time: m.time, block: frames.time });
        }
    });
    dsp.connect(synth.output[0], target.input[0]);
    dsp.connect(synth.output[1], target.input[1]);

    var input = MIDI.open("virtual");
    input.connect(synth);

    var got = [];
    synth.addEventListener("message", function(ev) {
        got.push(ev.data);
        if (got.length < 3) {
            return;
        }
        synth.stop();
        input.close();
        dsp.disconnect(synth.output[0], target.input[0]);
        dsp.disconnect(synth.output[1], target.input[1]);

        got.forEach(function(m) {
            Assert(m.offset >= 0 && m.offset < dsp.bufferSize, "Offset in the block : " + m.offset);
            dspCloseMIDI(m.time, m.block + m.offset / sr, 1e-9, "time is the block plus the offset");
        });
        /* 5 ms apart when they arrived, 5 ms apart in the samples */
        var d = Math.round((got[2].time - got[1].time) * sr);
        Assert(Math.abs(d - Math.round(0.005 * sr)) <= 2, "Samples between the notes : " + d);
        Assert.equal(got[1].data.join(","), "144,64,90");
        Assert.equal(got[2].data.join(","), "128,64,0");
        next();
    });

    function dspCloseMIDI(a, b, tol, what) {
        Assert(Math.abs(a - b) <= tol, what + " : " + a + ", expected " + b);
    }

    synth.play();
    /* The clock of the timestamps : from a first message */
    input.addEventListener("message", function first(ev) {
        input.removeEventListener("message");
        var t0 = ev.timestamp + 200;
        input.inject([0x90, 64, 90], t0);
        input.inject([0x80, 64, 0], t0 + 5);
    });
    setTimeout(function() {
        input.inject([0xB0, 1, 0]);
    }, 300);
}, 5000);
