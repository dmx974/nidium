# counter

A reactive counter. `ref(0)` holds the count, `computed()` derives the label from it, and the
`<ui-button>` components emit `press` when clicked. A `watchEffect` writes the computed label into the span each time the count changes.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\counter\index.nml

or double click `index.nml`.
