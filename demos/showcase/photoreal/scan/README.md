# Photoreal // Scan

Photogrammetry scans on a plinth in a dark gallery: a marble bust with 8K maps, a bronze lion head, a coastal
rock (1.3 M triangles) and a sea cliff (1.5 M). A key light you drag around the specimen, a scanner that sweeps
it, and the views of a lab: lit, clay, cavity, ambient occlusion, normals.

## Installation

[Set up Nidium](../../../../docs/en/guide/getting-started/installing.md) once. Scene assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Keys: 1-4 specimens, S scanner, V next view, L drags the light instead of the camera, C cinematic/orbit, space
next shot, H hides the overlay. Mouse: drag (camera or light), wheel to zoom.

Arguments: `--specimen=N`, `--view=N`, `--scan`, plus the common ones, see [../README.md](../README.md).

Events on `globalThis.Photoreal` (besides `cut`, `control`, `hud`, `mode`): `specimen { name, triangles }`,
`scanner { on }`, `scan { pass }` (each sweep), `light { yaw, pitch }`.

Assets: [ASSETS.md](ASSETS.md) (Poly Haven, CC0).
