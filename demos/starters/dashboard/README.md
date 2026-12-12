# Pulse: an analytics dashboard starter

An admin dashboard built with the nidium UI kit: sidebar, top bar (search, avatar), four stat cards with sparklines, a traffic area chart with a 7d/30d/90d range, a donut, a bar chart, a table of recent orders and a live counter.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

1280x820, resizable. The content scrolls with the wheel. Hover a chart for its crosshair and tooltip; press 7d / 30d / 90d to see the chart animate to the new data.

## Structure

- `index.nml`: layout (NML + NSS) and the glue script that binds the components to the store.
- `data.js`: `const store = reactive({ range, traffic, revenue, sources, stats, live, liveSpark, orders })`, the seeded data generators, `pulseSetRange()` and `pulseTick()`.
- `components.js`: `<ui-pulse-stat label value delta live>`, a stat card whose child (a sparkline) goes under its painted text.
- Charts come from `<ui-chart>` (`src/Embed/framework/ui/chart.js`).

## Data flow

Components are bound with `computed()`: `chart.data = computed(() => store.traffic.series)`. Changing the range replaces `store.traffic`, the chart sees a new `data`, and animates from the values it shows to the new ones (the axis scale moves too). The live counter changes `store.live` and `store.liveSpark` every 2 seconds (`setInterval`, one store write): that is the only timer, and the idle app draws nothing otherwise. The range buttons take their variant from `store.range`.

## `<ui-chart>`

`type`: `line`, `area`, `bar`, `donut`, `sparkline`. `data`: series `[{ name, color, values }]` (colors are theme tokens such as `"info"` or any CSS color; default: the theme palette), a plain array of numbers, or for a donut `[{ name, value }]`. `labels`: the x axis. Also `prefix`, `suffix`, `legend`, `smooth`, `chartHeight`. Hover for a crosshair and a tooltip with all the values.

## Notes

- A `<ui-scroll-area>` that must fit the window needs `flexShrink: 1, flexBasis: 0` in its column, or it takes the height of its content and never scrolls.
- The real mouse cursor interferes with hover tests when it is over the window: repeat `window.simulateMouse("move", x, y)` every 60 ms.
