# Physics lab

A lab with one tab per physics scene, all drawn by the same view with the 2D canvas. Each scene has an **auto demo**
(on at start, scripted: no input needed to take a screenshot; the first mouse press turns it off, the switch turns it
on again) and a **stats overlay** (bodies, ms per step, fps).

```
bin\nidium.exe demos\showcase\physics-lab\index.nml
bin\nidium.exe demos\showcase\physics-lab\index.nml --scene=cloth --manual     # no auto demo
```

`lab.js` is the frame loop (a fixed step of 1/120 s, as many steps as the frame needs) and the tabs; a scene registers
itself with `Lab.register({ id, name, init, step, draw, down, move, up, controls, count, info, auto })`.

## Cloth (`cloth.js`)

4968 points (92 x 54) and 9790 links, Verlet integration, 9 relaxation passes per step.
- the top row hangs from the hooks of a bar that sways;
- **drag** a point of the cloth to pull it: a link stretched past 2.1 times its length breaks, so a hard pull tears it;
- **Cut mode** breaks the links the pointer crosses;
- **Wind** blows in gusts (the slider sets the strength); **Reset** starts again.

The auto demo sways the bar in a breeze, pulls the lower corner until the cloth tears, then slashes across it.

Performance: ~1.4 ms per step. The drawing was the cost: 4800 quads in one path took 26 ms (the CPU rasterizer), but one
polygon per row of quads (top edge, then bottom edge back) takes 3 to 4 ms. Frames: about 165 fps with
`NIDIUM_FRAME_TIMING=1` showing js 1.1, draw 3 to 4 ms.
