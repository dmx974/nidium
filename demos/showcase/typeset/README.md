# The Shape of Text

A magazine page set by the native text engine (`TextLayout`, through the `<ui-rich-text>` element): two columns,
a drop cap, a pull quote, and text that flows around the shapes of the artwork and is laid out again at every move.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — drives the mouse and the keyboard, logs [typeset] lines

- **Drag the sun, the leaf or the quotation.** The sun is an ellipse, the leaf the outline it is painted with
  (a polygon of 80 points), the quotation a rectangle: the text is cut by the shape itself, on both sides, across
  the two columns. Only the lines beside what moved are laid out again, the lines above are kept, the ones below
  are moved.
- **The drop of ink** changes its shape and walks over the page at every frame: a path exclusion updated from
  `requestAnimationFrame()`. *Stop the ink* leaves the page at rest (nothing is laid out, nothing is drawn).
- **Select**: drag in any direction, over the shapes and from a column to the next; double click a word, triple
  click a paragraph, Shift + click. Arrows, Ctrl + arrows (by word), Home / End, Ctrl + Home / End, with Shift to
  select; Ctrl + A, Ctrl + C.
- **Write**: the text is `editable`. Type, Backspace / Delete (with Ctrl: a word), Enter, Ctrl + Z / Ctrl + Y,
  Ctrl + B / I / U on a selection, Ctrl + X / V.
- **Three columns / Ragged**: the frames of the text and the alignment of every paragraph change, the same
  content is set again.
- The line under the page is measured: the time of the reflows of the last half second, how many lines they laid
  out, and the frames drawn.

Files: `index.nml` (the page: the text is plain markup inside `<ui-rich-text>`, the sun and the quotation are
its children with `float` and `draggable`), `typeset.js` (the artwork, the ink and the buttons).

The engine is documented in `docs/en/guide/ui/rich-text.md`.
