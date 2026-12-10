# Todo, with the NML 2 templates

The todo list of `../todo`, written with the templates of NML 2 (a JS prototype: `src/Embed/lib/Template.js`). Compare the two `index.nml`: here there is no `getElementById()` and no `watchEffect()` by hand.

```
cd bin
.\nidium.exe ..\demos\basics\todo-nml2\index.nml
.\nidium.exe ..\demos\basics\todo-nml2\test.nml     # the same, driven by test.js (real mouse events)
```

- `<script setup>` at the top of `<layout>`: its top-level names (`todos`, `draft`, `filter`, `add`...) are the scope of the template. Refs are unwrapped (`draft.trim()`, `{{ remaining }}`).
- `n-model="draft"` on `<ui-input>`, `n-model="filter"` on `<ui-tabs>`, `n-model="t.done"` on each `<ui-checkbox>`: two-way.
- `@submit="add()"`, `@press="clearDone()"`: events, with `$event`.
- `n-for="t in visible" :key="t.id"`: one checkbox per item, reused when the list changes.
- `n-if` (the empty text), `n-show` (Clear done), `:disabled`, `:label`, `{{ }}` in the text.

Attributes without a value (`<script setup>`, `n-else`) are read as `"true"`; `<script setup="">` and `n-else=""` work too.
