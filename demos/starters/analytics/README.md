# Meridian

An analytics dashboard starter with generated data: KPI cards, a 3D chart of the revenue by country (`<ui-chart3d>`), a globe with the routes of the orders (`<ui-globe>`), a revenue chart, a sortable and filterable table of countries, and a live feed. It is written in NML 2 on the UI kit (`<script setup>`, a store, `n-for`, `n-model`-style bindings).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

1360x900, resizable. The page scrolls with the wheel.

## What it does

- Range tabs (24h, 7d, 30d, 90d) change every number. The KPI cards, the 3D bars and the chart morph to the new values.
- The 3D bars are a `<ui-chart3d>` of the kit (4 rows of 6 countries, `names` gives the tooltips): drag it to turn it, hover a bar for its tip, which also highlights the country in the table and on the globe. Hover a row of the table and the bar and the marker lift (`highlight()`). The Orbit switch makes both turn on their own.
- The globe is a `<ui-globe>`: a marker per country (the size follows the revenue) and arcs from the biggest market to the next eight. Same hover link through `store.hover`.
- The revenue chart (`<ui-an-chart>`) is drawn with `Path2D` (grid, curve, area under it, crosshair) and has a tooltip on hover.
- The table is `<ui-data-table>`: sort with the headers (Shift adds a key), filter with the row under them (`>10000`, `10..20`, text), drag the edges to resize. Its Growth and Trend columns are painted by hand.
- The feed adds an event every 2.2 seconds. The Live switch pauses it.

## Idle cost

Nothing runs while nothing moves. The 3D chart and the globe render from `requestAnimationFrame` only while they move (a transition, a drag, a lift), the chart and the cards paint on demand, and the only timer is the feed's. With Live off the feed timer is cleared, and the app draws nothing (a few frames after the last change, then none: `document.getFrameRecords()` shows it). With Live on a push costs about three frames. The Orbit switch is the one thing that keeps frames coming, by design.

## Files

- `index.nml`: the layout, and a `<script setup>` of the glue: the table columns, the two way hover link, the feed timer.
- `store.js`: `defineStore("meridian")`: the range, the rows of the countries, the curve, the hovered country (`hover`, an id shared by the bars, the globe and the table), the feed and the getters of the cards.
- `data.js`: a module: 24 countries, the ranges, seeded generators (a range always gives the same numbers) and the events of the feed.
- `components.js`: `<ui-an-stat>` (a card with a Path2D sparkline), and `<ui-an-chart>`. The 3D ones are in the kit (`docs/en/guide/ui/3d.md`).

## For your own app

- `<ui-data-table>` has an event `hover { row }` and `highlight(row)`, for what is shown next to it.
- A page of cards can sit on `<ui-scroll-area>`, which measures its content. `<ui-data-table>` takes a percentage width (or `flexGrow`), and `<ui-tabs>` sizes itself to its tabs and follows them (`n-for`).
- `store.hover` is the pattern for linking two views: each one writes it from its own mouse events and reads it to show the highlight.
