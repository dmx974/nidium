# Reactive platform: components, signals, stores, toolchain, agents

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

Status: design, 2026-12-10. Companion of [[NSS-NML-Engine]] (the native element engine this builds on) and [[MasterRoadmap]].

## The philosophy

nidium rebuilds what the browser became in 30 years, without its legacy: no DOM to stay compatible with, no CSS cascade to emulate, no VDOM to work around a slow DOM, no bundler to work around a slow module loader. Keep what proved itself (flexbox, components with scoped styles, signals, single file components, ES modules, HMR, the Composition API that millions of developers know), and give each layer a native engine with one coherent API:

- **Reactive by design, day one**: an element property, a style, a text, a list, a store are all reactive values. No `requestPaint()`, no manual `addEventListener` to keep a view in sync.
- **Familiar**: the template syntax and the composition API of Vue 3, the stores of Pinia. A Vue developer writes a nidium component in an hour. The differences are where Vue is limited by the browser.
- **Native where it pays**: the work between a state change and pixels (propagation, bindings, style, layout, paint, composition) runs in C++, batched once per frame. JS runs the application logic, not the plumbing.
- **Tooling is the runtime**: the dev server, the hot reload, the TypeScript stripping and the packaging are in `nidium` itself, not a Node toolchain beside it.
- **Agents are first class users**: a built-in MCP server sees the UI as a semantic tree and drives it with virtual pointers, like a person would.

## Why 50x is possible (where Vue + Chrome spend the time)

| Step after `count.value++` | Vue 3 in Chrome | nidium |
|---|---|---|
| Propagation | Proxy traps or signals in JS (Vapor: alien-signals, fast) | native graph, same algorithm |
| Update of the view | VDOM diff (Vapor: direct DOM calls through bindings) | compiled bindings write native properties, no JS |
| DOM / CSSOM | every write crosses the DOM bindings, invalidates style | no DOM: a property of a `CanvasHandler` |
| Style | selector matching, cascade, recalc of the subtree | compiled shared styles, only the changed element |
| Layout | the whole document layout engine | incremental Yoga on the dirty subtree |
| Paint & composite | display lists, raster, compositor thread | native box painting, damage only |
| GC | VDOM nodes, closures, wrappers | no VDOM, lazy wrappers, native records |

The signal algorithm itself is already ~ns in JS (alien-signals): moving it to C++ is not the gain by itself. The gain is that the sinks (element properties, styles, text, list children) are native, so a change goes from the signal to the pixels without entering JS, and that every step after it is incremental.

## Gate R0: what was measured (2026-12-23, Windows, with the JIT)

| | JS | Through C++ |
|---|---|---|
| `ref.value` read | 6–7 ns | 18 ns (native accessor) |
| a property set | — | 25 ns (native setter), 150 ns (`el.style.x = v`) |
| a number compared and written in memory both sides share | 2 ns | — |

**Decision: the graph of the signals stays in JS, and what is native is given many things at once.** Under a JIT a native graph would be read three times slower than the one in JS, and two thirds of the script time of a heavy frame were already natives called one by one. Without a JIT (iOS) the graph in JS costs more: a native one is worth another measure there, once what is below is done.

Done on 2026-12-23: signals that cost four times less, the bindings of a component and of the rows of a `n-for` compiled together (`Blocks.js`), the boxes given in one call (`Canvas.applyBoxes()`), moves without a layout, vertices written by several threads, stores that copy nothing while nobody asks, tables in C++ (`table()` of `Store`), templates and styles checked with the types of their script. The user changes nothing in their code for any of it but the tables. [The results](../../../benchmarks/README.md#results).

What a frame of the reactive wall still costs, in ms: JS 5.9, layout 1.3, list of what shows 3.7, composition 0.9, drawing 4.4, flush 1.5. Where the next factor is, in this order:

1. **The list of what shows (`layerize()`) is only made again where something changed.** 3.7 ms, whatever moved.
2. **Moves and texts by the batch**, as the boxes: `left`, `top` and the text of a node are still one native call each.
3. **Pure expressions as a native program over the columns of a list**: `{{ row.price }}`, `row.on ? a : b`. A row that changes then costs no JS. It's what iOS needs most.
4. **The vertices of what didn't move stay in the GPU**, by chunks.
5. **The drawing in a thread of its own**, from a list the main thread doesn't touch: the frame is then the longest of the two halves, not their sum. Last, since it changes who owns the graphics context.

Compiling TypeScript, NSS and NML ahead was measured too: 16 ms at most of the start of Tern (300 ms), 3 ms of the boilerplate. Its use is to tell the mistakes before the application runs, which `nidium check` and `nidium build` do, not speed.

## 1. Reactive core (native signals)

A graph in C++ (`Core/Reactive`): `State`, `Computed`, `Effect` nodes, push-pull with coloring (clean / check / dirty), glitch free, lazy computeds, batched writes. Same semantics as the TC39 Signals proposal and alien-signals, so a port of their test suites checks it.

JS API (module `nidium`, also on the global for scripts):

```js
import { ref, computed, watch, watchEffect, batch, untrack, effectScope } from "nidium";

const count  = ref(0);                    // State
const double = computed(() => count.value * 2);
watch(double, (v, old) => console.log(v));
count.value++;                            // batched: watchers run once, before the next frame
```

- `ref`/`computed`/`watch` are the Vue names on purpose. `signal()`/`.get()`/`.set()` aliases for the TC39 style.
- Reading `.value` from JS: a getter with `JSJitInfo` (the way Firefox exposes the DOM), inlined by Ion: no native call on the fast path. **Gate (phase R0)**: a JS benchmark against alien-signals; if the native graph reads slower from JS, the JS computeds keep a JS-side graph and only the native sinks live in C++.
- `reactive(obj)`: deep reactivity. Objects get a native shape (accessors from their keys, like a class), not a `Proxy`; `Proxy` only for keys added later. Arrays are `ReactiveList` (see 4).
- Flush order per frame: computeds (pull), native bindings, then `watch` with `flush: "post"` after the layout (they can read the new geometry). `nextTick()` resolves after it.

Every element property is a signal sink: `el.style.width = w` (a ref) binds it. `el.width` stays assignable as today.

## 2. Components and templates (NML 2)

The `.nc` single file component already exists (`<nss>`, `<layout>`, `<script>`, slots). It becomes the Vue SFC of nidium:

```html
<component name="todo-list">
    <nss version="2">
        .item { height: 32; gap: 8; &:hover { backgroundColor: $surfaceHover } }
    </nss>
    <template>
        <section class="list">
            <input n-model="draft" @submit="add()"/>
            <div n-for="todo in store.visible" :key="todo.id" class="item" @click="store.toggle(todo.id)">
                <checkbox :checked="todo.done"/>
                <span>{{ todo.title }}</span>
            </div>
            <span n-if="store.remaining == 0">All done</span>
        </section>
    </template>
    <script setup>
        import { ref } from "nidium";
        import { useTodos } from "./stores/todos.js";

        const props = defineProps({ title: String });
        const store = useTodos();
        const draft = ref("");

        function add() { store.add(draft.value); draft.value = ""; }
    </script>
</component>
```

- Directives: `{{ }}`, `:prop`, `@event` (with `.stop`, `.once`), `n-if/n-else-if/n-else`, `n-show`, `n-for` with `:key`, `n-model`, `ref="name"`, slots (named, scoped). The NML 1 forms (`on:click`, `js:attr`) stay aliases.
- `<script setup>` with `defineProps`, `defineEmits`, `defineExpose`, lifecycle `onMounted`, `onUnmounted`.
- **Compiled, not interpreted**: the NML compiler (C++, rapidxml) turns a template into a *template program*:
  - the static part: a prototype subtree of handlers with their compiled styles, instantiated by one native clone (no JS per element);
  - a binding table `[node, property, expression]`: a binding is a native effect;
  - expressions that are pure (members, arithmetic, comparisons, ternary, string concatenation, known helpers) are compiled to a small native expression bytecode: updating `{{ todo.title }}` never enters JS. Others are JS functions of the component scope.
  - event handlers are delegated: one listener per template root, with the index of the row, not a closure per row.
- **Lazy wrappers**: an element gets its JS object only when something asks for it (`ref`, a handler that reads `e.target`, a query). A list of 10k rows is 10k native handlers and a few JS objects.
- Compiled once per component, cached on disk by the toolchain (see 5).

## 3. Stores (Pinia)

```js
import { defineStore } from "nidium";

export const useTodos = defineStore("todos", {
    state: () => ({ items: [], filter: "all" }),
    getters: {
        visible:   (s) => s.filter == "all" ? s.items : s.items.filter(t => t.done == (s.filter == "done")),
        remaining: (s) => s.items.filter(t => !t.done).length,
    },
    actions: {
        add(title)  { this.items.push({ id: crypto.randomUUID(), title, done: false }); },
        toggle(id)  { const t = this.items.find(t => t.id == id); t.done = !t.done; },
    },
    persist: "user://todos",    // LevelDB (Core/DB), loaded before the first frame
    shared:  true,              // readable from Threads, writes are messages applied once per frame
});
```

The setup form (`defineStore("id", () => { const x = ref(0); return { x } })`) works too.

Native store (`Core/Store`): the state is a tree of native records and `ReactiveList`s, which gives for free:

- snapshots (structured clone without walking JS objects), `$patch`, `$reset`, `$subscribe`;
- time travel and an action log (devtools, MCP, tests replaying a session);
- persistence (`persist`), with writes batched per frame;
- sharing with `Thread`s: a thread reads an immutable snapshot and sends patches; no lock in JS;
- later: synchronization between processes or machines (a CRDT of the records).

## 4. Lists

`ReactiveList` (native) records its operations (`push`, `splice`, `sort`, `move`...). An `n-for` over it applies the operations to the children directly: O(changes), no diff. Over a plain array (or a computed producing a new array) the keyed diff runs in C++ (longest increasing subsequence, as Vue and ivi). Rows have no JS object (see lazy wrappers). Virtualization is an attribute: `<list :items="rows" virtual itemHeight="32">`.

## 5. Toolchain: `nidium dev`, `nidium pack` (our Vite)

The runtime is the dev server: no Node process, no WebSocket between them.

- `nidium dev app/`: watches the files (ReadDirectoryChangesW, FSEvents, inotify) and hot reloads in place:
  - a `.js` module: the slice of the module graph that imports it is evaluated again (`JSModuleLoader` knows the graph), with `import.meta.hot` (`accept`, `dispose`) as in Vite;
  - a component: its instances are rebuilt, their state kept (the state of a component lives in a native store keyed by its place in the tree);
  - NSS: styles recompiled and applied, nothing reloaded;
  - an error shows an overlay with the source location, the application keeps running.
- TypeScript and JSX: stripped/transformed natively by oxc (Rust, already needed by the SpiderMonkey build), at load time, cached by content hash. `.d.ts` of the whole API generated from `docs/*.py`: autocompletion in any editor.
- `nidium pack app/`: one archive with the precompiled bytecode (SpiderMonkey stencils, `JS::EncodeStencil`), the compiled templates and styles, the assets: startup without parsing anything.
- `nidium create my-app`: a template (store, two components, tests, `.d.ts`, `CLAUDE.md` for agents).
- npm packages: `node_modules` resolution already works; any ESM package without DOM runs.

## 6. Agents: built-in MCP server and virtual pointers

`nidium --mcp app/` (stdio, for an agent that starts the app) or `<mcp>true</mcp>` in `<meta>` (streamable HTTP on localhost, with a token printed at startup).

- **Semantic tree**: role, name, text, value, state, bounds, id, actions of every element (from the element types, `role=` and `label=` attributes). The same tree will feed the accessibility APIs of the systems (UI Automation, NSAccessibility, AT-SPI).
- **Virtual pointers**: each agent gets its own pointer (id, color, name), drawn by the compositor above the application (not in its tree). Its events are injected in `InputHandler` like real ones: move, hover, press, drag, wheel, with the same `e.target` and `layerX/Y`. Several agents can act at once. Keyboard and text input too.
- Tools: `ui.tree`, `ui.query(selector)`, `ui.screenshot(element?)`, `pointer.move/click/drag/scroll`, `keyboard.type/press`, `ui.waitFor(condition)` (no sleeps), `js.eval`, `store.get/patch/history`, `console.read`, `perf.frameStats`, `nss.get/set`, `app.reload`.
- The same pointers are the API of the tests (`Tests.pointer.click(el)`): the frontend tests stop calling `element.emit()`, and a session recorded by a person or an agent replays as a test.

## 7. One coherent API

- One module `nidium` for everything an application imports (`ref`, `defineStore`, `defineComponent`, `window`, `Canvas`, `File`, `HTTP`...), the globals stay for the scripts of NML 1.
- Names: Vue/Pinia names where the concept is the same, Web names where the platform has one (`fetch`, `URL`, `TextEncoder`), nothing nidium-specific when a standard exists.
- Every property of an element is the same in NML (`width="10"`), NSS (`width: 10`), JS (`el.style.width = 10`), a binding (`:width="w"`) and MCP (`nss.set`).
- Errors say what to do: the element, the file and line of the template, the property.

## 8. Benchmarks and targets

`tests/bench-ui/jfb`: the operations of js-framework-benchmark (create 1k rows, replace, update every 10th row, select, swap, remove, create 10k, append 1k, clear), measured to the frame that shows them. Compared with Chrome running Vue 3.6 (Vapor) on the same machine.

| Operation | Goal against Chrome + Vue |
|---|---|
| Update every 10th row, select a row | 50x (the browser spends it in style, layout, paint) |
| Create 1k / 10k rows | 10-20x (native clone of the template, lazy wrappers) |
| Memory of 10k rows | 20x less |
| Startup of a packed app | < 50 ms to the first frame |

Each phase publishes its numbers in this file.

## 9. Phases

Native element engine first ([[NSS-NML-Engine]] phases 1-3): reactivity only pays off if what it updates is cheap.

- **M1 — MCP + virtual pointers + semantic tree** (early: every later phase is tested by agents through it)
- **R0 — Signals**: native graph, `ref/computed/watch`, the TC39 / alien-signals tests, the JS read gate
- **R1 — Bindings**: element properties and styles as sinks, flush per frame, `watch` post layout
- **R2 — NML 2 templates**: compiler, template programs, expression bytecode, delegated events, `n-for` keyed diff, lazy wrappers; `jfb` benchmark
- **R3 — Stores**: `defineStore`, native records, `ReactiveList`, persistence, threads, history
- **T1 — `nidium dev`**: watcher, HMR of modules, components and NSS, error overlay
- **T2 — TypeScript / JSX** (oxc), `.d.ts`; **T3 — `nidium pack`** (stencils), `nidium create`
- **A1 — Accessibility** of the systems from the semantic tree

NSS 1, NML 1 and the current JS API keep working through all of it: the new syntax is opt-in per file (`<template>`, `<script setup>`, `<nss version="2">`), and the regression tests of NSS 1 (`tests/jsunittest/NSS.js`) run at each phase.

## Open questions

- The signal graph in C++ against a JS graph: decided by the R0 gate, not by principle.
- Expression bytecode against JS functions compiled with the component: measure both on `jfb`.
- `reactive()` without `Proxy`: objects that get keys later stay on the slow path; is a warning in dev mode enough?
