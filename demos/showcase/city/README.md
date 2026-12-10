# Neon Bay

An original coastal city at any hour, with a car you drive: WebGL, physically based shading, image based light,
shadows, wet roads that mirror the city, street lamps that light the fog.

```sh
node tools/fetch-assets.js city            # once: the HDR skies, textures and the car (see ASSETS.md)
bin/nidium.exe demos/showcase/city/index.nml
```

The assets are read through `demos/showcase/photoreal/assets`, the link that `tools/fetch-assets.js` makes to the
directory it downloads to. Without them the city still starts, plainer: gradient skies, a car of boxes, untextured
roads and walls (`--no-assets` shows it).

Keys: WASD or the arrows to drive, space for the hand brake, P toggles the autopilot (on at start), T adds an hour,
R toggles the rain, C changes the camera (chase, side, front).

Options: `--time=21.5` (hour at start), `--hold` (the clock stops), `--timescale=60` (game seconds per second),
`--rain`, `--camera=0|1|2`, `--drive` (no autopilot), `--stunt` (a scripted launch, hand brake spin and wall hits),
`--no-assets`.

## Files

| File | What |
|---|---|
| `gl.js` | matrices, programs (a missing uniform gives null), buffers, render targets, mesh builder |
| `world.js` | the generated city: blocks, buildings and their colliders, palms, parks, lamps, lanes and routes |
| `env.js` | Radiance `.hdr` reader, the sky as light (prefiltered levels), mixing two skies |
| `pbr.js` | the shading shared by every shader (GGX, sky light, sun shadow, lamps, headlights, fog), the glTF car |
| `gltf.js` | glTF 2.0 loader (materials with clearcoat, transmission, texture transforms, variants) |
| `shaders.js` | sky, facades (windows with rooms behind them), roads (wet, puddles, rain rings, reflection), sea, post |
| `physics.js` | the vehicle (4 raycast springs, tire slip, gears, brakes, collisions) and the autopilot |
| `renderer.js` | the passes: shadow map, mirrored reflection, scene, bloom, composite (motion blur, vignette, grain) |
| `main.js` | time of day, rain, cameras, keys, lights, the loop |

## Sound hooks

`Neon.player` is the player's `Vehicle`: `on("tick", fn)` gets `{speed, rpm, gear, throttle, slip}` each frame,
`"skid"` `{amount}`, `"collision"` `{impulse, speed, intensity, x, y, z}`, `"gear"` `{gear}`. `Neon.audio` is the state of the frame
(player, listener, traffic, env), and `Neon.onAudioFrame(audio)` is called with it once per frame.
