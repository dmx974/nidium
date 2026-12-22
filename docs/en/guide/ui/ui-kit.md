---
description: The nidium UI kit, ready-made components drawn by nidium
---

# The UI kit

The kit is a set of ready-made components (`<ui-button>`, `<ui-tabs>`, `<ui-chart>`...) in the spirit of shadcn/ui, but drawn natively: every component is an element that paints itself with Skia, is laid out by Yoga, and animates at the refresh rate of the display. Nothing in it needs a browser.

The sources are in `src/Embed/framework/ui`, one file per family of components. The gallery (`demos/kit/gallery.nml`) shows all of them in one application, and `demos/kit/*.nml` has one test page per family.

## All components

| Tag | What it is |
|---|---|
| [`<ui-button>`](#ui-button) | A button: six variants, four sizes, an icon, a loading state |
| [`<ui-toggle>`](#ui-toggle) | A button that stays pressed |
| [`<ui-toggle-group>`](#ui-toggle-group) | Toggles of which one or several are pressed |
| [`<ui-input>`](#ui-input) | A text field on one line |
| [`<ui-textarea>`](#ui-textarea) | A text field on several lines |
| [`<ui-number-input>`](#ui-number-input) | A field of numbers, with steppers that scrub |
| [`<ui-select>`](#ui-select) | A button that opens a list of options |
| [`<ui-combobox>`](#ui-combobox) | An input that filters a list of options |
| [`<ui-date-picker>`](#ui-date-picker) | A trigger that opens a calendar |
| [`<ui-calendar>`](#ui-calendar) | A month to choose a day in |
| [`<ui-field>`](#ui-field) | A control with its label, hint and error |
| [`<ui-input-otp>`](#ui-input-otp) | A one-time code: a box per character, paste fills them |
| [`<ui-checkbox>`](#ui-checkbox) | A checkbox, with an indeterminate state |
| [`<ui-switch>`](#ui-switch) | An on/off switch |
| [`<ui-radio-group>`](#ui-radio-group) | Radio buttons (`<ui-radio>` children) |
| [`<ui-slider>`](#ui-slider) | A slider, with one or two thumbs |
| [`<ui-color-picker>`](#ui-color-picker) | A color square, hue and alpha bars, the hex code |
| [`<ui-rating>`](#ui-rating) | Stars, with half stars and a hover preview |
| [`<ui-text>`](#ui-text) | Text that wraps to its width |
| [`<ui-icon>`](#ui-icon) | A shape of the icon fonts |
| [`<ui-badge>`](#ui-badge) | A small label |
| [`<ui-avatar>`](#ui-avatar) | An image, or initials on a color, with a status |
| [`<ui-kbd>`](#ui-kbd) | A key cap |
| [`<ui-qrcode>`](#ui-qrcode) | A QR code |
| [`<ui-card>`](#ui-card) | A card, with its header, content and footer |
| [`<ui-separator>`](#ui-separator) | A line, with an optional label |
| [`<ui-skeleton>`](#ui-skeleton) | A shimmering placeholder |
| [`<ui-progress>`](#ui-progress) | A progress bar, or an indeterminate one |
| [`<ui-spinner>`](#ui-spinner) | A spinning indicator |
| [`<ui-alert>`](#ui-alert) | A message with an icon and a title |
| [`<ui-stat>`](#ui-stat) | A figure, its label and its change |
| [`<ui-empty>`](#ui-empty) | The empty state of a list or a page |
| [`<ui-table>`](#ui-table) | Rows and columns, sortable by their headers |
| [`<ui-data-table>`](#ui-data-table) | A table of any size: typed columns, sort, filters, selection, CSV |
| [`<ui-chart>`](#ui-chart) | Line, area, bar, donut and sparkline charts |
| `<ui-chart3d>`, `<ui-globe>` | 3D bars, surface and scatter; the Earth with markers and arcs, see [3D components](3d.md) |
| [`<ui-timeline>`](#ui-timeline) | Events along a line (`<ui-timeline-item>`) |
| [`<ui-accordion>`](#ui-accordion) | Collapsible sections (`<ui-accordion-item>`) |
| [`<ui-collapsible>`](#ui-collapsible) | A header that shows or hides its children |
| [`<ui-stack>`](#ui-stack) | A flex container |
| [`<ui-grid>`](#ui-grid) | Equal columns |
| [`<ui-scroll-area>`](#ui-scroll-area) | Content that scrolls smoothly |
| [`<ui-virtual-list>`](#ui-virtual-list) | A list of any length, only the rows in view exist |
| [`<ui-resizable>`](#ui-resizable) | Two panes and a handle between them |
| [`<ui-carousel>`](#ui-carousel) | Slides that follow the finger |
| [`<ui-sortable>`](#ui-sortable) | Children that can be dragged to reorder them |
| [`<ui-tabs>`](#ui-tabs) | Tabs and their panels (`<ui-tab>`, `<ui-tab-panel>`) |
| [`<ui-breadcrumb>`](#ui-breadcrumb) | The path to the current page |
| [`<ui-pagination>`](#ui-pagination) | Pages, previous and next |
| [`<ui-sidebar>`](#ui-sidebar) | A side navigation that collapses to its icons |
| [`<ui-navbar>`](#ui-navbar) | A top bar: brand, links, actions |
| [`<ui-menubar>`](#ui-menubar) | The menus of an application |
| [`<ui-list>`](#ui-list) | A list with a selection (`<ui-list-item>`) |
| [`<ui-tree>`](#ui-tree) | A tree of any size, with children loaded when opened |
| [`<ui-stepper>`](#ui-stepper) | The steps of a process and the current one |
| [`<ui-tooltip>`](#ui-tooltip) | A text shown when the pointer rests on its child |
| [`<ui-popover>`](#ui-popover) | A floating card opened by its first child |
| [`<ui-hover-card>`](#ui-hover-card) | A popover shown while the pointer rests on its child |
| [`<ui-dialog>`](#ui-dialog) | A modal card over a dimmed backdrop |
| [`<ui-sheet>`](#ui-sheet) | A panel that slides from a side of the window |
| [`<ui-drawer>`](#ui-drawer) | A panel dragged from an edge, with snap points |
| [`<ui-dropdown-menu>`](#ui-dropdown-menu) | A menu opened by its child |
| [`<ui-context-menu>`](#ui-context-menu) | A menu opened by a right click |
| [`<ui-code-block>`](#ui-code-block) | Code with syntax highlighting |
| [`<ui-markdown>`](#ui-markdown) | Markdown, rendered |
| [`<ui-aspect-ratio>`](#ui-aspect-ratio) | A box whose height follows its width |
| [`<ui-chat>`](#ui-chat) | A conversation and its composer |
| [`<ui-code-editor>`](#ui-code-editor) | An editor of code, fast on large files |
| [`<ui-kanban>`](#ui-kanban) | Columns of cards dragged between them |
| [`<ui-node-editor>`](#ui-node-editor) | Nodes and wires on an infinite canvas |
| [`<ui-rich-text>`](#ui-rich-text) | Rich text set natively: it flows around shapes, is selected and edited |
| `UI.toast()`, `UI.command()` | [Toasts and the command palette](#command-palette-and-toasts), functions without a tag |

## Getting started

The kit is loaded with the framework: write the tags in your `.nml` file.

```xml
<application>
    <meta>
        <title>Counter</title>
        <viewport>400x200</viewport>
    </meta>
    <nss>
        page: { flexDirection: "column", backgroundColor: "#09090b", paddingLeft: 24, paddingTop: 24, gap: 12 }
    </nss>
    <layout>
        <view class="page">
            <ui-button id="count">Clicked 0 times</ui-button>
            <ui-slider id="volume" value="30"></ui-slider>
        </view>
    </layout>
    <script>
        const clicks = ref(0);
        const count = document.getElementById("count");
        count.label = computed(() => `Clicked ${clicks.value} times`);
        count.on("press", () => clicks.value++);
    </script>
</application>
```

A boolean attribute can be written bare: `disabled` is `disabled="true"`, and `disabled="false"` turns it off. Attributes in kebab-case are read as camelCase props (`row-height` is `rowHeight`). An inline `style` is written `style="width: 300, height: 120"` (with or without braces). In NSS, `padding` and `margin` take the CSS shorthands (`padding: "8 16"`).

Components can also be created from JavaScript:

```js
const button = UI.create("button", { variant: "outline" }, "Save");
parent.add(button);
```

`UI.create(name, props, text)` gives the text to the property each component reads it from (`label` for a button).

### Reactivity

`ref`, `computed`, `reactive`, `watch`, `watchEffect`, `batch`, `nextTick`, `isRef`, `unref`, `toValue`, `untrack` and `effectScope` are globals (they come from `lib/Reactive.js`).

Every prop of a component is a ref in disguise. Read it in an effect or a computed and you follow it:

```js
const slider = document.getElementById("volume");
const label = computed(() => `Volume: ${slider.value}`);
watch(() => slider.value, (v) => console.log("volume", v));
```

Give a prop a ref or a computed and it follows it, whenever it changes (`count.label = computed(...)` above). `component.model("value")` gives a two-way ref of a prop.

`reactive(object)` follows an object key by key, with everything it has, and so do the props of a `.nts` component. That's what you want for a state that lives. Data made again at each frame (the places, the colors or the shadows of what moves) is replaced and never changed: freeze it. A frozen object is given as it is and reading it costs nothing, while the ref or the prop that has it is still followed:

```js
const relief = computed(() => Object.freeze({ body: shadowsAt(lamp.value), cap: shadowsAt(lamp.value) }));
```

### Events

Components emit events with `emit()` and you listen with `on()`:

- `press`: a button-like component was pressed (mouse, or Enter and Space when it has the focus).
- `input`: the value changes, continuously while the user drags or types. The detail has the value (`e.value`, `e.checked`, `e.page`...).
- `commit`: the user is done (the end of a drag, Enter, the focus lost after a change).
- `select`: the user chose something among several (`e.value`, `e.item`, `e.index`).
- `open` and `close`: for what floats.

Never name your own events `change`: nidium fires it on an element when a layout property changes.

```js
document.getElementById("volume").on("commit", (e) => console.log("volume is", e.value));
```

### States

Every component has `disabled`. Interactive components also have `hovered`, `pressed` and `focused`. Tab moves the focus between the focusable ones, and the focus ring only shows when the focus came from the keyboard.

## Theming

`UI.theme` is a reactive object of tokens: `background`, `foreground`, `card`, `cardForeground`, `popover`, `popoverForeground`, `primary`, `primaryForeground`, `secondary`, `secondaryForeground`, `track` (the empty part of a switch, slider, progress bar or skeleton), `muted`, `mutedForeground`, `accent`, `accentForeground`, `destructive`, `destructiveForeground`, `success`, `warning`, `info`, `border`, `input`, `ring`, `shadow`, `radius`, `fontSize`, `fontFamily`, `fontFamilyStrong` and `fontFamilyMono`. There are two themes, `UI.themes.dark` (the default) and `UI.themes.light`.

`UI.setTheme("light")` switches to a theme of `UI.themes`, or applies an object of tokens on top of the current one: `UI.setTheme({ primary: "#10b981", radius: 12 })`. Every component paints again.

Plain elements follow the theme with `UI.bind`:

```js
UI.bind(document.getElementById("page"), { backgroundColor: "background", color: "foreground" });
UI.bind(someElement, "height", () => rows.value.length * 32);
```

`UI.alpha(color, alpha)` gives a color with another alpha, and `UI.mix(a, b, t)` mixes two `#rrggbb` colors.

## Components

### Actions

Buttons and toggles: what the user presses.

#### `<ui-button>`

A button with six variants, four sizes, an optional icon and a loading state. It is the reference component of the kit.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |
| `variant` | String | `"default"` |
| `size` | String | `"md"` |
| `icon` | String | - |
| `loading` | Boolean | - |


Events: `press`.

Methods: none.

```xml
<ui-button variant="outline" icon="ion-plus">New</ui-button>
<ui-button size="icon" icon="ion-gear-a"></ui-button>
<ui-button loading="true">Saving</ui-button>
```

#### `<ui-toggle>`

A two-state button. The event is `input`, not `pressed` (the base class uses that name for the pointer state).

| Prop | Type | Default |
|---|---|---|
| `active` | Boolean | `false` |
| `label` | String | - |
| `icon` | String | - |
| `value` | String | `""` |


Events: `input { active }`.

Methods: none.

```xml
<ui-toggle icon="ion-star" active="true">Favorite</ui-toggle>
```

#### `<ui-toggle-group>`

A group of `<ui-toggle value="...">`. In `single` mode one toggle is pressed at a time, in `multiple` mode any number. `value` is the array of the values pressed. In `single` mode `selected` is the value pressed as a string (`""` for none), what `n-model` binds to in a template (`<ui-toggle-group n-model="size">`); with `mode="multiple"` `n-model` binds to the array. With `required`, the toggle that is on stays on.

| Prop | Type | Default |
|---|---|---|
| `mode` | String | `"single"` |
| `value` | Array | `[]` |
| `selected` | String | `""` |
| `required` | Boolean | `false` |


Events: `input { values, value }`.

Methods: none.

```xml
<ui-toggle-group mode="multiple" value='["b"]'>
    <ui-toggle value="b">B</ui-toggle>
    <ui-toggle value="i">I</ui-toggle>
</ui-toggle-group>
```

### Forms

Text entry and choices. A `<ui-field>` adds a label, a hint and an error around any control.

#### `<ui-input>`

A single line text field with a caret, a selection (keyboard and mouse: click, drag, double click for a word, triple click for all), a password mode with an eye, an icon and a clear button. Ctrl or Cmd with C, X and V use the clipboard of the system (`copy()`, `cut()` and `paste()` do the same from a script; a hidden password is never copied), and a text being composed (a dead key, an input method) shows underlined until it's typed.

| Prop | Type | Default |
|---|---|---|
| `type` | String | `"text"` |
| `icon` | String | - |
| `clearable` | Boolean | - |


Events: `input { value }` on each change, `submit { value }` on Enter, `commit { value }` on Enter or when the focus is lost after a change.

Methods: none.

```xml
<ui-input placeholder="you@example.org" icon="ion-email" clearable="true"></ui-input>
<ui-input type="password" invalid="true"></ui-input>
```

#### `<ui-textarea>`

The editing of `<ui-input>` on several lines: wrapped words, vertical moves that keep the column, smooth wheel scrolling.

| Prop | Type | Default |
|---|---|---|
| `rows` | Number | `4` |


Events: `input { value }`, `commit { value }`, `submit { value }` on Ctrl+Enter.

Methods: none.

```xml
<ui-textarea rows="4" placeholder="Tell us about you"></ui-textarea>
```

#### `<ui-number-input>`

An input of numbers with steppers: a click is one step, held it repeats, dragged it scrubs the value. Up and Down step (Shift: 10 steps, Alt: a tenth). The value is parsed (simple expressions like `2*8+1` work), clamped and rounded to the step when committed. Read it with `valueAsNumber`.

| Prop | Type | Default |
|---|---|---|
| `min` | Number | `-Infinity` |
| `max` | Number | `Infinity` |
| `step` | Number | `1` |
| `suffix` | String | - |


Events: `input { value }` (NaN while the text is not a number), `commit { value }`.

Methods: none.

```xml
<ui-number-input value="320" min="0" max="2000" step="10" suffix="px"></ui-number-input>
```

#### `<ui-select>`

A trigger that opens a list of options. Options come from `<option>` children, or from `options` as strings or `{ value, label }`. Typing a letter jumps to the next option that starts with it.

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `placeholder` | String | `"Select..."` |
| `options` | Array | - |
| `size` | String | `"md"` |


Events: `select { value, label, index }`, `open`, `close`.

Methods: `open()`, `close()`, `toggle()`.

```xml
<ui-select value="m" placeholder="Size" options='[{"value": "s", "label": "Small"}, {"value": "m", "label": "Medium"}]'></ui-select>
```

#### `<ui-combobox>`

An input with the options that contain what is typed (the ones that start with it first, the match in bold).

| Prop | Type | Default |
|---|---|---|
| `options` | Array | - |
| `emptyText` | String | `"No results"` |


Events: `input { value }` while typing, `select { value, label }`, `open`, `close`.

Methods: `open()`, `close()`.

```xml
<ui-combobox placeholder="Country" options='["France", "Japan"]'></ui-combobox>
```

#### `<ui-date-picker>`

A trigger that opens a `<ui-calendar>`. Backspace and Delete clear the value.

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `placeholder` | String | `"Pick a date"` |
| `min` | String | - |
| `max` | String | - |
| `weekStart` | Number | `1` |
| `size` | String | `"md"` |


Events: `select { value, date }`, `open`, `close`.

Methods: `open()`, `close()`.

```xml
<ui-date-picker value="2026-12-24" min="2026-12-05"></ui-date-picker>
```

#### `<ui-calendar>`

A month grid with sliding months and a highlight that glides from day to day. Keys: arrows (a day, a week), Page up and down (a month, with Shift a year), Home and End, Enter, T for today.

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `min` | String | - |
| `max` | String | - |
| `weekStart` | Number | `1` |
| `embedded` | Boolean | - |


Events: `select { value, date }`.

Methods: none.

```xml
<ui-calendar value="2026-12-10" max="2027-03-31"></ui-calendar>
```

#### `<ui-field>`

A label above a control and a hint below it. An `error` replaces the hint, shown in red, and makes the control invalid. A click on the label focuses the control.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |
| `hint` | String | - |
| `error` | String | - |
| `required` | Boolean | - |


Events: none.

Methods: none.

```xml
<ui-field label="Email" hint="We never share it." required="true">
    <ui-input placeholder="you@example.org"></ui-input>
</ui-field>
```

#### `<ui-input-otp>`

A box per character of a one-time code. Typing fills the box of the caret and goes to the next one, a paste (Ctrl+V, or several characters typed at once) fills the boxes that follow, Backspace empties the box or goes back to the previous one, Delete removes it, the arrows, Home and End move. A click puts the caret in a box (the first empty one at most). The characters `pattern` rejects are dropped (`digits`, `alphanumeric` or `any`), so a pasted `"123-456"` gives `"123456"`.

| Prop | Type | Default |
|---|---|---|
| `length` | Number | `6` |
| `separator` | Number | `0` |
| `pattern` | String | `"digits"` |
| `mask` | Boolean | `false` |
| `value` | String | `""` |

`separator`: a dash after this many boxes (0: none). `mask`: dots instead of the characters.

Events: `input { value }`, `complete { value }` once every box is filled.

Methods: `fill(text, at)`, `reset()`.

```xml
<ui-input-otp id="code" length="6" separator="3"></ui-input-otp>
<script>
    document.getElementById("code").on("complete", (e) => console.log("code", e.value));
</script>
```

### Controls

Small controls that hold a value.

#### `<ui-checkbox>`

A checkbox with an indeterminate state.

| Prop | Type | Default |
|---|---|---|
| `checked` | Boolean | `false` |
| `indeterminate` | Boolean | `false` |
| `label` | String | - |


Events: `input { checked }`.

Methods: none.

```xml
<ui-checkbox label="Accept" checked="true"></ui-checkbox>
```

#### `<ui-switch>`

An on/off switch.

| Prop | Type | Default |
|---|---|---|
| `checked` | Boolean | `false` |
| `label` | String | - |


Events: `input { checked }`.

Methods: `toggle()`.

```xml
<ui-switch label="Wi-Fi" checked="true"></ui-switch>
```

#### `<ui-radio-group>`

A group of `<ui-radio value="..." label="...">`. The event is fired on the group.

| Prop | Type | Default |
|---|---|---|
| `value` | String | `""` |


Events: `input { value }`.

Methods: `select(value)`.

```xml
<ui-radio-group value="b">
    <ui-radio value="a" label="Alpha"></ui-radio>
    <ui-radio value="b" label="Beta"></ui-radio>
</ui-radio-group>
```

#### `<ui-slider>`

A slider with one thumb, or two with `range` (`value` to `high`). Give it a width with `track-width`.

| Prop | Type | Default |
|---|---|---|
| `min` | Number | `0` |
| `max` | Number | `100` |
| `step` | Number | `1` |
| `value` | Number | `0` |
| `high` | Number | `100` |
| `range` | Boolean | `false` |
| `trackWidth` | Number | `240` |


Events: `input { value, high }` while dragging, `commit { value, high }` at the end.

Methods: none.

```xml
<ui-slider value="30"></ui-slider>
<ui-slider range="true" value="20" high="70" step="5"></ui-slider>
```

#### `<ui-color-picker>`

A saturation/value square, a hue bar, an optional alpha bar and the hex code.

| Prop | Type | Default |
|---|---|---|
| `value` | String | `"#8b5cf6"` |
| `alpha` | Boolean | `false` |


Events: `input { value, h, s, v, a }` while dragging, `commit` at the end.

Methods: none.

```xml
<ui-color-picker value="#8b5cf6" alpha="true"></ui-color-picker>
```

#### `<ui-rating>`

Stars. The pointer previews the value under it, a click sets it (a click on the current value clears it, unless `clearable` is false). Keys: left and down, right and up change it by a star (half a star with `half`), Home sets 0, End the maximum, the digits set it. A `readonly` rating draws any value (`4.3`) as it is.

| Prop | Type | Default |
|---|---|---|
| `value` | Number | `0` |
| `max` | Number | `5` |
| `half` | Boolean | `false` |
| `size` | Number | `20` |
| `readonly` | Boolean | `false` |
| `clearable` | Boolean | `true` |
| `color` | String | `"#f59e0b"` |

Events: `input { value }`.

Methods: none.

```xml
<ui-rating value="3.5" half="true" size="24"></ui-rating>
<ui-rating value="4.3" readonly="true" size="16"></ui-rating>
```

### Display

Components that show things. None of them takes the focus.

#### `<ui-text>`

Text that wraps to the width its parent gives, with the typographic variants `h1`, `h2`, `h3`, `body`, `muted`, `small` and `code`.

| Prop | Type | Default |
|---|---|---|
| `content` | String | - |
| `variant` | String | `"body"` |
| `align` | String | `"left"` |


Events: none.

Methods: none.

```xml
<ui-text variant="h2">A title</ui-text>
<ui-text variant="muted">Some text that wraps to its width.</ui-text>
```

#### `<ui-icon>`

A shape of the icon fonts (ionicons `ion-*`, FontAwesome `fa-*`). `color` is a color or a theme token (`primary`, `mutedForeground`...).

| Prop | Type | Default |
|---|---|---|
| `name` | String | - |
| `size` | Number | `20` |
| `color` | String | - |


Events: none.

Methods: none.

```xml
<ui-icon name="ion-heart" size="22" color="#ef4444"></ui-icon>
```

#### `<ui-badge>`

A small pill label with the variants `default`, `secondary`, `outline`, `destructive` and `success`.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |
| `variant` | String | `"default"` |


Events: none.

Methods: none.

```xml
<ui-badge variant="success">Done</ui-badge>
```

#### `<ui-avatar>`

An image, or the initials of `name` on a color taken from the name. `status` draws a dot: `online`, `away`, `busy` or `offline`.

| Prop | Type | Default |
|---|---|---|
| `src` | String | - |
| `name` | String | - |
| `size` | Number | `40` |
| `status` | String | - |


Events: none.

Methods: none.

```xml
<ui-avatar name="Ada Lovelace" size="40" status="online"></ui-avatar>
```

#### `<ui-kbd>`

A key cap.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |


Events: none.

Methods: none.

```xml
<ui-kbd>Ctrl</ui-kbd>
```

#### `<ui-qrcode>`

A QR code of any text, 2331 bytes of UTF-8 at most. It's dark on light in every theme, since many cameras read nothing else, and `size` includes its margin. `UI.qrMatrix(text)` gives the modules alone, `{ size, get(x, y) }`, to draw them another way. On iOS, a code whose text is a link `nidium://...` opens the application from the camera of the phone: `window.openedURL` has it.

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `size` | Number | `200` |
| `color` | String | `"#000000"` |
| `background` | String | `"#ffffff"` |


Events: none.

Methods: none.

```xml
<ui-qrcode value="https://example.com" size="220"></ui-qrcode>
```

#### `<ui-card>`

A bordered container with `<ui-card-header title description>`, `<ui-card-content>` and `<ui-card-footer>` children. With `hover` it lifts when the mouse is over it.

| Prop | Type | Default |
|---|---|---|
| `hover` | Boolean | `false` |


Events: none.

Methods: none.

```xml
<ui-card hover="true">
    <ui-card-header title="Title" description="Description"></ui-card-header>
    <ui-card-content>Anything</ui-card-content>
    <ui-card-footer><ui-button size="sm">OK</ui-button></ui-card-footer>
</ui-card>
```

#### `<ui-separator>`

A line, horizontal or vertical, with an optional centered label.

| Prop | Type | Default |
|---|---|---|
| `orientation` | String | `"horizontal"` |
| `label` | String | - |


Events: none.

Methods: none.

```xml
<ui-separator label="or"></ui-separator>
```

#### `<ui-skeleton>`

A shimmering placeholder. It uses `box-width` and `box-height`, because `width` and `height` are element properties.

| Prop | Type | Default |
|---|---|---|
| `boxWidth` | Number | `200` |
| `boxHeight` | Number | `16` |
| `radius` | Number | `-1` |


Events: none.

Methods: none.

```xml
<ui-skeleton box-width="240" box-height="16"></ui-skeleton>
```

#### `<ui-progress>`

A progress bar, or an indeterminate one. Its width is `track-width`.

| Prop | Type | Default |
|---|---|---|
| `value` | Number | `0` |
| `max` | Number | `100` |
| `indeterminate` | Boolean | `false` |
| `trackWidth` | Number | `240` |


Events: none.

Methods: none.

```xml
<ui-progress value="40" track-width="240"></ui-progress>
<ui-progress indeterminate="true"></ui-progress>
```

#### `<ui-spinner>`

A loading spinner. It animates only while it is displayed.

| Prop | Type | Default |
|---|---|---|
| `size` | Number | `24` |


Events: none.

Methods: none.

```xml
<ui-spinner size="24"></ui-spinner>
```

#### `<ui-alert>`

A message box with the variants `default`, `info`, `success`, `warning` and `destructive`. The text of the element is wrapped to the width.

| Prop | Type | Default |
|---|---|---|
| `title` | String | - |
| `content` | String | - |
| `variant` | String | `"default"` |
| `icon` | String | - |


Events: none.

Methods: none.

```xml
<ui-alert variant="info" title="Heads up">The message.</ui-alert>
```

#### `<ui-stat>`

A figure with a label, a delta (green with an up arrow, or red with a down arrow when it starts with `-`) and a hint.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |
| `value` | String | - |
| `delta` | String | - |
| `hint` | String | - |


Events: none.

Methods: none.

```xml
<ui-stat label="Revenue" value="$12,480" delta="+12.5%" hint="vs last month"></ui-stat>
```

#### `<ui-empty>`

An empty state: an icon, a title, a description and anything you put inside, under the text.

| Prop | Type | Default |
|---|---|---|
| `icon` | String | `"ion-ios-box-outline"` |
| `title` | String | - |
| `description` | String | - |


Events: none.

Methods: none.

```xml
<ui-empty icon="ion-search" title="No results" description="Try another term.">
    <ui-button size="sm">Clear filters</ui-button>
</ui-empty>
```

#### `<ui-table>`

A table with sortable columns (a press on a header sorts ascending, descending, then none). Columns are `{ key, label, width, align, sortable }`, rows are objects.

| Prop | Type | Default |
|---|---|---|
| `columns` | Array | `[]` |
| `rows` | Array | `[]` |
| `striped` | Boolean | `true` |
| `sortable` | Boolean | `true` |


Events: `sort { key, direction }`, `select { index, row }`.

Methods: none.

```xml
<ui-table columns='[{"key":"name","label":"Name"},{"key":"qty","label":"Qty","align":"right","width":80}]'
          rows='[{"name":"Apple","qty":3}]'></ui-table>
```

#### `<ui-data-table>`

A table of any size, given from JS: `table.columns = [{ key, label, type, width, ... }]` and `table.rows = [{ ... }]`. It is one canvas that only paints the cells in view: 100 000 rows scroll at the refresh rate of the display (6.05 ms per frame at 165 Hz, painting takes 0.4 ms). The header and the filter row stay on top, the checkboxes and the first column on the left (`pin-first`).

Column types: `text` (the default), `number` (right aligned; `decimals`, `prefix`, `suffix`, `grouping: false` without thousands separators), `date` (a `Date`, a timestamp or `"2026-12-31"`, shown as `2026-12-31`), `badge` (a pill, `colors: { value: color }`), `boolean`, and `custom`: `paint(ctx, value, row, x, y, w, h, theme)` draws the cell. Any column also takes `value(row)` (a computed value), `format(value, row)` (its text), `align`, `sortable: false` and, for the export, `exportValue(value, row)`.

- Sort: a click on a header sorts by its column (ascending, descending, then none). Shift + click adds the column to the sort: the keys are applied in the order of the clicks, shown by a number next to the arrows. Empty values are always last.
- Filters (`filters="true"`): a click in the filter row edits the filter of a column, typing on the active cell too (Escape clears it, Enter leaves it, left and right go to the next filter). A text filter keeps the rows that contain it (no case). A number or date filter also takes `>10`, `<= 5`, `10..20`, `=3` (`>2026-01-01`).
- Columns: drag the right edge of a header to resize its column, drag a header to move it (a line shows where it goes).
- Selection (`selectable="true"`): the checkbox of a row, Shift + click on a checkbox for the range from the last one, the checkbox of the header for every filtered row (or none). Space toggles the row of the active cell, Ctrl+A selects all.
- Keyboard: the arrows move the active cell, Home and End go to the first and last column (with Ctrl: the first and last row), Page Up and Page Down, Enter emits `activate` (a double click too), Ctrl+F edits the filter of the column.

| Prop | Type | Default |
|---|---|---|
| `rowHeight` | Number | `36` |
| `selectable` | Boolean | `false` |
| `filters` | Boolean | `false` |
| `striped` | Boolean | `false` |
| `pinFirst` | Boolean | `true` |

Read: `view` (the rows shown, filtered and sorted), `rowCount`, `selected` (the selected rows, in their order), `sort` (`[{ key, dir }]`), `active` (`{ row, column, index }`), `filterValues`, `scrollX`, `scrollY`.

Events: `sort { sort }`, `filter { filters, count }`, `select { rows }`, `cell { row, column }` (the active cell changed), `activate { row, column }`, `resize { key, width }`, `reorder { keys }`.

Methods: `export({ selectedOnly, separator, header })` returns the rows shown as CSV text (numbers raw, dates as `2026-12-31`, custom columns only with `exportValue`), `setFilter(key, text)`, `setSort([{ key, dir }])`, `select(rows)`, `selectAll()`, `clearSelection()`, `isSelected(row)`, `setActive(index, column)`, `scrollToRow(index)`, `scrollTo(x, y)`, `refresh()` after changing the rows in place.

```xml
<ui-data-table id="payments" selectable="true" filters="true" style="width: 760, height: 360"></ui-data-table>
<script>
    const table = document.getElementById("payments");
    table.columns = [
        { key: "name", label: "Customer", width: 180 },
        { key: "amount", label: "Amount", type: "number", decimals: 2, prefix: "$" },
        { key: "date", label: "Date", type: "date" },
        { key: "status", label: "Status", type: "badge", colors: { paid: "#22c55e", failed: "#ef4444" } }
    ];
    table.rows = Array.from({ length: 100000 }, (_, i) => ({
        name: "Customer " + i, amount: (i * 7919) % 100000 / 100,
        date: new Date(2026, 0, 1 + i % 365), status: i % 7 ? "paid" : "failed"
    }));
    table.on("select", (e) => console.log(e.rows.length + " selected"));
    console.log(table.export().split("\n")[1]);
</script>
```

`demos/kit/data.nml` shows 100 000 payments with a sparkline column.

#### `<ui-chart>`

Line, area, bar, donut and sparkline charts. Setting `data` again animates from what is displayed. Hovering shows a crosshair and a tooltip. The colors default to the theme.

| Prop | Type | Default |
|---|---|---|
| `type` | String | `"line"` |
| `data` | Array | `[]` |
| `labels` | Array | `[]` |
| `legend` | Boolean | `true` |
| `smooth` | Boolean | `true` |
| `prefix` | String | - |
| `suffix` | String | - |
| `chartHeight` | Number | `0` |


Events: none.

Methods: none.

```xml
<ui-chart type="area" labels='["Mon", "Tue", "Wed"]' data='[{"name": "Visits", "values": [3, 5, 4]}]' chart-height="150"></ui-chart>
```

#### `<ui-timeline>`

Events along a vertical line, each a `<ui-timeline-item title time variant icon pending align>` whose children are its text. The marker is a dot colored by `variant` (`default`, `primary`, `success`, `warning`, `destructive`, `info`, `muted`), or `icon` (a character in a circle). A `pending` item has a hollow pulsing marker and a dashed line after it. `time` is on the right, or under the title with `align="stack"`. The line stops at the first and the last item.

| Prop of `<ui-timeline-item>` | Type | Default |
|---|---|---|
| `title` | String | - |
| `time` | String | - |
| `variant` | String | `"default"` |
| `icon` | String | - |
| `pending` | Boolean | `false` |
| `align` | String | `"right"` |

Events: `select { index, item }` on the timeline, when an item is clicked.

Methods: `setItems([{ title, time, text, variant, icon, pending, align }])` replaces the items, `update()` after adding or removing items by hand.

```xml
<ui-timeline style="width: 420">
    <ui-timeline-item title="Build 2.4 is live" time="2 min ago" variant="success" pending="true">
        <ui-text variant="muted">Rolled out to every region.</ui-text>
    </ui-timeline-item>
    <ui-timeline-item title="Review approved" time="1 h ago" icon="R" variant="primary"></ui-timeline-item>
    <ui-timeline-item title="Draft opened" time="Yesterday" variant="muted"></ui-timeline-item>
</ui-timeline>
```

#### `<ui-accordion>`

Bordered collapsibles. With `multiple="false"` opening one closes the others. Each item is `<ui-accordion-item label open>`.

| Prop | Type | Default |
|---|---|---|
| `multiple` | Boolean | `false` |


Events: none.

Methods: `setOpen(bool)` on an item.

```xml
<ui-accordion>
    <ui-accordion-item label="Is it animated?" open="true">Yes.</ui-accordion-item>
</ui-accordion>
```

#### `<ui-collapsible>`

A header painted by the component and its children as the content. The height animates.

| Prop | Type | Default |
|---|---|---|
| `label` | String | - |
| `open` | Boolean | `false` |
| `bordered` | Boolean | `false` |
| `contentHeight` | Number | `0` |


Events: `open`, `close`.

Methods: `toggle()`, `setOpen(bool)`.

```xml
<ui-collapsible label="Details" open="true">Content</ui-collapsible>
```

### Layout

Containers.

#### `<ui-stack>`

A flex container (Yoga). With `wrap` and `direction="row"` it is as high as its lines, also in a scroll area (Yoga alone would stop at the room of the parent): the height follows where the last child ends.

| Prop | Type | Default |
|---|---|---|
| `direction` | String | `"column"` |
| `gap` | Number | `0` |
| `align` | String | `"stretch"` |
| `justify` | String | `"start"` |
| `wrap` | Boolean | `false` |
| `padding` | Number | `0` |


Events: none.

Methods: none.

```xml
<ui-stack direction="row" gap="12" align="center">...</ui-stack>
```

#### `<ui-grid>`

Children placed in equal columns, rows wrap.

| Prop | Type | Default |
|---|---|---|
| `columns` | Number | `2` |
| `gap` | Number | `12` |


Events: none.

Methods: none.

```xml
<ui-grid columns="3" gap="12">...</ui-grid>
```

#### `<ui-scroll-area>`

Scrolls its children with the wheel: smooth, with inertia, and an overlay scrollbar that shows while it moves and can be dragged. The children are in `scrollArea.viewport`. It measures its children: no content height to give, `maxScroll` follows rows added or removed, and the position stays inside a shorter content. In a column it has `flexShrink: 1` and `minHeight: 0` by default, so it takes the room it is given and scrolls, instead of growing to the height of its content (give a parent with a definite height, or a `height` of its own). With `stick-to-bottom` the view follows the content while it is at the bottom (chat style) and stops following when the user scrolls up.

| Prop | Type | Default |
|---|---|---|
| `stickToBottom` | Boolean | - |


Events: `scroll { top }`.

Methods: `scrollTo(y, { smooth })`, `scrollToBottom({ smooth })`, `scrollBy(dy)`, `scrollPosition`, `maxScroll`. The targets are computed again 40 ms later, once the layout of what was just added is done..

```xml
<ui-scroll-area style="height: 200, width: 300">
    <span>Line 1</span>
    <span>Line 2</span>
</ui-scroll-area>
```

#### `<ui-virtual-list>`

A list of any number of rows (two million are fine): only the rows in view exist, recycled while scrolling. Fill the rows with `renderRow(index, row)`; a row (a `<ui-virtual-row>`, created by the list) has `title`, `subtitle`, `icon`, `trailing` and an optional `paintContent(ctx, w, h, index)`. A row is an element: `renderRow` can add to it, the first time, what it's made of. Keys: up, down, page up, page down, home, end.

| Prop | Type | Default |
|---|---|---|
| `count` | Number | `0` |
| `rowHeight` | Number | `36` |
| `selected` | Number | `-1` |
| `renderRow` | Function | - |


Events: `select { index }`, `scroll { top }` (its rows are the ones of this place).

Methods: `scrollToIndex(index, animate)`, `scrollTo(y, animate)`.

```xml
<ui-virtual-list id="big" count="100000" row-height="44" style="width: 300, height: 220"></ui-virtual-list>
<script>
    document.getElementById("big").renderRow = (i, row) => {
        row.title = "Item " + i;
        row.icon = "ion-person";
    };
</script>
```

#### `<ui-resizable>`

Two panes with a draggable handle between them.

| Prop | Type | Default |
|---|---|---|
| `direction` | String | `"horizontal"` |
| `ratio` | Number | `0.5` |
| `min` | Number | `0.1` |


Events: `input { ratio }` while dragging, `commit { ratio }` when released.

Methods: none.

```xml
<ui-resizable direction="horizontal" ratio="0.3" style="height: 200">
    <section>first pane</section>
    <section>second pane</section>
</ui-resizable>
```

#### `<ui-carousel>`

Each child is a slide, as large as the carousel (give it a height). Slides follow the pointer, a flick goes to the next one, the ends stretch like a rubber band and a spring settles them. Arrows show on hover. Autoplay pauses while hovered or dragged.

| Prop | Type | Default |
|---|---|---|
| `index` | Number | `0` |
| `autoplay` | Number | `0` |
| `loop` | Boolean | `false` |
| `arrows` | Boolean | `true` |
| `dots` | Boolean | `true` |


Events: `select { index }`.

Methods: `next()`, `prev()`, `goTo(i)`.

```xml
<ui-carousel autoplay="4000" loop="true" style="height: 160">
    <section>One</section>
    <section>Two</section>
</ui-carousel>
```

#### `<ui-sortable>`

Its children can be dragged to reorder them. The dragged item lifts (a shadow, it tilts with its speed), a placeholder keeps its room, the others slide out of the way with springs, and on release it flies to its place. A press on a button of an item doesn't drag it, and the drag starts after 4 pixels, so a click stays a click. Items can also go to another container of the same `group`.

| Prop | Type | Default |
|---|---|---|
| `axis` | String | `"y"` |
| `group` | String | - |
| `spacing` | Number | `8` |


Events: `reorder { item, from, to, fromContainer, toContainer }`.

Methods: none. `UI.sortable(container, { axis, group, handle, onReorder, canDrag(item) })` does the same on any element and returns `{ destroy() }`. An item that paints itself can read `item._sortLift` and `item._sortTilt` (0 to 1).

```xml
<ui-sortable axis="y" spacing="8" style="width: 240">
    <ui-card><ui-text>First</ui-text></ui-card>
    <ui-card><ui-text>Second</ui-text></ui-card>
    <ui-card><ui-text>Third</ui-text></ui-card>
</ui-sortable>
```

### Navigation

Where the user goes.

#### `<ui-tabs>`

Headers painted by `<ui-tabs>` from its `<ui-tab value label icon>` children, with an indicator that slides between tabs. Only the `<ui-tab-panel value>` of the selected tab is displayed. Variants: `underline`, `pills`. Keys: left, right, home, end.

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `variant` | String | `"underline"` |


Events: `input { value }`.

Methods: `select(value)`.

```xml
<ui-tabs value="a">
    <ui-tab value="a" label="Account"></ui-tab>
    <ui-tab value="b" label="Password"></ui-tab>
    <ui-tab-panel value="a">Account settings</ui-tab-panel>
    <ui-tab-panel value="b">Password settings</ui-tab-panel>
</ui-tabs>
```

#### `<ui-breadcrumb>`

Items with chevrons; the last one is the current page. `items` are strings or `{ label }`.

| Prop | Type | Default |
|---|---|---|
| `items` | Array | `[]` |


Events: `select { index, item }`.

Methods: none.

```xml
<ui-breadcrumb items='["Home", "Docs", "Kit"]'></ui-breadcrumb>
```

#### `<ui-pagination>`

Previous and next, numbers and ellipses. `page` is 1 based, `total` is the number of pages. Keys: left, right.

| Prop | Type | Default |
|---|---|---|
| `page` | Number | `1` |
| `total` | Number | `1` |


Events: `input { page }`.

Methods: `go(page)`.

```xml
<ui-pagination page="3" total="20"></ui-pagination>
```

#### `<ui-sidebar>`

A column of `<ui-sidebar-group label>` and `<ui-sidebar-item icon label badge active>`. When `collapsed` only the icons show and the width animates. A pressed item becomes the active one.

| Prop | Type | Default |
|---|---|---|
| `collapsed` | Boolean | - |
| `expandedWidth` | Number | `240` |
| `collapsedWidth` | Number | `56` |


Events: `select { item, label }`.

Methods: `toggle()`.

```xml
<ui-sidebar>
    <ui-sidebar-group label="General"></ui-sidebar-group>
    <ui-sidebar-item icon="ion-home" label="Home" active="true"></ui-sidebar-item>
    <ui-sidebar-item icon="ion-gear-a" label="Settings" badge="3"></ui-sidebar-item>
</ui-sidebar>
```

#### `<ui-navbar>`

A top bar: the brand, links with an underline that slides to the active one, and the children as actions on the right.

| Prop | Type | Default |
|---|---|---|
| `brand` | String | - |
| `links` | Array | `[]` |
| `active` | String | - |


Events: `select { link, index }`.

Methods: none.

```xml
<ui-navbar brand="nidium" links='["Docs", "Blog"]' active="Docs">
    <ui-button size="sm">Sign in</ui-button>
</ui-navbar>
```

#### `<ui-menubar>`

A bar of menus (`{ title: [items] }`, an item is a string, `"-"` for a separator, or `{ label, shortcut, disabled }`). The menu opens in a floating panel; while one is open, hovering another title opens its menu. Keys: arrows, Enter, Escape.

| Prop | Type | Default |
|---|---|---|
| `menus` | Object | `{}` |


Events: `select { menu, item, index }`, `open`, `close`.

Methods: `open(index)`, `close()`.

```xml
<ui-menubar menus='{"File": ["New", "-", "Quit"], "Edit": ["Undo", "Redo"]}'></ui-menubar>
```

#### `<ui-list>`

A selectable list of `<ui-list-item value title subtitle icon trailing>`. Keys: up, down.

| Prop | Type | Default |
|---|---|---|
| `selected` | String | `""` |


Events: `select { value, item }`.

Methods: none.

```xml
<ui-list selected="b">
    <ui-list-item value="a" title="Inbox" subtitle="12 unread" icon="ion-email"></ui-list-item>
    <ui-list-item value="b" title="Sent" trailing="3"></ui-list-item>
</ui-list>
```

#### `<ui-tree>`

A tree of nodes, given from JS: `tree.items = [{ label, children, open, icon, detail, disabled }]`. `children` is an array, or `true` for children loaded when the node is opened: `tree.loadChildren(node)` returns them, or a Promise of them (a spinner turns meanwhile). Only the rows in view are painted, and the list of rows is only computed again when a node opens or closes: 10 000 open nodes scroll like 20. After changing `items` in place, call `refresh()`.

A click selects a row, a click on the chevron or a double click opens or closes it, the wheel and the scroll bar scroll. Keys: up, down, Page Up, Page Down, Home, End move the selection, right opens the node then goes to its first child, left closes it then goes to its parent, Enter and Space open or close it (`activate`), `*` opens its siblings.

| Prop | Type | Default |
|---|---|---|
| `rowHeight` | Number | `28` |
| `indent` | Number | `18` |
| `guides` | Boolean | `true` |

Give it a height (320 by default).

Events: `select { node, path }` (`path`: its parents), `toggle { node, open }`, `activate { node }`, `load { node }`.

Methods: `expand(node)`, `collapse(node)`, `toggle(node)`, `expandAll()`, `collapseAll()`, `select(node)` (opens its parents and scrolls to it), `reveal(node)`, `refresh()`. Read-only: `selected`, `rowCount`, `scrollPosition` (also writable).

```xml
<ui-tree id="files" style="width: 360, height: 300"></ui-tree>
<script>
    const tree = document.getElementById("files");
    tree.items = [
        { label: "src", open: true, children: [{ label: "main.js", detail: "4 kB" }, { label: "util.js" }] },
        { label: "remote", children: true }
    ];
    tree.loadChildren = (node) => new Promise((ok) => setTimeout(() => ok([{ label: "origin/master" }]), 500));
    tree.on("select", (e) => console.log(e.path.map((n) => n.label).concat(e.node.label).join("/")));
</script>
```

#### `<ui-stepper>`

The steps of a process. The steps before `current` are done (a check), the current one is highlighted, the line between two steps fills as they are done; a step with `error` shows a cross. `steps` is a list separated by commas, a JSON array of labels or of `{ label, description, optional, error }`, or an array set from JS. A `linear` stepper only lets the done steps and the current one be clicked. Keys: left and right (up and down when vertical) move the focus ring, Enter and Space go to its step.

| Prop | Type | Default |
|---|---|---|
| `steps` | String or Array | `""` |
| `current` | Number | `0` |
| `orientation` | String | `"horizontal"` |
| `linear` | Boolean | `true` |

`current` equal to the number of steps: all of them are done.

Events: `input { index }`, when a step is clicked or chosen with the keyboard, and on `next()`/`prev()`.

Methods: `next()`, `prev()`, `go(index)`, `reset()`, `complete()`.

```xml
<ui-stepper steps="Account, Profile, Review" current="1" style="width: 480"></ui-stepper>
<ui-stepper orientation="vertical" current="1"
            steps='[{"label": "Order placed", "description": "Dec 8"}, {"label": "Payment", "error": true}, {"label": "Shipping"}]'></ui-stepper>
```

### Overlays

What floats above the application: they live in `UI.layer()`, never take clicks that are not theirs, and close on Escape or a click outside. The helpers `UI.popover`, `UI.dialog`, `UI.sheet`, `UI.toast`, `UI.command`, `UI.menu`, `UI.contextMenu`, `UI.tooltip` and `UI.hoverCard` do the same from JS on any element.

#### `<ui-tooltip>`

Wraps a child and shows a bubble when the pointer stays on it for `delay` ms. The next tooltip within 600 ms shows at once. `text` works like `content`.

| Prop | Type | Default |
|---|---|---|
| `content` | String | - |
| `side` | String | `"top"` |
| `delay` | Number | `500` |
| `shortcut` | String | - |


Events: none.

Methods: `open()`, `close()`.

```xml
<ui-tooltip content="Save the file" side="bottom" shortcut="Ctrl+S">
    <ui-button>Save</ui-button>
</ui-tooltip>
```

#### `<ui-popover>`

The first child is the trigger, the others are the content shown in a card next to it.

| Prop | Type | Default |
|---|---|---|
| `side` | String | `"bottom"` |
| `align` | String | `"start"` |
| `panelWidth` | Number | `0` |


Events: `open`, `close`.

Methods: `open()`, `close()`, `toggle()`.

```xml
<ui-popover side="bottom" align="start">
    <ui-button>Open</ui-button>
    <section>The content</section>
</ui-popover>
```

#### `<ui-hover-card>`

Like a popover, shown while the pointer rests on the trigger. The pointer can go from the trigger to the card.

| Prop | Type | Default |
|---|---|---|
| `side` | String | `"bottom"` |
| `align` | String | `"start"` |
| `openDelay` | Number | `500` |
| `closeDelay` | Number | `250` |
| `panelWidth` | Number | `0` |


Events: `open`, `close`.

Methods: `open()`, `close()`.

```xml
<ui-hover-card>
    <ui-button variant="link">@nidium</ui-button>
    <section>The card</section>
</ui-hover-card>
```

#### `<ui-dialog>`

A modal card over a dimmed backdrop. Put the body as children and the buttons in a child with `slot="actions"`. Escape, the backdrop and the close button dismiss it (unless `dismissible="false"`), Tab cycles in it. From JS: `UI.dialog({ title, description, body, actions })` returns `{ card, close(value), result }`, `result` being a Promise of the value of the pressed action.

| Prop | Type | Default |
|---|---|---|
| `title` | String | - |
| `description` | String | - |
| `panelWidth` | Number | `440` |
| `dismissible` | Boolean | `true` |


Events: `open`, `close { value }`.

Methods: `open()`, `close(value)`.

```xml
<ui-dialog id="d" title="Edit profile" description="Make changes here.">
    <ui-input placeholder="Name"></ui-input>
    <section slot="actions"><ui-button>Save</ui-button></section>
</ui-dialog>
```

#### `<ui-sheet>`

A panel that slides from a side of the window. `UI.sheet({ side, title, body, actions, size })` does the same from JS.

| Prop | Type | Default |
|---|---|---|
| `side` | String | `"right"` |
| `title` | String | - |
| `description` | String | - |
| `size` | Number | `0` |
| `dismissible` | Boolean | `true` |


Events: `open`, `close { value }`.

Methods: `open()`, `close(value)`.

```xml
<ui-sheet id="s" side="right" title="Settings" size="380">The body</ui-sheet>
```

#### `<ui-drawer>`

A panel that comes from an edge of the window over a dimmed layer, and follows the finger: it's dragged from any place that isn't a control. Released, it keeps its speed (a damped spring), then rests at the nearest snap point, or leaves when it's thrown down (or toward its edge) fast enough or past half of the smallest snap point. Dragged beyond the biggest one, it resists. The dim follows its position. `UI.drawer({ side, size, snapPoints, title, description, body, dismissible, onClose })` does the same from JS, and returns `{ panel, close(value), result, snapTo(index), shown }`.

| Prop | Type | Default |
|---|---|---|
| `side` | String | `"bottom"` |
| `title` | String | - |
| `description` | String | - |
| `size` | Number | `0` |
| `dismissible` | Boolean | `true` |
| `snap-points` | String | `"1"` |

`size`: its height (or width on the left and right), 45% of the window (380 on a side) when 0. `snap-points`: the fractions of `size` it can rest at, it opens at the biggest.

Events: `open`, `close { value }`, `snap { index }`.

Methods: `open()` (returns what `UI.drawer()` does), `close(value)`.

```xml
<ui-button id="filters">Filters</ui-button>
<ui-drawer id="drawer" title="Move goal" description="Set your daily activity goal." size="420" snap-points="0.55, 1">
    <ui-slider value="60" style="width: 300"></ui-slider>
    <ui-button id="submit">Submit</ui-button>
</ui-drawer>
<script>
    document.getElementById("filters").on("press", () => document.getElementById("drawer").open());
    document.getElementById("submit").on("press", () => document.getElementById("drawer").close("done"));
</script>
```

#### `<ui-dropdown-menu>`

A trigger (the child) that opens a menu of `items`: `{ label, icon, shortcut, value, disabled, destructive, checked, items }` (a submenu), `"-"` for a separator and `{ heading }` for a title. Keys: up, down, home, end, right and left for submenus, a letter to jump.

| Prop | Type | Default |
|---|---|---|
| `items` | Array | `[]` |
| `side` | String | `"bottom"` |
| `align` | String | `"start"` |


Events: `select { item, value }`, `open`, `close`.

Methods: `open()`, `close()`, `toggle()`.

```xml
<ui-dropdown-menu items='[{"label": "Copy", "shortcut": "Ctrl+C"}, "-", {"label": "Delete", "destructive": true}]'>
    <ui-button>Options</ui-button>
</ui-dropdown-menu>
```

#### `<ui-context-menu>`

A right click inside the element opens a menu at the pointer. The items are the ones of `<ui-dropdown-menu>`.

| Prop | Type | Default |
|---|---|---|
| `items` | Array | `[]` |


Events: `select { item, value }`, `open`, `close`.

Methods: `openAt(x, y)`.

```xml
<ui-context-menu items='["Copy", "Paste"]' style="height: 100">Right click here</ui-context-menu>
```

### Rich

Components built on the others: text with syntax highlighting, markdown, a chat, a code editor, a kanban board, a node editor.

#### `<ui-code-block>`

Code with syntax highlighting for `js`, `json`, `css`, `html`, `cpp` and `sh` (any other language is plain text), colors that follow the theme, `UI.theme.fontFamilyMono`, an optional gutter with the line numbers, and horizontal scrolling for the long lines. A "Copy" label shows on the top right while the mouse is over the block: a click puts the code in the clipboard of the system (`document.setPasteBuffer()`), flashes "Copied" and emits `copy`.

| Prop | Type | Default |
|---|---|---|
| `code` | String | - |
| `language` | String | `"js"` |
| `lineNumbers` | Boolean | `false` |
| `copyButton` | Boolean | `true` |

Events: `copy { code }`.

Methods: none. `UI.highlight(code, language)` is the tokenizer: it gives the lines as arrays of `[type, text]` with the types `keyword`, `string`, `number`, `comment`, `function`, `type`, `property`, `variable`, `tag`, `attr`, `punct` and `plain`.

```xml
<ui-code-block language="js" line-numbers="true">
const answer = 6 * 7;
console.log("answer", answer);
</ui-code-block>
```

#### `<ui-markdown>`

Renders markdown: headings, wrapped paragraphs, bold, italic, inline code, links, lists (nested by two spaces, with `-`, `*`, `+` or `1.`), blockquotes, fenced code blocks (a `<ui-code-block>`), horizontal rules and tables (with the alignment of the `:---:` line). The source is the `source` prop or the text of the element, and the common indentation of its lines is removed, so it can be indented in NML. A link is drawn in the primary color and underlined.

| Prop | Type | Default |
|---|---|---|
| `source` | String | - |

Events: `press { href }` when a link is pressed.

Methods: none. `UI.markdown.parse(source)` gives the blocks, for tests or another renderer.

```xml
<ui-markdown>
    # Title
    A paragraph with **bold**, *italic* and a [link](https://example.org).
    - a list
      - nested
</ui-markdown>
```

#### `<ui-aspect-ratio>`

A box whose height follows its width: the width comes from the parent (or from `style.width`), the height is set once the layout knows it, and again when it changes. With `radius` it draws a rounded background.

| Prop | Type | Default |
|---|---|---|
| `ratio` | String | `"16/9"` |
| `radius` | Number | `0` |

Events: none.

Methods: none.

```xml
<ui-aspect-ratio ratio="4/3" radius="10" style="width: 320"></ui-aspect-ratio>
```

#### `<ui-chat>`

A message list and its composer. Messages on the right are the ones of `me`, the others are on the left with an avatar (initials on a color taken from the name). The name is shown once per group (the same author, less than 5 minutes apart), the time under the last message of a group, and a separator appears at each new day. The list is a `<ui-scroll-area stick-to-bottom>`: it follows the new messages while it is at the bottom and stays where it is when the user scrolled up. Give the chat a height. An empty `placeholder` hides the composer, `sending` disables it. Do not call a method `clear()` on your own elements: nidium calls it to paint.

| Prop | Type | Default |
|---|---|---|
| `me` | String | `"me"` |
| `messages` | Array | `[]` |
| `placeholder` | String | `"Write a message..."` |
| `sending` | Boolean | `false` |

Events: `send { text }` (Enter in the composer, or the button). The chat does not add the message by itself: call `addMessage()`, so that a failed send can be handled.

Methods: `addMessage({ author, text, time })`, `clearMessages()`, `scrollToBottom({ smooth })`.

```xml
<ui-chat id="chat" me="me" style="width: 460, height: 520"></ui-chat>
<script>
    const chat = document.getElementById("chat");
    chat.messages = [{ author: "Ada", text: "Hello!", time: Date.now() - 60000 }];
    chat.on("send", (e) => chat.addMessage({ author: "me", text: e.text }));
</script>
```

#### `<ui-code-editor>`

An editor of code painted on one canvas: only the visible lines are drawn, so a file of 10 000 lines scrolls at the refresh rate. Colors of `UI.highlight()` (`js`, `json`, `css`, `html`, `cpp`, `sh`), undo and redo, find (Ctrl+F, then Enter, F3, Ctrl+G), Tab and Shift+Tab indent the lines of a selection, Enter keeps the indentation, brackets and quotes go by pairs, Ctrl+D duplicates the line, and Ctrl+C, X and V use the clipboard of the system (the whole line without a selection). The mouse selects (double click: a word, triple click: a line, a click in the gutter: the line), the wheel scrolls (Shift: sideways) and the scroll bar drags. Give it a size.

| Prop | Type | Default |
|---|---|---|
| `code` | String | - |
| `language` | String | `"js"` |
| `lineNumbers` | Boolean | `true` |
| `readOnly` | Boolean | - |

Events: `input { lines }` after each change, `cursor { line, column }` when the caret moves.

Methods: `value` (get and set the text; setting it resets the history), `cursor` (`{ line, column }`, from 1), `setCursor(line, column)`, `select(l1, c1, l2, c2)`, `insert(text)`, `undo()`, `redo()`, `find(query)`.

```xml
<ui-code-editor id="editor" language="js" style="width: 480, height: 240">const answer = 6 * 7;</ui-code-editor>
<script>
    document.getElementById("editor").on("input", () => console.log(document.getElementById("editor").value));
</script>
```

#### `<ui-kanban>`

Columns of cards. Cards are dragged within a column and from a column to another (with `UI.sortable`), a column scrolls with the wheel when its cards don't fit, and "Add card" adds one at its end. The columns and the cards (`<ui-kanban-column>`, `<ui-kanban-card>`) are created by the board from `columns`. Give it a height.

| Prop | Type | Default |
|---|---|---|
| `columns` | Array | `[]` |

A column is `{ title, cards }`, a card `{ title, description, tags, color }`.

Events: `move { card, from, to, fromColumn, toColumn }`, `add { card, column }`.

Methods: `data()` gives the columns with their cards in their current order.

```xml
<ui-kanban id="board" style="height: 320"></ui-kanban>
<script>
    document.getElementById("board").columns = [
        { title: "To do", cards: [{ title: "Write the docs", description: "The guide", tags: ["docs"] }] },
        { title: "Done", cards: [] }
    ];
</script>
```

#### `<ui-node-editor>`

A graph of nodes and wires on an infinite canvas. Drag the background (or use the wheel) to pan, Ctrl+wheel zooms around the pointer, Shift+drag selects with a box, Ctrl+click adds a node to the selection, and the selected nodes move together. A wire is dragged from a port to another (it snaps to the nearest free port), dragging the end of a wire from its input takes it off. Delete removes the selected nodes, Ctrl+A selects all. A minimap shows everything and the view. Everything is painted by one canvas and the details go when zoomed out, so thousands of nodes stay at the refresh rate.

| Prop | Type | Default |
|---|---|---|
| `minimap` | Boolean | `true` |
| `grid` | Boolean | `true` |

Events: `connect { from, to }`, `disconnect`, `select { nodes }`, `nodemove`.

Methods: `addNode({ id, x, y, title, color, inputs, outputs })`, `connect(fromId, outputIndex, toId, inputIndex)`, `fit()`, `removeSelected()`. `nodes`, `wires` and `view` (`{ x, y, zoom }`) are the state.

```xml
<ui-node-editor id="graph" style="width: 600, height: 320"></ui-node-editor>
<script>
    const graph = document.getElementById("graph");
    graph.addNode({ id: "a", x: 40, y: 40, title: "Source", outputs: ["out"] });
    graph.addNode({ id: "b", x: 280, y: 90, title: "Sink", inputs: ["in"] });
    graph.connect("a", 0, "b", 0);
</script>
```

#### `<ui-rich-text>`

Rich text laid out by the native engine (`TextLayout`) and drawn by the GPU: paragraphs with styles, a drop cap, columns, and text that flows on both sides of the shapes of its floats (a rectangle, an ellipse, any path), laid out again at each move of a float. Selection with the mouse (drag in any direction, double and triple click, Shift + click) and the keyboard (arrows, Ctrl by word, Home / End, with Shift), and with `editable` typing, deleting by word, undo and redo. It has its own page: [Rich text](rich-text.md).

| Prop | Type | Default |
|---|---|---|
| `value` | String | - |
| `editable` | Boolean | `false` |
| `selectable` | Boolean | `true` |
| `columns` | Number | `1` |
| `gutter` | Number | `28` |
| `inset` | Number | `0` |
| `align` | String | `"left"` |
| `leading` | Number | `1.45` |
| `paragraphSpacing` | Number | `0.6` |
| `fit` | Boolean | `false` |
| `selectionColor` | String | - |
| `caretColor` | String | - |

Events: `input { value }`, `select { start, end, anchor, focus }`, `link { href }`, `floatmove { float, x, y }`.

Methods: `select(anchor, focus)`, `selectAll()`, `insert(text)`, `format(style)`, `undo()`, `redo()`, `copy()`, `addFloat(element, options)`, `moveFloat(element, x, y)`, `exclude(shape)`, `scrollTo(y)`; `layout` is the `TextLayout`, `plainText` the text, `selection` and `selectedText` the selection.

```xml
<ui-rich-text editable columns="2" align="justify" style="width: 640, height: 360, fontFamily: 'Georgia', fontSize: 16">
    <h2>A title</h2>
    <p dropcap="3">Text with <b>bold</b>, <i>italic</i> and <a href="https://example.org">a link</a>...</p>
    <section float="ellipse" margin="10" draggable style="left: 250, top: 80, width: 140, height: 140, backgroundColor: '#d5432a', radius: 70"></section>
</ui-rich-text>
```

### Not written yet

`<ui-video-player>` is in the list of the kit, but its file only has a comment: the tag isn't defined yet. Meanwhile, a `Video` draws on a canvas (`docs/JSAV.cpp.py` documents its API).

### Tags the kit creates itself

These tags are registered, but the components create them: `<ui-carousel-dots>`, `<ui-chat-day>`, `<ui-chat-message>`, `<ui-command-panel>`, `<ui-dialog-surface>`, `<ui-drawer-panel>`, `<ui-kanban-column>`, `<ui-kanban-card>`, `<ui-md-block>`, `<ui-menu-panel>`, `<ui-menubar-panel>`, `<ui-popover-panel>`, `<ui-resizable-handle>`, `<ui-scroll-bar>`, `<ui-toast-item>`, `<ui-tooltip-bubble>` and `<ui-virtual-row>`. Don't write them in NML.

### Command palette and toasts

Two overlays have no tag, they are functions. `UI.command(items, { placeholder, onSelect })` opens the command palette (a fuzzy search: the letters in order, ranked by quality), `UI.command.bind(items, options)` opens it on Ctrl+K. `UI.toast("Saved", { description, variant, action: { label, onPress }, duration })` shows a toast at the bottom right, with `UI.toast.success()`, `.error()`, `.warning()`, `.info()` and `UI.toast.dismissAll()`. A toast stays until `duration` (4000 ms by default, 0 for ever), the pointer over any toast pauses all of them.

## Writing your own component

A component extends `UI.Component`, declares its props, measures itself and paints itself. `src/Embed/framework/ui/README.md` has the complete reference, this is the short version.

```js
{
    class Badge extends UI.Component {
        static get props() {
            return {
                label:   { type: String, layout: true },
                variant: { type: String, default: "default" }
            };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }

        measure() {
            this.style.height = 22;
            this.style.width = Math.ceil(UI.measureText(this.label, { fontSize: 12 }) + 16);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.primary;
            ctx.fillRect(0, 0, w, h, h / 2);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.primaryForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, 8, h / 2);
        }
    }

    UI.define("badge", Badge);
}
```

- `static props`: the typed properties (`String`, `Number`, `Boolean`, `Array`, `Object`, `Function`). Set from NML attributes, from JavaScript, or bound to a ref. `layout: true` calls `measure()` again when it changes, `propChanged(name, value, old, initial)` is called for every change. A prop cannot have the name of an element property (`width`, `height`, `left`, `top`, `id`, `text`, `opacity`, `visible`, `position`...): creating the component throws.
- `static textProp`: the prop that receives the text of the element, `<ui-badge>New</ui-badge>`.
- `measure()` sets `this.style.width` and `height` from the content.
- `paint(ctx, w, h)` draws the component. Read the tokens of `UI.theme` there: a theme change paints it again. Call `this.requestPaint()` when something else changes.
- `this.tween("hover", target, ms)` returns the current value of an animation and paints again until it reaches the target. Nothing animates at rest: never keep a timer or a `requestAnimationFrame` loop alive for a component that does not move.
- `get interactive()`, `get focusable()` and `get acceptsText()` turn on the hover and press states, the keyboard focus and the typed text. Then override `onPress(e)`, `onPointerDown(e)`, `onPointerMove(dx, dy, e)`, `onPointerUp(dx, dy, e)`, `onKeyDown(e)` and `onText(text)`.
- `textInputOptions()` says what the keyboard of a touch screen is made for while a component that takes text has the focus: `{ type, enterKey, autocapitalize, autocorrect, multiline }`, the options of `window.startTextInput()`. `UI.focus()` asks for that keyboard and lets it go when the focus moves to what takes no text. With a real keyboard nothing happens.
- On a touch screen a component is hovered while a finger is on it, and nothing is once it lifted: don't show on hover what the user must reach.
- Floating things go in `UI.layer()`, placed with `UI.bounds(anchor)`. Their position is in window coordinates.
- `UI.windowRect(el)` is where the last frame placed `el` on the window, the scroll of its parents included. A
  transformed element (`scale`, `rotate`, of it or of a parent) gives the box that contains it, computed with the
  matrix the frame composed it with (`canvas.__windowRect`).
- `UI.define("badge", Badge)` registers `<ui-badge>`, `UI.Badge` and `Elements["ui-badge"]`.

Components share one global scope: wrap each file in a block (`{ ... }`) so that its constants do not collide with the others. To add a file to the kit, create `src/Embed/framework/ui/<name>.js` and list `<name>` in `index.js`.
