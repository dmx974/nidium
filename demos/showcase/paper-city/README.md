# Paper City

A 45 second film in 3D, drawn live with WebGL 2: a pop-up book opens into a city of 15 658 pieces of paper,
lives a day, and closes. Nothing is a video and nothing is loaded: the city, its light and the camera are
computed from the time of the piece at each frame.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --t=30.6 --hold` — a given time, paused
- `nidium index.nml --loop --stats` — plays again at the end, logs the frame rate

**The mouse.** Drag on the picture to turn around the scene, and use the wheel to come closer or move away:
the film keeps playing, seen from where you are (the camera of the viewer looks at what the camera of the film
looks at). A double click, or 3.5 s without touching anything while the film plays, gives the picture back to
the camera of the film, in 1.4 s. Paused, the view stays yours for as long as you want. Move the mouse to see
the transport: click a chapter or drag along the bar to scrub. Only the bar scrubs, and nothing but `space`
pauses.

**The keys.** `space` pauses and resumes, `←` `→` go to the previous or next chapter, `↑` `↓` move one
second, `Home` starts again.

Other arguments: `--shots=<t1>,<t2>... --save` (saves the picture at each of these times as
`private://shot-<t>.png` and quits; with `--orbit=<degrees around>,<degrees up>,<distance factor>`, seen by
the camera of the viewer), `--hud` (the transport stays on screen), `--no-warmup`, `--quit` (closes the
window at the end), `--end=<seconds>` (closes it at that time), `--no-dof` and `--samples=<n>` (the picture
without depth of field, with another multisampling than 4), `--selftest` (scrubs, jumps, turns, zooms and
pauses with simulated mouse events and keys, logs `[paper] selftest:` lines and quits), `--bench --hold` (what a frame costs, see
the measurements), `--size=<width>x<height>` (resizes the window once the piece is ready).

## The story

| | | |
|---|---|---|
| I | **Fold** (0:00) | Before dawn, a blank page. One house with a red roof swings up out of the paper, then its garden and its neighbours, while the sun comes over the edge of the page. |
| II | **Avenue** (0:05) | The camera runs down the avenue towards the sunrise. The city stands up on both sides just ahead of it, a wave it never catches. At the end, a tower stacks itself, tier after tier. |
| III | **Tower** (0:15) | A red spire snaps up. The camera climbs around the tower and away from it: it is a city with a river, then it is a book lying on a table. Paper cranes take off from the roofs. |
| IV | **Lanterns** (0:26) | The sun goes down. Windows light up from the tower outwards, and nine thousand lanterns leave the streets. The camera comes down and glides among them. |
| V | **Close** (0:36) | The camera pulls away. The city folds back flat, from the edges of the pages to the spine, and the book closes on its lit windows. The lanterns stay in the sky. |

## How it is made

**Time is the only state.** `Paper.state(t)` (`film.js`) gives the camera, the sun, the colors of the sky,
the exposure, the focus and how far the book is closed, and every piece of the city is placed by its vertex
shader from `u_time`: the timeline can be scrubbed in both directions and `--t=30.6 --hold` always gives the
same picture. Nothing is simulated or stepped, and no vertex buffer is written after the first frame.

**A pop-up is a shear.** A piece lies flat on its page, sheared along one direction of the ground, and
swings up around its foot: a point at height `h` of a piece is at `foot + (d.x cos a, sin a, d.z cos a) h`,
where `a` goes from 0 to 90 degrees with a spring. Each of the 4 458 buildings, roofs and trees is one
instance of a small model (a box, a house, a pyramid, a tree) with the time it stands up at
(`Paper.openTime(x, z)`: a run down the avenue, then a ring from the plaza, and a ripple around the first
house). The same angle closes them again from the edges of the pages to the spine, then the two pages turn
around the spine with what stands on them. The 9 000 lanterns and the 2 200 cranes are instances too, with
the time they leave and a seed; the wings of a crane flap in its vertex shader.

**The city is a function of a seed.** `city.js` lays out the blocks from hashes: parks, blocks of four, two
or one lot, heights that fall with the distance to the plaza, a river with its trees and bridges, the first
house alone with its garden, and the tower. It also fills a map of the heights (two texels for a unit of the
book, every piece that stands on another included) and of the times the pieces open at, which the shaders
read for the occlusion between buildings: 24 taps around a point, at three distances, the closest one where a
piece touches the page or the roof under it. The streets are darker than the roofs, a wall is darker at its
foot, and the shade follows the pieces as they stand up.

**The paper.** One sheet of 512 texels is made when the piece starts (41 to 45 ms): 2 600 fibers drawn one by one
over a grain, most of them lighter than the pulp. It gives how the surface leans, its tone, and how dense the
sheet is at each place. Every piece is cut from another place of it, and it is read at two sizes so that no
pattern repeats on a large wall. On it:

- *the card has a thickness*: each vertex of a model knows which of its edges are cut and which are folded
  (`city.js`), and the fragment shader computes how far it is from them, in units of the book, from the
  derivatives of these numbers. A cut edge shows the white side of the card, as wide as the card is thick
  from where it is seen and lit as the side it is; a fold is round over a tenth of a unit, with the hair of
  bare paper a crease leaves in a printed sheet;
- *what is printed*: tints are screens of dots that fade into a flat tint with the distance, windows have a
  frame and bars left without ink, houses have a door, sloped roofs rows of tiles, flat roofs a line along
  their edge, pyramids stripes, the streets of the page a screen of grey. The ink doesn't take the same
  everywhere on the sheet;
- *light through the sheet*: a face turned away from the sun gets a part of it, warmer, more where the sheet
  is less dense, and most on the leaves of the trees. At night the wall around a lit window glows a little,
  and the paper of a lantern shows its fibers and the folds between its sides.

**A frame** (`render.js`):

1. the shadows of the sun: the depth of the pieces in a 4096² map, seen from the sun, which moves by whole
   texels so that the shadows don't shimmer. They are soft, and softer far from what casts them: 8 taps look
   at the map for the distance to what hides the sun, then 16 taps are compared around the point in a circle
   of that size (each tap filtered by the GPU), turned by a different angle at each pixel;
2. the scene in a multisampled (4x) half float buffer, its depth first, so that only what is seen is shaded:
   the sky (a gradient, the sun or the moon, stars, and
   clouds that are sheets of paper stacked on each other), the table and the book, the pieces (see the paper,
   above; each window has its own hour to light up), the cranes and the lanterns. Besides the sun and the
   sky, what is over the page gets the light the page sends back when the sun is on it, warmer than the sky;
3. the film: depth of field from two smaller, blurred pictures, light shafts from a low sun (28 steps
   through the depth buffer towards it), bloom (6 levels down, 5 up), the ACES curve, a print grade, a
   vignette, grain, and colors that part for a moment at each blow of the piece (`Paper.shake()`).

The title and the transport are 2D canvases over the WebGL one.

- `core.js`: the toolbox (keyframes, easings, hashed noise, small matrices), the list of chapters and cues.
- `film.js`: the timing of the story (`Paper.T`), the camera (five shots blended into each other, and a hand
  that holds it), the light, the chapters with their cues.
- `city.js`: the models and the layout.
- `render.js`: the shaders and the frame.
- `stage.js`: the clock, the transport, the camera of the viewer (`Paper.orbit`), the warm-up.
- `main.js`: the arguments, the fonts.

## For the score

The same interface as Reel, on `Paper` (a global):

- `Paper.timeline`: the chapters, `{ num, name, t, dur, mood, cues }`.
- `Paper.cues`: what happens and when, sorted by time: `{ t, type, chapter, dur, intensity, note }`.
- `Paper.kicks`: the blows that shake the camera, `[time, strength]` (the first house, the spire, the book
  that shuts).
- `Paper.T`: the times the pictures are made from (`first`, `tower`, `spire`, `cranes`, `windows`,
  `lanterns`, `fold`, `close`): the cues are computed from them.
- `Paper.on("frame", (t, dt, playing) => ...)`, `"seek"` when the time jumps (scrub, chapter, loop),
  `"play"`, `"pause"`, and `"cue"` when the time passes a cue while playing. `Paper.t` is the time of the
  piece, `Paper.playing` whether it runs.

The cues, as `Paper.cues` gives them (the times are computed from `Paper.T`, so read them at run time):

| at | type | lasts | intensity | what happens |
|---|---|---|---|---|
| 1.35 | `pop` |  | 0.6 | the first house swings up from the page, with a wobble |
| 2.50 | `ripple` | 2.6 s | 0.4 | trees and the houses around stand up one after the other, a ripple that spreads |
| 5.50 | `start` | 1.5 s | 0.6 | the camera swings onto the avenue and sets off |
| 5.50 | `wave` | 9.3 s | 0.9 | hundreds of paper buildings and trees swing up, left and right, ahead of the camera: a continuous rattle of paper, fastest around 10.1 s of the piece |
| 12.40 | `tower` | 3.1 s | 0.8 | ahead, the tower stacks itself, a tier every 0.55 s (12.4, 12.95, 13.5, 14.05, 14.6) |
| 12.90 | `ring` | 8.4 s | 0.6 | a second wave leaves the plaza in a circle, around the tower, and reaches the corners of the pages around 21.3 s |
| 15.50 | `spire` |  | 1 | the red spire snaps up on top of the tower: the top of the first half |
| 17.60 | `cranes` | 6 s | 0.7 | thousands of paper cranes take off from the roofs and turn around the tower |
| 22.00 | `wide` | 4.5 s | 0.5 | high up: the whole city, the river, the edges of the book |
| 29.20 | `lanterns` | 11 s | 0.9 | lanterns leave the streets and rise, a few around the tower first, thousands by 35 s; they stay in the sky to the end |
| 29.60 | `windows` | 5 s | 0.6 | windows light up, from the tower outwards |
| 30.00 | `sunset` | 2.5 s | 0.5 | the sun touches the horizon (30) and is gone (32.5); the moon after it |
| 37.00 | `fold` | 3.6 s | 0.7 | the city folds back flat, from the edges of the pages to the spine: the same rattle, backwards |
| 39.80 | `close` | 3.6 s | 0.9 | the two pages rise and the book closes |
| 43.40 | `shut` |  | 0.8 | the covers meet |
| 43.70 | `title` | 1.3 s | 0.4 | Paper City |

The moods of the chapters: **FOLD** (0 s): Before dawn, a blank page in a dark room. Close, quiet, held: one small house stands up out of the paper (1.35), and its garden after it. **AVENUE** (5.5 s): Sunrise and speed. The camera runs down the avenue, low; the city stands up on both sides just ahead of it, like a wave it never catches. Joy, momentum, a rising pulse. **TOWER** (15 s): The reveal. The camera spirals up around the tower while the wave reaches the edges: it is a city, then it is a book on a table. Wide, bright, generous; cranes take off. **LANTERNS** (26.5 s): Dusk, then night. The sun goes down red, windows light up in a wave from the tower, and lanterns rise by thousands. The camera comes down and glides among them. Warm, slow, wonder. **CLOSE** (36.5 s): The end of the story. The camera pulls away, the city folds back flat from the edges, the book closes on it (the covers meet at 43.4). The lanterns stay in the sky. A last breath.

## Measurements

Windows 10, RTX 4090, 165 Hz, a window of 1600x900, in the background (`NIDIUM_BACKGROUND=1`), no or one
other nidium window open, the GPU between 5 and 66 % when each run ended.

- **Played** (`--stats --quit`, the whole piece, three times): 165 fps in 14 to 18 of the 22 windows of 2 s
  and 164 in the others, JS 0.2 to 0.4 ms a frame, and 6, 13 and 9 frames over 12 ms (12.1 to 27.8 ms). The
  piece as it was before the paper and the soft shadows, twice in the same conditions: 165 fps in 19 and 21
  windows, 164 in the others, 4 and 9 late frames.
  The late frames are not the picture. In every run, before and after, most of them come once a second of
  the clock of the machine, at the same fraction of a second through the run, and the record of the engine
  shows 0.2 to 0.4 ms of script and under 1 ms of drawing for these frames: what stops the loop there was not
  found. The score adds its own: 7.3 to 8.1 ms of script every 2 s (none in a run without `score.js`, which
  had 19 late frames of the first kind).
- **A frame costs 0.46 to 0.62 ms** from the avenue on, and 1.2 to 1.4 ms in the first chapter, close to the
  house (`--bench --hold`: every 3 s of the piece, the same frame is drawn 24 times and the GPU waited for
  with `gl.finish()`, best of 4 rounds). Before: 0.40 to 0.57 ms from 10 s on, and 0.9 to 1.3 ms
  until then (at 7.5 s a frame went from 0.90 to 0.62 ms). The budget of a frame
  at 165 Hz is 6.06 ms.
- The warm-up draws the piece at 22 times before it starts behind the slate, so that each
  program is compiled and used once before the play starts.
- `--selftest`: scrub to 24 s, drag to 36 s, click on chapter III (15 s); a click on the picture changes
  nothing; a drag of 200 px turns the view by 60 degrees while the film plays; two steps of the wheel towards
  the viewer move away (49 to 61 units), four the other way come closer (39); a double click gives the view
  back (0 after 1.7 s); space, as a key of the system, pauses and resumes; a drag while paused turns the
  view and stays paused; then right, up, left and `Home`; and a view left alone while the film plays is
  still the viewer's after 2.5 s and the film's after 5.2 s. All as expected.
- The window can be resized (`--size=2200x800` does it from the command line): the picture follows, paused
  or playing. Checked at 2200x800, 1000x900 and 1280x720 before the camera of the viewer and the paper were
  added; since, one picture at 1000x900 from the camera of the viewer.
