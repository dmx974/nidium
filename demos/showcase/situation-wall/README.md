# Situation wall

The 3D scenes of the four control rooms (ORBITAL, SKYWATCH, MERIDIAN, SENTINEL) as four tiles of one window, with an alert ticker that collects what the rooms raise.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- A click on a tile (or the keys 1 to 4) maximises it with an animation; Esc or the BACK button returns. A maximised tile gets a 2048 shadow map when its room uses one; the hidden tiles are not drawn.
- The window is resizable (`<resizable>true</resizable>`): tiles, panels and render targets follow it, from 480x360 up. The two full window canvases (background and WebGL) are made as big as a screen and never resized: a resized one ends over the others. `window.on("resize")` did not reach the page, so the loop compares `innerWidth` and `innerHeight` at each frame.
- One window, one WebGL 2 canvas, one context, one loop. Each tile is a `CRGL.Scene` (`../lib/control-rooms-gl.js`) created with `{ canvas, gl, share }`: it shares the programs and meshes of the first scene, draws in its own multisampled target and is composed in its rectangle of the canvas (`place()`). `resize()` and `enableShadow()` serve the maximise.
- The 3D code is the one of the rooms: `scene3d.js` of each room (`MISSION3`, `AIR3`, `GRID3`, `CYBER3`) is used by the room and by the wall.
- The simulations (`sims.js`) are headless and stepped at 10 to 20 Hz: aircraft and conflicts, the real grid model (heat wave, a generator trip, restoration), attack arcs with a breach every minute, the launch replayed at x6. Each one calls `emit(text, level)` for what is worth an alert.
- Budget measured with `NIDIUM_FRAME_TIMING=1`: about 1.3 ms of JS per frame for the four tiles, 160 fps.

## Events for the sound

`window.sfx("alert", { room, text, level })` (level 0 information, 1 warning, 2 critical), `window.sfx("maximise", { room })`, `window.sfx("restore", { room })`. The same events reach `window.WALL.on("alert" | "maximise" | "restore", fn)`. `window.WALL.alerts` is the list (newest first), `WALL.maximised` the index of the maximised tile or -1, `WALL.maximise(i)` and `WALL.restore()` drive it from a script.
