/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerVisual("Canvas.fillRect", function(shot) {
    var c = new Canvas(200, 200);
    var ctx = c.getContext("2d");

    document.canvas.add(c);

    ctx.fillStyle = "blue";
    ctx.fillRect(0, 0, 200, 200);

    shot();
});

Tests.registerVisual("Canvas.left", function(shot) {
    var c = new Canvas(200, 200);
    var ctx = c.getContext("2d");

    document.canvas.add(c);

    ctx.fillStyle = "blue";
    ctx.fillRect(0, 0, 200, 200);
	
	c.left = 20;

	Assert.equal(c.left, 20, "Unexpected left value for canvas");

    shot();
});

Tests.register("Canvas id given to another canvas", function() {
    var first = new Canvas(10, 10), second = new Canvas(10, 10);

    first.id = "canvas-id-twice";
    second.id = "canvas-id-twice";
    Assert.strictEqual(document.getCanvasById("canvas-id-twice"), second);

    // What the first one had isn't its own anymore
    first.id = "canvas-id-other";
    Assert.strictEqual(document.getCanvasById("canvas-id-twice"), second, "the second canvas keeps its id");
    Assert.strictEqual(document.getCanvasById("canvas-id-other"), first);

    second.id = "canvas-id-last";
    Assert(!document.getCanvasById("canvas-id-twice"), "nobody has it anymore");
});

// The exception of the conversion goes to who sets the property (it ended the process)
Tests.register("Canvas properties given what isn't a text", function() {
    var canvas = new Canvas(10, 10), ctx = canvas.getContext("2d");
    var bad = [Symbol("x"), { toString: function() { throw new TypeError("no text"); } }];
    var title = window.title;

    ctx.lineCap = "round";

    bad.forEach(function(value) {
        ["shadowColor", "fontStyle", "textBaseline", "textAlign", "fontFamily", "fontFile",
         "globalCompositeOperation", "lineCap", "lineJoin"].forEach(function(name) {
            Assert.throws(function() { ctx[name] = value; }, TypeError, name);
        });

        Assert.throws(function() { canvas.flexBasis = value; }, TypeError, "flexBasis");
        Assert.throws(function() { new Canvas(10, 10).getContext(value); }, TypeError, "getContext()");
        Assert.throws(function() { window.title = value; }, TypeError, "title");
    });

    Assert.throws(function() {
        window.setPosition({ valueOf: function() { throw new TypeError("no number"); } }, 0);
    }, TypeError, "setPosition()");

    Assert.equal(ctx.lineCap, "round");
    Assert.equal(window.title, title);
});

