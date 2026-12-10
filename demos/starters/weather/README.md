# Skyline

A weather app starter with generic, fake data: six cities, each with a condition, a local time, 24 hours and 10 days of forecast.

Run it:

```sh
./bin/nidium.exe demos/starters/weather/index.nml
```

## What is in it

- `sky.js`: the background, a full-window WebGL canvas drawn by one fragment shader. A few numbers drive it (time of day, cloud cover, rain, snow, storm, fog) and ease towards the target at every frame, so changing city or dragging the time of day slider is a transition. The shader draws the sky gradient and twilight, stars and moon at night, the sun with rays, fbm clouds lit from the sun, three layers of rain, three layers of snow, fog, and lightning (a flash and a jagged bolt scheduled in JS while the storm is on).
- `components.js`: the glass panels (`<ui-sky-now>`, `<ui-sky-hourly>`, `<ui-sky-days>`, `<ui-sky-wind>`, `<ui-sky-sun>`, `<ui-sky-uv>`, `<ui-sky-humidity>`) and the row of the city switcher. They share a `Panel` base class (glass background, title, entry animation restarted by `setModel()`) and only repaint during their animation, so the app at rest costs only the sky.
- `data.js`: the generated forecasts (seeded, so a city always shows the same ones) and the store.
- `index.nml`: the layout, the city switcher (`UI.sheet`), the unit button and the time of day slider.

Things to try: the **Cities** sheet, the **Time of day** slider (sun and moon arcs, stars, twilight), the unit button, dragging or using the wheel on the hourly strip.

## Cost

With `NIDIUM_FRAME_TIMING=1` the sky running at the refresh rate costs about 0.2 ms of JS and 0.4 ms of drawing per frame on the CPU side. Nothing else repaints while the app rests.

## Notes for writing components

- A base class shared by several components needs `ElementStyle.Inherit(Base)` too, or the sizes of its subclasses are ignored by the layout.
- Only the first class of an element in NML is read: set extra sizes from JS.
