# Gravity UI

Real components of the UI kit as rigid bodies: buttons, switches, checkboxes, sliders, badges and cards
(60 at start). They fall, stack, collide with each other, with the edges of the window and with the panel.
Grab one anywhere and throw it: it keeps its speed and its spin. The **Gravity** switch makes them weightless.
**Add 10** adds bodies, and **Blast** pushes everything away from the bottom of the window.

```
cd bin
.\nidium.exe ..\demos\showcase\physics\index.nml
.\nidium.exe ..\demos\showcase\physics\index.nml --selftest   # throw, click a flying switch and slider, zero gravity
```

## They keep working while they fly

The components are not pictures of components: each body is a plate (an element with a background, a border
and a shadow) holding the real component, and the physics turns and moves the plate with the native transform
of the elements (`translateX`, `translateY`, `rotate`). Its children turn with it, and the mouse hits the
turned shape with `layerX`/`layerY` in the component's own coordinates, so nothing maps clicks by hand:
- a switch or a checkbox toggles where it's clicked, at any angle;
- a slider jumps to the clicked value, along its turned track;
- a button presses, and a pressed button jumps and spins;
- a card (header and progress bar) turns as one piece.

Grab a body by its plate, or by a part that doesn't take the press (a label, the header of a card).

## How it's done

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

## Measured (RTX 4090, 1600x900, 60 bodies, `--selftest`, `NIDIUM_FRAME_TIMING=1`)

- 162 to 166 fps (the refresh rate of the display): falling, thrown, weightless, after a blast.
- Per frame: physics 0.1 to 0.3 ms, drawing 0.85 ms and Skia flush 2.5 ms (0.25 and 0.9 with hard shadows).
- Layout: 0 ms while the bodies move.
