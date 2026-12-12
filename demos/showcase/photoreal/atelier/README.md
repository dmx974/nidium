# Photoreal // Atelier

An artist's studio in the morning: black steel windows, herringbone parquet, plaster walls, Poly Haven
furniture. The sun of the HDRI comes through the windows: the shadows of the frames on the floor, light shafts
in the dust, the room lit by the sky and by the light the floor sends back.

## Installation

[Set up Nidium](../../../../docs/en/guide/getting-started/installing.md) once. Scene assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Keys: T time-lapse, L pendant lamps, C cinematic/orbit, space next shot, H hides the overlay. Mouse: drag to
orbit, wheel to zoom. The SUN slider turns the sun around the windows.

Arguments: `--sun=A` (-1.2 to 1.2), `--lamps`, plus the common ones, see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `time { angle }`, `lamps { on }`,
`timelapse { on }`.

Assets: [ASSETS.md](ASSETS.md) (Poly Haven, CC0).
