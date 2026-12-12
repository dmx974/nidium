# Photoreal // Showroom

A product on a turntable in a photo studio: the Khronos concept car (clearcoat paint, glass, three paint
variants), the chronograph watch (four variants) and the chess set (transmission and volume). Lit by a studio
HDRI, a key spot light with a soft shadow, and a mirror floor.

## Installation

[Set up Nidium](../../../../docs/en/guide/getting-started/installing.md) once. Scene assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Keys: 1-3 products, V next material variant, C cinematic/orbit, space next shot, H hides the overlay.
Mouse: drag to orbit, wheel to zoom.

Arguments: `--product=N`, plus the common ones (`--shot=N`, `--orbit`, `--hide-ui`, `--scale`, `--seconds`,
`--set`), see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `product { name }`,
`variant { name }`, `environment { name }`, `turntable { speed }` (rad/s, 0 to 0.6).

Assets and credits: [ASSETS.md](ASSETS.md) (CC-BY 4.0 models: the credits are shown in the overlay).
