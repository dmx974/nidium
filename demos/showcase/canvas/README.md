# Infinite, an infinite canvas

A whiteboard and design tool (in the spirit of the popular online whiteboards and design tools), with generic names, built on nidium and its UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- **Pan and zoom** from 2% to 6400%: the wheel pans (Shift: sideways), Ctrl+wheel zooms around the pointer (animated), Space+drag, the middle button or the hand tool pan. Ctrl+0 goes back to 100%, Ctrl+= / Ctrl+- zoom, Shift+1 or the fit button shows everything. A click on the zoom label goes back to 100%.
- **Tools** (left rail, or their keys): select `V`, hand `H`, rectangle `R`, ellipse `O`, text `T`, sticky note `S`, pen `P`, arrow `A`. A shape is drawn by dragging, or created at its default size by a click. Text and notes are typed right away; double click edits them again, Escape ends.
- **The pen** smooths the stroke while drawing (the pen follows the pointer with some delay), then once more when it's done (two passes of a moving average); it's drawn with quadratic curves through the midpoints.
- **Arrows** from a shape to a shape stay attached: their ends are on the borders of the shapes (the ellipses included), and follow them when they move, turn or change size.
- **Selection**: click, Shift+click, a box from an empty place (Shift adds to it). The handles resize (Shift keeps the ratio), the round handle above turns (Shift: steps of 15°). The size or the angle is shown under the frame.
- **Snapping**: a moved selection snaps its edges and its center to the ones of the visible shapes, and pink guides show where (Shift or the Snap switch turns it off).
- **Top bar**: undo / redo (Ctrl+Z, Ctrl+Y), align left / center / right / top / middle / bottom, bring to front / forward / backward / to back, delete, the fill color, the widgets, the snap switch, "+20 000", fit and the zoom. Also Ctrl+A, Ctrl+D (duplicate), the arrows (nudge, Shift: 10), Delete.
- **Live widgets**: `<ui-button>`, `<ui-switch>`, `<ui-slider>` and a `<ui-card>` (with switches and buttons) are real components of the kit on the board: click a chip to add one in the middle of the view, or drag it onto the board. They keep working at any zoom and angle (the mouse hits them through the transform), and move by their header. They are selected, resized, turned, aligned and ordered like the shapes.
- **Minimap** (bottom right): all the shapes and the view; a click or a drag moves the view there.
- **+20 000** adds 20 000 shapes (rectangles, ellipses, notes, some turned) next to the others; undo removes them.

## How it's drawn

- The shapes are painted by one element (`<ui-inf-board>`): only the ones in view, found with a grid of 512 world units. The small ones are plain rectangles, the text too small to read is grey bars.
- When thousands of shapes are in view (zoomed out), the board draws an image of the whole world, made again when a shape changes (4 times per second at most while dragging) or when the zoom makes it blurry. The image is 2048 pixels at most, so it's used up to the zoom where it stays sharp.
- The widgets are in a world container whose native transform is the camera (`scale`, `translateX`, `translateY`), and each widget has its own `rotate`. The selection, the handles and the guides are painted by a layer above them that lets the mouse through (`pointerEvents = false`).

Measured on Windows 10 (165 Hz display, so 6.05 ms per frame), 20 015 shapes:

| | frame interval | paint of the board |
|---|---|---|
| all in view (2.4%), panning | 6.05 ms avg, 7 ms p95 | 0.65 ms (the image of the world, made once in 50 ms) |
| 10%, panning (2 160 shapes drawn) | 6.08 ms avg, 7 ms p95 | 1.5 ms |
| 35% (190 drawn) | 6.05 ms | 0.5 ms |
| 100%, 800% | 6.05 ms | 0.3 ms |
| a zoom from 2% to 400% and back, one step per frame | 6.16 ms avg, 7 ms p95, 24 ms max | 0.74 ms avg, 20 ms max |

The same 20 000 boxes as native elements (`<element>` with a background, painted by nidium) in a world container moved and scaled by its native transform: 18.5 ms per frame at 2.5%, 13 to 14.5 ms at 10% to 100%. The layout and the composition of 20 000 canvases cost more than painting the visible shapes in JS, so the board paints its shapes and keeps native elements for the widgets.

## Files

- `index.nml`: the layout (the floating bars) and the sample board.
- `infinite.js`: the board (camera, model, grid, tools, history, painting), the widgets, the tool and color buttons, the minimap.

## Notes

- The shapes are painted below the widgets: a shape can't be above a widget.
- Undo keeps the operations (add, remove, change, order), not copies of the board: 20 000 shapes are one step.
