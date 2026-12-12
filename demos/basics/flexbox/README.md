# flexbox

The layout of nidium is Yoga, a flexbox engine. Each example is a container with its boxes:
`justifyContent` places the items on the main axis (the row), `alignItems` on the cross axis
(here, the columns), `gap` spaces them, and `flexWrap: "wrap"` moves them to the next line when the
row is full. The styles are in the `<nss>` block: a row is `class="row center"`, one class per option.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
