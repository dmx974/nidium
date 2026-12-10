# window

A frameless window: `<titlebar>custom</titlebar>` removes the title bar of the system, the `<windowbar>`
element of the layout draws its own (with the minimize, maximize and close buttons), and `<radius>` rounds
the corners. This is a short version of `examples/titlebar`, which also changes the backdrop and the
translucency. Custom title bars work on Windows only for now.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\window\index.nml

or double click `index.nml`.
