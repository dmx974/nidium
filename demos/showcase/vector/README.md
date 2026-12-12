# Bezier

A small vector editor: every shape is a `Path2D` filled and stroked by the GPU (Skia) through the 2D context.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — drives the mouse, logs [bezier] lines
- `nidium index.nml --stress 400` — 400 more shapes spinning for 6 s, logs the fps

- **Tools** (top left): select (V), pen (P), rectangle (R), ellipse (E), star (S); hold Space or press H to pan,
  the wheel zooms around the pointer (Shift + wheel pans).
- **Select**: click a shape, Shift + click to add one, drag in the void for a marquee, drag to move. A single
  shape shows its nodes and handles: drag a node, or a handle (the opposite one follows, unless Alt is held).
  Ctrl+Z undoes, Ctrl+D duplicates, Ctrl+A selects all, Delete removes.
- **Pen**: click for a corner, drag for a smooth node, click the first node to close the contour (it is then
  filled), Enter or Escape to end an open one.
- **Boolean operations** on the selection: union, difference (the first shape minus the others), intersection,
  exclusion (`path.op()`, Skia's path ops). The result is an editable shape.
- **Fill**: solid, linear or radial gradient; the palette sets the first color, Shift + click the second one.
  The square button toggles the outline.
- **Draw**: the outlines are drawn with `path.trimmed(0, t)`, then the fills fade in.
- **Morph** (two shapes selected): the first turns into the second and back. Both are resampled into
  polygons of 180 points with the same orientation and the best starting point (`BezierPaths.morphPair()`), so
  `a.interpolate(b, t)` is a straight interpolation of the points.
- **Spin**: every shape turns around its center (the matrix changes, not the paths).
- **+200**: 200 more shapes (blobs, stars, rings made with a difference, rectangles), a third of them with
  gradients.
- **Import** loads `samples/*.svg` one after the other (paths, rectangles, circles, ellipses, lines, polygons,
  groups with transforms, inherited fill and stroke, linear and radial gradients: `BezierPaths.fromSVG()`).
  **Export SVG** writes `export.svg` next to the application and puts it in the clipboard.

## How

`paths.js` is the model and the SVG import/export, `editor.js` the editor. A shape is a list of contours of
nodes (`{x, y, ix, iy, ox, oy}`: the point and its two handles), turned into a `Path2D` once, when it changes.
Moving, rotating or zooming changes the matrix of the 2D context, not the path: Skia keeps what it computed for
it (the GPU tessellation of a path is cached by its generation id).

The board is an element without its own surface: what `paint()` draws is recorded and the record is drawn on
the window at each frame, so a zoom of the window (`scale`) stays sharp. Hit testing uses
`path.isPointInPath()` and `path.isPointInStroke(x, y, width)`, in the coordinates of the shape.

## Measured (Windows, OpenGL, RTX 4090, 165 Hz, `NIDIUM_FRAME_TIMING=1`)

- `--stress 400` (408 shapes, all spinning, a third with gradients): 165 fps, the refresh rate. The JS
  (`paint()`, recording 408 paths with their matrices and paints) is 0.25 ms. Frame timing: layerize 0.4 ms,
  draw 1.0 ms, flush 0.85 ms.
- The self test (pen, rectangle, union, export and import, morph, draw animation): 165 fps.
