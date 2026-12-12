# Wander

A travel booking app: stays, a flight seat map and a checkout, built with the UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- Search bar: `ui-combobox` for the destination (8 cities, each with its own seeded hotels and map), a date range in a popover (`wander-range`, two months, start then end, the range is highlighted) and a guest counter popover (adults, children, rooms), both opened with `UI.popover()`.
- Results: a painted list (`wander-results`, scrolls with the wheel) next to a procedural map (`wander-map`: coast, river, parks and streets from the seed of the city, with price pins). A pin and a card select the same stay. The price `ui-slider` (range) and the free cancellation checkbox filter both.
- Seats: `wander-seats` is one canvas, 30 rows of 3 + 3 with an aisle, two exit rows (green, extra fee) and taken seats. You can pick as many seats as there are guests. `wander-fare` updates the fare summary (flight, seats, stay, taxes).
- Checkout: `ui-stepper` (Review, Payment, Verify) and `ui-input-otp`; the fake code is 424242.

State is shared in `window.Wander` (`wander.js`), the panes listen with `Wander.on(fn)`.
