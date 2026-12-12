# Todo, with the NML 2 templates

The todo list of `../todo`, written with the templates of NML 2 (a JS prototype: `src/Embed/lib/Template.js`). Compare the two `index.nml`: here there is no `getElementById()` and no `watchEffect()` by hand.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium test.nml` — the same, driven by test.js

- `<script setup>` at the top of `<layout>`: its top-level names (`todos`, `draft`, `filter`, `add`...) are the scope of the template. Refs are unwrapped (`draft.trim()`, `{{ remaining }}`).
- `n-model="draft"` on `<ui-input>`, `n-model="filter"` on `<ui-tabs>`, `n-model="t.done"` on each `<ui-checkbox>`: two-way.
- `@submit="add()"`, `@press="clearDone()"`: events, with `$event`.
- `n-for="t in visible" :key="t.id"`: one checkbox per item, reused when the list changes.
- `n-if` (the empty text), `n-show` (Clear done), `:disabled`, `:label`, `{{ }}` in the text.

Attributes without a value (`<script setup>`, `n-else`) are read as `"true"`; `<script setup="">` and `n-else=""` work too.
