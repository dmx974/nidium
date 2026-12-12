# Morph

GPU effects on live, interactive UI: what a browser can't do with its DOM.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — drives the mouse, logs [morph] lines

- **Four real screens** of the UI kit: a sign-up form, an inbox, settings, apps. The top bar switches between
  them with a shader transition: **Dissolve** (fbm noise with a burning edge), **Ripple** (a refracting wave from
  the point that was clicked), **Pixel sort** (bands sliding, bright pixels melting down their column, blocks
  dropping out), **Page curl** (the page rolls on a cylinder, paper back, shadow). **Auto** cycles through them.
  The new screen answers the mouse during the whole transition: type in the form while it dissolves.
- **Apps**: a carousel of 8 live cards turned with the native transforms (`translateX/Y`, `scaleX/Y`), drawn
  back to front with `bringToFront()`. Drag to turn it (with inertia), click a card to bring it in front. The
  switches and buttons of the cards work while they move.
- **Lens** (top right): a live magnifier under the pointer, with a frosted rim. What moves under it (the
  carousel turning, a transition) moves in it, and clicks go through it to the UI.

## How

A transition reads the window (`document.getScreenData()`, 3 to 6 ms for 1600x900), puts the picture in a
full window canvas with a fragment shader (`attachFragmentShader()`), swaps the screens under it and animates
`u_t`. The shader outputs transparent pixels where the new screen shows, and the canvas has
`pointerEvents = false`: the new screen is live at once.

The lens is a 300x300 canvas that follows the pointer, with nothing drawn on it: its shader reads `n_backdrop`,
what the window shows under the canvas, copied by nidium just before the canvas is drawn
(`attachFragmentShader(src, { backdropMargin: 8 })`, OpenGL builds). `n_BackdropCoord` is where the current
fragment is in it, and a mipmap bias (`texture2D(n_backdrop, uv, 3.0)`) blurs the rim for free.

`shaders.js` has the five shaders, `morph.js` the rest.

## Measured (Windows, OpenGL, RTX 4090, 165 Hz, `NIDIUM_FRAME_TIMING=1`)

- Transitions: 6.0 ms per frame (the refresh rate) for all four, the longest frame 7 to 12 ms (the first
  frame of the apps screen). Frame timing: draw 0.3 to 0.5 ms, 0.8 ms for the curl over the carousel.
- Carousel turning: draw 0.25 ms, flush 0.5 ms. With the lens over it: draw 0.6 to 0.9 ms (Skia is flushed
  before the lens, the backdrop is copied and its mipmaps made).

## Limits of nidium met here

- A shader can't run on a subtree (its children): the transitions still run on a picture of the window read by
  the CPU (`getScreenData()` then `putImageData()`, 6 MB each way), so the old screen is frozen during the
  transition. Magnified, the lens shows the pixels scaled up, not the UI drawn again bigger.
- `n_backdrop` is given by the OpenGL builds only (Windows, Linux); on Metal it is declared but unbound.
- `getScreenData()` can give a picture a frame or two old: the snapshot of a transition waits 3 frames after
  hiding the lens.
- `setVertexOffset()` moves the points of a 4x4 grid: too coarse to bend a page, so the curl is done in the
  fragment shader.
- `UI.bounds()` ignores the transforms: the selftest computes where a moving card's button is on screen.
