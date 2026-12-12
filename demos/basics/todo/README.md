# todo

A todo list. The items are a `reactive([])` array, the number left is a `computed()`, and the list is
rebuilt by a `watchEffect()` each time the visible items change. Enter in the `<ui-input>` adds an item,
the `<ui-checkbox>` marks it done, the `<ui-tabs>` filter shows all, active or done items, and
"Clear done" removes the finished ones.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
