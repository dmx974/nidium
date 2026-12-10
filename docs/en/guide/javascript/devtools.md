---
description: Inspect a nidium application with the DevTools of Chrome or Edge, see its logs, evaluate JavaScript and edit its styles live
---

# Debugging with DevTools

A nidium application speaks the protocol of the DevTools of Chrome and Edge: the console of the application (its logs, its errors, evaluation), its tree of elements with their styles, and its scripts, in the DevTools window of the browser. This is also the way to see the logs of an application started from the desktop: on Windows, `nidium.exe` has no console.

It is written in JavaScript (`src/Embed/lib/RemoteDebug.js`), and only loaded when it is turned on: an application that doesn't use it pays nothing.

## Turning it on

With the `--inspect` argument, for any application:

```
nidium.exe path/to/index.nml --inspect
nidium.exe path/to/index.nml --inspect=9300
```

nidium listens on `127.0.0.1:9223` (or the given port) and opens the DevTools window itself. The NML comes first: `--inspect` follows it.

Or in the NML, for an application you are working on:

```xml
<application debug="true">
```

nidium then listens on `127.0.0.1:9223` without opening a window: open it yourself, see below.

The console of nidium prints where it listens:

```
[DevTools] listening on ws://127.0.0.1:9223/devtools/page/b1e66027-9b8d-49ce-8a8d-d7eca48662ba : open devtools://devtools/bundled/devtools_app.html?ws=127.0.0.1:9223/devtools/page/b1e66027-9b8d-49ce-8a8d-d7eca48662ba
```

The end of the address is a random UUID, new at each run (see Safety).

## The DevTools window

With `--inspect`, nidium starts Microsoft Edge, or Google Chrome when Edge isn't installed, as a window of its own (app mode) showing DevTools:

- the browser runs on a profile of its own: `%LOCALAPPDATA%\nidium\devtools` on Windows, `~/Library/Application Support/nidium/devtools` on macOS, `~/.config/nidium/devtools` on Linux. Your own browser, its tabs and its extensions are not touched, and DevTools keeps its settings (panel, docking, theme) from one run to the next;
- a browser doesn't open a `devtools://` address given on its command line. So this one is started with `--remote-debugging-port=9322`, and its window loads the same frontend from `http://127.0.0.1:9322/devtools/`. That port only exists while the window is open;
- when the application starts again (closed and started again, `document.run()`, a reload of the [dev mode](../ui/dev-mode.md)), the window that is already open connects to the new run, where it was. No new window opens;
- when no browser is found, nidium prints the address to open by hand.

To open it by hand (with `debug="true"`, or on another machine with an SSH tunnel):

- in `edge://inspect` (or `chrome://inspect`), "Configure..." the address `127.0.0.1:9223`: the application is listed under Remote Target, with an "inspect" link;
- or paste the `devtools://` address printed by nidium in the address bar of Chrome or Edge. Typed there, the browser accepts it.

## What works

The **Console**:

- `console.log()`, `info()`, `warn()`, `error()`, `debug()`, `dir()`, `table()`, `trace()`, `assert()`, `count()`, `time()`/`timeEnd()`, `group()`/`groupEnd()` and `clear()`, with the file and the line of the call. Objects can be expanded, and are shown as Chrome shows them (`{a: 1, b: 'two'}`, `Array(3)`, `Map(1)`). They still go to the console of nidium too;
- the uncaught exceptions, with their stack, in red;
- the messages printed before DevTools connected: the last 1000 are kept, so the logs of the startup are there;
- evaluation at the global scope of the application: `let` and `const` stay from one line to the next, `await` works at the top level, and the values are shown as you type (only expressions without calls or assignments are evaluated before Enter);
- the command line API: `$0` (the element selected in the Elements panel, `$1` to `$4` the previous ones), `$_` (the last result), `$("id")`, `copy(value)` (to the clipboard), `inspect(element)`, `keys()`, `values()`, `clear()`.

The **Elements** panel:

- the tree of the elements of the application (`<application>`, then the NML: `<layout>`, the views, the text, the components and what they are made of). It follows the application: added and removed elements, changed texts;
- the highlight of the element under the mouse in the tree, drawn over the application window (margin, padding, content, and a label with its tag, id, classes and size), and the picker (the arrow at the top left), which selects the element clicked in the application;
- **Styles**: `element.style` gives the inline style of the element (its `style` attribute) and can be edited: a changed value, or a property added with a click in the braces, is applied at once (`width: 200`, `background-color: #ff0000`, `padding: 8`). Below are the NSS classes of the element (`box`, `page`), read only;
- **Computed**: every style of the element and its box (size, margin, padding);
- the attributes can be edited (double click), an element deleted (Delete key), and Ctrl+F searches the tree.

The **Sources** panel lists the scripts the application loaded, in their folders: the framework (`src/Embed`) and the application. They can be read and searched.

## What doesn't work

- **Breakpoints and stepping**: a breakpoint can be set but is never hit. Pausing the application means running a nested event loop while it is paused (to keep talking with DevTools), which nidium doesn't have.
- The Network, Performance, Memory and Application panels show nothing.
- The NSS classes can't be edited from the Styles panel: edit the element's own style, or the NSS file with the [dev mode](../ui/dev-mode.md) on.
- The inline `<script>` of an NML are named after the NML and their order (`index.nml#script-1`), and the ones of a component `component:<name>`: their lines count from the start of the script, not of the file.
- Units: nidium's sizes are numbers of pixels. `200px` is read as `200`; other units (`em`, `%` for a width...) are given as they are, as text.

## Safety

Whoever can connect to the WebSocket can run any JavaScript in the application, and from there any program on the machine. So, as Node does with `--inspect`:

- nidium only listens on `127.0.0.1` (other machines can't reach it), and only when it is asked to;
- the WebSocket is `ws://127.0.0.1:9223/devtools/page/<uuid>`, a random UUID of this run. Any other address is refused. It is printed by nidium and given by `http://127.0.0.1:9223/json/list`;
- a web page open in a browser can't guess the UUID, nor read `/json/list` (the browser doesn't give it the answer of another origin). `/json/*` only answers a request made to `127.0.0.1` or `localhost`, so that a domain of the web that resolves to `127.0.0.1` (DNS rebinding) gets nothing;
- the handshake is refused to the pages of the web anyway (an `Origin` header in `http` or `https`): only programs (no `Origin`), files (`file://`), the DevTools of the browser (`devtools://devtools`) and the DevTools window that nidium opens (`http://127.0.0.1:9322`) are accepted.

Don't distribute an application with `debug="true"`.

## Without DevTools

Any client of the [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/) can connect: Puppeteer, `chrome-remote-interface`, or a script. They find the address of the WebSocket as they do for Chrome, with the HTTP endpoints of the same port:

- `GET /json/list` (or `/json`): the application, with its `webSocketDebuggerUrl`, `devtoolsFrontendUrl`, `title` and `url`;
- `GET /json/version`: `{"Browser": "nidium", "Protocol-Version": "1.3", "webSocketDebuggerUrl": ...}`.

The methods of the automation of agents (`lib/RemoteInput.js`: `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Page.captureScreenshot` and the `Nidium.*` methods) are answered on the same WebSocket.

For example, with nidium-server:

```javascript
const http = new HTTP("http://127.0.0.1:9223/json/list");
http.on("response", (ev) => {
    const ws = new WebSocket(ev.data[0].webSocketDebuggerUrl);
    ws.onopen = () => {
        ws.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
        ws.send(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { expression: "document.canvas.getChildren().length" } }));
    };
    ws.onmessage = (ev) => console.log(ev.data);
});
http.request({ method: "GET" });
```

## The WebSocketServer of nidium

What this uses is available to any application (`WebSocketServer`):

- `server.onupgrade = (request) => ...`: called before the handshake with `{method, url, headers}` (the names of the headers in lower case); returning `false` (or throwing) refuses the connection with a `403`;
- `server.onopen = (client, request) => ...`: the same `request` is given as second argument;
- `server.onrequest = (request) => ...`: a request that doesn't ask for a WebSocket. Return a string (text), or `{status, headers, body}`; nothing gives a `404`. One request per connection;
- `WebSocketServer.randomUUID()`: a random UUID (version 4) from the generator of the system.
