# Morph

GPU effects on live, interactive UI: what a browser can't do with its DOM.

```sh
cd bin && ./nidium.exe ../demos/showcase/morph/index.nml
./nidium.exe ../demos/showcase/morph/index.nml --selftest      # drives the mouse, logs [morph] lines
```

- **Four real screens** of the UI kit: a sign-up form, an inbox, settings, apps. The top bar switches between
  them with a shader transition: **Dissolve** (fbm noise with a burning edge), **Ripple** (a refracting wave from
  the point that was clicked), **Pixel sort** (bands sliding, bright pixels melting down their column, blocks
  dropping out), **Page curl** (the page rolls on a cylinder, paper back, shadow). **Auto** cycles through them.
  The new screen answers the mouse during the whole transition: type in the form while it dissolves.
- **Apps**: a carousel of 8 live cards turned with the native transforms (`translateX/Y`, `scaleX/Y`), drawn
  back to front with `bringToFront()`. Drag to turn it (with inertia), click a card to bring it in front. The
  switches and buttons of the cards work while they move.
- **Lens** (top right): a magnifier under the pointer. Clicks go through it to the UI.

## How

A transition reads the window (`document.getScreenData()`, 3 to 6 ms for 1600x900), puts the picture in a
full window canvas with a fragment shader (`attachFragmentShader()`), swaps the screens under it and animates
`u_t`. The shader outputs transparent pixels where the new screen shows, and the canvas has
`pointerEvents = false`: the new screen is live at once. The lens is the same thing, its picture is read again
after each click, transition and turn of the carousel (it hides itself 3 frames before, or it would be in its
own picture).

`shaders.js` has the five shaders, `morph.js` the rest.

## Measured (Windows, OpenGL, RTX 4090, 165 Hz, `NIDIUM_FRAME_TIMING=1`)

- Transitions: 6.0 ms per frame (the refresh rate) for all four, the longest frame 7 to 12 ms (the first
  frame of the apps screen). Frame timing: draw 0.3 to 0.5 ms, 0.8 ms for the curl over the carousel.
- Carousel turning: draw 0.25 ms, flush 0.5 ms.

## Limits of nidium met here

- A shader only sees its own canvas (`n_texture`), not its children nor what is under it: there is no way to
  run a shader on a subtree, nor to read the backdrop. So the effects run on a picture of the window read by the
  CPU (`getScreenData()` then `putImageData()`, 6 MB each way): the old screen is frozen during the transition,
  and the lens shows the UI as it was at the last read (an animation under it isn't magnified live).
  Magnified, it's the pixels scaled up, not the UI drawn again bigger.
- `getScreenData()` can give a picture a frame or two old: the lens read 2 frames after hiding itself still had
  itself in it (it has to wait 3).
- The programs of 2D canvases have `uniform1f()` and `uniform2fv()`... but no `uniform2f/3f/4f()` (WebGL has both).
- `setVertexOffset()` moves the points of a 4x4 grid: too coarse to bend a page, so the curl is done in the
  fragment shader.
- `UI.bounds()` ignores the transforms: the selftest computes where a moving card's button is on screen.
