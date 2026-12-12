# Liquid Glass

Floating panels of refractive glass over a live 3D scene, in one WebGL context (1600x900, resizable).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — drags a panel, then shatters one

- **Drag** a panel: it follows the mouse on a spring, and the glass wobbles with its speed.
- **Double click** a panel: it shatters into 120 shards that fly away from the click and fall. The panel forms
  again 3 s later.

## How it works

- `scene.js`, pass 1: the scene is raymarched into a texture through a framebuffer. It shows iridescent metaballs
  (thin-film colors, sky reflections) over a mirror floor with a neon grid, under a banded sunset.
- Pass 2: a full-screen shader draws the texture with the glass panels on top. The panels are rounded boxes,
  given as uniform arrays. For each pixel inside a panel:
  - the edge of the glass has a rounded bevel 28 px wide, which bends the scene inwards (refraction);
  - the face magnifies the scene slightly;
  - 9 blur taps sample each color channel at a different offset (frosting and chromatic dispersion);
  - the glass gets a tint, a specular rim lit from the top left, a thin border, a sheen that moves across it, and a
    soft shadow under the panel.
- Pass 3: the shards are triangles drawn with alpha blending. Each one refracts the scene texture according to
  its spin. Their physics (velocity, gravity, rotation, flip) runs in JS.
- `main.js`: the panel state, the mouse (the events of every canvas go up to `document.canvas`), and the text.
  The text is drawn on transparent 2D canvases that follow the glass, so it stays crisp. The frame rate is shown
  in a panel and logged every second (`[liquid-glass] fps N`).

Measured: 165 fps (the refresh rate of the display) on an RTX 4090 at 1600x900, also while the shards fall.
