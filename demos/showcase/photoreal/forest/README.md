# Photoreal // Forest

A clearing at dawn in the mist: trees of a million triangles each, ferns, grass, shrubs, boulders and a fallen
trunk on rolling ground, about 8 000 instances (22 M triangles) moved by the wind. A low sun through the leaves:
cascaded shadows and the light shafts they cut in the mist.

```sh
node tools/fetch-assets.js forest
bin/nidium demos/showcase/photoreal/forest/index.nml
```

Keys: W gust of wind, C cinematic/orbit, space next shot, H hides the overlay. Mouse: drag to orbit, wheel to
zoom. The TIME slider moves the sun (5:30 to 11:00).

Arguments: the common ones, see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `gust { strength }`,
`time { hour }`.

Assets: [ASSETS.md](ASSETS.md) (Poly Haven, CC0).
