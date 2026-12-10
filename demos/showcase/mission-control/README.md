# ORBITAL, a rocket launch mission control

A scripted launch from T-30 s to T+500 s on a full window (1600x900).

```
bin\nidium.exe demos\showcase\mission-control\index.nml
```

## What it shows

- A countdown with hundredths, the phase of the flight and the next event.
- Staging events (ignition, liftoff, Max Q, MECO, stage separation, second stage, fairing, SECO, deploy), checked off as they happen.
- A go / no-go poll of ten consoles: each answers in turn, the range safety one is NO-GO (blinking) until T-16 s, the weather is GO with a caution.
- Telemetry graphs (altitude, velocity, dynamic pressure, propellant) streamed at the frame rate over a 90 s window, with auto scaled axes.
- A trajectory arc over a globe drawn in 2D (the land is baked once as dots from 3D noise, the graticule, the ground stations, the planned arc dashed and the flown part solid, the vehicle with its pulse).
- An alarm panel (advisory, caution, warning, flashing while active, the cleared ones listed below).
- A timeline you can scrub: drag the playhead or click the track. Buttons: pause, restart, x1, x6, x20, and auto (1x before liftoff, then faster, restarts after the end).

The telemetry is a function of the mission time (`Flight` in `mission.js`), so any moment can be shown by scrubbing.

## Notes

- One `requestAnimationFrame()` loop redraws the 13 panels (each one a canvas). Measured with `NIDIUM_FRAME_TIMING=1`: 166 fps (the refresh rate), about 0.7 ms of JS and 0.5 ms of flush per frame.
