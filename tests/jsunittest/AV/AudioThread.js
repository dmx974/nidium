/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// This test case is a bit flawed as we are not checking
// that the code runs inside the audio thread. 
// However it will at least check for any crash
Tests.registerAsync("Audio.run", function(next) {
    var dsp = Audio.getContext();

    dsp.run(function() { 
        console.log("hello world");
    });

    setTimeout(function() {
        next();
    }, 1000);

}, 5000);

// The clock of the main thread, on the audio thread : what a node measures compares with the main thread
Tests.registerAsync("Audio thread performance.now()", function(next) {
    var dsp = Audio.getContext();
    var node = dsp.createNode("custom-source", 0, 2);
    var before = performance.now();

    node.addEventListener("message", function(msg) {
        var after = performance.now();
        var data = msg.data;

        Assert.equal(data.type, "function", "performance.now() exists on the audio thread");
        Assert(data.now >= before && data.now <= after,
            "the clock of the main thread : " + before + " <= " + data.now + " <= " + after);
        Assert(data.later >= data.now, "it never goes back");
        Assert.equal(data.origin, performance.timeOrigin, "the same timeOrigin");
        next();
    });

    node.assignSetter(function(key, value) {
        var now = performance.now();
        this.send({ type: typeof performance.now, now: now, later: performance.now(),
                    origin: performance.timeOrigin });
    });
    node.set("now", 1);
}, 5000);
