# counter

A reactive counter. `ref(0)` holds the count, `computed()` derives the label from it, and the
`<ui-button>` components emit `press` when clicked. A `watchEffect` writes the computed label into the span each time the count changes.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
