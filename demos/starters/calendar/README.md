# Agenda, a calendar starter

A calendar app with generic fake data (events are generated around the current week), built on the nidium UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- A segmented Month / Week / Day switch (`ui-agenda-switch`, a sliding highlight), Today and previous / next buttons, and a title that follows the view.
- Week and day: an hour grid (`ui-agenda-grid` inside a `ui-scroll-area`, opened at 08:00) under a header of days (`ui-agenda-head`). Events are colored blocks, overlapping ones sit side by side (clusters of overlapping events share the width of the column), and a red line marks the current time.
- Drag an event to move it (also to another day), drag its bottom edge to resize it. Both snap to 15 minutes.
- Click an empty slot to create an event: a ghost block is shown while its form is open in a popover (`UI.popover` anchored to the click: title, start and end as `HH:MM`, calendar, Create / Cancel). Click an event without dragging to edit or delete it. Enter in the title saves.
- Month: a grid of weeks with event chips and a "+n more" line. A click on a day opens it in the day view.
- Sidebar: a `ui-calendar` that navigates (and follows the Today and arrow buttons), and the list of calendars (`ui-agenda-cal-row`) whose color toggles show and hide their events.

## Files

- `index.nml`: layout (NSS) and the glue (toolbar, mini calendar, New event).
- `agenda.js`: the store (`AGENDA`: calendars, events, view, cursor, subscribers), the time helpers and the components, in an `<assets>` script.

## Notes

- The components paint everything themselves and hit-test with `e.layerX` / `e.layerY`. A drag uses `onPointerDown`, `onPointerMove(dx, dy)` and `onPointerUp` of `UI.Component`.
- The grid is inside a scroll area: the window position of a row is the bounds of the scroll area minus `scrollPosition` (`UI.bounds()` ignores the scroll). Tests drive the app with `window.simulateMouse()`.
- Bold text uses `fontStyle: "bold"` (the engine emboldens the regular face): the "Semibold" family of the theme isn't found by the font manager.
- Nothing is saved: events live in memory.
