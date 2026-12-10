# mouse

Shows the pointer position and the element under it: `document.canvas.on("mousemove", e => ...)` gives
`e.x` and `e.y`, and `e.target` is the element under the pointer. The blue box is dragged with the mouse:
on its `mousedown`, `UI.drag(e, (dx, dy) => ...)` follows the pointer until the button is released.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\mouse\index.nml

or double click `index.nml`.
