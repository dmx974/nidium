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
