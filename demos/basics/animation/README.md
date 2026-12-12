# animation

Two elements animated with `requestAnimationFrame()`: a box moves along a track (`position: "relative"`,
then `left`), and a bar fades in and out (`opacity`). The loop requests the next frame only while the
animation runs; after 4 seconds it stops and the status line says so.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
