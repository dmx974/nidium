# Neon Bay

An original coastal city at any hour, with a car you drive: WebGL, physically based shading, image based light,
shadows, wet roads that mirror the city, street lamps that light the fog, 333 neon signs, facades with depth (fins,
balconies, air conditioners, shop fronts with awnings and shutters: 26 000 pieces drawn by instancing), rain that
falls in streaks lit by the headlights and splashes on the road, traffic that stops at the signals, and a HUD of
frosted glass (minimap, speedometer, clock).

```sh
node tools/fetch-assets.js city            # once: the HDR skies, textures and the car (see ASSETS.md)
bin/nidium.exe demos/showcase/city/index.nml
```

The assets are read through `demos/showcase/photoreal/assets`, the link that `tools/fetch-assets.js` makes to the
directory it downloads to. Without them the city still starts, plainer: gradient skies, a car of boxes, untextured
roads and walls (`--no-assets` shows it).

Keys: WASD or the arrows to drive, space for the hand brake, P toggles the autopilot (on at start), T adds an hour,
R toggles the rain, C changes the camera (chase, side, front), H hides the HUD.

Options: `--time=21.5` (hour at start), `--hold` (the clock stops), `--timescale=60` (game seconds per second),
`--rain`, `--camera=0|1|2`, `--drive` (no autopilot), `--stunt` (a scripted launch, hand brake spin and wall hits),
`--no-assets`.

## Files

| File | What |
|---|---|
| `gl.js` | matrices, programs (a missing uniform gives null), buffers, render targets, mesh builder |
| `world.js` | the generated city: blocks, buildings and their colliders, palms, parks, lamps, neon signs (a stroke font in tubes), traffic signals (`Signals`: the timing the shader and the traffic share), lanes and routes |
| `env.js` | Radiance `.hdr` reader, the sky as light (prefiltered levels), mixing two skies |
| `pbr.js` | the shading shared by every shader (GGX, sky light, sun shadow, lamps, headlights, fog), the glTF car |
| `gltf.js` | glTF 2.0 loader (materials with clearcoat, transmission, texture transforms, variants); `GLTF.merge()` makes a copy in few draws (41 instead of 109 for the car of the traffic) |
| `shaders.js` | sky, facades (windows with rooms behind them, shops with shelves, rolling shutters), roads (wet, puddles, rain rings, reflection), sea, post |
| `details.js` | the depth of the facades: unit meshes (a box, an awning) placed on the grid of the windows, one instance per piece, in one chunk per lot (culled by the view and the distance) |
| `rain.js` | the rain: drops in a box that follows the eye, streaks along their motion seen by the camera, splashes; all moved by the vertex shader |
| `physics.js` | the vehicle (4 raycast springs, tire slip, automatic gearbox, brakes, collisions) and the autopilot |
| `traffic.js` | the traffic: cars that follow their lane, slow in the turns, keep their distance, stop at red lights |
| `hud.js` | the HUD: panels whose shader blurs the city under them (`n_backdrop`) |
| `renderer.js` | the passes: shadow map, mirrored reflection, scene, bloom, composite (motion blur, vignette, grain) |
| `main.js` | time of day, rain, cameras, keys, lights, the loop |

The loop of a frame allocates nothing: matrices are written into arrays made once (`M4.*(…, out)`), poses, lights,
the entries of the models and the HUD state are objects reused each frame. The 2 s log line gives the time of the
garbage collector and how much the heap grew (`document.getFrameRecords()`). Without
`ANGLE_instanced_arrays` the facades stay flat and there is no rain.

## Sound hooks

`Neon.player` is the player's `Vehicle`: `on("tick", fn)` gets `{speed, rpm, gear, throttle, slip}` each frame,
`"skid"` `{amount}`, `"collision"` `{impulse, speed, intensity, x, y, z}`, `"gear"` `{gear}` (the objects of
`"tick"` and `"skid"` are reused: read them in the listener, don't keep them). `Neon.audio` is the state of the frame
(player, listener, traffic, env), and `Neon.onAudioFrame(audio)` is called with it once per frame. A hit of the
traffic is a `"collision"` with `traffic: true`.
