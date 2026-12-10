# Paper City

A 45 second film in 3D, drawn live with WebGL 2: a pop-up book opens into a city of 15 658 pieces of paper,
lives a day, and closes. Nothing is a video and nothing is loaded: the city, its light and the camera are
computed from the time of the piece at each frame.

```sh
bin\nidium.exe demos\showcase\paper-city\index.nml
bin\nidium.exe demos\showcase\paper-city\index.nml --t=30.6 --hold     # a given time, paused (screenshots)
bin\nidium.exe demos\showcase\paper-city\index.nml --loop --stats      # plays again at the end, logs the frame rate
```

Move the mouse to see the transport: click a chapter or drag along the bar to scrub, click anywhere else to
pause. Keys: `space` pauses, `←` `→` go to the previous or next chapter, `↑` `↓` move one second, `Home`
starts again. Other arguments: `--hud` (the transport stays on screen), `--no-warmup`, `--quit` (closes the
window at the end), `--end=<seconds>` (closes it at that time), `--no-dof` and `--samples=<n>` (the picture
without depth of field, with another multisampling than 4), `--selftest` (scrubs, jumps and pauses with
simulated mouse events, logs `[paper] selftest:` lines and quits), `--bench --hold` (what a frame costs, see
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
house alone with its garden, and the tower. It also fills a small map of the heights and of the times
the pieces open at, which the shaders read for the occlusion between buildings (16 taps around a point, so
the streets are darker than the roofs and the shade follows the pieces as they stand up).

**A frame** (`render.js`):

1. the shadows of the sun: the depth of the pieces in a 4096² map, seen from the sun, which moves by whole
   texels so that the shadows don't shimmer (9 taps to soften them);
2. the scene in a multisampled (4x) half float buffer: the sky (a gradient, the sun or the moon, stars, and
   clouds that are sheets of paper stacked on each other), the table and the book, the pieces (paper that
   lets the light of a low sun through, darker folds, windows drawn by the fragment shader, each with its own
   hour to light up), the cranes and the lanterns;
3. the film: depth of field from two smaller, blurred pictures, light shafts from a low sun (28 steps
   through the depth buffer towards it), bloom (6 levels down, 5 up), the ACES curve, a print grade, a
   vignette, grain, and colors that part for a moment at each blow of the piece (`Paper.shake()`).

The title and the transport are 2D canvases over the WebGL one.

- `core.js`: the toolbox (keyframes, easings, hashed noise, small matrices), the list of chapters and cues.
- `film.js`: the timing of the story (`Paper.T`), the camera (five shots blended into each other, and a hand
  that holds it), the light, the chapters with their cues.
- `city.js`: the models and the layout.
- `render.js`: the shaders and the frame.
- `stage.js`: the clock, the transport, the warm-up.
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

Windows 10, RTX 4090, 165 Hz, a window of 1600x900.

- **Played** (`--stats --quit`, the whole piece, 9 other nidium windows open, the GPU at 20 to 47 %): 165 fps
  in each of the 22 windows of 2 s, 2 frames over 12 ms (14.9 ms around 19 s, 12.1 ms around 35 s), JS 0.2 to
  0.6 ms a frame. Two earlier plays, with the GPU at 64 to 81 % from other programs, gave 121 to 165 fps and
  hundreds of late frames, at different places each time.
- **A frame costs 0.5 to 1.1 ms** in that same quiet moment (`--bench --hold`: every 3 s of the piece, the
  same frame is drawn 24 times and the GPU waited for with `gl.finish()`, best of 4 rounds), and 1 to 2.5 ms
  with the GPU at 80 % from other programs. The budget of a frame at 165 Hz is 6.06 ms.
- The warm-up draws the piece at 22 times before it starts behind the slate, so that each
  program is compiled and used once before the play starts.
- `--selftest`: scrub to 24 s, drag to 36 s, click on chapter III (15 s), pause, then the keys (right, up, left,
  `Home`, space, given to the listener of the stage): all as expected.
- The window can be resized (`--size=2200x800` does it from the command line): the picture follows, paused
  or playing. Checked at 2200x800, 1000x900 and 1280x720.
