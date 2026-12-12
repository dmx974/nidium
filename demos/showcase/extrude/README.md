# Extrude

Vector shapes turned into 3D meshes, live: a `Path2D` logo you edit, SVG files and a word you type, extruded
with a round bevel and drawn in chrome, glass, gold, paint or obsidian by the PBR renderer of
`demos/showcase/photoreal` (image based lighting, reflections on the floor, bloom, TAA).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. Install the HDR environments using Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --orbit --logo=3 --material=3` — the word, in paint
- `nidium index.nml --selftest --orbit` — logs [extrude] lines

- **BOLT**: a ring (two rounded hexagons, `op("difference")`) joined to a bolt (`op("union")`). Drag the nodes
  of the bolt in the editor (bottom right): the mesh is built again at each move. CURVED BOLT smooths its nodes.
- **ROCKET**, **BADGE**: `../vector/samples/*.svg`, read by `BezierPaths.fromSVG()`. Each fill and each stroke
  (`path.stroked(width, "round", "round")`) is a layer, extruded deeper than the one below it (RELIEF): a mesh
  per layer, in the color of the SVG with the PAINT material.
- **WORD**: `TextLayout.outline(i, i + 1)` gives the glyphs of each letter as a `Path2D`, a mesh per letter.
  Point at the editor and type (backspace erases).
- DEPTH, BEVEL and BEVEL SEGMENTS rebuild the meshes; LIGHT picks the HDRI. Keys: 1-4 shapes, M next material,
  C cinematic/orbit, H hides the overlay.

## How

1. `path.tessellate(tolerance)` (native, `src/Binding/JSPath2D.cpp`): the curves are flattened (Wang's formula),
   the overlaps merged (`Simplify` of Skia's path ops), the contours oriented by their nesting, then
   triangulated by Skia's CPU triangulator (`GrTriangulator`).
2. `Extrude.prepare()` (`src/Embed/lib/Extrude.js`) keeps that and the frames of the contours (edge normals,
   miters). `Extrude.mesh()` only builds the vertices: front and back caps from the triangles (moved inside
   by the bevel), and the sides, a ring of vertices per step of the bevel profile (a quarter circle), with
   smooth normals across corners flatter than 40 degrees.
3. The tangents (`computeTangents()`) and the buffers of WebGL 2 (`Geometry`) are made again; the materials
   and the programs are kept.

## Measured

Windows 10, GeForce RTX 4090, 1600x900, 165 Hz display, TAA, SSAO, bloom and depth of field on:

| shape | vertices | rebuild (mesh + tangents + buffers) | fps |
|---|---|---|---|
| bolt | 1 320 - 1 408 | 0.3 - 0.5 ms | 165 |
| rocket (SVG) | 3 564 | 0.8 - 1.3 ms | 164 |
| badge (SVG) | 5 610 | 1.2 ms | 163 |
| "NIDIUM 3D" (8 letters) | 4 466 | 0.9 ms | 165 |

Dragging a node rebuilds at every mouse move without dropping a frame.
