---
description: NML 2, templates and single-file components
---

# NML 2: templates and components

NML 2 adds templates to NML, in the style of Vue: the markup says what is shown, the state lives in a `<script setup>`, and the elements follow the state by themselves. There is no `getElementById()` and no `watchEffect()` written by hand. Components are single files (`.nc`) with a template, a setup and their own styles.

It is a layer written in JavaScript (`src/Embed/lib/Template.js`) over the NML of nidium: everything else (NSS, the [UI kit](ui-kit.md), the elements, the events) is the same. The [dev mode](dev-mode.md) reloads templates and components while the application runs.

Examples: `demos/hello/hello-nml2.nml` (a counter), `demos/basics/todo-nml2` (a todo list), `demos/basics/components-nml2` (three components).

## A first template

```xml
<application>
    <meta><title>Counter</title><viewport>320x160</viewport></meta>
    <nss>
        page: { flexDirection: "column", justifyContent: "center", alignItems: "center", gap: 12 },
        note: { width: 240, height: 20, lineHeight: 20, textAlign: "center", fontSize: 14 }
    </nss>
    <layout>
        <script setup>
            const count = ref(0);
        </script>

        <view class="page">
            <ui-button @press="count++">Clicked {{ count }}</ui-button>
            <span n-if="count >= 3" class="note">Three clicks</span>
        </view>
    </layout>
</application>
```

- `<script setup>` declares the state. Its top-level names (`const`, `let`, `var`, `function`, `class`) are what the template can read.
- `{{ count }}` shows a value, `@press="count++"` runs an expression on an event, `n-if` adds or removes an element.
- Refs are unwrapped in the template: write `count`, not `count.value`. In the code of `<script setup>`, it's plain JavaScript: write `count.value`.
- `ref`, `computed`, `reactive`, `watch`, `watchEffect` and the rest of `lib/Reactive.js` are globals (see [Reactivity](ui-kit.md#reactivity)).

## The scope of the expressions

An expression sees the names of the `<script setup>` of its level and of the levels above, then the globals. A `<script setup>` can be anywhere in the tree: it runs before the other elements of its level (wherever it is among them) and gives its names to them and to their children. One placed directly in `<application>` (next to `<layout>`) is the scope of the whole layout:

```xml
<application>
    <meta><title>Scope</title><viewport>320x120</viewport></meta>
    <script setup>
        const user = reactive({ name: "Ada" });
    </script>
    <layout>
        <span>Hello {{ user.name }}</span>
    </layout>
</application>
```

Expressions are JavaScript: `{{ items.length > 1 ? "items" : "item" }}`, `{{ price.toFixed(2) }}`.

## Directives

### `{{ expression }}` in text

```xml
<span>{{ first }} {{ last }}, {{ age + 1 }} next year</span>
```

The text follows the values it reads. In the label of a component that has one (`<ui-button>`, `<ui-badge>`...), `{{ }}` sets that label: `<ui-button>Clicked {{ count }}</ui-button>`.

### `:prop="expression"`

Gives the value of the expression to a prop of the element, and follows it.

```xml
<ui-button :disabled="!draft.trim()" :variant="saved ? 'ghost' : 'default'">Save</ui-button>
<section :width="progress * 3" :opacity="busy ? 0.5 : 1"></section>
<x-counter label="Tea" :start="10"></x-counter>
```

The name goes, in this order, to a prop of a component (`<ui-*>` or `.nc`), a style key (`width`, `backgroundColor`, written `:background-color` or `:backgroundColor`), then a property of the element. `:class="expr"` adds the classes of NSS it gives (it doesn't remove the ones given before), and `:style="{ width: 10, color: c }"` takes an object. A property the next object doesn't have goes back to the class of the element, else to its default (`null` is an object without any). `:key` is only for `n-for`.

### `@event="handler"`

```xml
<ui-button @press="count++">Add</ui-button>
<ui-input @submit="add()" @input="draft = $event.value"></ui-input>
<ui-button @press="remove">Remove</ui-button>
<section @click.once="opened = true"></section>
```

The value is an expression or statements, run with `$event` (the event object, or the payload of `emit()` for a component). When it gives a function (`@press="remove"`), the function is called with the event. Modifiers: `.once` (only the first event), `.stop` (`stopPropagation()`), `.prevent` (`preventDefault()`).

The UI kit components emit `press` for a click; plain elements (`<section>`, `<span>`...) fire `click` and the other mouse events.

### `n-if`, `n-else-if`, `n-else`

```xml
<span n-if="items.length == 0">Nothing yet</span>
<span n-else-if="items.length == 1">One item</span>
<span n-else>{{ items.length }} items</span>
```

Only the branch whose condition is true is in the tree. A branch that goes is removed with its bindings; one that comes is created again (its state is new).

A `<template>` groups several elements under one condition, without an element around them:

```xml
<template n-if="user">
    <span>{{ user.name }}</span>
    <ui-button label="Sign out" @press="signOut()"></ui-button>
</template>
```

### `n-show`

```xml
<ui-button n-show="todos.length > remaining" @press="clearDone()">Clear done</ui-button>
```

Hides or shows the element: it stays in the tree, with its state. It sets `style.display` to `"none"`, and back to the value it had (`"flex"` by default), so a hidden element takes no room in the layout.

### `n-for`

```xml
<ui-checkbox n-for="t in todos" :key="t.id" :label="t.text" n-model="t.done"></ui-checkbox>
<span n-for="(item, i) in items" :key="item.id">{{ i + 1 }}. {{ item.name }}</span>
<span n-for="(value, key, i) in settings">{{ key }} = {{ value }}</span>
<span n-for="n in 5">{{ n }}</span>
```

One element per item (a `<template n-for>` takes the only element it has) of an array (or anything iterable), per property of an object (`value, key, index`), or per number from 1 to n. `in` and `of` are the same.

With `:key`, the rows are keyed: when the list changes, a row whose key is still there is the same element (its state and its children stay, its variables change), the others are created or removed, and only the rows out of place move (a longest increasing subsequence: moving one row moves one element, a reverse moves n - 1). Without `:key`, the rows are matched by their index. 10 000 keyed rows: about 120 ms to create, 90 ms to reverse.

### `n-model`

```xml
<ui-input n-model="draft" placeholder="What needs doing?"></ui-input>
<ui-checkbox n-model="done" label="Done"></ui-checkbox>
<ui-tabs n-model="filter">
    <ui-tab value="all" label="All"></ui-tab>
    <ui-tab value="done" label="Done"></ui-tab>
</ui-tabs>
```

Two-way: the element shows the value, and what the user changes is written back. It uses `checked` for `<ui-checkbox>` and `<ui-switch>`, `value` for the others (`<ui-input>`, `<ui-textarea>`, `<ui-select>`, `<ui-slider>`, `<ui-tabs>`...), with their `input` and `select` events. The value is anything that can be assigned: `draft`, `t.done`, `form.email`, any nested path (`notes.page.title` of a getter's object, `b.text` of an `n-for` row). A component of your own works too if it has a `value` prop and emits `input` with `{ value }`: `emit("input", { value: v })`.

`<ui-toggle>` has no `n-model`: it emits `input` with `{ active }`, so write `<ui-toggle @input="previewing = $event.active">`.

### `ref="name"`

```xml
<script setup>
    const box = ref(null);
</script>
<section ref="box" style="width: 100, height: 40, backgroundColor: '#38bdf8'"></section>
<ui-button @press="box.hide()">Hide the box</ui-button>
```

Sets the ref `name` of the scope (or the variable of that name) to the element, while the tree is created. In the template the ref is unwrapped (`box.hide()`), in the setup it's `box.value`.

A ref that has an array collects the elements, which is what the rows of an `n-for` want; one that is removed leaves it. The order is the one they were created in:

```xml
<script setup>
    const rows = ref([]);
</script>
<section n-for="item in items" :key="item.id" ref="rows"></section>
```

## Watching several sources

`watch([a, () => b.value], ([a, b], [oldA, oldB]) => {})` takes an array of refs and getters and runs once per change of any of them, with the arrays of the new and the old values (`{ immediate: true }` runs it at once).

## A sheet in a template

`<ui-sheet side="left" size="380" title="Cities">` takes its children as the body of the sheet, so `n-for`, `n-if` and bindings work inside it; they are created with the template and shown by `open()`:

```xml
<ui-button @press="cities.open()">Cities</ui-button>
<ui-sheet ref="cities" side="left" size="380" title="Cities">
    <ui-sky-city-row n-for="c in all" :key="c.id" :city="c" @pick="cities.close(); weather.showCity(c.index)"></ui-sky-city-row>
</ui-sheet>
```

## Waiting for the tree

The elements follow the state in a microtask. `nextTick()` resolves once the effects ran; `nextRender()` (a global, also `require("Template").nextRender`) resolves once the elements they created (`n-for` rows, `n-if` branches, components) are built, which is when to focus or measure them:

```js
notes.add(block);
nextRender(() => document.getElementById("blk-" + block.id).focus());
```

`n-if` and `n-for` keep an invisible anchor in their parent: `getChildren()` doesn't list it.

## Templates from JavaScript

`NML.CreateTree()` creates templates too. `Template.withScope(vars, fn)` gives the variables of the expressions:

```js
const Template = require("Template");
const count = ref(1);
Template.withScope({ count }, () => {
    NML.CreateTree(`<ui-button @press="count++">Clicked {{ count }}</ui-button>`, parent);
});
```

## Single-file components

A component is a `<component name="x-...">` block with a `<template>`, a `<script setup>` and, if needed, an `<nss>`. Declaring it registers the element `<x-...>` (`Elements["x-..."]`, an `Elements.Element`). Each instance runs the setup with its own state.

```xml
<!-- counter.nc -->
<component name="x-counter">
    <nss>
        ":host": { flexDirection: "row", alignItems: "center", gap: 8, height: 40 },
        value: { width: 60, height: 40, lineHeight: 40, fontSize: 18, textAlign: "center" }
    </nss>

    <template>
        <span>{{ label }}</span>
        <ui-button size="sm" @press="add(-step)">-</ui-button>
        <span class="value">{{ value }}</span>
        <ui-button size="sm" @press="add(step)">+</ui-button>
    </template>

    <script setup>
        const props = defineProps({
            label: { type: String, required: true },
            step: { type: Number, default: 1 },
            start: { type: Number, default: 0 }
        });
        const emit = defineEmits(["update"]);
        const value = ref(props.start);

        function add(delta) {
            value.value += delta;
            emit("update", delta);
        }

        defineExpose({ reset() { value.value = props.start; } });
    </script>
</component>
```

```xml
<component src="counter.nc"></component>
<script setup>
    const total = ref(0);
    const coffee = ref(null);
</script>
<layout>
    <x-counter ref="coffee" label="Coffee" :start="2" @update="total += $event"></x-counter>
    <span>Changed by {{ total }}</span>
    <ui-button @press="coffee.reset()">Reset</ui-button>
</layout>
```

### Declaring and loading

- In an NML: the `<component name="x-...">` block itself, anywhere in `<application>` (before or after `<layout>`) or in the layout.
- In its own file (`.nc`, one or more `<component>` blocks): `import Counter from "./counter.nc"` in a `<script setup>` (see [Importing files](#importing-files)), `<component src="counter.nc"></component>`, or `require("./counter.nc")` from a script (it returns the class).
- From JavaScript, an instance is `Elements.Create("x-counter", { label: "Tea" })`, added like any element: its template is created right after.

Give it a name with a dash (`x-counter`, `app-header`): the elements of nidium have none, so it can't replace one.

### Props: `defineProps()`

```js
defineProps(["title", "count"]);                    // no type
const props = defineProps({
    title: String,                                  // a type
    count: { type: Number, default: 0 },
    items: { type: Array, default: () => [] },      // a function gives the default of each instance
    big: Boolean,                                   // false by default
    label: { type: String, required: true }         // a warning when it isn't given
});
```

- From the attributes of the element, converted to the type: `count="3"` is the number 3, `big="true"` or a bare `big` is `true` (`"false"` and `"0"` are false), `items='["a", "b"]'` is parsed as JSON (or split on commas). An attribute in kebab-case gives the camelCase prop (`max-count` is `maxCount`).
- From `:prop` bindings of the parent, as they are, and they follow the parent.
- `props` is reactive. In the template, a prop is read by its name (`{{ title }}`); in the setup, through the object (`props.title`).
- A prop is also a property of the element: `el.count = 5` from JavaScript. So names the elements already use are refused: `width`, `height`, `left`, `top`, `right`, `bottom`, `id`, `text`, `style`, `attributes`, `opacity`, `visible`, `position`, `children`, `parent`, `show`, `hide`, `clear`, `shader`, `paint`, `class`, `emit`, `on`.
- `defineProps()` is read once, when the component is declared (as the compiler of Vue does): its argument can use the globals, not the variables of the setup.
- The setup runs after the bindings of the parent are given: `ref(props.start)` gets the value of `:start`.

### Events: `defineEmits()` and `emit()`

`emit(name, payload)` fires the event `name` on the element of the component, so the parent listens with `@name`, and `$event` there is the payload. `defineEmits([...])` returns `emit` (the list only documents the names). In the template, `emit("remove")` and `$emit("remove")` work too. Don't name an event `change`: nidium fires it when a layout property changes.

### Lifecycle and the element

- `onMounted(fn)`: once the template is created and the element is in the tree (in a microtask; the layout isn't computed yet, so `getDimensions()` isn't known before the next frame).
- `onUnmounted(fn)`: when the element is removed (by its parent, an `n-if`, an `n-for` or `removeFromParent()`). The effects of the setup (`watch`, `watchEffect`, `computed`) stop then.
- `defineExpose({ ... })`: its properties become properties of the element (methods for the parent, through `ref="..."` or `getElementById()`).
- `$el` is the element, in the setup and the template. `$props` and `$slots` are available in the template.

### Slots

```xml
<!-- card.nc -->
<component name="x-card">
    <template>
        <section class="head"><slot name="header"><span>{{ title }}</span></slot></section>
        <section class="body"><slot></slot></section>
        <section class="foot" n-if="$slots.footer"><slot name="footer"></slot></section>
    </template>
    <script setup>
        defineProps({ title: { type: String, default: "Untitled" } });
    </script>
</component>
```

```xml
<x-card>
    <template n-slot:header>
        <span>Counters</span>
        <ui-badge>new</ui-badge>
    </template>

    <span>The body: the children with no slot</span>

    <ui-button n-slot:footer>Save</ui-button>
</x-card>
```

- `<slot>` is the default slot, `<slot name="x">` a named one. Their children are shown when the parent gives nothing (the fallback).
- The parent fills a named slot with `<template n-slot:x>` (its children) or with `n-slot:x` on an element (the element itself). Everything else goes in the default slot.
- `$slots.x` is true when the parent gave the slot `x`.
- The content of a slot belongs to the parent: its expressions see the scope of the parent, and follow it.
- Values for the content: `<slot name="row" :item="item" :index="i">`, read by the parent with `n-slot:row="{ item, index }"` (or `n-slot:row="props"`, then `props.item`).

```xml
<!-- in the template of x-list -->
<section n-for="item in items" :key="item.id"><slot name="row" :item="item"></slot></section>

<!-- in the parent -->
<x-list :items="people">
    <template n-slot:row="{ item }"><span>{{ item.name }}</span></template>
</x-list>
```

A `<template n-slot:x>` can't be written inside the `<template>` of a component (the first `</template>` ends the outer one): there, put `n-slot:x` on an element.

### Scoped styles

The `<nss>` of a component applies to the classes used in its template, over the ones of the NSS of the application (which still apply). `":host"` styles the element of the component itself; the `class` and `style` given by the parent come after it. Slot content keeps the styles of the parent.

## Importing files

A `<script setup>` imports the files of the application as values, as Vite does for the web (`src/Embed/lib/Imports.js`):

```js
import Product from "./components/product.nc";    // the component, registered (<x-product>): its class
import { XA, XB } from "./components/ab.nc";       // a file with several components: by class name
import theme from "./theme.nss";                   // the NSS object, and its styles are applied
import catalog from "./catalog.json";              // the parsed JSON
import { formatPrice } from "./format.js";         // a CommonJS file: what require() gives
import "./extra.nss";                              // only applied
```

- The path is relative to the file of the setup: the NML (or its `<script setup src>`), or the `.nc` for the setup of a component. A plain name (`import Elements from "Elements"`) is what `require()` finds.
- A file is loaded once: importing it again, from another setup, a `.nc` or by another relative path, gives the same value, and a component is registered once.
- A `.nss` imported by the setup of the application styles its elements, like an `<nss>` block (the later one wins). Imported by the setup of a component, it styles the template of the component only, under the `<nss>` of the component itself.
- The class of a component is named after its tag (`x-product` gives `XProduct`); `Elements.Create("x-product", props)` creates one from JavaScript.
- The imports become plain declarations (`const Product = ...`): their names are in the scope of the template, and the lines of the setup don't move (an error gives the right line). `import()` and `import.meta` are left alone. The static `import` forms are the ones of JavaScript, `with { type: "json" }` included.
- The [dev mode](dev-mode.md) watches the imported files: a `.nc` is swapped, a `.nss` restyles where it was applied, a `.json` or `.js` reloads the application.

The example is `demos/basics/imports`.

The same imports work in ES modules (`<script type="module">`, a `.mjs`, `import()`): the module loader gives the files that aren't `.js`, `.mjs`, `.cjs` or `.json` to `lib/Imports.js` (`require.ImportLoader()`), and what it returns is the default export. The values are the same as in `<script setup>` (one class per component), and a `.nss` imported by a module applies to the application. See [Modules](../javascript/modules.md).

## Stores

A store holds state shared by the components and the scripts of an application, as Pinia does for Vue (`src/Embed/lib/Store.js`). Define it once, in a file the components import:

```js
// cart.js
const { defineStore } = require("Store");

const useCart = defineStore("cart", {
    state: () => ({ items: [], coupon: "" }),
    getters: {
        count: (state) => state.items.length,
        total() { return this.items.reduce((t, i) => t + i.price, 0); }
    },
    actions: {
        add(item) { this.items.push(item); },
        async checkout() { /* ... */ }
    },
    persist: "cart"
});

module.exports = { useCart };
```

```xml
<component name="x-cart-summary">
    <template>
        <span>{{ cart.count }} item(s), {{ cart.total }}</span>
        <ui-button @press="cart.add({ name: 'Tea', price: 3 })">Add tea</ui-button>
    </template>
    <script setup>
        import { useCart } from "./cart.js";
        defineProps([]);
        const cart = useCart();
    </script>
</component>
```

- `useCart()` gives the same store everywhere, created the first time: every component that calls it, and plain scripts (`require("./cart.js").useCart()`), share it.
- The state, the getters and the actions are properties of the store: `cart.items`, `cart.count`, `cart.add()`. They are reactive: a template, a `computed` or a `watch` that reads them follows them. Declare every key of the state in `state()`.
- A getter gets the state, and the store as `this` (a normal function, not an arrow). An action is a method: `this` is the store; it can be `async`.
- `defineStore(id, () => { ... })` is the setup form: the refs it returns are the state, its computed the getters, its functions the actions.
- `Store.get(id)` (also the global `$store(id)`) gives the store of an id from a script that doesn't import its file (a plain `<script>`, the console, a test), once a `defineStore()` ran for it.
- `storeToRefs(store)` (from `require("Store")`) gives refs of the state and the getters, to destructure them: `const { count, total } = storeToRefs(cart)`.

| Member | What it does |
|---|---|
| `$id`, `$state` | the id, and the reactive state (setting it patches it) |
| `$patch({ ... })`, `$patch((state) => { ... })` | several changes as one mutation; objects are merged key by key |
| `$reset()` | the initial state again (stores with `state()`) |
| `$subscribe((mutation, state) => {}, { detached, immediate })` | called after the changes of a tick, once. `mutation`: `{ storeId, type, changes: [{ key, old, value }], payload, action }`, `type` being `"direct"`, `"patch object"`, `"patch function"` or `"reset"`. In the setup of a component, it stops with the component, unless `detached`. Returns the function that stops it. |
| `$onAction(({ name, store, args, after, onError }) => {})` | around each action: `after(fn)` gets its result (awaited when it's a promise), `onError(fn)` its error |
| `$dispose()` | stops the store; the next `useCart()` creates a new one |

`persist: "key"` (or `true` for the id) saves the state in a database when it changes, and reads it back when the store is created, at the next start of the application. `persist: { key, paths: ["items"] }` saves only some keys. The database is `new DB("private://stores")`; `Store.useDB(db)` gives another one.

For devtools: `Store.all()` (a `Map` of the stores by id), `Store.snapshot()` (a copy of every state) and `Store.onEvent((event) => {})`, which gets every mutation and every action of every store (`{ kind: "mutation" | "action", storeId, time, ... }`).

The example is `demos/basics/store`: two components share a cart that is saved between two runs.

### Tables: rows by the thousand

An array of objects is right for a cart. For what an application has a lot of (products, tracks, messages), a store can have a table: its rows are kept by columns in native memory, and are filtered, searched, sorted and summed in C++ on several threads.

```js
const { defineStore, table } = require("Store");

const useShop = defineStore("shop", {
    state: () => ({
        products: table({ title: String, price: Number, stock: "int", sold: Boolean }),
        search: "",
        most: null
    }),
    getters: {
        found: (state) => state.products.view(() => ({
            where: { title: { contains: state.search }, price: { max: state.most } },
            sort: "-price"
        }))
    }
});
```

```xml
<ui-input n-model="shop.search"></ui-input>
<span>{{ shop.found.length }} products, {{ shop.found.sum("stock") }} in stock</span>
<section n-for="product in shop.found.slice(0, 50)" :key="product.$index">{{ product.title }}</section>
```

- The types are `Number`, `String`, `Boolean`, `"float"` and `"int"`. A cell that isn't given is `0`, `""` or `false`.
- `table.add(row)` gives the row it made, `table.add([row...])` adds them all. `table.load(rows)` replaces everything. Both take columns too, which is faster: `add({ title: [...], price: aFloat64Array })`.
- A row is an object: `row.price`, `row.price = 3`, `row.$index` (its place), `row.remove()`. `table.at(i)`, `for (const row of table)`, `table.slice(from, to)`.
- A view is the rows that match, in order: `view.length`, `view.at(i)`, `view.slice(from, to)`, `view.rows` (the places, a `Uint32Array`), `sum()`, `min()`, `max()`, `average()` of a column.
- `where` takes a value, or tests that are all true: `is`, `not`, `min`, `max`, `above`, `below`, `contains`, `startsWith`. The last two don't look at the case. A test whose value is `undefined`, `null`, or an empty text to look for asks nothing.
- `sort` is a column, `"-price"` from the greatest. Rows that are equal keep the order of the table.
- Only what reads what changed runs again: a row is followed as one thing, a view is worked out again when a column it asks something of changed, or a value its function read, and never for another column.
- `table.column("price")` is the typed array of a column of numbers. Write what you want in it, then call `table.changed("price")`.
- `persist` saves a table with its store, and `$subscribe()` is told of its changes.

The time of one question on a million rows, in milliseconds (Windows, 24 threads, 2026-12-23). The third column has no JIT, as on iOS:

| | Array of objects | Table | Table, no JIT |
|---|---|---|---|
| `price < 100` | 7.1 | 0.6 | 0.7 |
| search in the titles | 31.7 | 2.6 | 3.1 |
| sort by price | 252 | 24 | 24 |
| sort by title | 436 | 133 | 129 |
| sum of a column | 6.1 | 0.3 | 0.3 |

The order of a column is kept until the column changes, so a search over a sorted table takes 3 to 4 ms at each key typed. Filling the table with a million objects takes 250 ms.

## With NML 1 and NSS

- A level of the tree is created by the templates when it has a directive (`{{ }}`, `:`, `@`, `n-`, `ref`) or a `<script setup>` or an NML 2 component, and everything under it too. Any other level is created as before: an NML 1 application doesn't go through the templates.
- In a template, the other attributes are what they always were: `id`, `class`, `style`, the attributes of the elements, and the NML 1 forms `on:click="..."` and `js:attr="..."`. `getElementById()` works.
- NSS doesn't change: classes from the `<nss>` of the application, inline `style="width: 10, height: 4"`.
- A plain `<script>` (in `<assets>`) still runs as before and can use what the elements have. `<script setup>` is only for the templates.
- The old components of the framework (`.nc` files with `<layout>` and a `<script>` exporting a class of `lib/Component.js`) keep working: a `<component>` is an NML 2 component when it has a `<template>` or a `<script setup>`.
- NML is XML: attributes without value (`<script setup>`, `n-else`, `n-slot:x`, `disabled`) are read as `"true"`; `<script setup="">` works too.
