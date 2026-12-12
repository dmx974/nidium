# Hot reload (the dev mode)

Edit the files of a running application and see the change at once, as with Vite on the web. The dev mode is written in JS: `src/Embed/lib/HotReload.js`.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

It is on with `<dev>true</dev>` in the `<meta>` of the NML (this demo has it), or with the `--dev` argument. The console prints `[hot] dev mode : watching 3 file(s)`.

Try it: click "Say hello" a few times, then, while the application runs:

- **Edit `greeting.nc`** (its text, its `<nss>` colors, its code). The component is defined again and the live card is swapped: its props, its slots and the refs of its setup (`count`) keep their value. A change of its `<nss>` alone only restyles the card: nothing is created again.
- **Edit the `<nss>` of `index.nml`** (the `color` of `title`, for example). The styles are given again to the live elements, without a reload.
- **Edit `app.js`**, or anything else in `index.nml`. The application is loaded again (`document.run()`). The state is lost: "Hellos" goes back to 0.
- **Make a syntax error** (remove a `)` in the `<script setup>` of `greeting.nc`). An overlay shows the file, the line and the message, and the running application doesn't change. Fix the file: the overlay goes away and the change is applied.

What is watched: the NML, the files its `<script src>`, `<component src>` and `<nss src>` name, and what these scripts `require()` with a relative path (`./x`, `../y`). They are polled every 250 ms (`File.statSync()`: a file is only read when its modification time or its size changed).

Limits:

- A style removed from an NSS class stays on the elements that had it until the next reload: the new styles are merged over the old ones.
- An ES module (`import`/`export`) isn't checked before the reload: its error is the one the engine prints when it loads it.
- An error in the markup of an NML or of a `<template>` is shown without its line (the parser prints it in the console).
- What a script loads otherwise (`File.read()`, a path built at run time) isn't watched.
