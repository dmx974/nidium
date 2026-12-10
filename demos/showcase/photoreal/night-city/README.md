# Photoreal // Night City

A street at night in the rain: two rows of apartment buildings built from the modular facade kit of Poly Haven
(thousands of instanced pieces, lit rooms behind the windows), wet asphalt with puddles and a mirror reflection,
sodium street lamps, neon signs made of tubes, rain, and fog that scatters the light of every lamp.

```sh
node tools/fetch-assets.js night-city
bin/nidium demos/showcase/photoreal/night-city/index.nml
```

Keys: R rain, F lightning, C cinematic/orbit, space next shot, H hides the overlay. Mouse: drag to orbit, wheel
to zoom.

Arguments: the common ones, see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `rain { on }` (it starts with the
rain on), `lightning { strength }`, `flicker { sign, on }` (the tube of the BAR sign).

Assets: [ASSETS.md](ASSETS.md) (Poly Haven, CC0).
