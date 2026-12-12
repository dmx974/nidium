# Atlas, a maps starter

A maps app without tiles: the world is generated at start (seeded, so it is always the same) and drawn by ONE canvas (`ui-atlas-map`) with culling and levels of detail.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Generation (`atlas.js`): a 160 x 110 grid of fractal noise (value noise, 5 octaves, with a falloff at the borders) gives the heights. Marching squares cuts the shore into loops, chained and smoothed (Chaikin), then classified as islands or lakes (a point-in-polygon test of the side the land is on). 50 places (8 cities, 17 towns, 25 villages) with invented names, 16 parks (noisy blobs), streets around cities and towns.
- Roads are a graph: each place is linked to its 3 nearest places on the same island by an A* over the cells of the land (cost grows with slope and near the shore), simplified and smoothed into a polyline. `Atlas.roads` and the adjacency lists are that graph.
- Levels of detail: cities from the start, towns from zoom 0.13, villages and minor roads from 0.4 to 0.5, parks from 0.3, street grids and park names from 1.5 and 1.2. Polylines outside the view are culled by their bounding box, the coast is decimated when zoomed out, and labels that would overlap an already placed one are left out (most important first).
- Camera: drag pans, with inertia (velocity of the last 90 ms, exponential decay); the wheel zooms around the pointer (the zoom eases to its target while the point under the pointer stays still); a double click zooms 2x around the click.
- Search: `<ui-input>` with an autocomplete (`ui-atlas-suggest`, prefix matches first, then substrings; Up, Down, Enter, Escape, or a click). Picking a place flies the camera there: pan and zoom are eased, and the zoom dips out in the middle in proportion to the distance, then zooms in. A click on the map selects the place under it.
- The bottom card shows the place (kind, population, elevation, position) with `Route from here` / `Route to here`. With both set, A* over the road graph (cost: time, 80 km/h on major roads, 50 on minor ones) draws the route in blue with its distance and duration, and fits the camera to it. `Start` flies to the start and animates a dot along the route, the camera follows it. `Clear` removes the route.
- Light and dark map styles (`Dark` toggle).
- A scale bar at the bottom left.

## Notes

- The animations (inertia, zoom, fly-to, dot) are advanced from `paint()` with the time elapsed, and ask for the next frame only while one runs: an idle map draws nothing.
- Frame time while flying and zooming (`NIDIUM_FRAME_TIMING=1`): about 3 to 5 ms (draw 2 to 4 ms, layerize 0.4 ms, flush 0.2 to 0.5 ms), JS and layout near 0.
- Test hook: `window.openPlace("Name")` picks a place as the search box does.
