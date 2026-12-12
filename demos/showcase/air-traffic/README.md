# SKYWATCH, an air traffic control room

An airport radar with 200 aircraft, on a full window (1600x900).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- A radar of 120 km: range rings, bearings, a sweep that fades behind the beam, weather cells drifting. The blips light up when the beam passes (a blip shows where the aircraft was seen, with its trail), and fade until the next pass. Each carries a data tag (callsign, flight level, speed). Click a blip to select it.
- 200 aircraft simulated at 10x: 150 overflights, 30 arrivals that fly the approach paths (initial fix, 48 km, final at 22 km, landing on 27L or 27R, descending on a 3 degree slope and slowing down) and 20 departures that climb out and turn to their exit.
- Conflict detection (4.5 km and 1000 ft, looking 60 s ahead with the vertical rates): the two aircraft are circled in red with the time to the closest point, an alert is listed, and after a moment the controller gives the higher one a new level and the alert goes to the history. A conflict is scripted at the start (NDM101 and NDM102, head on).
- A strip board of the arrivals and departures. Drag a strip to reorder the sequence, click it to select the aircraft on the radar. Strips of aircraft in conflict flash.
- The terminal area, a close view of the two runways, the approach paths and the aircraft near them as moving arrows.
- The weather: a METAR that follows the wind, a compass with the wind arrow and the runway, ring gauges (wind, visibility, ceiling, temperature).
- Traffic: movements per minute scrolling, and ring gauges for the arrivals, departures and overflights in the air.
- The HUD kit (`hud.js`): bracket frames with a scan line sweeping each panel, small loaders, ring gauges, and a background grid with falling data streams.

## Notes

- One `requestAnimationFrame()` loop redraws the 9 canvases. Measured with `NIDIUM_FRAME_TIMING=1`: 166 fps (the refresh rate), about 3.5 ms of JS and 1.9 ms of flush per frame.

## 3D view

One WebGL 2 scene per room, drawn by the shared `../lib/control-rooms-gl.js` (`CRGL.Scene`): instanced boxes and spheres (one draw call each), a depth-texture shadow map with 3x3 PCF where there is a ground, MSAA (4 samples, multisampled framebuffer resolved by a blit) and a bloom pass (bright part blurred at half resolution) that makes the emissive lines and points glow. The room folder lists `<access>..</access>` in its meta so the shared script can be loaded. cyber-ops: an orbiting lit globe with the attack arcs, impact rings and the HQ beam. air-traffic: a lit terrain, a shadow-casting stick and head per aircraft, conflicts in red, the radar sweep on the ground. grid-ops: a tower per node (height = MW) shadowed on the ground, the lines as arcs colored by load with pulses along the flow, tripped lines pulsing red.
