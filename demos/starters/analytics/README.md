# Meridian

An analytics dashboard starter with generated data: KPI cards, a 3D landscape of the revenue by country, a revenue chart, a sortable and filterable table of countries, and a live feed. It is written in NML 2 on the UI kit (`<script setup>`, a store, `n-for`, `n-model`-style bindings).

Run it:

```sh
bin\nidium.exe demos\starters\analytics\index.nml
```

1360x900, resizable. The page scrolls with the wheel.

## What it does

- Range tabs (24h, 7d, 30d, 90d) change every number. The KPI cards, the bars of the landscape and the chart morph to the new values.
- The 3D landscape is one WebGL canvas: a bar per country (height: revenue, blue: growing, rose: shrinking), lit by a light baked in the vertex colors, with a floor grid. Drag it to turn it. Hover a bar for its tip, which also highlights the country in the table. Hover a row of the table and the landscape turns to face that bar. The Orbit switch makes it turn on its own.
- The revenue chart (`<ui-an-chart>`) is drawn with `Path2D` (grid, curve, area under it, crosshair) and has a tooltip on hover.
- The table is `<ui-data-table>`: sort with the headers (Shift adds a key), filter with the row under them (`>10000`, `10..20`, text), drag the edges to resize. Its Growth and Trend columns are painted by hand.
- The feed adds an event every 2.2 seconds. The Live switch pauses it.

## Idle cost

Nothing runs while nothing moves. The landscape renders from `requestAnimationFrame` only while it is easing (heights, rotation, highlight), the chart and the cards paint on demand, and the only timer is the feed's. With Live off the feed timer is cleared, and the app draws nothing (a few frames after the last change, then none: `document.getFrameRecords()` shows it). With Live on a push costs about three frames. The Orbit switch is the one thing that keeps frames coming, by design.

## Files

- `index.nml`: the layout, and a `<script setup>` of the glue: the table columns, the two way hover link, the feed timer.
- `store.js`: `defineStore("meridian")`: the range, the rows of the countries, the curve, the hovered country (`hover`, an id shared by the landscape and the table), the feed and the getters of the cards.
- `data.js`: a module: 24 countries, the ranges, seeded generators (a range always gives the same numbers) and the events of the feed.
- `components.js`: `<ui-an-stat>` (a card with a Path2D sparkline), `<ui-an-chart>`, `<ui-an-landscape>` (WebGL: matrices, a batch of colored triangles, picking by projecting the bars) and `<ui-an-tip>`.

## For your own app

- `<ui-data-table>` has an event `hover { row }` and `highlight(row)`, for what is shown next to it.
- A page of cards can sit on `<ui-scroll-area>`, which measures its content. `<ui-data-table>` takes a percentage width (or `flexGrow`), and `<ui-tabs>` sizes itself to its tabs and follows them (`n-for`).
- `store.hover` is the pattern for linking two views: each one writes it from its own mouse events and reads it to show the highlight.
