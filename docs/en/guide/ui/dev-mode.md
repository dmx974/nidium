---
description: The dev mode of nidium, hot reload of the files of an application
---

# The dev mode (hot reload)

In the dev mode, nidium watches the files of the application and applies what changes while it runs, as Vite does for the web: a component is swapped and keeps its state, styles are applied again, and the application is loaded again only when a script changes. A syntax error is shown over the application, with the file and the line.

It works with any NML; the swap of components is the one of the single-file components of [NML 2](nml2.md). It is written in JavaScript (`src/Embed/lib/HotReload.js`). The demo `demos/basics/hot-reload` is made to try it (see its README).

## Turning it on

In the `<meta>` of the NML:

```xml
<meta>
    <title>My application</title>
    <dev>true</dev>
</meta>
```

Or with the `--dev` argument, for any application:

```
nidium.exe path/to/index.nml --dev
```

The console then prints `[hot] dev mode : watching 3 file(s)`, and a line for each change it applies (`[hot] card.nc : <x-card> remount, 2 instance(s)`).

## What is watched

- the NML of the application;
- the files its `<script src>`, `<component src>`, `<nss src>` and `<style src>` name (relative to the NML);
- what these scripts and components `require()` or `import` with a relative path (`require("./store")`, `require("../lib/api.js")`, `import Card from "./card.nc"`, `import theme from "./theme.nss"`, `import("./lazy.js")`), and what those files load in turn.

The files are polled every 250 ms with `File.statSync()`: a file is read again only when its modification time or its size changed, and something is done only when its content did.

## What a change does

| The file | What changes | What happens |
|---|---|---|
| a component (`.nc`) | its `<template>` or its `<script setup>` | Every live instance is created again: its props stay, the refs and the reactive objects of its setup with the same name keep their value, its slots are given again. The element itself stays (same object, same place, same listeners of the parent). `onUnmounted()` then `onMounted()` run. |
| a component (`.nc`) | only its `<nss>` | The instances are restyled: nothing is created again. |
| the NML | only the content of its `<nss>` blocks | The new styles are given to the live elements. No reload. |
| a `.nss` file | anything | The same: where it was imported (the application, or the components whose setup imports it) and where an `<nss src>` loaded it. A reload when nothing uses it. |
| the NML | anything else (the layout, `<meta>`, a script) | The application is loaded again (`document.run()`). |
| a script (`.js`, `.json`) | anything | The application is loaded again. |

A reload starts the application from the beginning: its state is lost, as when it is started by hand. Only the swap of components keeps the state.

A component swap keeps a value when the new setup declares the same name with the same kind: `const count = ref(0)` before and after keeps the count, a `reactive({...})` keeps its object. A renamed variable starts again from its initial value, a `computed` is computed again.

## Errors

Before applying a change, the file is checked: the JavaScript of a script, of an inline `<script>` and of a `<script setup>`, the content of each `<nss>`, and the markup of an NML or a `.nc`. When the check fails:

- an overlay (drawn in `UI.layer()`, above the application) gives the file, the line and the message, for example `greeting.nc:16` and `SyntaxError: missing ) after argument list`;
- the same line is printed in the console;
- nothing is applied: the application keeps running with the previous version.

Fix the file: the overlay goes away and the change is applied. Several broken files are listed together.

The line counts from the top of the file: for a `<script setup>` of a `.nc`, it's the line in the `.nc`. An error in the markup of an NML or a `.nc` gets its line from `NML.parse(text, error)`, which fills `error` with `{ line, message }` (an application can use it too).

## Limits

- A property removed from an NSS class stays on the elements that had it, until the next reload: the new styles are merged over the old ones. A style given by a `:prop` binding is overwritten by a restyle that sets the same key, until the binding runs again.
- An ES module (`import`/`export`) isn't checked before the reload: its errors are the ones the engine reports when it loads it.
- The markup is checked by `NML.parse(text, error)`, which gives the line where the parser stopped: for an attribute or a tag that isn't closed, it can be further down than the mistake. Tags closed in the wrong order (`<view></section>`) aren't errors for the parser.
- What a script loads by other means (`File.read()`, a path built at run time, `<img src>`) isn't watched.
- A component declared inline in the NML (a `<component name>` block in it) is part of the NML: changing it reloads the application. Put it in a `.nc` file to get the swap.
- The polling runs the JavaScript of the dev mode 4 times a second, which costs a little layout work each time (nothing is drawn when nothing changed): turn the dev mode off in production.

## From JavaScript

```js
const HotReload = require("HotReload");
HotReload.start({ nml: "index.nml", files: ["extra.nc"], interval: 250 });
HotReload.files();      // what is watched
HotReload.errors();     // [{ path, line, message }]
HotReload.check();      // poll once now: [{ path, what }], what being "components", "styles", "reload" or "error"
HotReload.stop();
```

`HotReload.reload` is the function a reload calls (`document.run()` of the NML by default): an application can replace it, to save its state first for example.
