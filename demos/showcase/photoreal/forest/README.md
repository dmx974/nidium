# Photoreal // Forest

A clearing at dawn in the mist: trees of a million triangles each, ferns, grass, shrubs, boulders and a fallen
trunk on rolling ground, about 8 000 instances (22 M triangles) moved by the wind. A low sun through the leaves:
cascaded shadows and the light shafts they cut in the mist.

## Installation

[Set up Nidium](../../../../docs/en/guide/getting-started/installing.md) once. Scene assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Keys: W gust of wind, C cinematic/orbit, space next shot, H hides the overlay. Mouse: drag to orbit, wheel to
zoom. The TIME slider moves the sun (5:30 to 11:00).

Arguments: the common ones, see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `gust { strength }`,
`time { hour }`.

Assets: [ASSETS.md](ASSETS.md) (Poly Haven, CC0).
