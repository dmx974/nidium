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

## Soft bodies (`soft.js`)

Jelly blobs: each is a ring of 26 points held by rim and bending springs and inflated by a gas pressure (a force on
every edge along its normal, from the ratio of the rest area to the current one), so they squash and rebound. Points
collide with the floor, the walls, three glass pegs and the other blobs (a point inside another body is pushed to its
nearest edge and the edge gives way). Drag a blob to throw it, click on an empty place to drop a new one; the bar has
gravity, pressure, **Add blob** and **Reset**.

Looks: a glow (shadow blur) in the color of each jelly, a lit gradient, a rim, a specular spot, eyes that follow the
motion and blink, trails (the shape of a few steps ago, for the fast ones) and rings at every impact.
The auto demo rains blobs, throws the biggest one against the wall and switches gravity off for a moment.
About 0.3 ms per step with 17 blobs, 1 ms with 27, 165 fps.

## Events for the sound

`Lab.on(type, fn)`, `Lab.off(type, fn)`; every event has `scene`, `type`, `x`, `y` (pixels in the view):

| type | extra fields | from |
|---|---|---|
| `impact` | `speed` (px/s), `kind`: `floor`, `wall`, `peg`, `blob` (soft bodies); `ball`, `brick`, `ground` (destruction) | soft bodies, destruction |
| `tear` | `count` of links broken | cloth |
| `spawn` | `kind` | soft bodies |
| `splash` | `speed`, `amount` (0 to 1) | fluid, on fast injections |
| `break` | `speed` | destruction, a brick broke into pieces |

Scenes rate limit them (a body gives at most 10 impacts a second). `--log-events` prints the first five of each type
and the totals every 4 s.

## Fluid (`fluid.js`)

Velocity, curl and pressure are stored in float32 targets (half float if that is all the driver renders to) when the WebGL extensions exist; otherwise, or with `--packed`, in the 16-bit packed RGBA8 form. The log prints `[fluid] targets: float32|half|packed`.

Stam's stable fluids on the GPU: advection, vorticity confinement, divergence, 24 Jacobi iterations for the pressure and the
projection, as fragment shader passes (400x211 cells for the velocity, twice that for the dye). nidium's WebGL has no
float textures (no extensions), so the velocity, the curl and the pressure are packed as 16 bits per component in RGBA8
textures, read with NEAREST filtering and interpolated by hand in the shaders. The picture adds a bloom, a gloss lit from the
gradient of the dye, a vignette and a glass ball that the flow goes around.

Drag to stir and leave dye (the color turns with the move); the bar has **Ball**, the vorticity slider and **Clear**.
The auto demo moves three emitters on curves, shoots jets from both sides and from below, and moves the ball through the flow.
It fires `splash` events when something is injected fast. About 0.3 ms of JS per frame (the rest is the GPU), 165 fps.

## Destruction (`destroy.js`, `rigid.js`)

A wall of 125 bricks (62 x 28 px, staggered) and a wrecking ball on a rope hanging from a crane. `rigid.js` is the engine of
`demos/showcase/physics` (boxes, contacts by clipping, sequential impulses, friction, sleeping) with discs added
(disc-box and disc-disc contacts), a rope that only pulls (a rod from a pivot, solved with the contacts) and a hook that
reports each new hit with its approach speed.

A hit of the ball above 600 px/s shatters the bricks around the contact; any brick hit above 380 px/s by the ball (or
1200 px/s by a piece) breaks in four, twice at most (up to 560 bodies). Hits throw sparks (added light) and dust, and
shake the view. The ball leaves a trail when it's fast. Drag anything (the ball included) to throw it; the bar has
**Fracture**, **Swing** (pull the ball back and let it go) and **Reset**.
The auto demo swings the ball three times, from 70, 78 and 86 degrees, and rebuilds the wall every 36 s.
Bricks are drawn as one path per shade, with the edges lit from above: 0.7 ms per step with 190 bodies, 165 fps.

## 3D tower (`scene3d.js`, `physics3d.js`)

A stepped pyramid of 1785 crates (17 layers, 17x17 at the base) plus 160 loose ones, knocked down by heavy steel balls, in WebGL 2 with a shadow map and an orbiting camera. 1945 bodies.
Rendering: all the crates are one instanced draw call (position, rotation, half sizes and color per instance, a shared cube mesh, GLSL ES 3.00), the shadow map is a real 4096 depth texture compared by the hardware (`sampler2DShadow`, 3x3 taps), the balls are a second instanced draw, procedural crate texture, sky and fog. The GPU time of each frame is read with `EXT_disjoint_timer_query_webgl2` and shown in the overlay (0.15 ms).
`physics3d.js` is a small 3D rigid solver: boxes and spheres over a ground plane, sequential impulses with warm starting (typed arrays), two friction tangents, sleeping, a grid broadphase with a persistent grid for the sleeping bodies. Box against box uses the corners of each box inside the other one (a face on a face gives four contacts) after a separating axis test on the line between the centers.
The solver is the limit, not the GPU. A full step of the collapsing pile (1780 awake, 13 000 contacts, 5 iterations) costs about 17 ms: 6 ms for the pairs, 3.5 for the constraints, 7 for the iterations. Rather than let the frame rate fall, the step is a state machine (`begin()`, `advance(n)`) and the scene gives the physics 3 ms per frame, so the frame stays at 165 fps and the simulation runs at 50 to 80% of real time while the whole pile is awake, and at full speed when it settles (the overlay shows `sim %`). The step is 1/45 s. A generator would have been simpler but SpiderMonkey does not compile them with Ion (2.4 times slower), and `Date.now()` is expensive enough to be checked once per 1500 contacts, not per 200.
Drag to orbit, click to throw a ball at the clicked point, `Throw` and `Reset` buttons; the auto demo throws four balls in a 44 s cycle. `--dbg3d` prints the time of each phase of whole steps.
Events: `impact` (kind `ball`, `crate` or `ground`, material `metal`, `wood` or `stone`, with the screen position for the pan) and `spawn` for each ball.

## Particles (`particles.js`)

1 048 576 particles simulated and drawn on the GPU with WebGL 2. The state (position, velocity) is a 1024x1024 RGBA32F texture updated by a fragment shader pass (ping-pong, needs `EXT_color_buffer_float`); a particle is moved by a curl noise flow field (two octaves of value noise, the curl by finite differences) and by up to 8 attractors. They are drawn as 1M additive points: the vertex shader has no attributes and reads its state with `texelFetch(gl_VertexID)`, into a half float feedback buffer that is faded and slightly blurred every frame (the motion blur), then a last pass adds a bloom and tone maps.
Drag to attract (the `Repel` switch pushes instead, the slider scales the flow field, `Reseed` scatters the particles). The auto demo moves three attractors on Lissajous curves and turns one into a repeller for 1.2 s every 11 s (a `splash` event).
Measured: 165 fps, 0.2 ms of JS per frame, GPU time 1.45 ms per frame (state pass, fade, 1M points, bloom, read with `EXT_disjoint_timer_query_webgl2` and shown in the overlay). Events: `splash` on the bursts, `audio()` gives `motion` (how fast the first attractor moves) and `burst`.

## For the sound

Besides the events, `Lab.audioState` is a plain object refreshed every frame: `{ scene, motion 0..1, ... }` (cloth: `torn`,
fluid: `flow`). Every event also has `pan` (-1..1 from its x), `world` ({ w, h }), `material` (`rubber`, `glass`, `metal`,
`stone`, `cloth`, `water`) and, with a `speed`, an `intensity` 0..1. A `scene` event fires when a tab is selected.
