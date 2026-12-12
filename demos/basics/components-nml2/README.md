# Components, with the NML 2 templates

An application built from three single-file components (`.nc`), in the style of Vue: a card with slots, a counter with events, a list item with props. The templates are a JS prototype: `src/Embed/lib/Template.js`.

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

A component is a `<component name="x-...">` block, in an NML or in its own `.nc` file, with:

- `<template>`: what an instance shows, with the directives of the templates (`{{ }}`, `:prop`, `@event`, `n-if`, `n-for`...).
- `<script setup>`: run by each instance. Its top-level names are the scope of the template. It has `defineProps()`, `defineEmits()` / `emit()`, `onMounted()`, `onUnmounted()`, `defineExpose()` and `$el`.
- `<nss>` (optional): its classes apply to its template only, `":host"` to the element of the component.

The files:

- `card.nc` (`<x-card>`): slots. `<slot name="header">` shows the `title` prop when the parent gives no header, `<slot>` is the body, and the footer is only shown when the parent gives one (`n-if="$slots.footer"`). The parent fills them with `<template n-slot:header>` (or `n-slot:header` on an element) and the rest of its children.
- `counter.nc` (`<x-counter>`): props (`label`, `step`, `start`, typed: `start="2"` is a number) and events. Each step emits `update` with the step as payload: `@update="total += $event"` in the parent. `defineExpose({ reset })` makes `reset()` a method of the element, called through `ref="coffee"`.
- `list-item.nc` (`<x-list-item>`): a row driven by its props (`label`, `qty`, `done`). It emits `toggle` (with the new state) and `remove`; the parent changes its list, and the props come back.
- `index.nml`: `<component src="...">` loads the three files (`require("./card.nc")` works too), and the `<script setup>` of `<application>` (before `<layout>`, or after it) is the scope of the whole layout. "Sort" reorders the keyed `n-for`: the rows are the same components, and only the ones out of place move.

Attributes without a value (`<script setup>`, `n-slot:footer`) are read as `"true"`. A `<template n-slot:x>` can't be inside the `<template>` of a component (the first `</template>` ends it): put `n-slot:x` on an element there.
