# Darkroom

A photo editor starter. The four photos are drawn at startup (landscape gradients, shapes, noise), so there is nothing to download.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## How it works

- `photos.js`: the procedural photos, the parameters (grouped for the accordion) and the presets.
- `editor.js`: **one fragment shader** (`EDIT_SHADER`) used by the big canvas and by each preset thumbnail. Uniforms: exposure, contrast, highlights, shadows, saturation, temperature, tint, vignette, grain and sharpen (an unsharp mask from four neighbours), plus the before/after split (`u_split`: the original is shown left of it, with a divider and a handle drawn by the shader) and the view (`u_zoom`, `u_ox`/`u_oy`, `u_rot`). `editPixel()` is the same maths on one pixel in JS.
- `index.nml`: the layout (filmstrip, stage, right panel), `<ui-slider>`s grouped in `<ui-accordion>` sections, the presets grid, Undo (a snapshot before each preset, reset or slider drag), Reset, Compare (drag on the photo to move the divider), Rotate (90 degrees, fitted) and zoom (Ctrl + wheel around the pointer, click the percentage to reset).
- The histogram is computed from `getImageData()` of a 96x64 copy of the photo, edited on the CPU with `editPixel()` and throttled to one update per 90 ms. It does not include vignette, grain and sharpen.

## Notes

- Zoom and rotation are done in the shader, not with the native `scale`/`rotate` of the canvas: a canvas that has a shader ignores its transform (it is drawn directly).
- A canvas with a shader is drawn at every frame (the compositor cannot tell what it shows), so the window is not idle, but a frame costs about 0.5 ms.
