# todo

A todo list. The items are a `reactive([])` array, the number left is a `computed()`, and the list is
rebuilt by a `watchEffect()` each time the visible items change. Enter in the `<ui-input>` adds an item,
the `<ui-checkbox>` marks it done, the `<ui-tabs>` filter shows all, active or done items, and
"Clear done" removes the finished ones.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\todo\index.nml

or double click `index.nml`.
