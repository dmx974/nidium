# Neon Bay

An original coastal city at any hour, with a car you drive: WebGL 2 (an HDR scene in half floats with 4x MSAA,
tone mapped at the end), physically based shading, image based light, shadows, wet roads that mirror the city and the
rain (lights stretched into streaks, ripples where the drops land), walls darkened by the rain with water running
down, headlight beams and lamp cones in the haze (ray marched), 333 neon signs, facades with depth (fins, balconies,
air conditioners, shop fronts with awnings and shutters: 26 000 pieces drawn by instancing), rain that falls in
streaks lit by the headlights, traffic that stops at the signals, honks, and sometimes a police car with its light
bar on, and a HUD of frosted glass (minimap, speedometer, clock).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. Optional assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Without the optional assets the city still starts, plainer: gradient skies, a car of boxes, untextured
roads and walls (`--no-assets` shows it).

Keys: WASD or the arrows to drive, space for the hand brake, B the horn, P toggles the autopilot (on at start), T adds an hour,
R toggles the rain, C changes the camera (chase, side, front), H hides the HUD.

Options: `--time=21.5` (hour at start), `--hold` (the clock stops), `--timescale=60` (game seconds per second),
`--rain`, `--camera=0|1|2`, `--drive` (no autopilot), `--stunt` (a scripted launch, hand brake spin and wall hits),
`--no-assets`, `--siren` (a police car near the player at once), `--webgl1` (the WebGL 1 renderer), `--no-volume`
(no ray marched haze: the analytic glow of WebGL 1).

## Files

| File | What |
|---|---|
| `gl.js` | matrices, programs (a missing uniform gives null), buffers, render targets, mesh builder |
| `world.js` | the generated city: blocks, buildings and their colliders, palms, parks, lamps, neon signs (a stroke font in tubes), traffic signals (`Signals`: the timing the shader and the traffic share), lanes and routes |
| `env.js` | Radiance `.hdr` reader, the sky as light (prefiltered levels), mixing two skies |
| `pbr.js` | the shading shared by every shader (GGX, sky light, sun shadow, lamps, headlights, fog), the glTF car |
| `gltf.js` | glTF 2.0 loader (materials with clearcoat, transmission, texture transforms, variants); `GLTF.merge()` makes a copy in few draws (41 instead of 109 for the car of the traffic) |
| `shaders.js` | sky, facades (windows with rooms behind them, shops with shelves, rolling shutters, wet walls), roads (wet, puddles, ripples, reflection stretched by the roughness), sea, the haze (`volumeFS`: 28 steps from the eye to the depth of the pixel, lamps and the light list, half size, blurred), post |
| `details.js` | the depth of the facades: unit meshes (a box, an awning) placed on the grid of the windows, one instance per piece, in one chunk per lot (culled by the view and the distance) |
| `rain.js` | the rain: drops in a box that follows the eye, streaks along their motion seen by the camera, splashes where the ground draws its ripples (`rippleDrop()` of `pbr.js`, shared); all moved by the vertex shader; drawn in the mirrored pass too |
| `physics.js` | the vehicle (4 raycast springs, tire slip, automatic gearbox, brakes, collisions) and the autopilot |
| `traffic.js` | the traffic: cars that follow their lane, slow in the turns, keep their distance, stop at red lights |
| `hud.js` | the HUD: panels whose shader blurs the city under them (`n_backdrop`) |
| `renderer.js` | the passes: shadow map, mirrored reflection (rain included), scene (multisampled, resolved with its depth), haze, bloom, composite (tone map, motion blur, vignette, grain) |
| `main.js` | time of day, rain, cameras, keys, lights, the loop |

The loop of a frame allocates nothing: matrices are written into arrays made once (`M4.*(…, out)`), poses, lights,
the entries of the models and the HUD state are objects reused each frame. The 2 s log line gives the time of the
garbage collector and how much the heap grew (`document.getFrameRecords()`).

WebGL 2 is used when it has `EXT_color_buffer_float`; the shaders stay GLSL ES 1.00 and are compiled with `HDR`
defined, where `finish()` only applies the exposure. WebGL 1 (`--webgl1`) draws in 8 bits: each shader tone maps what
it draws and keeps the light over white in alpha for the bloom, and the haze is the analytic glow of each light.
Without instancing (`ANGLE_instanced_arrays` in WebGL 1) the facades stay flat and there is no rain.

## Sound hooks

`Neon.player` is the player's `Vehicle`: `on("tick", fn)` gets `{speed, rpm, gear, throttle, slip}` each frame,
`"skid"` `{amount}`, `"collision"` `{impulse, speed, intensity, x, y, z}`, `"gear"` `{gear}` (the objects of
`"tick"` and `"skid"` are reused: read them in the listener, don't keep them). `Neon.audio` is the state of the frame
(player, listener, traffic, env), and `Neon.onAudioFrame(audio)` is called with it once per frame. A hit of the
traffic is a `"collision"` with `traffic: true` and the `id` of the car.

`Neon.on(name, fn)`: the events of the city.

| Event | Object | When |
|---|---|---|
| `"rain"` | `{intensity, target}` | the rain starts or stops (R: `target` 0 or 1), then at each tenth of `intensity` on the way |
| `"horn"` | `{on, source, id, x, y, z, duration}` | `on: true` then `false`. `source: "player"` (B, held) or `"traffic"`: a car hit by the player, or stopped behind it in the middle of a block for 3 s (`duration` in seconds) |
| `"crash"` | `{intensity, x, y, z, traffic, id}` | a collision of the car with an `intensity` over 0.15 (a wall, or the car `id` of the traffic) |
| `"siren"` | `{on, id, kind, x, y, z}` | a car of the traffic turns its siren on (`kind: "police"`, 40 s, every 1 to 1.5 min, ahead of the player) or off |

Each entry of `Neon.audio.traffic` also has `siren` and `horn` (booleans). `--log-events` prints the events.
