# window

A frameless window: `<titlebar>custom</titlebar>` removes the title bar of the system, the `<windowbar>`
element of the layout draws its own (with the minimize, maximize and close buttons), and `<radius>` rounds
the corners. This is a short version of `examples/titlebar`, which also changes the backdrop and the
translucency. Custom title bars work on Windows only for now.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
