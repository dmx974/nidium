# Huddle, a video call starter

A video call UI with generic names, built on the nidium UI kit. There is no camera, microphone or network: the pictures are generated and the audio levels are made up.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Join screen: a self preview (the same tile as in the call), mic and camera toggles, a name field and device selects (the camera select changes the color of the preview). Join now starts the call.
- Grid of 1 to 12 participants (`+` and `-` in the top bar add and remove one). The grid picks the number of columns that gives the biggest 16:9 tiles. Click a tile, or the Spotlight button, for the spotlight layout: one big tile and a strip of the others. Sharing your screen spotlights it.
- Tiles (`ui-huddle-tile`): a generated camera (two moving lights, a silhouette that sways and nods while its owner speaks), an initial for a participant whose camera is off, a fake screen share, the name, the state of the microphone, a level meter, and a green ring that glows around the active speaker (a made up audio level picks a speaker every 2 to 5 seconds).
- Layout changes are animated with native transforms only (`translateX`, `translateY`, `scaleX`, `scaleY`, `opacity`): the new layout is applied to the styles at once, and each tile starts from where it was drawn and moves to identity (the FLIP technique, from the current transform when an animation is interrupted). New tiles scale in, removed tiles scale out. No layout runs during an animation (`NIDIUM_FRAME_TIMING=1` prints `layout 0.00`).
- Controls: mic, camera, share screen, reactions (a popover of five), chat, people, leave. A timer runs in the top bar.
- Reactions float up from the sender's tile with a sway and fade out (transforms again). Others send one every few seconds.
- Side panel: Chat (`<ui-chat>`, with a canned answer) and People (a list with a mic toggle). Opening it relayouts the grid with an animation.

## Files

- `index.nml`: layout (NSS) and the call logic (state, layout, animations, fake audio, panels).
- `huddle.js`: `ui-huddle-tile` and `ui-huddle-react`, in an `<assets>` script.

## Performance

Each tile paints itself with Skia (gradients, shapes) at 30 frames per second, as a recorded picture, with no surface and no WebGL. Measured on this machine with `NIDIUM_FRAME_TIMING=1` (averages per frame): 4 tiles and 9 tiles both cost about 0.5 ms (layerize 0.1, draw 0.1 to 0.15, flush 0.2); during a layout animation draw goes to 0.3 to 0.6 ms and layout stays at 0. A shared canvas or a shader per tile was not needed, so it was not built.

## Notes

- Elements removed from the tree are not found by `getElementById()` anymore: keep references (`callEl`) before removing a screen.
- A `ui-button` has its own width from its label: set `style.width` from the script after creation when a fixed width is wanted.
- Test without the mouse: `element.emit("press", {})` on a button, and `globalThis.HUDDLE = { skipJoin: true, n: 9, mode: "spotlight", panel: "chat", slow: 12 }` before the script (`slow` stretches the animations).
