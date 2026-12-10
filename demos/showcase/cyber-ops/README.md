# SENTINEL, a security operations center

A SOC wall on a full window (1600x900), with a scripted incident that loops every 60 s.

```
bin\nidium.exe demos\showcase\cyber-ops\index.nml
```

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

Each room has one WebGL element, drawn with `gl3d.js` (a small shared helper: matrices, a batch of colored points, lines and triangles, one program) until the common 3D library lands. cyber-ops: an orbiting globe with the attack arcs as great-circle arches, impact rings and the HQ beam. air-traffic: a terrain of the airspace with a stick from the ground to each aircraft at its altitude (conflicts in red, labeled) and the radar sweep on the ground. grid-ops: the network extruded, a tower per node (height = MW), the lines as arcs colored by load with pulses along the flow.
