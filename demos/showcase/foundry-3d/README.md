# ORBITAL FOUNDRY // a shipyard in orbit

A ring station, 120 units across, being built around a gas giant: 3840 hull plates leave the hub one by one, are
carried to the truss by drones, tacked, welded all around and coated, sector after sector, from four sites at
once. Twelve cargo shuttles bring the plates to the hub. The yard orbits the planet: every three minutes it goes
through its shadow for half a minute, and works by the light of its lamps and of the welds. A camera cuts between
seven shots like a film, until somebody takes it. Full window (1600x900, resizable), WebGL 2 only. Nothing is
loaded: the planet, its rings, the station and the drones are computed. The camera, the HDR frame and the glass
UI are the ones of Helios Command: the scripts of `../command-3d` are loaded by the NML
(`<access>../command-3d</access>`).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --shot=2 --hold` — a shot, 1 to 7, and the film stays on it
- `nidium index.nml --time=600` — where the plan starts, in seconds: the ring is closed at 695
- `nidium index.nml --sun=60` — the sun stays where it is at that time: 60 is the day, 3 the night, 9 the sunrise
- `nidium index.nml --events` — prints the events of the bus
- `nidium index.nml --selftest` — drags, zooms, resizes, cuts and picks a plate; prints what happened

Drag to take the camera (it orbits what the shot was looking at), wheel to come closer; the film goes on 8 seconds
after the last move. Keys 1 to 7 or the bar at the bottom cut to a shot, space holds the film on the current one.
Click a plate of the hull to select it: a card follows it with its site, its sector, how far its seam and its
coating are.

When the ring is closed it is shown for 25 seconds, then the yard starts the next one (a build is 12 minutes).

## The shots (`film.js`)

| | | |
|---|---|---|
| 1 | THE YARD | the whole station from far, towards the place where the sun rises over the planet |
| 2 | BUILD FRONT | close to the sector a site is plating (another site each time) |
| 3 | INSIDE THE HULL | along the spine of the tube, from the bare truss into the part that is closed |
| 4 | FROM THE AXIS | from above the hub: the ring and how far each site is |
| 5 | PORT | next to a port of the hub, the plates leaving for the ring |
| 6 | THE RIM | from under the tube, with the limb of the planet |
| 7 | DOCKING | behind the shuttle that docks next, down to the deck |

A shot gives the eye, the target, the field of view and the focus for each moment of its 9 to 11 seconds; a cut is
a cut, nothing is blended.

## How it works

- **The sky** (`sky.js`) is one full-screen shader: for each pixel, a ray against the planet (a sphere: bands
  warped by noise, a storm, air on the limb, lightning on the night side), against the plane of its rings (their
  density is a function of the radius, the planet throws its shadow on them and they throw theirs on the planet),
  then the stars and the sun. The edges of the planet and of the bands of the rings are smoothed over the width of
  a pixel (`fwidth`). The same shader draws a 256x128 panorama 10 times per second (float, with its mipmaps): what
  the hull reflects, a mirror at level 0, the diffuse light around level 5.
- **The plan** (`yard.js`) is made once, on the CPU: for each of the 3840 plates, when it leaves its port, when it
  is in place, when its weld starts and how long it takes, when it is coated (12 000 events over 12 minutes). These
  8 numbers per plate are sent once to the GPU. The CPU then only follows the list of events to count, to give the
  drones their jobs and to tell the bus.
- **The hull** (`parts.js`): one instanced draw for the plates, one for the 4300 beams and panels (truss, hub,
  decks, spokes, ports, lamps), one for the shuttles. The vertex shader flies a plate from its port along its own
  curve; the fragment shader finds what the plate looks like from the same times (bare steel, the arc going around
  its edge with the seam cooling behind it, the coating wiping across) and from its place on the ring (white, the
  black belly, the polished radiators, an orange collar every 24 sectors, the rows of windows). So a frame uploads
  nothing for the hull.
- **The light**: the sun (GGX, a 4096 shadow map with the comparison filtered by the sampler, 9 taps), 16 point
  lights (the 8 lamps of the sites and the 8 welds nearest to the camera) and the panorama (split sum, the fit of
  Karis). In the shadow of the planet the exposure goes up over a few seconds.
- **The drones** (`drones.js`): 2000 instances of a small mesh, flown by the vertex shader from 12 numbers per
  job (from, to, when, how long, how far off the line). Per site, 110 carriers fly with the plates and go back to
  their racks on the hub, 80 welders follow the head of their weld, 310 survey the truss ahead of the front. The
  CPU writes a job when the plan says something happens, a few hundred per second.
- **The sparks**: 60 000 streaks in a ring buffer (a place, a velocity, a birth, a life). The shader moves and
  cools them; the CPU adds up to 600 per second for a weld near the camera, a tenth of that for a far one.
- **The shuttles** (`shuttles.js`): 12, on a cycle of 96 seconds, 8 seconds apart: 30 s of approach on a curve
  that ends on a deck of the hub, 22 s docked while the pallet is unloaded, 30 s to leave.
- **The rays of the sun** (`Shafts`, `sky.js`): what is bright in the sky and not hidden by the station is smeared
  away from the sun at half size (40 taps), and added to the scene before the bloom: the hull and the truss cut
  dark rays in the light of the sunrise.
- **The frame**: a multisampled float target (4 samples), resolved, then depth of field, bloom and ACES tone
  mapping (`../command-3d/post.js`).

### The edges

What is done so nothing crawls or twinkles, besides the 4 samples:

- a beam is never thinner than 1.4 pixel and a drone never smaller than 1.6: the vertex shader widens them with
  the distance and they are that much less opaque (alpha to coverage);
- the bevel of a plate goes back to the normal of its face with the distance, and the roughness goes up where the
  normal changes inside a pixel, so a highlight never lives on one pixel;
- what is the same for a whole instance (its seed, its times) goes to the fragment shader as `flat`: interpolated,
  its last bits differ from one pixel to the next, and a hash of it is noise;
- what is drawn inside a surface (the paint, the windows, the seams, the stripes) has `smoothstep` edges, not
  `step` ones: multisampling only smooths the edges of the triangles.

Measured on Windows (RTX 4090, 165 Hz display, 1600x900, GPU otherwise free): 165 frames per second in the seven
shots, by day and by night, and through the selftest.

## The UI (`board.js`)

- **Construction**: how much of the hull is finished, the plates per minute, the 192 sectors as a map (a line per
  site: done, at work, still a truss), and a log.
- **Fleet**: what the drones do, the shuttles by order of arrival.
- **Orbit**: when the sun sets or rises.
- A click on the hull marches the ray of the mouse against the tube (a torus, its distance is a formula) and
  gives the plate: nothing is read back from the GPU.

## For the sound

The yard speaks on the bus of Helios Command (`Helios.on(type, fn)`, `../command-3d/bus.js`), and reads nothing
back. Every event has `type` and `time` (seconds since the start). `distance` (units from the camera; the ring has
a radius of 60), `pan` (-1 left to 1 right) and `seen` tell where something is for the camera at that moment.

| event | when | what it carries |
|---|---|---|
| `boot` | the yard is ready | |
| `cut` | the film cuts to a shot | `shot` (0 to 6), `id` (`wide`, `front`, `inside`, `axis`, `port`, `rim`, `dock`), `name`, `duration` (s), `user` |
| `plate` | a plate reaches its place and is tacked (3 to 4 per second) | `plate`, `site` (0 to 3), `distance`, `pan`, `seen` |
| `weld` | a weld starts (3 to 4 per second, about 40 burn at any time) | `plate`, `site`, `duration` (9 to 15 s), `distance`, `pan`, `seen` |
| `weld:density` | twice per second | `welds` (how many burn), `nearest` (distance of the nearest one, -1 without any), `sparks` (born in the last frame) |
| `sector:done` | the 20 plates of a sector are finished | `sector` (0 to 191), `site`, `sectors` (how many are done) |
| `dock`, `undock` | a shuttle touches its deck, or leaves it (each every 8 s) | `shuttle` (`S-01` to `S-12`), `dock` (0 to 7), `site`, `distance`, `pan`, `seen` |
| `sunset`, `sunrise` | the yard enters the shadow of the planet, or leaves it | |
| `ring:done` | the ring is closed | `ring` (its number), `plates` |
| `ring:new` | 25 s later, the next ring starts (the picture flashes) | `ring` |
| `camera` | the user takes the camera, or the film takes it back | `free` |
| `hold` | space | `on` |
| `select` | a plate is selected | `kind` (`"plate"`), `name`, `stage` (`"tacked"`, `"welding"`, `"welded"`, `"finished"`), `user` |
| `click` | a click | `x`, `y`, `target` (`"shot"`, `"plate"`, `"void"`), `name` |
| `zoom` | the wheel | `station` (the id of the shot), `distance` |

`Helios.room` has the yard (`yard.progress`, `yard.count`, `yard.welds`), the sky (`sky.day`, 0 in the shadow to
1) and the film (`film.shot.id`, `film.free`).

## Files

| | |
|---|---|
| `index.nml` | the window, the scripts |
| `sky.js` | the planet, its rings, the stars and the sun; the panorama; the rays |
| `yard.js` | the station (where each plate and beam is) and the plan |
| `parts.js` | the shaders of the hull, the light, the shadow map |
| `drones.js` | the drones and the sparks |
| `shuttles.js` | the shuttles |
| `film.js` | the shots, the cuts, the free camera |
| `board.js` | the panels, the bar of the shots, the picking |
| `main.js` | the frame, the flags, the selftest |
