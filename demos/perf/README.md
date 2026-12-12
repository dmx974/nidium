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

**The list and text numbers are the refresh rate of the display, not the speed of the engine:** the frames
are paced by the display (164 Hz here), so they stop at the refresh rate. Their steps take well under 2 ms, which shows
that the work fits in one refresh, not how much more it could do. The boxes benchmark is the one that is over the
limit: 10 000 nodes laid out and moved each frame, most of the time in `draw`.
