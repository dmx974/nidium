# theme

The same small form in the dark and the light theme. `UI.bind(element, { backgroundColor: "background" })`
keeps a plain element's colors tied to the theme tokens, and the `<ui-switch>` calls `UI.setTheme("light")`
or `UI.setTheme("dark")`: every `<ui-*>` component is painted again with the new tokens.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
