# hello

The smallest examples of nidium, one feature each. Every file is short, with a comment on its important lines.

Frontend examples (a window, run from the root of the sources with `bin\nidium.exe`, or double click the `.nml`):

- [hello.nml](hello.nml): a text in a window, centered with the flexbox.
  `bin\nidium.exe demos\hello\hello.nml`
- [hello-button.nml](hello-button.nml): a `<ui-button>` that counts its clicks with a `ref()` and a `computed()` label.
  `bin\nidium.exe demos\hello\hello-button.nml`
- [hello-canvas.nml](hello-canvas.nml): a rectangle, a circle and a text drawn on a 2D canvas.
  `bin\nidium.exe demos\hello\hello-canvas.nml`
- [hello-webgl.nml](hello-webgl.nml): one triangle, with a WebGL context and two shaders.
  `bin\nidium.exe demos\hello\hello-webgl.nml`
- [hello-shader.nml](hello-shader.nml): a shader that swaps the colors of what an element draws.
  `bin\nidium.exe demos\hello\hello-shader.nml`
- [hello-transform.nml](hello-transform.nml): a `<ui-button>` turned by 15 degrees (`rotate = 15`) that still counts its clicks.
  `bin\nidium.exe demos\hello\hello-transform.nml`

- [hello-nml2.nml](hello-nml2.nml): a counter with NML 2 templates: `{{ count }}`, `@press` and an `n-if` line after 3 clicks.
  `bin\nidium.exe demos\hello\hello-nml2.nml`
- [hello-component.nml](hello-component.nml): a single-file component ([hello-card.nc](hello-card.nc)) with a prop and a default slot, used twice.
  `bin\nidium.exe demos\hello\hello-component.nml`

- [hello-file.nml](hello-file.nml): write a file, read it back, and show its size and mtime (`File`, `File.statSync()`).
  `bin\nidium.exe demos\hello\hello-file.nml`
- [hello-db.nml](hello-db.nml): a counter saved in a database (`DB`): it keeps its value across runs.
  `bin\nidium.exe demos\hello\hello-db.nml`

- [hello-clipboard.nml](hello-clipboard.nml): a text and a button that copies it with `document.setPasteBuffer()`.
  `bin\nidium.exe demos\hello\hello-clipboard.nml`
- [hello-raf.nml](hello-raf.nml): a ball moved by `requestAnimationFrame()`, stopped and started with `cancelAnimationFrame()` by a button.
  `bin\nidium.exe demos\hello\hello-raf.nml`
- [hello-transform-hover.nml](hello-transform-hover.nml): a card that turns and grows under the mouse (`scale`, `rotate`, `originX`), found by `mousemove` on its parent.
  `bin\nidium.exe demos\hello\hello-transform-hover.nml`
- [hello-import.nml](hello-import.nml): a `<script setup>` that imports a component (`hello-import/badge.nc`) and JSON (`hello-import/info.json`).
  `bin\nidium.exe demos\hello\hello-import.nml`

Server examples (no window, run with `bin\nidium-server.exe`):

- [hello-server.js](hello-server.js): an HTTP server on `http://127.0.0.1:8080` that answers "hello".
  `bin\nidium-server.exe demos\hello\hello-server.js`, then `curl http://127.0.0.1:8080/` (stop it with Ctrl+C).
- [hello-module.mjs](hello-module.mjs): an ES module that imports a named and a default export from
  [hello-module-lib.mjs](hello-module-lib.mjs), and prints them.
  `bin\nidium-server.exe demos\hello\hello-module.mjs`
- [hello-http.js](hello-http.js): a client request from the server side, fetching `http://example.com/` and printing the status.
  `bin\nidium-server.exe demos\hello\hello-http.js`
- [hello-ws.js](hello-ws.js): a WebSocket server and client in one script, echoing a message on `ws://127.0.0.1:8090/`.
  `bin\nidium-server.exe demos\hello\hello-ws.js`
- [hello-thread.js](hello-thread.js) is server-side: it counts primes in a `Thread` (progress messages, result in `oncomplete`) while the main thread keeps a timer running.
  `bin\nidium-server.exe demos\hello\hello-thread.js` (it keeps running after the result: stop it with Ctrl+C).
