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

function assertColor(actual, expected, msg) {
    for (var i = 0; i < 4; i++) {
        Assert(Math.abs(actual[i] - expected[i]) <= 3,
            msg + " : expected " + expected + " but got " + actual);
    }
}

function pixel(ctx, x, y) {
    return Array.from(ctx.getImageData(x * RATIO, y * RATIO, 1, 1).data);
}

function assertPixel(ctx, x, y, expected, msg) {
    assertColor(pixel(ctx, x, y), expected, (msg || "pixel") + " at " + x + "x" + y);
}

// Call |callback| with a function that returns the color of a pixel of the window
function readScreen(callback) {
    // The first call only enables the readback
    document.getScreenData();
    setTimeout(function() {
        var screen = document.getScreenData();
        callback(function(x, y) {
            var i = (y * RATIO * screen.width + x * RATIO) * 4;
            return Array.from(screen.data.slice(i, i + 4));
        });
    }, 150);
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
// Twice the signed area of the contour |c| (or of the triangles) of a tessellation
function tessArea(t, c) {
    var pts = t.points, a = 0;
    if (c === undefined) {
        for (var i = 0; i < t.indices.length; i += 3) {
            var p = t.indices[i] * 2, q = t.indices[i + 1] * 2, r = t.indices[i + 2] * 2;
            a += (pts[q] - pts[p]) * (pts[r + 1] - pts[p + 1]) - (pts[r] - pts[p]) * (pts[q + 1] - pts[p + 1]);
        }
        return a;
    }
    var start = t.contours[c * 2], count = t.contours[c * 2 + 1];
    for (var k = 0, j = count - 1; k < count; j = k++) {
        var u = (start + j) * 2, v = (start + k) * 2;
        a += pts[u] * pts[v + 1] - pts[v] * pts[u + 1];
    }
    return a;
}

Tests.register("Path2D flattened and tessellate", function() {
    // A square : 4 points, 2 triangles, clockwise on screen (positive area)
    var t = new Path2D("M0 0 L10 0 L10 10 L0 10 Z").tessellate();
    Assert(t.points instanceof Float32Array && t.indices instanceof Uint32Array && t.contours instanceof Uint32Array);
    Assert.equal(t.points.length, 8, "4 points");
    Assert.deepEqual(Array.from(t.contours), [0, 4]);
    Assert.equal(t.indices.length, 6, "2 triangles");
    assertClose(tessArea(t, 0), 200, 0.001, "contour area");
    assertClose(tessArea(t), 200, 0.001, "triangles area");

    // The same square drawn the other way : still clockwise
    t = new Path2D("M0 0 L0 10 L10 10 L10 0 Z").tessellate();
    assertClose(tessArea(t, 0), 200, 0.001, "reversed contour area");

    // A hole : the outer contour clockwise, the hole counterclockwise, no triangle in the hole
    t = new Path2D("M0 0 H10 V10 H0 Z M3 3 V7 H7 V3 Z").tessellate();
    Assert.equal(t.contours.length, 4, "2 contours");
    var areas = [tessArea(t, 0), tessArea(t, 1)].sort(function(a, b) { return a - b; });
    assertClose(areas[0], -32, 0.001, "hole");
    assertClose(areas[1], 200, 0.001, "outer");
    assertClose(tessArea(t), 168, 0.001, "triangles of the ring");

    // Overlapping contours (nonzero) : their union, the even-odd rule : the overlap is out
    var two = "M0 0 H10 V10 H0 Z M5 0 H15 V10 H5 Z";
    assertClose(tessArea(new Path2D(two).tessellate()), 300, 0.001, "union");
    var p = new Path2D(two);
    t = p.op(new Path2D(), "union").tessellate();
    assertClose(tessArea(t), 300, 0.001, "union after op()");

    // A circle : close to pi r^2, within the tolerance
    var c = new Path2D();
    c.arc(0, 0, 50, 0, Math.PI * 2);
    t = c.tessellate(0.1);
    var exact = 2 * Math.PI * 2500;
    Assert(Math.abs(tessArea(t) - exact) / exact < 0.005, "circle area " + tessArea(t) / 2);
    Assert(t.points.length / 2 > 40, "enough points : " + t.points.length / 2);
    var coarse = c.tessellate(5);
    Assert(coarse.points.length < t.points.length, "a bigger tolerance gives fewer points");

    // flattened() : lines only, the same shape
    var flat = c.flattened(0.1);
    Assert(!/[CQA]/.test(flat.toSVGString()), "no curve left");
    assertClose(flat.getBounds().width, 100, 0.01, "width of the flattened circle");

    // Nothing to fill
    t = new Path2D("M0 0 L10 10").tessellate();
    Assert.equal(t.indices.length, 0, "a line has no triangle");

    // stroked() : the outline of the stroke, as a shape
    var line = new Path2D("M0 0 L100 0");
    assertClose(tessArea(line.stroked(10).tessellate()), 2000, 0.01, "butt stroke");
    var round = tessArea(line.stroked(10, "round", "round").tessellate(0.01)) / 2;
    assertClose(round, 1000 + Math.PI * 25, 0.5, "round caps");
    var square = tessArea(line.stroked(10, "miter", "square").tessellate()) / 2;
    assertClose(square, 1100, 0.01, "square caps");
    // A closed stroke that overlaps itself is one area
    var ring = new Path2D("M0 0 H40 V40 H0 Z").stroked(4);
    assertClose(tessArea(ring.tessellate()) / 2, 44 * 44 - 36 * 36, 0.01, "stroke of a square");
});

// Volume of a closed mesh (divergence theorem), and the triangles whose winding disagrees with their normals
function meshCheck(m) {
    var P = m.positions, N = m.normals, I = m.indices, volume = 0, wrong = 0;
    for (var i = 0; i < I.length; i += 3) {
        var a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
        var ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        var vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        volume += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
                   P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
                   P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
        var sx = N[a] + N[b] + N[c], sy = N[a + 1] + N[b + 1] + N[c + 1], sz = N[a + 2] + N[b + 2] + N[c + 2];
        if (nx * sx + ny * sy + nz * sz <= 0 && Math.hypot(nx, ny, nz) > 1e-6) wrong++;
    }
    return { volume: volume, wrong: wrong };
}

Tests.register("Extrude a Path2D", function() {
    var Extrude = require("Extrude");

    // A square without bevel : 2 faces of 4 points, 4 sides of 2 x 2 points
    var m = Extrude.mesh(new Path2D("M0 0 H10 V10 H0 Z"), { depth: 4 });
    Assert.equal(m.vertexCount, 24, "vertices");
    Assert.equal(m.triangleCount, 12, "triangles");
    Assert.equal(m.positions.length, 72);
    Assert.equal(m.uvs.length, 48);
    var c = meshCheck(m);
    assertClose(c.volume, 400, 1e-3, "volume");
    Assert.equal(c.wrong, 0, "windings follow the normals");
    // y up : the path from y 0 to 10 goes from 0 to -10
    assertClose(m.bounds.min[1], -10, 1e-6, "min y");
    assertClose(m.bounds.max[2], 2, 1e-6, "front face");

    // Centered
    m = Extrude.mesh("M0 0 H10 V10 H0 Z", { depth: 4, center: true, scale: 2 });
    assertClose(m.bounds.min[0], -10, 1e-6, "centered and scaled x");
    assertClose(m.bounds.max[1], 10, 1e-6, "centered and scaled y");

    // A hole
    c = meshCheck(Extrude.mesh(new Path2D("M0 0 H10 V10 H0 Z M3 3 V7 H7 V3 Z"), { depth: 4 }));
    assertClose(c.volume, 84 * 4, 1e-3, "volume of the ring");
    Assert.equal(c.wrong, 0, "windings of the ring");

    // A bevel : the same depth, a little less volume, the normals still right
    m = Extrude.mesh(new Path2D("M0 0 H10 V10 H0 Z"), { depth: 4, bevel: 1, bevelSegments: 4 });
    c = meshCheck(m);
    Assert(c.volume < 400 && c.volume > 340, "volume with a bevel : " + c.volume);
    Assert.equal(c.wrong, 0, "windings with a bevel");
    var maxZ = -Infinity, minZ = Infinity;
    for (var i = 2; i < m.positions.length; i += 3) {
        maxZ = Math.max(maxZ, m.positions[i]);
        minZ = Math.min(minZ, m.positions[i]);
    }
    assertClose(maxZ, 2, 1e-6, "front with a bevel");
    assertClose(minZ, -2, 1e-6, "back with a bevel");

    // A disc : close to pi r^2 h, smooth sides (normals along the radius)
    var disc = new Path2D();
    disc.arc(0, 0, 50, 0, Math.PI * 2);
    m = Extrude.mesh(disc, { depth: 10, tolerance: 0.05 });
    c = meshCheck(m);
    var exact = Math.PI * 2500 * 10;
    Assert(Math.abs(c.volume - exact) / exact < 0.005, "volume of the cylinder " + c.volume);
    Assert.equal(c.wrong, 0, "windings of the cylinder");
    // A vertex of the side : its normal is along the radius
    var last = m.vertexCount - 1;
    var px = m.positions[last * 3], py = m.positions[last * 3 + 1];
    var nx = m.normals[last * 3], ny = m.normals[last * 3 + 1];
    assertClose((px * nx + py * ny) / Math.hypot(px, py), 1, 0.01, "radial normal");

    // merge()
    var both = Extrude.merge([Extrude.mesh("M0 0 H10 V10 H0 Z", { depth: 4 }), Extrude.mesh("M20 0 H30 V10 H20 Z", { depth: 4 })]);
    Assert.equal(both.vertexCount, 48);
    assertClose(meshCheck(both).volume, 800, 1e-3, "volume of the two");
    assertClose(both.bounds.max[0], 30, 1e-6, "bounds of the two");
});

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

/*
    A canvas gets the surface of a canvas of the same size that was destroyed
    (SurfaceCache): the clip that one set without save() must not follow, or
    the clear and the draws of the new canvas are clipped (old pixels stay).
*/
Tests.registerAsync("Path2D clip doesn't follow a recycled surface", function(next) {
    var N = 77, tries = 0;
    function count(ctx) {
        var d = ctx.getImageData(0, 0, N * RATIO, N * RATIO).data, blue = 0;
        for (var i = 0; i < d.length; i += 4) {
            if (d[i + 2] > 200 && d[i] < 50 && d[i + 3] > 200) blue++;
        }
        return blue;
    }
    (function() {
        var old = create(N, N);
        old.beginPath();
        old.rect(0, 0, 10, 10);
        old.clip();
        old.fillRect(0, 0, N, N);
    })();
    // The surface is free once the old canvas is collected : try a few times
    function attempt() {
        var ctx = create(N, N);
        ctx.fillStyle = "blue";
        ctx.fillRect(0, 0, N, N);
        Assert.equal(count(ctx), N * N * RATIO * RATIO, "a new canvas filled entirely (try " + tries + ")");
        if (++tries < 4) setTimeout(attempt, 400); else next();
    }
    setTimeout(attempt, 200);
}, 10000);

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

// {{{ SVG images
var svgCount = 0;

// Load an SVG document as an Image
function loadSVG(text, callback) {
    var name = "vector_test_" + (svgCount++) + ".svg";
    var file = new File(name);
    file.openSync("w+");
    file.writeSync(text);
    file.closeSync();

    var img = new Image();
    img.onload = function() {
        file.rm();
        callback(img);
    };
    img.onerror = function(ev) {
        file.rm();
        callback(null, ev.error);
    };
    img.src = name;
}

const HALVES = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
    '<rect width="5" height="10" fill="red"/><rect x="5" width="5" height="10" fill="#0000ff"/></svg>';

Tests.registerAsync("SVG image size", function(next) {
    loadSVG('<?xml version="1.0"?>\n<!-- a comment -->\n<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>', function(img, err) {
        Assert(img, "width & height : " + err);
        Assert.equal(img.width, 40);
        Assert.equal(img.height, 20);
        loadSVG(HALVES.replace('viewBox="0 0 10 10"', 'viewBox="0 0 30 15"'), function(img, err) {
            Assert(img, "viewBox : " + err);
            Assert.equal(img.width, 30, "width of the viewBox");
            Assert.equal(img.height, 15, "height of the viewBox");
            loadSVG('<svg xmlns="http://www.w3.org/2000/svg" width="60" viewBox="0 0 30 15"/>', function(img, err) {
                Assert(img, "width & viewBox : " + err);
                Assert.equal(img.width, 60);
                Assert.equal(img.height, 30, "height from the ratio of the viewBox");
                loadSVG('<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>', function(img, err) {
                    Assert(img, "no size : " + err);
                    Assert.equal(img.width, 300, "default width");
                    Assert.equal(img.height, 150, "default height");
                    loadSVG('<svg><rect></svg>', function(img, err) {
                        Assert.strictEqual(img, null, "malformed XML gives an error");
                        next();
                    });
                });
            });
        });
    });
}, 5000);

Tests.registerAsync("SVG image drawn as vector", function(next) {
    loadSVG(HALVES, function(img, err) {
        Assert(img, err);
        Assert.equal(img.width, 10);
        var ctx = create();
        // Ten times bigger : the edge between the halves stays sharp
        ctx.drawImage(img, 0, 0, 100, 100);
        assertPixel(ctx, 48, 50, RED, "left half, next to the edge");
        assertPixel(ctx, 51, 50, BLUE, "right half, next to the edge");
        assertPixel(ctx, 2, 2, RED, "corner");

        // drawImage(img, x, y) : its own size
        ctx = create();
        ctx.drawImage(img, 20, 20);
        assertPixel(ctx, 22, 25, RED, "natural size");
        assertPixel(ctx, 28, 25, BLUE, "natural size, right half");
        assertPixel(ctx, 32, 25, TRANSPARENT, "out of the image");

        // A part of the image : the right half, scaled
        ctx = create();
        ctx.drawImage(img, 5, 0, 5, 10, 0, 0, 100, 100);
        assertPixel(ctx, 2, 50, BLUE, "source rectangle");
        assertPixel(ctx, 97, 50, BLUE, "source rectangle, other side");

        // Through the matrix
        ctx = create();
        ctx.scale(4, 4);
        ctx.drawImage(img, 0, 0);
        assertPixel(ctx, 19, 20, RED, "scaled by the matrix");
        assertPixel(ctx, 21, 20, BLUE, "scaled by the matrix, right half");
        assertPixel(ctx, 41, 20, TRANSPARENT, "scaled by the matrix, outside");

        // globalAlpha applies to the whole image
        ctx = create();
        ctx.globalAlpha = 0.5;
        ctx.drawImage(img, 0, 0, 100, 100);
        var p = pixel(ctx, 25, 50);
        Assert(Math.abs(p[3] - 128) < 4 && p[0] > 250, "half transparent : " + p);

        // Its pixels, for what needs them (patterns, getImageData...)
        ctx = create();
        ctx.fillStyle = ctx.createPattern(img, "repeat");
        ctx.fillRect(0, 0, 100, 100);
        assertPixel(ctx, 2, 5, RED, "pattern");
        assertPixel(ctx, 7, 5, BLUE, "pattern, right half");
        assertPixel(ctx, 12, 5, RED, "pattern, repeated");
        next();
    });
}, 5000);

Tests.registerAsync("SVG features", function(next) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' +
        '<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="0">' +
        '<stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>' +
        '<rect width="100" height="40" fill="url(#g)"/>' +
        '<g transform="translate(50 70)"><circle r="20" fill="none" stroke="#00ff00" stroke-width="4"/></g>' +
        '<path d="M0 90 L10 90 L10 100 Z" fill="black" fill-opacity="0.5"/>' +
        '<text x="60" y="98" font-size="12" fill="black">Hi &amp; bye</text>' +
        '<![CDATA[ignored]]></svg>';

    loadSVG(svg, function(img, err) {
        Assert(img, err);
        var ctx = create();
        ctx.drawImage(img, 0, 0);
        var left = pixel(ctx, 2, 20), right = pixel(ctx, 97, 20);
        Assert(left[0] > 230 && left[2] < 25, "gradient, red side : " + left);
        Assert(right[2] > 230 && right[0] < 25, "gradient, blue side : " + right);
        assertPixel(ctx, 50, 50, [0, 255, 0, 255], "stroked circle, transformed group");
        assertPixel(ctx, 50, 70, TRANSPARENT, "circle not filled");
        var tri = pixel(ctx, 8, 92); // inside (0,90) (10,90) (10,100)
        Assert(Math.abs(tri[3] - 128) < 4, "fill-opacity : " + tri);
        // Some text was drawn
        var data = ctx.getImageData(60 * RATIO, 86 * RATIO, 40 * RATIO, 14 * RATIO).data, ink = 0;
        for (var i = 3; i < data.length; i += 4) {
            if (data[i] > 128) ink++;
        }
        Assert(ink > 20, "text : " + ink + " pixels");
        next();
    });
}, 5000);

Tests.registerAsync("SVG image scaled on screen", function(next) {
    loadSVG(HALVES, function(img, err) {
        Assert(img, err);
        // A record (no surface) : drawn again at the scale of the window
        var canvas = new Canvas(10, 10);
        canvas.ownSurface = false;
        canvas.position = "absolute";
        canvas.left = 200;
        canvas.top = 200;
        canvas.originX = 0;
        canvas.originY = 0;
        canvas.scale = 10;
        document.canvas.add(canvas);
        canvas.getContext("2d").drawImage(img, 0, 0, 10, 10);

        // Wait for the record to be cached as an image, if it ever is
        setTimeout(function() {
            readScreen(function(screen) {
                try {
                    assertColor(screen(248, 250), RED, "left half, next to the edge");
                    assertColor(screen(251, 250), BLUE, "right half, next to the edge");
                } finally {
                    canvas.removeFromParent();
                }
                next();
            });
        }, 200);
    });
}, 5000);
// }}}

})();
