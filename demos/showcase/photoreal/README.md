# Photoreal

Six demos of real-time photorealistic rendering in nidium, in WebGL 2. They use scanned and modelled assets from
Poly Haven (CC0) and the Khronos glTF sample assets (CC0 / CC-BY 4.0).

| Demo | What it shows | Scene |
|---|---|---|
| `showroom/` | a car, a watch and a chess set on a turntable: clearcoat, transmission, iridescence, material variants, a reflective floor | 0.5 to 1 M triangles |
| `scan/` | photogrammetry scans on a plinth in a dark gallery: marble bust (8K maps), bronze lion, rock (1.3 M tris), sea cliff (1.5 M); a light you drag around, a scanner, and lab views (clay, cavity, AO, normals) | up to 1.5 M per scan |
| `night-city/` | a street at night in the rain: modular facades (thousands of instances), lit rooms behind the windows, wet asphalt with a mirror reflection, sodium lamps, neon, volumetric fog | 5.5 M |
| `forest/` | a misty clearing at dawn: trees of 1 M triangles each, 8 000 instanced plants that move in the wind, sun shafts through the leaves | 22 M (28 to 60 M drawn with the shadows) |
| `atelier/` | an artist's studio: steel windows, the sun on a herringbone parquet, light shafts in the dust, a time of day you can change | 4 to 7 M |
| `cathedral/` | a gothic nave at sunset: the sun through a rose window throws its colors on the floor and in the incense haze, 250 candles (clustered lights), a polished marble floor that reflects the nave; the architecture is procedural | 5 to 7 M |

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. Open one of the six scene folders above. With Node.js 20 or later, run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux to download that scene’s assets to `assets/`. See its `ASSETS.md` for credits and licenses.

## Run

Double-click `index.nml` or open Windows Command Prompt, macOS Terminal or a Linux shell in the same scene folder and run the following command.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## Controls

All the demos have:

- Mouse: drag to orbit, wheel to zoom. The demo starts in cinematic mode (a camera that cuts from shot to shot).
  Using the mouse switches to orbit mode.
- Keys: C switches between cinematic and orbit, space goes to the next shot, H hides the overlay.
- The overlay: frame time, triangles, draws, the CPU time of each pass, image settings (exposure, tone mapping,
  TAA, AO, bloom, depth of field, debug views), and the panels of the demo.

Specific keys:

| Demo | Keys |
|---|---|
| showroom | 1-3 products, V next material variant |
| scan | 1-4 specimens, S scanner, V next view, L drags the light instead of the camera |
| night-city | R rain, F lightning |
| forest | W gust of wind |
| atelier | T time-lapse, L pendant lamps |
| cathedral | T time-lapse (the sun goes down and up), K the clusters as a heat map |

## Arguments

| Argument | |
|---|---|
| `--shot=N` | stays on shot N of the cinematic mode |
| `--orbit` | starts in orbit mode |
| `--hide-ui` | without the overlay |
| `--scale=0.5` | render resolution, relative to the window |
| `--seconds=N` | quits after N seconds |
| `--set=key:value,...` | renderer settings, e.g. `--set=volumetric:0.1,bloom:0` (use 0 for false) |
| `--product=N` (showroom), `--specimen=N`, `--view=N`, `--scan` (scan), `--sun=A`, `--lamps` (atelier), `--sun=E` (cathedral, elevation in radians), `--heat` (cathedral) | the initial state |
| `--lights=N` (cathedral) | a stress test of the clusters: tea lights on the floor up to N lights in all, and the GPU time of the shading |
| `--gpu-timing` | the GPU time of the main pass (`settings.gpuTiming`, a timer query), shown in the overlay of the cathedral |

The fps, CPU time, triangles and draws are logged every few seconds (`[forest] fps ...`). Run with
`NIDIUM_FRAME_TIMING=1` to also get the timing of each step of the frames.

## Events

Each demo sends events on `globalThis.Photoreal` (`lib/app.js`). `audio.js` listens to them to play the sound
of each demo, and other scripts can listen too:

```js
globalThis.Photoreal.on("cut", ({ name }) => console.log("shot", name));
globalThis.Photoreal.on("*", (name, data) => console.log(name, data));
```

All the demos send:

| Event | Data | When |
|---|---|---|
| `cut` | `{ name }` | a cut of the cinematic camera |
| `control` | `{ panel, label, value }` | a control of the overlay changed |
| `hud` | `{ visible }` | the overlay is shown or hidden |
| `mode` | `{ cinematic }` | switch between cinematic and orbit |

| Demo | Event | Data |
|---|---|---|
| showroom | `product` | `{ name }` |
| | `variant` | `{ name }` (paint or material variant) |
| | `environment` | `{ name }` (the HDRI) |
| | `turntable` | `{ speed }` (rad/s) |
| scan | `specimen` | `{ name, triangles }` |
| | `scanner` | `{ on }` |
| | `scan` | `{ pass }` (each sweep of the scanner) |
| | `light` | `{ yaw, pitch }` (the light was moved) |
| night-city | `rain` | `{ on }` |
| | `lightning` | `{ strength }` |
| | `flicker` | `{ sign, on }` (a neon tube flickers) |
| forest | `gust` | `{ strength }` |
| | `time` | `{ hour }` |
| atelier | `time` | `{ angle }` (the sun, -1.2 to 1.2 around the windows) |
| | `lamps` | `{ on }` |
| | `timelapse` | `{ on }` |
| cathedral | `sun` | `{ elevation }` (radians, 0.15 to 0.85) |
| | `candles` | `{ level }` (0 to 3, 1 by default) |
| | `haze` | `{ density }` |
| | `timelapse` | `{ on }` |
| | `bell` | `{}` (the crane shot starts) |

## The renderer (`lib/`)

`renderer.js` is a forward PBR renderer, with these parts:

- Lighting: image-based lighting from HDRIs (prefiltered), 4 cascades of sun shadows, a spot shadow, and up to 16
  point and spot lights chosen per frame. A light can be `diffuse: true`, which gives no highlights; the demos use
  these as fill lights that stand in for indirect light (`halo: false` also keeps it out of the volumetric light).
- Clustered lights (`settings.clustered`, off by default, `clusters.js`): `renderer.smallLights` can hold
  hundreds of small point lights without shadows (`{ position, color, intensity, range, radius }`). Each frame
  the CPU bins them in 16 x 9 x 24 froxels of the view (log slices up to `clusterFar`), into three float
  textures, without allocating; each pixel loops only on the lights of its cluster.
- A cookie for the sun (`settings.sunCookie = { texture, origin, u, v }`): the sunlight that reaches a point
  went through that rectangle and takes its colors, in the lighting and in the volumetric pass (the rose of the
  cathedral).
- Materials: glTF materials with the extensions for clearcoat, sheen, transmission, volume, iridescence and
  specular.
- Screen effects: SSAO, TAA, depth of field, bloom and AgX tone mapping.
- Volumetric light from the sun and from the lamps, height fog, planar reflections, wet surfaces with puddles
  and ripples, rain, and wind.

`kit.js` draws the pieces of a glTF many times: the instances are grouped in cells, and each cell is culled on
its own. The settings `shadowStagger` (the two far cascades are redrawn on alternate frames) and
`model.shadowCascades` (the small plants cast shadows only in the near cascades) are what keep the forest above
100 fps.
