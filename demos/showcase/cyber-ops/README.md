# SENTINEL, a security operations center

A SOC wall on a full window (1600x900), with a scripted incident that loops every 60 s.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- A world map of live attacks: continents as dots (outlines from the control-room demo), arcs flying between 21 cities with a glowing head, impact rings on arrival, colored by type (DDoS, malware, phishing, intrusion, scan). During the breach the arcs converge on the HQ, which pulses.
- A threat feed sliding in as attacks land, with severity (high ones flash), and ring gauges counting each type.
- A packet waterfall (ports against time, scrolling), hot on 445, 3389 and 443 during the breach.
- A host graph of 44 hosts in four groups (DMZ, servers, workstations, IoT): the breach starts on a workstation, spreads along the links with red packets and pulsing rings, then the analysts isolate the hosts (amber rings, the links cut as dashes) and they are recovered (green).
- The kill chain (recon to actions) with each stage filling, the stages that the containment stops marked as blocked, and the incident timeline (alert raised, analyst assigned, hosts isolated, credentials rotated, all clear).
- The incident response gauges, the threat level, and a sensor grid.
- The HUD kit (`hud.js`): bracket frames with a scan line, loaders, ring gauges, a background of data streams.

## Notes

- One `requestAnimationFrame()` loop redraws the 10 canvases. Measured with `NIDIUM_FRAME_TIMING=1`: 166 fps (the refresh rate), about 3.7 ms of JS and 0.8 ms of flush per frame.

## 3D view

One WebGL 2 scene per room, drawn by the shared `../lib/control-rooms-gl.js` (`CRGL.Scene`): instanced boxes and spheres (one draw call each), a depth-texture shadow map with 3x3 PCF where there is a ground, MSAA (4 samples, multisampled framebuffer resolved by a blit) and a bloom pass (bright part blurred at half resolution) that makes the emissive lines and points glow. The room folder lists `<access>..</access>` in its meta so the shared script can be loaded. cyber-ops: an orbiting lit globe with the attack arcs, impact rings and the HQ beam. air-traffic: a lit terrain, a shadow-casting stick and head per aircraft, conflicts in red, the radar sweep on the ground. grid-ops: a tower per node (height = MW) shadowed on the ground, the lines as arcs colored by load with pulses along the flow, tripped lines pulsing red.
