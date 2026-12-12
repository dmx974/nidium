# Icons — Lucide in NML

Search icons offline, adjust the size, save favourites in the current session and copy a ready-to-paste NML tag.

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

```xml
<icon name="lucide:arrow-big-left" class="w-12 h-12"/>
```

- Ctrl+K focuses search. Type one or more words and press Enter to select the first result.
- Click a tile or navigate with the arrow keys. Enter in the grid and **Copy NML** both copy the tag. **Copy name** copies just the identifier.
- The size controls use Nidium's built-in Tailwind spacing. `w-12 h-12` gives a 48 × 48 logical pixel icon. A reactive `:name` or `:class` also works in a single-file component.
- Lucide uses the `lucide:` prefix. The bundled Font Awesome and Ionicons collections retain their `fa-` and `ion-` names. Existing `shape` attributes remain supported.

`icon-browser.nts` defines the component, bindings, theme and clipboard actions. `grid.js` uses recycled rows. `UI.iconNames()` enumerates Lucide and `UI.drawIcon(ctx, name, x, y, size, color)` draws a centred icon on a canvas.

The catalogue comes from [Iconify JSON](https://iconify.design/docs/icons/json.html), the format used by [Icons](https://icones.js.org/). Nidium ships 2,181 visible Lucide icons and 242 additional name aliases. The [Lucide licence](../../src/Embed/framework/icons/LICENSE-lucide) is included. To refresh the data, unpack `@iconify-json/lucide@1.2.165` and run `node ../../tools/icons/lucide.js package/icons.json` from this folder. Generation checks for supported primitives and the 24-unit coordinate system.

Try **F12** and follow [From a pixel to the write that changed it](../../docs/en/guide/javascript/devtools.md#from-a-pixel-to-the-write-that-changed-it) to debug the size selection.
