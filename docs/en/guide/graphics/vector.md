# Vector graphics

`Path2D` is a vector path that the 2D context draws on the GPU (Skia). A path is built once, in the coordinates of
the application, and drawn as many times as needed: the current transformation of the context applies to it, so it
stays sharp at any scale, and Skia caches what it computes for a path that doesn't change.

## Building a path

The methods of the canvas API, and the SVG path syntax:

```javascript
const star = new Path2D("M50 5 L61 39 L97 39 L68 61 L79 95 L50 74 L21 95 L32 61 L3 39 L39 39 Z");

const badge = new Path2D();
badge.roundRect(0, 0, 120, 40, 12);          // one radius, or [topLeft, topRight, bottomRight, bottomLeft]
badge.moveTo(130, 20);
badge.arc(150, 20, 20, 0, Math.PI * 2);
badge.ellipse(220, 20, 30, 15, Math.PI / 8, 0, Math.PI * 2);

const copy = new Path2D(badge);              // a copy
copy.addPath(star, [0.5, 0, 0, 0.5, 300, 0]); // [a, b, c, d, e, f], as setTransform() takes them
```

`moveTo()`, `lineTo()`, `quadraticCurveTo()`, `bezierCurveTo()`, `arc()`, `arcTo()`, `ellipse()`, `rect()`,
`roundRect()` and `closePath()` work as on the context. An invalid SVG string gives an empty path, as in a browser.

## Drawing it

```javascript
const ctx = canvas.getContext("2d");

ctx.fillStyle = "gold";
ctx.fill(star);                 // or ctx.fill(star, "evenodd")
ctx.lineWidth = 2;
ctx.stroke(star);

ctx.save();
ctx.translate(200, 0);
ctx.scale(3, 3);                // the path and the width of its stroke follow the matrix
ctx.fill(star);
ctx.restore();

ctx.save();
ctx.clip(badge);                // what is drawn next is clipped to the path
ctx.fillRect(0, 0, 400, 100);
ctx.restore();
```

Without a path, `fill()`, `stroke()` and `clip()` use the current path, as before. `fill()` and `clip()` take a fill
rule (`"nonzero"`, the default, or `"evenodd"`) for both.

Gradients and patterns are in the coordinates of the application too: a gradient from `(0, 0)` to `(100, 0)` covers
the first 100 units of a path drawn after `translate(50, 0)` from 50 to 150, as in a browser.

## Hit testing

```javascript
star.isPointInPath(x, y);               // in the coordinates of the path
star.isPointInPath(x, y, "evenodd");
star.isPointInStroke(x, y, 8);          // for a stroke 8 wide

ctx.isPointInPath(star, px, py);        // with the current matrix of the context
ctx.isPointInStroke(star, px, py);      // with its lineWidth, lineCap and lineJoin
```

The point given to the context is in the pixels of the canvas, without the current matrix, as in a browser: multiply
logical coordinates by the pixel ratio of the screen (2 on a Retina display, 1 on most Windows screens). The methods of
`Path2D` itself take coordinates of the path, which is usually what an editor needs.

## Boolean operations

`op()` combines two paths into a new one, through Skia's path ops:

```javascript
const a = new Path2D(), b = new Path2D();
a.rect(0, 0, 100, 100);
b.arc(100, 50, 40, 0, Math.PI * 2);

a.op(b, "union");
a.op(b, "intersect");
a.op(b, "difference");          // a minus b
a.op(b, "reverseDifference");   // b minus a
a.op(b, "xor");

path.simplify();                // the same area, without overlapping or self-intersecting contours
```

The results have no overlapping contours: they fill the same with both rules (a hole stays a hole with `nonzero`).
The operands don't change.

## Measuring a path

```javascript
const length = path.getLength();                   // all the subpaths, one after the other
const p = path.getPointAtLength(length / 2);       // {x, y}
const t = path.getTangentAtLength(length / 2);     // {x, y, angle}: unit vector, angle in radians
const b = path.getBounds();                        // {x, y, width, height, left, top, right, bottom}
```

`getBounds()` gives the tight bounds: the area the curves cover, not their control points.

A shape that moves along a path:

```javascript
const pos = path.getPointAtLength(length * t), dir = path.getTangentAtLength(length * t);
ctx.save();
ctx.translate(pos.x, pos.y);
ctx.rotate(dir.angle);
ctx.fill(arrow);
ctx.restore();
```

## Animations

**Drawing a stroke progressively.** `trimmed(start, end)` is the part of the path between two fractions of its
length. When `start` is after `end`, it wraps around (a dash running along a closed path):

```javascript
function frame(time) {
    const t = Math.min(1, (time - startTime) / 1000);
    ctx.clearRect(0, 0, w, h);
    ctx.stroke(signature.trimmed(0, t));
    if (t < 1) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

**Morphing.** `interpolate(other, t)` is the path between this one (`t` = 0) and `other` (`t` = 1), point by point.
Both must have the same commands (`isInterpolatable()` tells), otherwise it returns `null`: build the two shapes
with the same sequence of `moveTo()`/`lineTo()`/`bezierCurveTo()`.

```javascript
const blob = new Path2D("M50 0 C80 0 100 20 100 50 C100 80 80 100 50 100 C20 100 0 80 0 50 C0 20 20 0 50 0 Z");
const square = new Path2D("M50 0 C75 0 100 0 100 50 C100 75 100 100 50 100 C25 100 0 100 0 50 C0 25 0 0 50 0 Z");
ctx.fill(blob.interpolate(square, t));
```

## SVG path data

`toSVGString()` writes the path in the SVG syntax, with absolute commands (arcs become curves), and
`new Path2D(string)` reads it back:

```javascript
const d = path.toSVGString();     // "M10 10L90 10L90 90L10 10Z"
const same = new Path2D(d);
```

`transformed(a, b, c, d, e, f)` gives a transformed copy, to store a shape in its final coordinates.

## SVG images

An `Image` (and so `<img>`) loads SVG documents as well as bitmaps. An SVG image stays a vector image: its
document is drawn again by `drawImage()` at the size and with the matrix of the context, so it is sharp at any
scale, also under the native `scale` of an element (the record of an element without surface is drawn again at
the scale of the window).

```javascript
const icon = new Image();
icon.onload = () => {
    ctx.drawImage(icon, 0, 0, 256, 256);       // drawn as vectors, not scaled pixels
};
icon.src = "icons/logo.svg";
```

- `width` and `height` are the ones of the root `<svg>`, else those of its `viewBox` (with its ratio when only one
  of them is given), else 300x150. Percentages give no size.
- Supported: what Skia's SVG module draws (shapes, paths, groups, transforms, `<use>`, gradients, patterns,
  clip paths, masks, filters, opacity, CSS `style` attributes) and text without shaping (no ligatures nor
  complex scripts). Not supported: scripts, animations, external resources, `<foreignObject>`.
- What needs pixels (`createPattern()`, `getImageData()` of a canvas it was drawn on) works as with any image.
- The XML parser (`cmake/skia/SkXMLParser_nidium.cpp`) refuses a document that declares entities.

## Polygons, triangles and 3D meshes

A path becomes geometry for the GPU or for 3D:

```js
const line = new Path2D("M0 0 C50 -40 100 40 150 0");
const band = line.stroked(12, "round", "round");    // the outline of the stroke, a shape to fill
const poly = band.flattened(0.1);                   // only lines, within 0.1 of the curves

const t = band.tessellate(0.25);
// t.points   Float32Array  x, y, x, y...
// t.contours Uint32Array   first point, count, first point, count...
// t.indices  Uint32Array   three points per triangle
```

`tessellate()` flattens the curves, merges the overlaps with the fill rule of the path, then triangulates (the
CPU triangulator of Skia). The fill is on the right of each contour on screen: outer contours are clockwise
(y down), holes counterclockwise, and triangles are clockwise too.

`Extrude` (`src/Embed/lib/Extrude.js`) turns a path into a 3D mesh: the front and back faces from the triangles,
the sides from the contours, an optional rounded bevel, and the normals (smooth across the corners flatter than
`crease` degrees, sharp otherwise):

```js
const Extrude = require("Extrude");          // import Extrude from "Extrude" in a module

const m = Extrude.mesh(path, { depth: 20, bevel: 3, bevelSegments: 4, tolerance: 0.25, center: true });
// m.positions, m.normals (Float32Array, 3 per vertex), m.uvs (2 per vertex), m.indices (Uint32Array)
// m.vertexCount, m.triangleCount, m.bounds {min, max}
```

- y points up in the mesh (the path is flipped), z towards the viewer: the front face is at `+depth / 2`.
  Triangles are counterclockwise seen from outside, as WebGL expects with `gl.CULL_FACE`.
- `scale` multiplies the coordinates of the path, `center: true` puts the center of its bounds at the origin.
  `front`, `back` and `sides` (true by default) leave out a part.
- `Extrude.prepare(path, options)` keeps the tessellation: `Extrude.mesh(prepared, {depth, bevel...})` then only
  builds the vertices (a word or a logo of 3000 vertices: under 1 ms). `Extrude.merge([m1, m2...])` makes one mesh.
- Text: `TextLayout.outline(start, end)` gives the glyphs as a `Path2D`. SVG: the shapes of
  `BezierPaths.fromSVG()` (`demos/showcase/vector/paths.js`), with `stroked()` for the strokes.

`demos/showcase/extrude` extrudes a logo you edit, SVG files (a mesh per layer) and a word you type, in chrome,
glass, gold or paint, at 165 fps.

## Performance

- Build a path once and keep it: Skia caches the work of the GPU for a path that doesn't change, a new path costs
  that work again. Move, rotate and scale it with the matrix of the context, not by building it again.
- A path that isn't a rectangle or an oval is drawn by the CPU (0.2 ms each for a big one) unless the canvas uses
  multisampling, which nidium turns on for the canvases that draw a lot of big paths.
- The elements of the framework record what they draw (no surface): a `paint()` that fills paths costs nothing
  until it's drawn again.

The reference of `Path2D` is generated from `docs/JSPath2D.cpp.py` (`tools/doc2md.py`), the one of the 2D
context from `docs/JSCanvas2DContext.cpp.py`. The tests in `tests/jsunittest/Vector.js` show every method at work.
