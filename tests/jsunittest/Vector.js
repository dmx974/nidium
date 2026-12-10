/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// Path2D : geometry (bounds, lengths, boolean operations, SVG), and pixels drawn with it.

(function() {

const TRANSPARENT = [0, 0, 0, 0];
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];

// Pixels are read in device pixels, everything else is in logical ones
const RATIO = (function() {
    var ctx = new Canvas(10, 10).getContext("2d");
    ctx.fillRect(0, 0, 10, 10);
    return ctx.getImageData(15, 15, 1, 1).data[3] ? 2 : 1;
})();

function create(width, height) {
    var ctx = new Canvas(width || 100, height || 100).getContext("2d");
    ctx.fillStyle = "red";
    ctx.strokeStyle = "blue";
    return ctx;
}

function pixel(ctx, x, y) {
    return Array.from(ctx.getImageData(x * RATIO, y * RATIO, 1, 1).data);
}

function assertPixel(ctx, x, y, expected, msg) {
    var actual = pixel(ctx, x, y);
    for (var i = 0; i < 4; i++) {
        Assert(Math.abs(actual[i] - expected[i]) <= 3,
            (msg || "pixel") + " at " + x + "x" + y + " : expected " + expected + " but got " + actual);
    }
}

function assertClose(actual, expected, tolerance, msg) {
    Assert(Math.abs(actual - expected) <= tolerance,
        (msg || "value") + " : expected " + expected + " (+/- " + tolerance + ") but got " + actual);
}

function assertBounds(path, x, y, width, height, tolerance, msg) {
    var b = path.getBounds();
    tolerance = tolerance || 0;
    assertClose(b.x, x, tolerance, (msg || "bounds") + " x");
    assertClose(b.y, y, tolerance, (msg || "bounds") + " y");
    assertClose(b.width, width, tolerance, (msg || "bounds") + " width");
    assertClose(b.height, height, tolerance, (msg || "bounds") + " height");
    Assert.equal(b.right, b.x + b.width, "right");
    Assert.equal(b.bottom, b.y + b.height, "bottom");
}

function square(x, y, size) {
    var p = new Path2D();
    p.rect(x, y, size, size);
    return p;
}

// {{{ Geometry
Tests.register("Path2D construction", function() {
    var p = new Path2D();
    Assert(p instanceof Path2D);
    Assert.strictEqual(p.isEmpty(), true, "a new path is empty");
    Assert.strictEqual(p.getLength(), 0, "an empty path has no length");

    p.moveTo(10, 20);
    p.lineTo(110, 20);
    p.lineTo(110, 70);
    p.closePath();
    Assert.strictEqual(p.isEmpty(), false);
    assertBounds(p, 10, 20, 100, 50);

    // A copy doesn't change with the original
    var copy = new Path2D(p);
    p.lineTo(500, 500);
    assertBounds(copy, 10, 20, 100, 50, 0, "copy");

    // lineTo() without current point starts the path there
    var q = new Path2D();
    q.lineTo(5, 5);
    q.lineTo(15, 5);
    assertBounds(q, 5, 5, 10, 0);
});

Tests.register("Path2D SVG syntax", function() {
    var p = new Path2D("M10 10 L90 10 L90 90 Z");
    assertBounds(p, 10, 10, 80, 80);
    // Skia writes the line that closes the contour
    Assert.equal(p.toSVGString(), "M10 10L90 10L90 90L10 10Z");

    // Relative commands, curves and arcs, then the round trip
    var d = "m 20 20 h 60 v 60 c -10 10 -50 10 -60 0 q -10 -30 0 -60 z " +
            "M 120 50 a 30 20 0 1 0 60 0 a 30 20 0 1 0 -60 0";
    var svg = new Path2D(d);
    var again = new Path2D(svg.toSVGString());
    Assert.equal(again.toSVGString(), svg.toSVGString(), "round trip");
    var b1 = svg.getBounds(), b2 = again.getBounds();
    ["x", "y", "width", "height"].forEach(function(k) {
        assertClose(b2[k], b1[k], 0.01, "round trip " + k);
    });
    assertClose(b1.x, 15, 0.01, "left of the quadratic curve (tight bounds)");
    assertClose(b1.x + b1.width, 180, 0.01, "right of the arcs");

    // An invalid string gives an empty path, as browsers do
    Assert.strictEqual(new Path2D("M 10 nope").isEmpty(), true, "invalid SVG");
});

Tests.register("Path2D shapes", function() {
    var circle = new Path2D();
    circle.arc(50, 50, 40, 0, Math.PI * 2);
    assertBounds(circle, 10, 10, 80, 80, 0.01, "circle");
    assertClose(circle.getLength(), 2 * Math.PI * 40, 0.5, "circumference");

    var ellipse = new Path2D();
    ellipse.ellipse(50, 50, 40, 20, 0, 0, Math.PI * 2);
    assertBounds(ellipse, 10, 30, 80, 40, 0.01, "ellipse");

    var rotated = new Path2D();
    rotated.ellipse(50, 50, 40, 20, Math.PI / 2, 0, Math.PI * 2);
    assertBounds(rotated, 30, 10, 40, 80, 0.01, "rotated ellipse");

    // Half a circle, clockwise from 0 to PI : the lower half
    var half = new Path2D();
    half.arc(50, 50, 40, 0, Math.PI);
    assertBounds(half, 10, 50, 80, 40, 0.01, "half circle");
    var top = new Path2D();
    top.arc(50, 50, 40, 0, Math.PI, true);
    assertBounds(top, 10, 10, 80, 40, 0.01, "half circle, anticlockwise");

    var rr = new Path2D();
    rr.roundRect(0, 0, 100, 50, 10);
    assertBounds(rr, 0, 0, 100, 50, 0.01, "roundRect");
    Assert.strictEqual(rr.isPointInPath(1, 1), false, "rounded corner");
    Assert.strictEqual(rr.isPointInPath(50, 25), true, "inside the rounded rectangle");
    var corners = new Path2D();
    corners.roundRect(0, 0, 100, 100, [0, 40, 0, 40]);
    Assert.strictEqual(corners.isPointInPath(1, 1), true, "square top left corner");
    Assert.strictEqual(corners.isPointInPath(99, 1), false, "round top right corner");

    var arcTo = new Path2D();
    arcTo.moveTo(0, 0);
    arcTo.arcTo(100, 0, 100, 100, 20);
    arcTo.lineTo(100, 100);
    assertBounds(arcTo, 0, 0, 100, 100, 0.01, "arcTo");
    assertClose(arcTo.getLength(), 80 + Math.PI * 10 + 80, 0.5, "arcTo length");

    Assert.throws(function() { new Path2D().arc(0, 0, -1, 0, 1); }, "negative radius");
});

Tests.register("Path2D fill rules and hit tests", function() {
    var p = square(0, 0, 100);
    p.addPath(square(25, 25, 50));
    Assert.strictEqual(p.isPointInPath(50, 50), true, "nonzero");
    Assert.strictEqual(p.isPointInPath(50, 50, "evenodd"), false, "evenodd");
    Assert.strictEqual(p.isPointInPath(10, 50, "evenodd"), true, "evenodd, in the ring");
    Assert.strictEqual(p.isPointInPath(150, 50), false, "outside");

    var line = new Path2D("M0 0 L100 0");
    Assert.strictEqual(line.isPointInStroke(50, 4, 10), true, "in a stroke of 10");
    Assert.strictEqual(line.isPointInStroke(50, 6, 10), false, "out of a stroke of 10");
    Assert.strictEqual(line.isPointInStroke(50, 0.4), true, "in a stroke of 1");

    Assert.throws(function() { p.isPointInPath(1, 1, "nope"); }, "invalid rule");
});

Tests.register("Path2D addPath and transformed", function() {
    var p = square(0, 0, 10);
    p.addPath(square(0, 0, 10), [1, 0, 0, 1, 100, 50]);
    assertBounds(p, 0, 0, 110, 60);

    var q = new Path2D();
    q.addPath(square(0, 0, 10), {a: 2, b: 0, c: 0, d: 3, e: 5, f: 0});
    assertBounds(q, 5, 0, 20, 30);

    var t = square(0, 0, 10).transformed(1, 0, 0, 1, -5, -5);
    assertBounds(t, -5, -5, 10, 10);
});

Tests.register("Path2D boolean operations", function() {
    var a = square(0, 0, 100), b = square(50, 0, 100);
    var inside = function(p, x, y) { return p.isPointInPath(x, y); };

    var union = a.op(b, "union");
    assertBounds(union, 0, 0, 150, 100, 0.001, "union");
    assertClose(union.getLength(), 500, 0.01, "perimeter of the union");
    Assert(inside(union, 25, 50) && inside(union, 75, 50) && inside(union, 125, 50), "union");

    var inter = a.op(b, "intersect");
    assertBounds(inter, 50, 0, 50, 100, 0.001, "intersect");
    Assert(!inside(inter, 25, 50) && inside(inter, 75, 50) && !inside(inter, 125, 50), "intersect");

    var diff = a.op(b, "difference");
    assertBounds(diff, 0, 0, 50, 100, 0.001, "difference");
    Assert(inside(diff, 25, 50) && !inside(diff, 75, 50), "difference");

    var rdiff = a.op(b, "reverseDifference");
    Assert(!inside(rdiff, 75, 50) && inside(rdiff, 125, 50), "reverseDifference");

    var xor = a.op(b, "xor");
    Assert(inside(xor, 25, 50) && !inside(xor, 75, 50) && inside(xor, 125, 50), "xor (nonzero)");

    // A hole : the result fills with the default rule
    var ring = square(0, 0, 100).op(square(25, 25, 50), "difference");
    Assert(!inside(ring, 50, 50) && inside(ring, 10, 10), "hole");

    // The operands don't change
    assertBounds(a, 0, 0, 100, 100, 0, "a");

    Assert.throws(function() { a.op(b, "merge"); }, "unknown operation");
    Assert.throws(function() { a.op({}, "union"); }, "not a Path2D");
});

Tests.register("Path2D simplify", function() {
    var p = square(0, 0, 100);
    p.addPath(square(50, 50, 100));
    var s = p.simplify();
    assertBounds(s, 0, 0, 150, 150, 0.001);
    // The two squares overlap : their union has a perimeter of 600
    assertClose(s.getLength(), 600, 0.01, "perimeter");
    Assert.strictEqual(s.isPointInPath(75, 75, "evenodd"), true, "overlap filled with evenodd too");
});

Tests.register("Path2D measures", function() {
    var p = new Path2D("M0 0 L100 0 L100 50");
    Assert.equal(p.getLength(), 150);

    var pt = p.getPointAtLength(25);
    Assert.equal(pt.x, 25); Assert.equal(pt.y, 0);
    pt = p.getPointAtLength(125);
    Assert.equal(pt.x, 100); Assert.equal(pt.y, 25);
    pt = p.getPointAtLength(1000);
    Assert.equal(pt.x, 100, "clamped"); Assert.equal(pt.y, 50, "clamped");

    var tan = p.getTangentAtLength(50);
    Assert.equal(tan.x, 1); Assert.equal(tan.y, 0); Assert.equal(tan.angle, 0);
    tan = p.getTangentAtLength(120);
    assertClose(tan.angle, Math.PI / 2, 1e-6, "angle downwards");

    // Several contours : the distance runs through all of them
    var two = new Path2D("M0 0 L10 0 M0 100 L10 100");
    Assert.equal(two.getLength(), 20);
    Assert.equal(two.getPointAtLength(15).y, 100);
});

Tests.register("Path2D trimmed", function() {
    var line = new Path2D("M0 0 L100 0");
    var half = line.trimmed(0, 0.5);
    Assert.equal(half.getLength(), 50);
    assertBounds(half, 0, 0, 50, 0);

    var middle = line.trimmed(0.25, 0.75);
    assertBounds(middle, 25, 0, 50, 0);

    // From 0.75 to the end, then from the start to 0.25
    var wrapped = line.trimmed(0.75, 0.25);
    Assert.equal(wrapped.getLength(), 50);
    Assert.strictEqual(wrapped.isPointInStroke(50, 0), false, "the middle is gone");

    Assert.equal(line.trimmed(0, 1).getLength(), 100);
    Assert.equal(line.trimmed(0.5, 0.5).getLength(), 0);

    var circle = new Path2D();
    circle.arc(0, 0, 50, 0, Math.PI * 2);
    assertClose(circle.trimmed(0, 0.25).getLength(), Math.PI * 25, 0.5, "quarter of a circle");
});

Tests.register("Path2D interpolate", function() {
    var a = new Path2D("M0 0 L100 0 L100 100 Z");
    var b = new Path2D("M0 100 L100 100 L100 200 Z");
    Assert.strictEqual(a.isInterpolatable(b), true);

    var mid = a.interpolate(b, 0.5);
    assertBounds(mid, 0, 50, 100, 100, 1e-4, "halfway");
    assertBounds(a.interpolate(b, 0), 0, 0, 100, 100, 1e-4, "t = 0 is the first path");
    assertBounds(a.interpolate(b, 1), 0, 100, 100, 100, 1e-4, "t = 1 is the second path");

    var other = new Path2D("M0 0 L10 10");
    Assert.strictEqual(a.isInterpolatable(other), false);
    Assert.strictEqual(a.interpolate(other, 0.5), null, "different verbs");
});
// }}}

// {{{ Pixels
Tests.register("Path2D fill() pixels", function() {
    var ctx = create();
    var p = square(10, 10, 30);
    ctx.fill(p);
    assertPixel(ctx, 20, 20, RED, "filled");
    assertPixel(ctx, 50, 50, TRANSPARENT, "outside");

    // The current matrix applies to the path
    ctx.translate(50, 0);
    ctx.fill(p);
    assertPixel(ctx, 70, 20, RED, "translated");
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // The path given doesn't touch the current path
    ctx.beginPath();
    ctx.rect(0, 80, 10, 10);
    ctx.fill(square(80, 80, 10));
    ctx.fillStyle = "blue";
    ctx.fill();
    assertPixel(ctx, 5, 85, BLUE, "current path");
    assertPixel(ctx, 85, 85, RED, "Path2D");

    Assert.throws(function() { ctx.fill(p, "nope"); }, "invalid rule");
    Assert.throws(function() { ctx.fill({}); }, "not a Path2D");
});

Tests.register("Path2D fill rules pixels", function() {
    var ctx = create();
    var p = square(0, 0, 100);
    p.addPath(square(25, 25, 50));
    ctx.fill(p, "evenodd");
    assertPixel(ctx, 50, 50, TRANSPARENT, "evenodd hole");
    assertPixel(ctx, 10, 10, RED, "evenodd ring");

    ctx = create();
    ctx.fill(p);
    assertPixel(ctx, 50, 50, RED, "nonzero");

    // The rule of the current path too
    ctx = create();
    ctx.beginPath();
    ctx.rect(0, 0, 100, 100);
    ctx.rect(25, 25, 50, 50);
    ctx.fill("evenodd");
    assertPixel(ctx, 50, 50, TRANSPARENT, "current path, evenodd");
    assertPixel(ctx, 10, 10, RED, "current path, evenodd ring");
    ctx.fillStyle = "blue";
    ctx.fill();
    assertPixel(ctx, 50, 50, BLUE, "current path, back to nonzero");

    // A boolean operation fills as it looks
    ctx = create();
    ctx.fill(square(0, 0, 100).op(square(25, 25, 50), "difference"));
    assertPixel(ctx, 50, 50, TRANSPARENT, "hole of the difference");
    assertPixel(ctx, 10, 10, RED, "difference");
});

Tests.register("Path2D stroke() pixels", function() {
    var ctx = create();
    ctx.lineWidth = 6;
    ctx.stroke(new Path2D("M10 50 L90 50"));
    assertPixel(ctx, 50, 50, BLUE, "on the line");
    assertPixel(ctx, 50, 45, TRANSPARENT, "above");

    // The width is scaled as the path is
    ctx = create();
    ctx.lineWidth = 6;
    ctx.scale(2, 2);
    ctx.stroke(new Path2D("M5 25 L45 25"));
    assertPixel(ctx, 50, 45, BLUE, "scaled width");
    assertPixel(ctx, 50, 40, TRANSPARENT, "out of the scaled width");

    // A trimmed path draws a part of the stroke
    ctx = create();
    ctx.lineWidth = 4;
    ctx.stroke(new Path2D("M0 50 L100 50").trimmed(0, 0.5));
    assertPixel(ctx, 25, 50, BLUE, "first half");
    assertPixel(ctx, 75, 50, TRANSPARENT, "trimmed half");
});

Tests.register("Path2D clip() pixels", function() {
    var ctx = create();
    var circle = new Path2D();
    circle.arc(50, 50, 30, 0, Math.PI * 2);
    ctx.save();
    ctx.clip(circle);
    ctx.fillRect(0, 0, 100, 100);
    ctx.restore();
    assertPixel(ctx, 50, 50, RED, "in the clip");
    assertPixel(ctx, 5, 5, TRANSPARENT, "out of the clip");
    ctx.fillStyle = "blue";
    ctx.fillRect(0, 0, 10, 10);
    assertPixel(ctx, 5, 5, BLUE, "clip removed by restore()");

    // The clip follows the matrix and survives a surface (getImageData() gives one)
    ctx = create();
    ctx.translate(40, 0);
    ctx.clip(square(0, 0, 20));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillRect(0, 0, 100, 100);
    assertPixel(ctx, 50, 10, RED, "translated clip");
    assertPixel(ctx, 30, 10, TRANSPARENT, "out of the translated clip");
    ctx.fillStyle = "blue";
    ctx.fillRect(0, 0, 100, 100);
    assertPixel(ctx, 50, 10, BLUE, "clip kept");
    assertPixel(ctx, 70, 10, TRANSPARENT, "clip kept, outside");
});

Tests.register("Path2D gradient fill", function() {
    var ctx = create();
    var grad = ctx.createLinearGradient(0, 0, 100, 0);
    grad.addColorStop(0, "red");
    grad.addColorStop(1, "blue");
    ctx.fillStyle = grad;
    ctx.fill(square(0, 0, 100));
    var left = pixel(ctx, 2, 50), right = pixel(ctx, 97, 50);
    Assert(left[0] > 230 && left[2] < 25, "red on the left : " + left);
    Assert(right[2] > 230 && right[0] < 25, "blue on the right : " + right);

    // The gradient is in the coordinates of the application, as the path
    ctx = create();
    grad = ctx.createLinearGradient(0, 0, 50, 0);
    grad.addColorStop(0, "red");
    grad.addColorStop(1, "blue");
    ctx.fillStyle = grad;
    ctx.translate(50, 0);
    ctx.fill(square(0, 0, 50));
    left = pixel(ctx, 52, 25); right = pixel(ctx, 97, 25);
    Assert(left[0] > 220 && left[2] < 35, "red at the left of the translated square : " + left);
    Assert(right[2] > 220 && right[0] < 35, "blue at its right : " + right);
});

Tests.register("Path2D shadow", function() {
    var ctx = create();
    ctx.shadowColor = "blue";
    ctx.shadowOffsetX = 50;
    ctx.shadowBlur = 1;
    ctx.fill(square(10, 10, 30));
    assertPixel(ctx, 25, 25, RED, "shape");
    var shadow = pixel(ctx, 75, 25);
    Assert(shadow[2] > 200 && shadow[0] < 30, "shadow : " + shadow);
});

Tests.register("Path2D isPointInPath() of the context", function() {
    var ctx = create();
    var p = square(10, 10, 20);
    // The point is in device pixels, the path is transformed by the matrix
    Assert.strictEqual(ctx.isPointInPath(p, 15 * RATIO, 15 * RATIO), true, "inside");
    Assert.strictEqual(ctx.isPointInPath(p, 45 * RATIO, 15 * RATIO), false, "outside");
    ctx.translate(30, 0);
    Assert.strictEqual(ctx.isPointInPath(p, 45 * RATIO, 15 * RATIO), true, "inside, translated");
    Assert.strictEqual(ctx.isPointInPath(p, 15 * RATIO, 15 * RATIO), false, "outside, translated");

    var ring = square(0, 0, 100);
    ring.addPath(square(25, 25, 50));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    Assert.strictEqual(ctx.isPointInPath(ring, 50 * RATIO, 50 * RATIO, "evenodd"), false, "evenodd");

    ctx.lineWidth = 10;
    var line = new Path2D("M0 50 L100 50");
    Assert.strictEqual(ctx.isPointInStroke(line, 50 * RATIO, 54 * RATIO), true, "in the stroke");
    Assert.strictEqual(ctx.isPointInStroke(line, 50 * RATIO, 56 * RATIO), false, "out of the stroke");

    // The current path
    ctx.beginPath();
    ctx.moveTo(0, 20);
    ctx.lineTo(100, 20);
    Assert.strictEqual(ctx.isPointInStroke(50 * RATIO, 24 * RATIO), true, "current path, in the stroke");
    Assert.strictEqual(ctx.isPointInStroke(50 * RATIO, 26 * RATIO), false, "current path, out of the stroke");
});
// }}}

})();
