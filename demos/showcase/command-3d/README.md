# HELIOS COMMAND // 3D command center

Three stations floating in the same space, a camera that flies from one to the other, and the nidium UI in and
around the scene. Full window (1600x900, resizable).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. Optional assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --station=terrain` — earth, terrain, graph, bridge
- `nidium index.nml --selftest` — drags, zooms, resizes and clicks through the room; prints what happened
- `nidium index.nml --procedural` — the continents drawn by hand, without the assets
- `nidium index.nml --no-msaa` — WebGL 2 without multisampling
- `nidium index.nml --webgl1` — Use a WebGL 1 context

Drag to orbit, wheel to zoom, click an object to select it, click a station of the bar (or keys 1 to 4) to fly.

## The stations

- **01 ORBITAL** (`earth.js`, `geo.js`): the Earth. The land is rasterized at startup (2048x1024: land, city
  lights, shelf, 0.25 s) from the polygons of Natural Earth, or from outlines written by hand when the assets
  aren't there; the shader adds biomes, drifting
  clouds, the sun on the ocean, the lights of 66 cities and 15 000 towns on the night side, and a holographic layer
  (coasts, graticule). The atmosphere is single scattering marched in a fragment shader. 34 satellites on three
  shells: their trails are ribbons computed in the vertex shader from the orbit and the time. 20 great-circle arcs
  of data between hubs, each with its life: the head grows, packets flow, the tail erases. They are faint: the
  link the room looks at, the anomalies and the selected satellite are the bright ones.
- **02 TACTICAL** (`terrain.js`): a region as a physical model (a height field in a float texture, displaced in the
  vertex shader, cut by a skirt). **Line of sight and fog of war run on the GPU**: a pass marches from each unit
  to each texel of the fog texture over the height field, so a ridge really hides what is behind it. The same
  height field shades the model: a low sun whose ray is followed to find the shadow of the ridges, and a rim of
  light on the crests, also where nothing was seen yet. Rovers with a
  cone, drones that see all around, a radar that sweeps; hostile contacts only show while a unit sees them. 140
  hexagonal columns of glass whose height is a live value.
- **03 NETWORK** (`graph.js`): 4096 nodes and 4700 links, **laid out by forces on the GPU**. Positions and
  velocities are 64x64 float textures; a step sums the repulsion of all the pairs in a fragment shader (16.7
  million per step), adds the springs (each link drawn as two points blended into an accumulation texture), and
  integrates. Nodes and links only carry the coordinates of their texel. Clusters light up in cascades that run
  along the links between them; a click on a cluster makes it burst, the forces bring it back.
- **04 BRIDGE**: the three of them from far, on their deck. Click a station to fly there.

## The frame

`rig.js` is the camera: an orbit around the station, and the flights. `post.js`: the scene is drawn in 16 bits
float buffers of 4 samples (WebGL 2), resolved into a float texture and a depth texture, then a 32 taps depth of
field (the plane in focus follows the station), a 6 levels bloom, and the composite: chromatic aberration, a radial streak
and a wider field of view while the camera flies, ACES tone mapping, vignette, grain. A station that is out of
the picture isn't drawn and its GPU passes run 6 times slower.

## The UI (`hud.js`, `panels.js`)

- **Glass panels**: 2D canvases with a fragment shader that reads the window under them (`n_backdrop`, its low
  mipmaps are the blur): the 3D scene shows through, blurred and tinted, with the content of the canvas (text,
  charts, gauges drawn by the 2D context a few times per second) over it.
- **Cards** that float next to an object of the scene (the selected satellite, a data arc, a unit, a hostile, a
  cluster) with a leader line. They follow their anchor with a spring, scale with its distance and tilt with their
  speed: only `translateX`, `translateY`, `scale` and `rotate` of the canvas change, nothing is laid out again.
  Cards that would overlap push each other apart, and move off the anchor of another card (`Card.declutter()`).
- **The overlay**: labels, reticles and leader lines, `Path2D` shapes built once from SVG path strings; the
  leaders are drawn progressively with `trimmed()`. A name (`Overlay.name()`) is written where no card and no
  name written before it is: right of its anchor, else below, else left; faint when nothing is free.

## Sounds and other listeners (`bus.js`)

Everything that happens goes through one hook:

```js
Helios.on("station:depart", (e) => whoosh(e.from, e.to, e.duration));
Helios.on("alert", (e) => beep(e.level));          // "info", "warn", "critical"
Helios.on("*", (e) => console.log(e.type, e));
```

`boot`, `station:depart`, `station:arrive`, `click`, `select`, `hover`, `alert`, `link:open`, `contact`,
`cascade`, `zoom`: the list and the fields are at the top of `bus.js`. `Helios.flyTo(id)` and `Helios.station()`
drive the camera from outside.

## Notes

- `bus.js`, `gl.js`, `space.js`, `post.js`, `rig.js` and `hud.js` are also used by `../market-3d`.

- 165 fps (the refresh rate of the display) on an RTX 4090 at 1600x900, flights included, when the GPU isn't
  shared with other programs.
- WebGL 2 (`GX.context()` in `gl.js`): float textures that are rendered into (`EXT_color_buffer_float`) and
  filtered, depth textures, multisampled float renderbuffers resolved with `blitFramebuffer()`, vertex texture
  fetch. The shaders are written in the GLSL of WebGL 1 and rewritten in GLSL ES 3.00 by `GX.program()`; with
  multisampling their varyings are `centroid` (extrapolated ones gave infinite values on the edge of thin ribbons,
  which the bloom turned into black squares). Without WebGL 2, or with `--webgl1`: the same with the extensions
  of WebGL 1, without multisampling. `n_backdrop` is only given by the OpenGL
  builds: on Metal the panels are plain dark glass.
