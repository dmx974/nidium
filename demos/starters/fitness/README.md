# Stride

A fitness tracker starter with generic, fake data. Two screens, a light/dark switch that works everywhere.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- **Today**: three activity rings (`<ui-stride-rings>`), stats, a `<ui-chart>` of the average and maximum heart rate of the week, and the list of workouts. Click a workout to open it.
- **Workout**: a live timer (`<ui-stride-clock>`, 0.1 s), Start/Pause, Lap and Reset, a beating heart (`<ui-stride-heart>`) whose beat follows the simulated heart rate, a live heart-rate strip (`<ui-stride-live>`) and the laps with the best one in green and the worst in red.
- **Dark mode** switch (top right): `UI.setTheme()`. Nothing is hard-coded for a theme: the page is bound to `UI.theme.background` and the components read `UI.theme` in `paint()`. Only the rings and the heart have fixed colors.

## Notes

- The rings are drawn in one `paint()`: each ring is a track (`UI.theme.track`) plus small arcs whose colors are mixed from start to end (canvas arcs have no sweep gradient), and two discs for the round caps. They animate on load and each time Today is shown again, painting until the animation ends.
- The heart and the live strip only paint while the Workout screen is shown (a hidden element is not painted, so its repaint loop stops).
- Sizes of custom elements and `ui-card` direction are set from JS: only the first class of an element is read, and `ui-card` forces a column in its constructor.
- At rest on Today the app draws nothing; the Workout screen costs about 0.1 ms of drawing and 0.25 ms of flush per frame (`NIDIUM_FRAME_TIMING=1`).
