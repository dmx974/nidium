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

A click (a press that doesn't move) on a body goes to its component, in the component's own rotated
coordinates:
- a switch or a checkbox toggles;
- a slider jumps to the clicked value;
- a button presses, and a pressed button jumps and spins;
- a card fills its progress bar.

## How it's done

- `physics.js`: a small rigid body engine for boxes, in pixels:
  - collisions by the separating axis theorem, with the contact points found by clipping the incident edge
    against the reference face (as Box2D Lite);
  - sequential impulses with accumulated clamping: restitution, Coulomb friction, position bias;
  - a mouse joint (a soft 2x2 constraint at the grabbed point), so a body held off center swings;
  - rest detection: the loop stops after 1 s without motion, and nothing runs until the next input.
- `main.js`: nidium has no transform for elements, so each body is a `<phys-body>` element, a square big enough
  for any angle.
  - The component stays in the tree, invisible, so its props, tweens and state keep working.
  - The component is drawn into a texture (a 2x `Canvas`), again only when it repaints (its `requestPaint` is
    redirected).
  - At each frame the body only draws that texture rotated, then moves the element.
  - The elements of the bodies let the mouse through (`pointerEvents = false`); the root picks the body under
    the pointer with the physics shapes.

## Measured (RTX 4090, 1600x900, 60 bodies, `--selftest`)

- 161 to 166 fps (the refresh rate of the display): falling, thrown, weightless, after a blast.
- The physics takes 0.1 to 0.4 ms per frame (2 substeps, 10 iterations).
- Painting the components in the rotated context at every frame dropped to 70-125 fps; the textures fixed it.
