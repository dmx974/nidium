# Loop: a short video starter

A vertical feed of short clips in the style of the short video apps, built with nidium and its UI kit. Generic names, no trademarks. Each clip is a generative scene drawn live by a WebGL fragment shader (plasma, tunnel, metaballs, aurora, cells, kaleidoscope): replace `scene.js` with video frames to use a media source.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium test.nml` — the same app, driven by test.js

The window is 420x860 and resizable.

- Drag the feed up or down: it follows the mouse (rubber band at both ends), then a spring takes it to the nearest clip, one clip at most per throw, with the speed of the throw.
- The wheel and the Up/Down keys go one clip. Space pauses, L likes, C opens the comments.
- A click pauses / plays (a play sign fades in), a double click likes: a heart springs where it was clicked, with small hearts flying out.
- The rail: like (pops when it changes), comments (a bottom sheet with the list and an input: Enter adds a comment, a click on the heart of a comment likes it), share (a toast).
- The author row: the Follow pill turns into Following. The caption shows two lines and "... more": a click expands it (hashtags in bold) and "less" folds it.
- The music ticker scrolls and the disc spins while the clip plays.
- The progress bar at the bottom: it grows under the mouse, a click or a drag seeks.
- The tabs "Following | For you": Following shows only the creators followed.

## Files

- `index.nml`: the meta (size, resizable) and the scripts. The layout is built by `app.js` in the `ready` event, as canvases created by scripts must be.
- `data.js`: `const store = reactive({ clips, following, tab, index, paused })`, generated with a seeded generator (the same feed at each start), `loopFeed()` (the clips of the tab) and `loopCount()` (12.2K).
- `scene.js`: `LoopScene`, one WebGL canvas and one fragment shader with the six scenes (`u_scene`). `draw()` draws each visible clip in its band of the window (its viewport): one clip at rest, two during a drag.
- `components.js`: the overlay, painted by hand with `UI.Component` (registered as `<ui-loop-*>`): tabs, author, caption, ticker, disc, rail button, progress, effects (hearts, pause sign) and the comment list.
- `app.js`: the feed (spring, drag, wheel, keys, taps), the overlay bound to the store with one `watchEffect()`, and the actions.
- `test.js` (loaded by `test.nml`): 17 checks with real mouse events (`window.simulateMouse()`: drag, wheel, click, double click), printed as `[loop] PASS ...`. `LOOP_TEST_STOP` stops it at a step (`heart`, `caption`, `drag`) to take a screenshot there.

## How it works

- Only one frame loop (`requestAnimationFrame` in `app.js`) runs: it integrates the spring (4 sub-steps per frame), advances the time of the clips on screen, draws them, moves the overlay (`ov.style.top`) and updates the progress. A clip off screen costs nothing; the time of each clip is kept, so a clip you come back to goes on where it was.
- The overlay belongs to the current clip: it slides with it during a drag, and is bound again to the new clip when the spring starts (it then comes in with its clip).
- The containers of the overlay (`ov`, its rows, the effects layer) have `pointerEvents = false`: the mouse goes through them to the WebGL canvas (drag, taps), and only their components (buttons, caption, tabs) take it. The overlay is `scrollableY` too, so the wheel works over the rail and the text.
- The wheel arrives as `scroll` events (`relY`, positive is down) on the `scrollableY` canvas under the mouse; one gesture gives several events, so one clip per 450 ms.
- Single and double click are told apart by a 300 ms timer: the pause waits for it, the like doesn't.

## Ideas

- Real videos (`Video` of nidium, once FFmpeg is ported to Windows) instead of the scenes, with the same feed.
- Preload / prepare the next clip while the current one plays.
- The search icon of the tabs and the profile of an author (a `UI.sheet` from the right).
