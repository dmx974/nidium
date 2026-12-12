# KESSLER WATCH // orbital debris room

Everything in orbit around the Earth: 23 562 objects at start (payloads, rocket bodies, debris), up to 65 536 once
some of them have broken up. Each one moves on its own orbit, all of them are screened against each other for close
approaches, and any of them can break up into a cloud that then spreads along its orbit. Full window (1600x900,
resizable). The camera, the HDR frame and the glass UI are the ones of Helios Command: the scripts of
`../command-3d` are loaded by the NML (`<access>../command-3d</access>`).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. For optional coastlines, install the map data using Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --station=geo` — leo, geo, chase, polar
- `nidium index.nml --warp=600` — the rate of the time: 1, 10, 60, 600, 3600
- `nidium index.nml --selftest` — drags, zooms, resizes and clicks through the room; prints what happened
- `nidium index.nml --no-msaa` — WebGL 2 without multisampling
- `nidium index.nml --webgl1` — Use a WebGL 1 context

Drag to orbit, wheel to zoom, keys 1 to 4 or the bar to fly to a station. Click an object to select it (its orbit
is drawn, a card follows it), click a line of the conjunctions to watch that pair. Left and right arrows change the
rate of the time, **B** breaks up the selected object (or something big of the crowded orbits when nothing is
selected), **K** arms the cascade: from then on, two objects that pass within 100 m of each other collide.

Left alone, the room breaks something up after 14 s and then every 70 to 110 s, and runs the time 600 times faster
for 24 s each time, so the cloud is seen opening along its orbit. `--warp=3600` shows the next step in half a
minute: the cloud closed into a ring around the planet.

The catalog is invented. It is statistically like the real one (constellations in shells, clouds of old breakups,
navigation satellites, the geostationary belt and its graveyard, transfer orbits), not tracking data, and the names
are made up.

## The stations

- **01 LOW ORBIT**: the Earth as a hologram (the coasts of Natural Earth when the local asset installer
  was run, outlines drawn by hand otherwise) and the shells from 200 to 2 000 km. The panel on the right is the
  altitude profile, objects per 50 km, with the fragments in orange.
- **02 GEO BELT**: from far enough to see the geostationary ring, the navigation satellites half way and the
  transfer orbits. The low orbits are dimmed from there (they would be a ball of light). The panel is the occupancy
  of the belt, per 5 degrees of longitude over the Earth.
- **03 CONJUNCTION**: the camera sits next to the pair that is watched and follows it, the two orbits cross in
  front of it. The panel is the encounter: how far apart they are now, the time to the closest approach, and the
  distance from 30 s before to 30 s after.
- **04 POLAR**: from above the north pole, the shells as rings. The panel is the analysis of the last breakup: a
  Gabbard plot (the apogee and the perigee of each fragment against its period), the classic picture of how violent
  a breakup was.

## How it works

- **The orbits** (`catalog.js`, `field.js`). An object is six orbital elements, plus the rates at which its node
  and its perigee drift because the Earth is flattened (J2). They are in one buffer of 12 floats per object, and
  the vertex shader does the rest: it solves Kepler's equation for the time of the frame (6 steps of Newton) and
  places the point, so 65 536 objects cost the CPU nothing per frame, at any rate of the time. Only the elements
  that change (a breakup) are uploaded, with `bufferSubData()`. One draw call of points for the whole catalog; a
  point is a disc when it is small, a core with a halo when it is near.
- **The screening** (`Catalog.screen()`). The CPU computes the position and the velocity of every object, a few
  thousand per frame, then puts the ones of the low orbits in a grid of 256 km and compares each one with its cell
  and half of the 26 cells around. Two neighbours are extrapolated in a straight line for the next minute (they
  fall the same way: the error is under 1 km), and the ones that will pass within 8 km are the conjunctions: the
  nearest 12 are listed, with the miss distance, the time of the closest approach and the relative speed. A pass
  over the whole catalog takes 0.1 to 0.2 ms of each frame at the real rate and 0.5 to 0.7 ms at x600 (the passes
  follow each other faster), for about 22 000 objects screened.
- **A breakup** (`Catalog.breakup()`). The object becomes up to 900 fragments (600 for a rocket body), each with
  the position and the velocity of its parent plus a kick in a random direction (80 m/s for most, a few up to
  600), turned back into elements. The ones whose perigee would be in the atmosphere are counted as reentered.
  Different periods make the cloud stretch along the orbit, then close into a ring; the drift of the nodes then
  opens the ring into a shell, in weeks.
- **The cascade**. When it is armed, a pass under 100 m is a collision: both objects break up, into smaller clouds
  than an explosion makes. Fragments are only screened 2 minutes after their breakup, and never against the ones
  of their own cloud. A full catalog refuses any further breakup.
- **The frame**. The scene is drawn in a multisampled float target (4 samples, the varyings are `centroid`),
  resolved, then bloom and tone mapping (`../command-3d/post.js`). The lines (orbits, rings, the marks of the
  overlay) are quads with soft edges.

Measured on Windows (RTX 4090, 165 Hz display, 1600x900, GPU otherwise free): 165 frames per second at every
station and every rate, with 4 samples; the same without multisampling and with a WebGL 1 context.

## The UI (`watch.js`)

- **Alerts**: conjunctions under 2 km, breakups, collisions, changes of the rate.
- **Catalog**: the count of each kind. Click a kind to hide it or show it again.
- **Risk**: the nearest pass that is expected, the passes under 8 km, the fragments.
- **Conjunctions**: the 12 nearest passes of the next minute. Click one to watch it; the room otherwise watches
  the nearest one.
- **Time // Events**: the rate of the time, the breakup, the cascade.
- Two cards follow what is selected and the pair that is watched; names in the scene make room for each other
  (`Card.followAll()`, `Overlay.name()` of `../command-3d/hud.js`).

## For the sound

The room speaks on the bus of Helios Command (`Helios.on(type, fn)`, `../command-3d/bus.js`), and reads nothing
back. Every event has `type` and `time` (seconds since the start).

| event | when | what it carries |
|---|---|---|
| `boot` | the room is ready | |
| `conjunction` | a pass under 2 km is found, once per pair (at most one per second, unless it is under 100 m) | `a`, `b` (names), `miss` (km), `speed` (km/s), `eta` (s) |
| `pass` | a pair that was under 2 km had its closest approach | `a`, `b`, `miss`, `speed` |
| `breakup` | an object breaks up | `name`, `kind`, `cause` (`"explosion"`, `"commanded"`, `"collision"`), `fragments`, `lost`, `altitude` (km), `full` |
| `collision` | two objects collide (the cascade is armed); two `breakup` follow | `a`, `b`, `miss`, `speed` |
| `warp` | the rate of the time changes | `rate` |
| `cascade` | the cascade is armed or made safe | `armed` |
| `alert` | a line is added to the alerts | `level` (`"info"`, `"warn"`, `"critical"`), `station`, `text` |
| `select` | an object is selected, or another pair is watched | `station`, `kind` (`"payload"`, `"rocket body"`, `"debris"`, `"fragment"`, `"conjunction"`), `name`, `user` (false when the room chose) |
| `click` | a click | `x`, `y`, `target` (`"station"`, `"button"`, `"filter"`, `"conjunction"`, `"object"`, `"void"`), `name` |
| `hover` | the mouse reaches an object | `station`, `kind`, `name` |
| `station:depart`, `station:arrive`, `zoom` | the camera, as in Helios Command | `from`, `to`, `duration`; `id`; `station`, `distance` |

`Helios.catalog` is the catalog (`time`, `rate`, `tracked`, `stats`, `conjunctions`), `Helios.station()` the id of
the station.

## Files

| file | what |
|---|---|
| `catalog.js` | the objects, their motion on the CPU, the screening, the breakups. Draws nothing: it also runs in node |
| `field.js` | what is drawn: the points, the hologram of the Earth, the rings, the orbits, the shock of a breakup |
| `watch.js` | the panels, the cards, the overlay, the mouse and the keys |
| `main.js` | the stations, the frame, `--selftest` |
