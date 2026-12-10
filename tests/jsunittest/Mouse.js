/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* window.simulateMouse() and the pointerEvents of the canvases */

function MouseCanvas(parent, left, top, width, height) {
    var c = new Canvas(width, height);
    c.position = "absolute";
    c.left = left;
    c.top = top;
    parent.add(c);
    return c;
}

/* |steps| run one after the other, a few frames apart (the events are delivered by the frame) */
function MouseSteps(steps, end) {
    var i = 0;
    (function step() {
        if (i == steps.length) {
            end();
            return;
        }
        steps[i++]();
        setTimeout(step, 50);
    })();
}

Tests.registerAsync("Mouse simulated click reaches the canvas under it", function(next) {
    var root = document.canvas;
    var a = MouseCanvas(root, 20, 20, 60, 60);
    var got = [];
    a.on("mousedown", function(e) { got.push(["down", e.layerX, e.layerY]); });
    a.on("mouseup", function() { got.push(["up"]); });

    MouseSteps([
        function() { Assert.strictEqual(window.simulateMouse("click", 30, 40), true, "known type"); },
        function() { window.simulateMouse("click", 200, 200); }
    ], function() {
        Assert.equal(JSON.stringify(got), JSON.stringify([["down", 10, 20], ["up"]]), "events of the canvas");
        Assert.strictEqual(window.simulateMouse("nope", 0, 0), false, "unknown type");
        a.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Mouse goes through a canvas without pointerEvents", function(next) {
    var root = document.canvas;
    var below = MouseCanvas(root, 20, 20, 60, 60);
    var over = MouseCanvas(root, 0, 0, 300, 200);
    var child = new Canvas(40, 40);
    child.position = "relative";
    child.left = 200;
    child.top = 100;
    over.add(child);

    var got = [];
    below.on("mousedown", function() { got.push("below"); });
    over.on("mousedown", function(e) { got.push(e.target === child ? "child" : "over"); });

    Assert.strictEqual(over.pointerEvents, true, "pointerEvents by default");
    over.pointerEvents = false;

    MouseSteps([
        function() { window.simulateMouse("click", 40, 40); },
        function() { window.simulateMouse("click", 210, 110); },
        function() {
            Assert.equal(got.join(), "below,child", "through the canvas, not through its child");
            got = [];
            over.pointerEvents = true;
            window.simulateMouse("click", 40, 40);
        }
    ], function() {
        Assert.equal(got.join(), "over", "the canvas above takes it again");
        below.removeFromParent();
        over.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Mouse simulated wheel scrolls a scrollable canvas", function(next) {
    var root = document.canvas;
    var box = MouseCanvas(root, 20, 20, 100, 100);
    box.overflow = false;
    box.scrollableY = true;
    var content = new Canvas(100, 400);
    box.add(content);

    var got = [];
    box.on("scroll", function(e) { got.push(e); });

    MouseSteps([
        function() { window.simulateMouse("wheel", 50, 50, 0, 30); }
    ], function() {
        Assert.equal(got.length, 1, "one scroll event");
        Assert.equal(got[0].relY, 30, "relY of the event");
        Assert.equal(box.scrollTop, 30, "scrolled down by 30");
        box.removeFromParent();
        next();
    });
}, 3000);
