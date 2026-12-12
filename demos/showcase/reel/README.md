# Reel

A 78 second animated short, drawn live: nothing is a video, every frame is computed and drawn when it is shown.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --t=27 --hold` — a given time, paused
- `nidium index.nml --loop --stats` — plays again at the end, logs the frame rate

Move the mouse to see the transport: click a chapter or drag along the bar to scrub, click anywhere else to
pause. Keys: `space` pauses, `←` `→` go to the previous or next chapter, `↑` `↓` move one second, `Home`
starts again. Other arguments: `--no-post` (without the film look), `--hud` (the transport stays on screen), `--no-warmup`,
`--quit` (closes the window at the end), `--selftest` (scrubs, jumps and pauses with simulated mouse events,
logs `[reel] selftest:` lines and quits).

## One line

The piece follows a red point, and what a line becomes when it is given time.

| | | |
|---|---|---|
| I | **Point** (0:00) | A point wakes up, blinks, looks around. A clock of ticks gathers around it, falls into it, and it lets go: a line, which rings like a string. |
| II | **Line** (0:09) | The line closes into a circle and takes four lessons: *ease*, *bounce*, *anticipate*, *follow through*. Each word moves the way it says, a graph draws the curve at work, and the shape obeys it. |
| III | **Fold** (0:22) | The shape is a sheet of paper. Three folds make a hat, a pull makes a boat, and a sea of lines rises under it. Islands stand up like a pop-up book. |
| IV | **Walk** (0:36) | On the shore the line stands up, with the point for a head, and walks through a day into a night. The world draws itself as it comes near; the lamps light up when it passes. It stops and points at the sky. |
| V | **Sky** (0:50) | The camera goes where it points: a flight through a field of stars and a nebula, which gather into a galaxy. "Every light is a point that someone gave time." Then the galaxy falls into its own core. |
| VI | **Name** (1:04) | The core bursts, and its 300 000 points are thrown to their places: a word, and the sky around it. The line draws itself through them, throwing sparks, and the red point falls home: the dot of the first i. The sky rings. |

## How it is made

**Time is the only state.** Every scene is `draw(ctx, t)`: what it shows is a pure function of the time of
the piece, so the timeline can be scrubbed in both directions and `--t=41.5 --hold` always gives the same
picture. There is no simulation to step: the bounce of the ball is the closed form of its parabolas
(`bounce()`), the springs are damped cosines (`E.spring`, `ring()`), the echoes of the spinning triangle are
the state of the shape evaluated a few milliseconds earlier, the walker is a function of the distance walked,
the 300 000 particles are placed by their vertex shader from `u_t` and a seed, and the shake of the camera
at each blow of the piece is a damped swing of the time since that blow (`Reel.shake()`).

- `core.js`: the toolbox. `key(t, [time, value, ease], ...)` keyframes, the easings, analytic springs and
  bounces, hashed noise, and the type: `type()` sets a line letter by letter (kerned advances measured once
  per string) and gives each letter its own offset, scale, rotation and opacity; `caption()` is the voice of
  the piece.
- `stage.js`: the layers, the clock and the transport. From the bottom: the WebGL canvas (chapters V and VI
  only), the 2D canvas of the scenes, a canvas with nothing drawn on it whose fragment shader reads the
  window under it (`n_backdrop`) and gives the film its look: a glow made of the lower mipmaps of the
  backdrop (`texture2D(n_backdrop, uv, 4.0)`: blurs that cost nothing), a horizontal streak of what is
  bright (an anamorphic lens), chromatic aberration (stronger for a moment after a blow), vignette and grain. The transport is one more canvas, hidden until the mouse moves. Paused, with the transport at rest,
  the piece asks for no frame at all.
- `point.js`, `line.js`, `fold.js`, `walk.js`, `sky.js`: the six chapters. A scene can go on drawing after
  its end (`post`) so that chapters overlap: the sea of III leaves to the left while the walker of IV sets
  off, the ground of IV goes down while the camera of V tilts up to the sky.
- `word.js`: the name, as Path2D strokes of one weight.

What each chapter uses of nidium:

- **II** morphs four `Path2D` built with the same four curves into each other (`interpolate()`, with a
  spring as `t`: it overshoots past 1). The point rides the outline with `getPointAtLength()`.
- **III** folds paper with one line of geometry: seen from above, the points of a flap keep their place
  along the crease and their distance to it is multiplied by the cosine of the angle of the fold.
- **IV** is a two-bone solver for the knees, a step cycle for the feet and a camera that leads the walker.
- **V** and **VI** are one `gl.drawArrays(gl.POINTS, 0, 300000)` with additive blending, over one triangle
  whose fragment shader is the night: a nebula of warped noise in two layers that grow towards the camera
  and take turns (so the flight goes through it), the glow of the galaxy and the flash of the burst. A third
  of the points have a place in the name: `word.js` gives them a point of its strokes
  (`getPointAtLength()`); the others become its sky. The vertex shader takes each point through all its
  lives: star of the field, star of the galaxy, fallen into the core, thrown to its place (past it, and
  back), pushed by the ring of the landing. The line that then draws the name over them is
  `ctx.stroke(path.trimmed(0, t))`; its sparks are born where the line was at earlier times.

## For the score

The piece tells what happens when, for sound (`score.js`, by another hand) or anything else that follows it:

- `Reel.timeline`: the chapters, `{ num, name, t, dur, mood, cues }`; `Reel.cues`: all the cues sorted by
  time, `{ t, type, chapter, dur, intensity, x, note }` (`x` from 0, left, to 1, right). A scene declares
  its own (`cues: [[time, type, {...}]]`, in its own time). The ones that follow the animation are computed
  with the functions that draw it: the landings of the ball, each step of the walker, each lamp, each letter.
- `Reel.time`, `Reel.playing`, `Reel.duration`, and the events `Reel.on("frame", (t, dt, playing) => ...)`,
  `"seek"` (any jump of the time), `"play"`, `"pause"`, `"cue"` (the time passes a cue while playing).
- The scene files only need `Path2D` to build the list: with a stub of it they load in node, to render
  the score offline.

## Measured

Windows 10, OpenGL, RTX 4090, 165 Hz display, 1600x900, `NIDIUM_FRAME_TIMING=1` and `--stats`.
The piece runs at the rate of the display (165 fps) from the first to the last second.

| | JS | draw | flush | worst frame |
|---|---|---|---|---|
| I Point, II Line | 0.2 to 0.3 ms | 0.25 to 0.5 ms | 0.04 ms | 7 to 8 ms |
| III Fold, IV Walk | 0.2 to 0.55 ms | 0.3 to 0.9 ms | 0.04 ms | 7 to 12 ms |
| V Sky, VI Name (300 000 points and the nebula; 120 000 more, 9 times, during the flight) | 0.3 to 0.85 ms | 0.4 to 0.9 ms | 0.01 ms | 6 to 12 ms, see below |

Averages over the 78 s: JS 0.4 to 0.5 ms, draw 0.45 to 0.6 ms, flush under 0.05 ms per frame, of the 6.06 ms
a frame lasts at 165 Hz. `--stats` logs every frame over 12 ms with what the engine measured for it
(`document.getFrameRecords()`: JS, draw, flush, GC).

The last two chapters were measured while other programs were drawing on the same GPU (50 to 67 % busy
before Reel started): the 2 s windows stayed between 149 and 165 fps, with isolated frames of 12 to 30 ms
that moved from one run to the next (in one run none during the flight, in the other none after it) and
also showed up in chapters that had none on a quiet machine. Measure again on a quiet one before quoting a
worst frame for them.

**The first time costs.** Skia compiles a program the first time it draws each kind of thing, and
rasterizes a glyph the first time it is set: played cold, the piece had a frame of 20 to 65 ms at the first
gradient, the first shadow, the first sentence of each chapter (53 ms at 0:31, 65 ms at 0:35). So the piece
draws itself once before it starts, a frame for every 0.3 s of its timeline, behind the "REEL" slate
(about 2 s). `--no-warmup` skips it. nidium now keeps the programs Skia compiled on disk: without the
warm-up, a second run had two frames over 12 ms in 78 s (the very first one, 28 ms, and 23 ms at 0:20, the
first frame that strokes more than ten big paths: the canvas switches to a multisampled surface), where a
run without that cache (`NIDIUM_NO_SHADER_CACHE=1`) had twelve, up to 57 ms. The slate stays for the first
run ever and for that switch.

## Notes

- The faces are Georgia Italic and Segoe UI Light / Semilight, loaded from the system font directory with
  `document.loadFont()` (the 2D context can only ask the system for the regular style of a family). On
  another system the piece falls back to the Georgia and Segoe UI families, or the default font.
- `n_backdrop` is only given to the shaders of the OpenGL builds (Windows, Linux): on Metal the piece needs
  `--no-post`.
- The clock is `performance.now()`.
