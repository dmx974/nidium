# perf

Three benchmarks, each one a window that runs `requestAnimationFrame()` non-stop and counts the frames.
The fps is shown on screen (updated every 500 ms) and logged once with `console.log` (stdout): it is the
average over 5 s, after a 1 s warm-up. The loop then stops, so an idle window costs nothing.

- [boxes](boxes/index.nml): 10 000 boxes (`Elements.Create`, a native background and radius), each one moved
  every frame on a sin/cos curve. Layout and repaint of 10 000 nodes per frame.
- [list](list/index.nml): a `<ui-virtual-list>` of 1 000 000 rows, scrolled 6 px per frame.
- [text](text/index.nml): 2 000 labels, each one's text changed every frame (fixed size, so no new layout).

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. These benchmarks have no additional installation step.

## Run

Double-click `index.nml` or open Windows Command Prompt, macOS Terminal or a Linux shell in the chosen benchmark folder and run the following command.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Use the terminal to see timing logs.

## Numbers

Measured on 2026-12-10, Windows 10, NVIDIA GeForce RTX 4090, display at 164 Hz, OpenGL build (`nidium`).
The steps are the averages of `NIDIUM_FRAME_TIMING=1` (set in the environment of the process), in ms per frame, over
the frames after the warm-up (the first 120-frame line is skipped):

| Benchmark | Objects | fps (5 s average) | js | layout | layerize | composition | draw | flush |
|---|---|---|---|---|---|---|---|---|
| boxes | 10 000 boxes moved every frame | 68.9 and 73.0 (two runs) | 1.39 | 2.70 | 1.63 | 1.75 | 5.48 | 0.93 |
| list | 1 000 000 rows, scrolled | 164.9 | 0.04 | 0.03 | 0.06 | 0.01 | 0.05 | 0.14 |
| text | 2 000 labels changed every frame | 164.3 | 1.35 | 0.00 | 1.21 | 0.14 | 0.27 | 0.14 |

The steps of boxes add up to about 13.9 ms, which is the frame at 72 fps. Creating the 10 000 boxes took 33 to 34 ms.
The timing lines are printed every 120 frames, so each run gives only two or three averages: the boxes fps varied by
about 6 % between runs.

On 2026-12-19, on V8 (same machine, the window not shown: `NIDIUM_BACKGROUND=1`), boxes runs at 116 to 118 fps
(js 1.0, layout 2.3, layerize 0.5, composition 0.6, draw 2.8, flush 1.0) and creating the 10 000 boxes takes 38 ms.
It took 72 to 87 ms that morning: the engine had changed since the table above, and with it what costs in the
JavaScript of the framework. What was measured, in microseconds for one element:

| | 2026-12-10 (SpiderMonkey) | V8, before | V8, 2026-12-19 |
|---|---|---|---|
| `new Canvas(6, 6)` | 0.80 | 0.65 | 0.65 |
| `Elements.Create("span")` | 1.50 | 3.51 | 1.77 |
| `Elements.Create("span", { class: "dot" })` (four styles) | 2.00 | 5.07 | 2.26 |
| the loop of boxes: create, a background color, `add()` | 3.80 | 7.90 | 4.23 |

Three things made the difference, none of them in native code: the registries of a shadow root kept a `WeakRef` of
each element (1 us), each `element.style` was given its element with `Object.defineProperty()` (0.8 us), and a style
was read and written by a name that changed at each call (`element[this.name]`, `style[prop]`: 0.2 us each, ten
times what a property takes by its name). See `src/Embed/ShadowRoot.js` and `src/Embed/lib/ElementsStyles.js`.

**The list and text numbers are the refresh rate of the display, not the speed of the engine:** the frames
are paced by the display (164 Hz here), so they stop at the refresh rate. Their steps take well under 2 ms, which shows
that the work fits in one refresh, not how much more it could do. The boxes benchmark is the one that is over the
limit: 10 000 nodes laid out and moved each frame, most of the time in `draw`.
