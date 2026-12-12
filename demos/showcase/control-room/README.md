# NIGHTGLASS // Control Room

A spy-movie control screen, full window (1600x900, resizable).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- **Background** (`sky.js`): one WebGL canvas the size of the window. A raymarched volumetric cloud deck that the
  camera flies over, lit by a low amber sun. Every 14 s, a detonation: a fireball volume (noise displaced, cooling
  from white to orange to smoke) that lights the clouds around it, a shockwave ring on the cloud deck, the halo of
  the spherical shock front, a screen flash, a camera shake, and 9000 GL points (embers and sparks) with additive
  blending. The camera is computed in JS, so the particles and the reticle use the same projection as the clouds.
- **Panels** (`ui.js`): 2D canvases, translucent dark glass with chamfered corners, thin cyan/amber lines, Consolas.
  - Radar: a 2D canvas with a **fragment shader**. The 2D context draws the grid in the green channel, the echoes in
    the red one and the hostiles in the blue one; the shader turns them into the sweep, its phosphor trail (echoes
    light up when the beam passes), blinking hostiles, grain and scan lines.
  - Threat level: a 2D canvas with a **glitch shader** (row displacement, chromatic split, noise), small glitches at
    random, strong ones when the level changes. The text is only drawn again when it changes; the shader animates it.
  - Countdown to the next detonation, gauges and counters, a signal matrix, a world map made of dots (rasterized
    from coarse polygons at startup) with animated intercept arcs, a waveform and a spectrum with peak hold, a
    terminal typing its log, a ticker, and a reticle that locks on the predicted target 5 s before the detonation.
- **Everything reacts to the detonation** (`main.js`): radar hostiles, red arcs from a city, the terminal alerts,
  gauges in the red, the threat level to CRITICAL, the countdown.

One `requestAnimationFrame()` loop drives everything; the frame rate is shown in the top bar and logged every
second (`[control-room] fps N`).

## Notes

- Measured: 165 fps (the refresh rate of the display) on an RTX 4090 at 1600x900, during the detonations too.
- On a resize, all the 2D canvases are created again 150 ms after the size stops changing; the WebGL canvas is
  resized at once.
