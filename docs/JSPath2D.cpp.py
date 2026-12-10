# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

ClassDoc( "Path2D", """A vector path, drawn by the GPU with `CanvasRenderingContext2D.fill()`, `stroke()` and `clip()`.

The path is in the coordinates of the application: the current transformation of the context applies to it when it's drawn, so the same path can be drawn anywhere, at any scale, and stays sharp.

Besides the API of the browsers, a path has boolean operations (`op()`, `simplify()`), measures along its length (`getLength()`, `getPointAtLength()`, `getTangentAtLength()`), trimming for stroke animations (`trimmed()`), interpolation for morphing (`interpolate()`) and the SVG syntax (the constructor and `toSVGString()`).

What makes a new path (`op()`, `simplify()`, `trimmed()`, `interpolate()`, `transformed()`) never changes the path it's called on.""",
    [ SeeDoc( "CanvasRenderingContext2D.fill" ), SeeDoc( "CanvasRenderingContext2D.stroke" ), SeeDoc( "CanvasRenderingContext2D.clip" ) ],
    [ExampleDoc( """var ctx = new Canvas(200, 200).getContext("2d");
document.canvas.add(ctx.canvas);

var heart = new Path2D("M100 170 C20 110 20 40 100 70 C180 40 180 110 100 170 Z");
var hole = new Path2D();
hole.arc(100, 100, 20, 0, Math.PI * 2);

ctx.fillStyle = "crimson";
ctx.fill(heart.op(hole, "difference"));

// Draw the outline progressively
ctx.strokeStyle = "black";
ctx.lineWidth = 3;
ctx.stroke(heart.trimmed(0, 0.6));""")],
    NO_Extends,
    NO_Inherrits,
    products=["Frontend"]
)

ConstructorDoc( "Path2D", "Create a path: empty, a copy of another path, or from the SVG path syntax (the `d` attribute of `<path>`). An invalid SVG string gives an empty path, as browsers do.",
    NO_Sees,
    [ExampleDoc( """var empty = new Path2D();
var triangle = new Path2D("M10 10 L90 10 L50 80 Z");
var copy = new Path2D(triangle);""")],
    [ ParamDoc( "source", "A path to copy, or a string in the SVG path syntax", "Path2D|string", NO_Default, IS_Optional ) ],
    ReturnDoc( "The path", "Path2D" )
)

FunctionDoc( "Path2D.moveTo", "Start a new subpath at the given point.",
    SeesDocs( "Path2D.lineTo|Path2D.closePath" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.lineTo", "Add a straight line to the given point (a `moveTo()` there if the path has no point yet).",
    SeesDocs( "Path2D.moveTo|Path2D.closePath" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.quadraticCurveTo", "Add a quadratic Bezier curve.",
    SeesDocs( "Path2D.bezierCurveTo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "cpx", "X of the control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "cpy", "Y of the control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "x", "X of the end point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y of the end point", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.bezierCurveTo", "Add a cubic Bezier curve.",
    SeesDocs( "Path2D.quadraticCurveTo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "cp1x", "X of the first control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "cp1y", "Y of the first control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "cp2x", "X of the second control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "cp2y", "Y of the second control point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "x", "X of the end point", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y of the end point", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.arc", "Add an arc of a circle, joined to the current point by a line. Angles are in radians, clockwise from the x axis. Throws if the radius is negative.",
    SeesDocs( "Path2D.ellipse|Path2D.arcTo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X of the center", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y of the center", "float", NO_Default, IS_Obligated ),
      ParamDoc( "radius", "Radius", "float", NO_Default, IS_Obligated ),
      ParamDoc( "startAngle", "Start angle", "float", NO_Default, IS_Obligated ),
      ParamDoc( "endAngle", "End angle", "float", NO_Default, IS_Obligated ),
      ParamDoc( "anticlockwise", "Draw anticlockwise", "boolean", "false", IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Path2D.arcTo", "Add an arc tangent to the lines (current point, p1) and (p1, p2), as the canvas API does.",
    SeesDocs( "Path2D.arc" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x1", "X of p1", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y1", "Y of p1", "float", NO_Default, IS_Obligated ),
      ParamDoc( "x2", "X of p2", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y2", "Y of p2", "float", NO_Default, IS_Obligated ),
      ParamDoc( "radius", "Radius", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.ellipse", "Add an arc of an ellipse, joined to the current point by a line.",
    SeesDocs( "Path2D.arc" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X of the center", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y of the center", "float", NO_Default, IS_Obligated ),
      ParamDoc( "radiusX", "Horizontal radius", "float", NO_Default, IS_Obligated ),
      ParamDoc( "radiusY", "Vertical radius", "float", NO_Default, IS_Obligated ),
      ParamDoc( "rotation", "Rotation of the ellipse, in radians", "float", NO_Default, IS_Obligated ),
      ParamDoc( "startAngle", "Start angle", "float", NO_Default, IS_Obligated ),
      ParamDoc( "endAngle", "End angle", "float", NO_Default, IS_Obligated ),
      ParamDoc( "anticlockwise", "Draw anticlockwise", "boolean", "false", IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Path2D.rect", "Add a rectangle as a closed subpath.",
    SeesDocs( "Path2D.roundRect" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "width", "Width", "float", NO_Default, IS_Obligated ),
      ParamDoc( "height", "Height", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Path2D.roundRect", "Add a rectangle with rounded corners. The radii are given as in CSS: one value for the four corners, or an array of 1 to 4 values (top left, top right, bottom right, bottom left), each a number or an `{x, y}` object.",
    SeesDocs( "Path2D.rect" ),
    [ExampleDoc( """var card = new Path2D();
card.roundRect(0, 0, 200, 120, [16, 16, 0, 0]);""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "width", "Width", "float", NO_Default, IS_Obligated ),
      ParamDoc( "height", "Height", "float", NO_Default, IS_Obligated ),
      ParamDoc( "radii", "Radius or radii of the corners", "float|Array", "0", IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Path2D.closePath", "Close the current subpath with a line to its start.",
    SeesDocs( "Path2D.moveTo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FunctionDoc( "Path2D.addPath", "Add the subpaths of another path, optionally transformed.",
    SeesDocs( "Path2D.transformed" ),
    [ExampleDoc( """var shape = new Path2D("M0 0 L10 0 L5 10 Z");
var row = new Path2D();
for (var i = 0; i < 5; i++) {
    row.addPath(shape, [1, 0, 0, 1, i * 20, 0]);
}""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "path", "The path to add", "Path2D", NO_Default, IS_Obligated ),
      ParamDoc( "matrix", "A 2D matrix: `[a, b, c, d, e, f]` or `{a, b, c, d, e, f}` (as `setTransform()` takes it)", "Array|Object", "identity", IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Path2D.op", "A boolean operation between this path and another one (Skia's path ops). The result has no overlapping contours and is filled the same with the `nonzero` and `evenodd` rules.",
    SeesDocs( "Path2D.simplify" ),
    [ExampleDoc( """var a = new Path2D(), b = new Path2D();
a.rect(0, 0, 100, 100);
b.arc(100, 50, 40, 0, Math.PI * 2);
var cut = a.op(b, "difference");""")],
    IS_Dynamic, IS_Public, IS_Slow,
    [ ParamDoc( "other", "The other path", "Path2D", NO_Default, IS_Obligated ),
      ParamDoc( "operation", "`union`, `intersect`, `difference`, `xor` or `reverseDifference` (other minus this one)", "string", NO_Default, IS_Obligated ) ],
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.simplify", "The same area without overlapping or self-intersecting contours.",
    SeesDocs( "Path2D.op" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Slow,
    NO_Params,
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.stroked", "The outline of the stroke of the path, as a shape to fill: what `stroke()` would paint with this width, joins and caps. Overlaps of the stroke with itself are merged.",
    SeesDocs( "Path2D.isPointInStroke|Path2D.tessellate" ),
    [ExampleDoc( """var line = new Path2D("M0 0 C50 -40 100 40 150 0");
var outline = line.stroked(12, "round", "round");
ctx.fill(outline);""")],
    IS_Dynamic, IS_Public, IS_Slow,
    [ ParamDoc( "width", "Width of the stroke", "float", NO_Default, IS_Obligated ),
      ParamDoc( "lineJoin", "`miter`, `round` or `bevel`", "string", "miter", IS_Optional ),
      ParamDoc( "lineCap", "`butt`, `round` or `square`", "string", "butt", IS_Optional ),
      ParamDoc( "miterLimit", "Limit of the miter joins", "float", "10", IS_Optional ) ],
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.flattened", "The same path with its curves replaced by lines, close to them within `tolerance`.",
    SeesDocs( "Path2D.tessellate" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "tolerance", "The largest distance between the lines and the curves", "float", "0.25", IS_Optional ) ],
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.tessellate", """The area of the path as polygons and triangles, for 3D meshes and the GPU. The curves are flattened within `tolerance`, the overlaps merged (with the fill rule of the path: nonzero unless the path says otherwise), then the shape is triangulated (the triangulator of Skia).

The result is `{points, contours, indices}`:

- `points`: a `Float32Array` of x, y pairs.
- `contours`: a `Uint32Array` of (first point, count) pairs. The fill is on the right of each contour on screen (y down): the outer contours are clockwise, the holes counterclockwise. A contour isn't closed by a copy of its first point.
- `indices`: a `Uint32Array` of triangles, clockwise on screen like the outer contours, as indices of `points`.

The `Extrude` module (`require("Extrude")`) builds the 3D mesh of a path from it.""",
    SeesDocs( "Path2D.flattened|Path2D.simplify" ),
    [ExampleDoc( """var p = new Path2D("M0 0 H100 V100 H0 Z M30 30 V70 H70 V30 Z");
var t = p.tessellate();
console.log(t.contours.length / 2, "contours,", t.indices.length / 3, "triangles");""")],
    IS_Dynamic, IS_Public, IS_Slow,
    [ ParamDoc( "tolerance", "The largest distance between the polygons and the curves", "float", "0.25", IS_Optional ) ],
    ReturnDoc( "The polygons and their triangles", "Object" )
)

FunctionDoc( "Path2D.getBounds", "The tight bounds of the path: the area its curves cover, without their control points.",
    NO_Sees,
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "The bounds", ObjectDoc([("x", "Left", "float"),
                                        ("y", "Top", "float"),
                                        ("width", "Width", "float"),
                                        ("height", "Height", "float"),
                                        ("left", "Left", "float"),
                                        ("top", "Top", "float"),
                                        ("right", "Right", "float"),
                                        ("bottom", "Bottom", "float")]) )
)

FunctionDoc( "Path2D.isPointInPath", "Whether a point is inside the path, in the coordinates of the path.",
    SeesDocs( "Path2D.isPointInStroke|CanvasRenderingContext2D.isPointInPath" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "fillRule", "`nonzero` or `evenodd`", "string", "nonzero", IS_Optional ) ],
    ReturnDoc( "true if the point is inside", "boolean" )
)

FunctionDoc( "Path2D.isPointInStroke", "Whether a point is on the stroke of the path, for a stroke of the given width (butt caps, miter joins).",
    SeesDocs( "Path2D.isPointInPath|CanvasRenderingContext2D.isPointInStroke" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y position", "float", NO_Default, IS_Obligated ),
      ParamDoc( "lineWidth", "Width of the stroke", "float", "1", IS_Optional ) ],
    ReturnDoc( "true if the point is on the stroke", "boolean" )
)

FunctionDoc( "Path2D.getLength", "The length of the path: the sum of the lengths of its subpaths.",
    SeesDocs( "Path2D.getPointAtLength|Path2D.getTangentAtLength|Path2D.trimmed" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "The length", "float" )
)

FunctionDoc( "Path2D.getPointAtLength", "The point at a distance along the path (clamped to the path).",
    SeesDocs( "Path2D.getLength|Path2D.getTangentAtLength" ),
    [ExampleDoc( """var p = path.getPointAtLength(path.getLength() * t);
ctx.fillRect(p.x - 2, p.y - 2, 4, 4);""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "distance", "Distance from the start", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The point", ObjectDoc([("x", "X position", "float"), ("y", "Y position", "float")]) )
)

FunctionDoc( "Path2D.getTangentAtLength", "The direction of the path at a distance along it.",
    SeesDocs( "Path2D.getLength|Path2D.getPointAtLength" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "distance", "Distance from the start", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The unit vector of the tangent and its angle", ObjectDoc([("x", "X of the vector", "float"),
                                                                          ("y", "Y of the vector", "float"),
                                                                          ("angle", "Angle in radians", "float")]) )
)

FunctionDoc( "Path2D.trimmed", "The part of the path between two fractions of its length, for stroke animations. When `start` is after `end`, the result goes from `start` to the end of the path, then from its beginning to `end`.",
    SeesDocs( "Path2D.getLength" ),
    [ExampleDoc( """// Draw the outline progressively, t going from 0 to 1
ctx.stroke(path.trimmed(0, t));""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "Start, from 0 to 1", "float", NO_Default, IS_Obligated ),
      ParamDoc( "end", "End, from 0 to 1", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.toSVGString", "The path in the SVG path syntax (absolute commands; arcs are written as curves).",
    SeesDocs( "Path2D" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "The SVG path data", "string" )
)

FunctionDoc( "Path2D.isInterpolatable", "Whether `interpolate()` can morph this path into another: they have the same commands.",
    SeesDocs( "Path2D.interpolate" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "other", "The other path", "Path2D", NO_Default, IS_Obligated ) ],
    ReturnDoc( "true if they can be interpolated", "boolean" )
)

FunctionDoc( "Path2D.interpolate", "A path between this one (`t` = 0) and another (`t` = 1), point by point. Both must have the same commands, `null` otherwise.",
    SeesDocs( "Path2D.isInterpolatable" ),
    [ExampleDoc( """var square = new Path2D("M0 0 L100 0 L100 100 L0 100 Z");
var diamond = new Path2D("M50 0 L100 50 L50 100 L0 50 Z");
ctx.fill(square.interpolate(diamond, 0.5));""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "other", "The other path", "Path2D", NO_Default, IS_Obligated ),
      ParamDoc( "t", "Position between the two paths", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "A new path, or null", "Path2D" )
)

FunctionDoc( "Path2D.transformed", "The path transformed by a matrix, as `setTransform(a, b, c, d, e, f)` takes it.",
    SeesDocs( "Path2D.addPath" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "a", "Horizontal scaling", "float", NO_Default, IS_Obligated ),
      ParamDoc( "b", "Vertical skewing", "float", NO_Default, IS_Obligated ),
      ParamDoc( "c", "Horizontal skewing", "float", NO_Default, IS_Obligated ),
      ParamDoc( "d", "Vertical scaling", "float", NO_Default, IS_Obligated ),
      ParamDoc( "e", "Horizontal translation", "float", NO_Default, IS_Obligated ),
      ParamDoc( "f", "Vertical translation", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "A new path", "Path2D" )
)

FunctionDoc( "Path2D.isEmpty", "Whether the path has no command at all.",
    NO_Sees,
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "true if the path is empty", "boolean" )
)
