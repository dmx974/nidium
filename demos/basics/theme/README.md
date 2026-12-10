# theme

The same small form in the dark and the light theme. `UI.bind(element, { backgroundColor: "background" })`
keeps a plain element's colors tied to the theme tokens, and the `<ui-switch>` calls `UI.setTheme("light")`
or `UI.setTheme("dark")`: every `<ui-*>` component is painted again with the new tokens.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\theme\index.nml

or double click `index.nml`.
