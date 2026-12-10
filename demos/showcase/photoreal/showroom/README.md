# Photoreal // Showroom

A product on a turntable in a photo studio: the Khronos concept car (clearcoat paint, glass, three paint
variants), the chronograph watch (four variants) and the chess set (transmission and volume). Lit by a studio
HDRI, a key spot light with a soft shadow, and a mirror floor.

```sh
node tools/fetch-assets.js showroom
bin/nidium demos/showcase/photoreal/showroom/index.nml
```

Keys: 1-3 products, V next material variant, C cinematic/orbit, space next shot, H hides the overlay.
Mouse: drag to orbit, wheel to zoom.

Arguments: `--product=N`, plus the common ones (`--shot=N`, `--orbit`, `--hide-ui`, `--scale`, `--seconds`,
`--set`), see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `product { name }`,
`variant { name }`, `environment { name }`, `turntable { speed }` (rad/s, 0 to 0.6).

Assets and credits: [ASSETS.md](ASSETS.md) (CC-BY 4.0 models: the credits are shown in the overlay).
