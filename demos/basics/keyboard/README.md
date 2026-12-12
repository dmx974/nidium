# keyboard

Shows the keys pressed and the text typed. `window.on("keydown", ...)` gives the key code of each key
(`e.keyCode`), and `window._ontextinput` gives the text typed (`e.val`). Backspace removes the last character
of the text shown.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
