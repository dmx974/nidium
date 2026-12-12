# Imprint

A title sequence for nidium, 44 seconds, typeset and drawn live. The word is never a picture of text: it is
the outline of its glyphs, which a pen draws, letters cut windows with, a page of text flows around, and a
mesh is extruded from. Nothing is a video and nothing is loaded but the fonts of the system: each picture is
computed from the time of the piece.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --t=27.2 --hold` — a given time, paused
- `nidium index.nml --loop --stats` — plays again at the end, logs the frame rate

Move the mouse to see the transport: click the name of a chapter or drag along the bar to scrub, click
anywhere else to pause. Keys: `space` pauses, `←` `→` go to the previous or next chapter, `↑` `↓` move
one second, `Home` starts again. Other arguments: `--hud` (the transport stays on screen), `--no-warmup`,
`--quit` (closes the window at the end), `--selftest` (scrubs, jumps and pauses with simulated mouse events
and keys, logs `[imprint] selftest:` lines and quits), `--bench --hold` (what a picture costs, see the
measurements), `--trace` (logs the pictures whose script takes more than 4 ms, with the share of each
chapter), `--cues` (prints the table below), `--size=<width>x<height>`, and `--shots=<t1>,<t2>... --save`
(holds each time in turn and saves the picture of the window as `private://shot-<t>.png`).

## The sequence

| | | |
|---|---|---|
| I | **Line** (0:00) | Blank paper, ruled as a typesetter rules it. A red point draws the outline of the word with one line. Each letter takes its ink when its outline closes. The point lands after the word, as its full stop: the mark of the piece. |
| II | **Cast** (0:08) | The camera dives into the n. Six letters, six libraries, two seconds each: SpiderMonkey, Skia, Yoga, SDL, FFmpeg, ANGLE. Each letter is larger than the frame and is a window on what its library does. The way to the next card goes through the next letter. |
| III | **Page** (0:20) | The mark swallows the frame and gives it back. A page about nidium pours into three columns. The mark crosses it and the lines are set again around it, then the word rises under the text and the lines part around each of its letters. The text drains away. |
| IV | **Depth** (0:31) | The word, alone, takes its depth: polished steel on a dark mirror, in a studio with one red lamp. It turns once, comes back flat, and rushes at the viewer. |
| V | **Imprint** (0:39) | Ink on paper. A line sets under the word, then the cast. |

## How it is made

**Time is the only state.** Every scene draws itself from the time of the piece (`core.js`: keyframes,
easings, analytic springs, hashes), so the timeline can be scrubbed in both directions and `--t=27.2 --hold`
always gives the same picture. The layout of the page is the one exception that has a state (the lines
TextLayout keeps): each frame first puts it in the state of a 165th of a second earlier, then in the state of
the frame, so even the count of lines set again that the corner of the page shows only depends on the time.

**The line** (`pen.js`). `ctx.textPath()` gives the outline of each letter as a `Path2D`. The contours of an
outline are found once, where `getPointAtLength()` jumps. The pen follows them in order with hops between
them; `path.trimmed(0, f)` is the part of the outline that is drawn, stroked 2.2 pixels wide, and the pen is
at `getPointAtLength()`. The ink is the same path filled under a rectangle clip that rises.

**The windows** (`cast.js`). A card fills its letter, clips to it (`ctx.clip(path)`) and draws a texture of
what the library does: the script of this piece, a rosette of ellipses, boxes sharing a row, keys, a sound
wave, a sphere of triangles. The mark and the letter cut into each other: each is drawn as
`a.op(b, "difference")`, and what they share shows the ground. The cut to the next card is a camera that
grows the picture around the point of the next letter that is the farthest from its outline, until the
inside of the letter covers the frame, while the next card is drawn through that letter.

**The page** (`page.js`). One `TextLayout`: justified paragraphs with soft hyphens, a drop cap, three frames
(`setFrames()`). The text pours and drains by changing the height of the frames. The mark is an ellipse
exclusion moved at each frame with `updateExclusion()`; the word is a path exclusion, the outline of its
glyphs (`TextLayout.outline()` of a second layout that holds the word alone).

**The depth** (`depth.js`). `Extrude.mesh()` turns the same outline into 18 628 triangles with a round
bevel. A WebGL 2 canvas under the stage draws them in a target with 8 samples per pixel
(`renderbufferStorageMultisample`), resolved with `blitFramebuffer` before it is shown. The steel reflects a
studio that is a function in the fragment shader (soft rectangles of light around directions), blurred
where the surface bends within a pixel (`fwidth` of the reflected direction), so the bevels do not flicker.
The floor is the word drawn a second time, mirrored and fading. The chapter starts and ends without light
and without perspective: the projection goes from orthographic to perspective and back, and both agree on the
plane of the faces of the word, so the flat word of the page and the 3D one are the same picture at the cut.

**Every edge is the one that was drawn.** Nothing is laid over the picture (no grain, no lens, no blur), and
the stage has one unit per pixel at 1600x900. Two things were needed for clean edges at 1x: the letter and
the mark of a card are two paths that do not overlap (a shape drawn over another leaves a line of the color
underneath along their common edge), and the 3D chapter is multisampled.

## For the score

`Imprint` is a script-level constant (not a property of `globalThis`), visible to a script listed after
`core.js` in `index.nml`:

- `Imprint.time` (seconds), `Imprint.duration`, `Imprint.playing`
- `Imprint.on("frame", (t, dt, playing) => ...)` at each frame, `"seek"` when the time jumps (scrub, chapter,
  loop), `"play"`, `"pause"`, and `"cue"` for each entry of `Imprint.cues` the time passes while playing
- `Imprint.cues`: `{ t, type, chapter, dur, intensity (0..1), x (0 left .. 1 right), note }`, sorted by time.
  The six `ink` cues depend on the font and are added when the window is ready, before anything plays.
- `Imprint.timeline`: the chapters with their mood and their cues; `Imprint.kicks`: `[time, strength]` of the
  blows that shake the frame

| t (s) | chapter | type | dur | intensity | x | note |
|---|---|---|---|---|---|---|
| 0.00 | I | chapter | 8 | 1 | 0.5 | LINE |
| 0.45 | I | appear |  | 0.4 | 0.12 | the red point appears on blank paper |
| 1.15 | I | draw | 5.2 | 0.5 | 0.15 | the pen draws the outline of the word, left to right |
| 2.27 | I | ink | 0.5 | 0.5 | 0.09 | the letter n is closed and takes its ink |
| 2.96 | I | ink | 0.5 | 0.5 | 0.24 | the letter i is closed and takes its ink |
| 3.63 | I | ink | 0.5 | 0.5 | 0.31 | the letter d is closed and takes its ink |
| 4.01 | I | ink | 0.5 | 0.5 | 0.45 | the letter i is closed and takes its ink |
| 4.55 | I | ink | 0.5 | 0.5 | 0.52 | the letter u is closed and takes its ink |
| 5.97 | I | ink | 0.5 | 0.5 | 0.66 | the letter m is closed and takes its ink |
| 6.35 | I | hop | 0.5 | 0.5 | 0.85 | the pen leaves the last letter |
| 6.85 | I | land |  | 0.9 | 0.9 | the pen lands as the full stop of the word |
| 7.20 | I | zoom | 0.8 | 0.8 | 0.15 | the camera dives into the letter n |
| 8.00 | II | chapter | 12 | 1 | 0.5 | CAST |
| 8.00 | II | card | 2 | 0.8 | 0.3 | SpiderMonkey (the javascript engine): the letter n, paper on night |
| 9.20 | II | zoom | 0.8 | 0.6 | 0.9 | the camera dives into the next letter |
| 10.00 | II | card | 2 | 0.8 | 0.3 | Skia (every pixel of the 2d): the letter i, ink on paper |
| 11.20 | II | zoom | 0.8 | 0.6 | 0.9 | the camera dives into the next letter |
| 12.00 | II | card | 2 | 0.8 | 0.3 | Yoga (flexbox layout): the letter d, paper on night |
| 13.20 | II | zoom | 0.8 | 0.6 | 0.9 | the camera dives into the next letter |
| 14.00 | II | card | 2 | 0.8 | 0.3 | SDL (the window, the keys, the mouse): the letter i, ink on paper |
| 15.20 | II | zoom | 0.8 | 0.6 | 0.9 | the camera dives into the next letter |
| 16.00 | II | card | 2 | 0.8 | 0.3 | FFmpeg (sound and moving pictures): the letter u, paper on night |
| 17.20 | II | zoom | 0.8 | 0.6 | 0.9 | the camera dives into the next letter |
| 18.00 | II | card | 2 | 0.8 | 0.3 | ANGLE (shaders on the gpu): the letter m, ink on paper |
| 19.20 | III | iris | 0.8 | 0.9 | 0.55 | the red mark grows until it covers the frame |
| 20.00 | III | chapter | 11 | 1 | 0.5 | PAGE |
| 20.00 | III | open | 0.95 | 0.8 | 0.3 | the red shrinks back to a point and uncovers a dark page |
| 20.35 | III | pour | 1.55 | 0.5 | 0.5 | the text pours into three columns, line by line |
| 21.10 | III | travel | 5.5 | 0.4 | 0.2 | the mark crosses the page, left to right: the lines it touches are set again around it |
| 22.70 | III | swell | 1 | 0.6 | 0.45 | the mark grows to more than twice its size: more lines move |
| 24.70 | III | shrink | 1 | 0.4 | 0.7 | the mark comes back to its size |
| 26.10 | III | rise | 2 | 0.8 | 0.5 | the word rises from under the page, the lines part around each of its letters |
| 27.70 | III | dock |  | 0.6 | 0.85 | the mark joins the word as its full stop |
| 29.00 | III | drain | 1.2 | 0.5 | 0.5 | the text drains away, last line first; the word stays alone |
| 31.00 | IV | chapter | 8 | 1 | 0.5 | DEPTH |
| 31.30 | IV | extrude | 1.2 | 0.7 | 0.5 | the flat word takes its depth and its metal |
| 31.90 | IV | turn | 5.4 | 0.6 | 0.5 | the word turns once on a dark mirror |
| 34.60 | IV | half |  | 0.5 | 0.5 | half the turn: the word seen from behind, the red lamp on its faces |
| 37.25 | IV | flatten | 0.85 | 0.5 | 0.5 | back to the front: the light and the depth leave |
| 38.58 | IV | rush | 0.42 | 0.9 | 0.5 | the word rushes at the viewer |
| 39.00 | V | chapter | 5 | 1 | 0.5 | IMPRINT |
| 39.00 | V | stamp |  | 1 | 0.5 | the word is printed: ink on paper, the mark red after it |
| 39.90 | V | line | 1.2 | 0.4 | 0.5 | a line of text sets under the word |
| 41.00 | V | credits | 0.8 | 0.3 | 0.5 | the cast, in small capitals |
| 43.30 | V | out | 0.7 | 0.3 | 0.5 | everything leaves but the paper |

The moods:

- **I LINE** (0 to 8 s): Silence, paper. One point, one line: a pen that never stops, slow at first, steady, letter after letter. Each letter takes its ink with a soft thud when it closes. The point lands after the word and stays.
- **II CAST** (8 to 20 s): Six cards, two seconds each, hard on the beat: the ground flips between night and paper at every card. A rush into each letter (a rising sweep of 0.8 s), an impact when the next card lands, then its texture: typing, strings, clicks, keys, a wave, glass.
- **III PAGE** (20 to 31 s): Night ground, quiet. The red swallows the frame and gives it back; a page of text pours in, line by line, like fast typesetting. The mark wanders through it and the lines shuffle around it, a soft dry rustle that follows its speed, heavier when it swells. Then something large rises under the text and the lines part around it: the word. The text drains away; the word stays alone.
- **IV DEPTH** (31 to 39 s): The word alone on the night ground. It swells out of the page into metal: a low drone opens, the room appears in its reflections. One slow turn, heavy and smooth, with a glint each time a lamp crosses a face (the red one at the half turn). It comes back to the front, flattens, holds its breath, and rushes at the viewer.
- **V IMPRINT** (39 to 44 s): The hit: one dry, deep stamp, and the paper. Then almost nothing: the room tone of the beginning, a last soft note when the line sets under the word. It ends as it started, so it can loop.

## Measurements

Windows 10, RTX 4090, 165 Hz display, window of 1600x900. The machine was never idle: other nidium
windows of other work were open during every run, their number is given.

- **Playback** (`--stats --quit`, seven runs of the whole piece, each with 4 to 10 other nidium windows
  open): 165 frames per second in all the 22 windows of 2 seconds for two runs, 163 to 166 for three, 160 to
  165 and 149 to 165 for the two made while the GPU was at 80 % and more. The script takes 0.2 to 1.1 ms per
  frame on average.
- **Late frames** (more than 12 ms, two refreshes): 1, 4, 12, 15, 21, 36 and 120 per run. Of these 209, the
  record of the engine has the time for 5: 12 ms of script on the first frame of the first card (8.02 s), 11 ms
  of script and 5 ms of drawing in the chapter in WebGL (37.10 and 38.09 s), 20 ms and 5 ms in the flush of
  Skia (4.27 and 22.09 s), each seen once (the one at 8.02 s also in an earlier run of the first two
  chapters). The others have nothing in it (script and flush under 3 ms), and in one run they come every
  4.04 s, which suggests another program of the machine; none of this was measured on an idle machine, which
  is still to do.
- **One picture** (`--bench --hold`: the script, Skia and the GPU, a pixel read back after each picture so
  everything is finished; best of 8, 4 other nidium windows, GPU at 11 %): 0.06 to 1.2 ms, except two cards:
  4.1 ms for Skia (3.7 ms of it before the read back: 30 large ellipses stroked inside the clip of a letter)
  and 2.2 ms for ANGLE. The chapter in WebGL costs 0.3 ms with its 8 samples. A frame at 165 Hz is 6.06 ms.
- Before the first frame the piece is drawn once behind a slate, a picture every 0.3 s and one just after
  each cue: Skia compiles its programs and rasterizes the glyphs there, and the mesh and the shaders of the
  3D chapter are built (11 to 14 ms).
- `--selftest` passes, `--loop` starts again at 0 after 44 s, and `--size=1100x900` gives the same pictures
  between two bars.
