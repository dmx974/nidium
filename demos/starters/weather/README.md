# Skyline

A weather app starter with generic, fake data: six cities, each with a condition, a local time, 24 hours and 10 days of forecast.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What is in it

- `sky.js`: the background, a full-window WebGL canvas drawn by one fragment shader. A few numbers drive it (time of day, cloud cover, rain, snow, storm, fog) and ease towards the target at every frame, so changing city or dragging the time of day slider is a transition. The shader draws the sky gradient and twilight, stars and moon at night, the sun with rays, fbm clouds lit from the sun, three layers of rain, three layers of snow, fog, and lightning (a flash and a jagged bolt scheduled in JS while the storm is on).
- `components.js`: the glass panels (`<ui-sky-now>`, `<ui-sky-hourly>`, `<ui-sky-days>`, `<ui-sky-wind>`, `<ui-sky-sun>`, `<ui-sky-uv>`, `<ui-sky-humidity>`) and the row of the city switcher. They take `city`, `hour` and `unit` as props (the template binds them to the store) and share a `Panel` base class (glass background, title, entry animation restarted when the `city` prop changes) and only repaint during their animation, so the app at rest costs only the sky.
- `data.js`: the generated forecasts (seeded, so a city always shows the same ones), a module.
- `store.js`: the state (`index`, `unit`, `hour`) and what derives from it, as a store (`defineStore`).
- `index.nml`: an NML 2 template (`n-model` on the slider, `:city`/`:hour`/`:unit` on the panels, `@press`), the city switcher (`UI.sheet` with a template for its rows) and the sky, which follows the store with a `watch()`. This is a reference port of an imperative starter.

Things to try: the **Cities** sheet, the **Time of day** slider (sun and moon arcs, stars, twilight), the unit button, dragging or using the wheel on the hourly strip.

## On a phone

Under 900 points of width (a phone, a small window) the two columns are one and the time of day has a line of its own: `index.nml` keeps the size of the window and what the system covers of it in `view`, and the styles that change are computed from it. `<application safearea="manual">` lets the sky go under the status bar.

## Cost

With `NIDIUM_FRAME_TIMING=1` the sky running at the refresh rate costs about 0.2 ms of JS and 0.4 ms of drawing per frame on the CPU side. Nothing else repaints while the app rests.

## Notes for writing components

- A base class shared by several components needs `ElementStyle.Inherit(Base)` too, or the sizes of its subclasses are ignored by the layout.
- Several classes work (`class="full hnow"`), unless the constructor of the component sets the same style: set only defaults there.
