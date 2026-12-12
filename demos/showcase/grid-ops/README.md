# MERIDIAN, a power grid operations room

A transmission grid control room on a full window (1600x900).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- A schematic network: 5 generators (nuclear, gas, hydro, wind, solar), 7 substations and 6 cities joined by 23 lines. The flow of every line is drawn as particles moving in its direction, faster and thicker with the load, from cyan to amber to red (blinking over the rating).
- Breakers you can click: one at the middle of each line (green closed, red open) and each generator (click to trip or restart it). Three buttons: auto scenario, heat wave, restore all.
- A power model (`model.js`): the islands of the closed lines are found, each one dispatches its generators by merit order (wind, solar, nuclear, hydro, gas), the load is shed when it isn't enough, and a DC power flow gives the flow in each line. A line over its rating for a moment trips, which changes the flows and can trip the next one: a cascading failure.
- A scripted day (120 s for 24 h): the morning and evening peaks, a heat wave in the evening that overloads the lines until three trip, an island blackout with load shedding and a frequency drop, then the operators reclose the breakers one by one and the grid is restored.
- A load forecast (dashed, with its band) against the actual demand and the unserved demand, a heat map of the demand (cities as gaussians, dark and flickering where there is no power), the generation mix, the frequency with its trend, the reserve, the event log.
- The HUD kit (`hud.js`): bracket frames with a scan line, loaders, ring gauges, a background of data streams.

## Notes

- One `requestAnimationFrame()` loop redraws the 9 canvases. Measured with `NIDIUM_FRAME_TIMING=1`: 166 fps (the refresh rate), about 2.2 ms of JS and 0.6 ms of flush per frame.

## 3D view

One WebGL 2 scene per room, drawn by the shared `../lib/control-rooms-gl.js` (`CRGL.Scene`): instanced boxes and spheres (one draw call each), a depth-texture shadow map with 3x3 PCF where there is a ground, MSAA (4 samples, multisampled framebuffer resolved by a blit) and a bloom pass (bright part blurred at half resolution) that makes the emissive lines and points glow. The room folder lists `<access>..</access>` in its meta so the shared script can be loaded. cyber-ops: an orbiting lit globe with the attack arcs, impact rings and the HQ beam. air-traffic: a lit terrain, a shadow-casting stick and head per aircraft, conflicts in red, the radar sweep on the ground. grid-ops: a tower per node (height = MW) shadowed on the ground, the lines as arcs colored by load with pulses along the flow, tripped lines pulsing red.
