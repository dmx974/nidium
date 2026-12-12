# mouse

Shows the pointer position and the element under it: `document.canvas.on("mousemove", e => ...)` gives
`e.x` and `e.y`, and `e.target` is the element under the pointer. The blue box is dragged with the mouse:
on its `mousedown`, `UI.drag(e, (dx, dy) => ...)` follows the pointer until the button is released.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
