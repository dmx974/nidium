# perf

Three benchmarks, each one a window that runs `requestAnimationFrame()` non-stop and counts the frames.
The fps is shown on screen (updated every 500 ms) and logged once with `console.log` (stdout): it is the
average over 5 s, after a 1 s warm-up. The loop then stops, so an idle window costs nothing.

- [boxes](boxes/index.nml): 10 000 boxes (`Elements.Create`, a native background and radius), each one moved
  every frame on a sin/cos curve. Layout and repaint of 10 000 nodes per frame.
- [list](list/index.nml): a `<ui-virtual-list>` of 1 000 000 rows, scrolled 6 px per frame.
- [text](text/index.nml): 2 000 labels, each one's text changed every frame (fixed size, so no new layout).

Run one from the root of the sources (the log goes to the console of `nidium.exe`, which is the terminal it
was started from):

    bin\nidium.exe demos\perf\boxes\index.nml

## Numbers

Measured on Windows 10, NVIDIA GeForce RTX 4090, display at 164 Hz, OpenGL build (`bin\nidium.exe`):

| Benchmark | Objects | fps (5 s average) |
|---|---|---|
| boxes | 10 000 boxes moved every frame | 73.3 and 75.6 |
| list | 1 000 000 rows, scrolled | 165.3 |
| text | 2 000 labels changed every frame | 165.3 |

Creating the 10 000 boxes took 32 ms.

**The list and text numbers are the refresh rate of the display, not the speed of the engine:** the frames
are paced by the display, so they stop at the refresh rate (165.3 fps here, for a display reported at 164 Hz).
They show that the work fits in one refresh, not how much more it could do. The boxes benchmark is the one
that is over the limit: 10 000 nodes laid out and moved each frame.
