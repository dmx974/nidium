# flexbox

The layout of nidium is Yoga, a flexbox engine. Each example is a container with its boxes:
`justifyContent` places the items on the main axis (the row), `alignItems` on the cross axis
(here, the columns), `gap` spaces them, and `flexWrap: "wrap"` moves them to the next line when the
row is full. The styles are in the `<nss>` block: a row is `class="row center"`, one class per option.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\flexbox\index.nml

or double click `index.nml`.
