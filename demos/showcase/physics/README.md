# Gravity UI

15 000 components of the UI kit (buttons, switches, checkboxes, sliders, badges and cards) as rigid bodies
in 3D: they rain into a tray, pile up, and each one still works. The physics runs on the GPU.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — every control below, with simulated mouse events
- `nidium index-2d.nml` — the first version: 60 bodies in 2D, see the end

- **Left drag** orbits, **right drag** pans (the scene follows the mouse), the **wheel** zooms towards what is
  under the mouse. R gives the first view back.
- **Click** a component to use it: a switch or a checkbox toggles, a button presses (and jumps, and spins), a
  slider follows the mouse along its track, wherever the body points. A drag that starts on a component (but a
  slider) is a drag of the camera.
- **Hold** a body for a quarter of a second, or Shift and drag: it's grabbed, follows the mouse, and is thrown
  when the button is released.
- The panel: **Gravity** (off: everything floats; G), **Light** (the other theme of the kit: every face is
  painted again), **Add 500**, **Blast** (B), **Again** (the rain from the start), and two **Tilt** sliders that
  lean the tray up to 24 degrees each way.
- `--bodies=<n>` (15 000 by default, 16 384 at most), `--light`, `--view=yaw,pitch,distance[,x,y,z]`, `--stats`
  (the state of the pile each second), `--events` (logs the events below), `--always` (never stops the frames), `--pose` (for pictures: a slider held mid-drag).

## The physics, on the GPU

The CPU does nothing per body: `sim.js` keeps the state of the bodies in float textures and a step is five
draws. It is position based (as in "Unified Particle Physics", Macklin et al., and the rigid bodies of Harada
in GPU Gems 3), so nothing can explode: a pile is stiff because the steps are small (1/720 s, 4 or 5 per
frame at 165 Hz), not because a spring is.

- A body is a thin box: 4 texels (position, rotation, velocity, spin) in 128 x 128 textures. To collide, it is
  a grid of spheres as thick as itself: 6 for a badge, 50 for a card, 12 on average, 174 701 for 15 000 bodies.
- A step:
  1. each sphere goes where its body would take it (one fragment per sphere, 512 x 512);
  2. the spheres are sorted in a grid of 125 x 96 x 125 cells stored in one 1500 x 1000 texture: they are drawn
     as points, 4 times, with the stencil counting the spheres of each cell so that the first four of a cell go
     to the four channels of its texel;
  3. each sphere reads its 27 cells and moves out of the spheres of the other bodies (half of the way each,
     averaged over its contacts), with friction, then out of the floor and the walls;
  4. shape matching: each body takes the position and the rotation that fit best where its spheres went (the
     rotation from 6 iterations of Mueller's method, started from the predicted one), and its velocities are
     what it moved by.
- Sleeping: a body that touches something and stays slow for an eighth of a second doesn't move anymore, so a
  pile at rest is still (a position based solver trembles otherwise). What moves at more than a unit per second
  wakes what it touches, and a blast, a tilt, a grab or the Gravity switch wake everything. Once every body
  sleeps and nothing was touched for 3 seconds, the frames stop: nothing is computed or drawn until the next
  input.
- Nothing is read back to draw: the vertex shader of the scene reads the same textures. The state is read back
  (`readPixels` of float textures) only on a press, to find the body under the mouse with a ray against the
  15 000 boxes on the CPU, and one texel per mouse move while a slider is dragged.

## The faces

- `faces.js`: a component of the kit has a `paint(ctx, w, h)` that draws on any 2D context, so the faces are
  painted by the kit itself, 3 times their size, in one 4096 x 2048 canvas: 79 faces, one per kind, label,
  variant and state. The canvas becomes a texture with `texImage2D(canvas)` (a copy on the GPU), with mipmaps
  and 16 samples of anisotropic filtering, so a face stays readable at a grazing angle. 72 ms at start, 12 ms
  to paint them again for the other theme.
- A body that is touched gets a component of its own (`UI.create()`), painted in a second, small texture at each
  frame while its tweens run: the knob of a switch slides, a button shrinks while it's pressed. When it's done
  the body goes back to the face of its new state in the big texture (32 bodies can animate at once).
- A body has its face on both sides.

## The scene

- `scene.js`: one instanced draw for the bodies (a box with round corners and a chamfer, 128 triangles, sized
  in the vertex shader), drawn twice: from the sun in a 4096 x 4096 depth texture (9 comparisons filtered by the
  sampler), then from the camera in the 4 samples per pixel of the canvas. The lines of the floor are filtered
  with `fwidth()`.
- The tray is what tilts, not the world: the solver stays in the frame of the tray, and the weight, the sun and
  the camera turn the other way.

## Measured (RTX 4090, 1600 x 900, 165 Hz display, `--selftest`)

- 161 to 165 fps from the first wave of the rain to the pile at rest, and at least 156 over the whole test
  (orbit, zoom, grab, blast, zero gravity, tilt, 500 more, the other theme, a resize).
- The worst case, a blast in the full pile and 500 more bodies at once (16 000, everything drawn): 165 fps in
  each of the 4 seconds that follow, physics 1.6 to 1.8 ms, drawing 1.3 ms, the longest frame 8 to 11 ms.
- GPU time per frame (timer queries): physics 0.6 ms while the bodies fall, 1.3 to 1.7 ms once the 15 000 are
  packed and still moving (4.4 steps), drawing 1.3 to 1.4 ms with the shadows. With 10 steps per frame
  (`--steps=10`): 3.4 ms of physics, still 165 fps.
- 6.5 s for the 15 000 to rain, 4 more for the whole pile to sleep.

## Events

`Gravity3D.on(type, fn)`, or `"*"` for all (`--events` logs them). Each has `type` and `time` (the time of
the simulation, in seconds).

| event | when | fields |
|---|---|---|
| `boot` | the scene is ready | `bodies` |
| `rain` | bodies are added (start, Add 500, Again) | `count`, `bodies`, `duration` (seconds until the last wave) |
| `press` | the mouse is pressed on a component | `kind`, `body` |
| `toggle` | a switch or a checkbox was clicked | `kind`, `body`, `checked`, `was` |
| `jump` | a button was clicked | `body`, `label` |
| `slide` | a slider moved (5 by 5) | `body`, `value`, `done` (true on release) |
| `grab`, `throw` | a body is held, then released | `body`, `kind` (grab) |
| `blast` | Blast | `x`, `z` |
| `gravity` | the Gravity switch | `on` |
| `tilt` | a Tilt slider | `x`, `z` (radians) |
| `theme` | the Light switch | `name` |
| `zoom` | the wheel | `distance` |
| `reset` | Again | `bodies` |
| `rest`, `wake` | the frames stop, and start again | `bodies` (rest) |
| `second` | each second while frames run | `fps`, `physics`, `draw` (GPU ms per frame), `steps`, `longest` (frame, ms) |

The contacts stay on the GPU: there is no event per collision.

## Files

`gpu.js` (programs, float textures, framebuffers, timer queries), `sim.js` (the solver), `faces.js`,
`scene.js`, `app.js` (camera, mouse, panel, frames), `selftest.js`.

## The 2D version

`index-2d.nml` (`physics.js`, `main.js`): 60 components as 2D rigid bodies, each one a real element of the kit
moved with the native transform of the elements, solved on the CPU. Grab one anywhere and throw it; **Gravity**,
**Add 10**, **Blast**; `--selftest`.

### They keep working while they fly

The components are not pictures of components: each body is a plate (an element with a background, a border
and a shadow) holding the real component, and the physics turns and moves the plate with the native transform
of the elements (`translateX`, `translateY`, `rotate`). Its children turn with it, and the mouse hits the
turned shape with `layerX`/`layerY` in the component's own coordinates, so nothing maps clicks by hand:
- a switch or a checkbox toggles where it's clicked, at any angle;
- a slider jumps to the clicked value, along its turned track;
- a button presses, and a pressed button jumps and spins;
- a card (header and progress bar) turns as one piece.

Grab a body by its plate, or by a part that doesn't take the press (a label, the header of a card).

### How it's done

- `physics.js`: a small rigid body engine for boxes, in pixels:
  - collisions by the separating axis theorem, with the contact points found by clipping the incident edge
    against the reference face (as Box2D Lite);
  - sequential impulses with accumulated clamping: restitution, Coulomb friction, position bias;
  - a mouse joint (a soft 2x2 constraint at the grabbed point), so a body held off center swings;
  - rest detection: the loop stops after 1 s without motion, and nothing runs until the next input. Boxes
    stacked on boxes keep trembling a little, so 3 s after the last input the slow ones fall asleep (static
    until the next input).
- `main.js`: the plates are placed once at 0,0 and never laid out again: each frame only sets
  `translateX`/`translateY`/`rotate` (the origin is the center, as for the body). The mouse goes to the element
  under it; a press that no interactive component takes grabs the body of its plate.
- Each component has its own surface (`ownSurface = true`): it's drawn once, and each frame draws that image
  turned. Without it (`--records`), the records of the components are drawn again at every new angle (turned
  text and paths) and 60 moving bodies cost 2 to 8 ms of drawing per frame (80 to 120 fps).

### Measured (RTX 4090, 1600x900, 60 bodies, `--selftest`, `NIDIUM_FRAME_TIMING=1`)

- 162 to 166 fps (the refresh rate of the display): falling, thrown, weightless, after a blast.
- Per frame: physics 0.1 to 0.3 ms, drawing 0.85 ms and Skia flush 2.5 ms (0.25 and 0.9 with hard shadows).
- Layout: 0 ms while the bodies move.
