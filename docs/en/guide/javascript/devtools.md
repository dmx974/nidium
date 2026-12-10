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

What opens can follow, after a comma (or alone): `edge` (the default), `nidium` (the inspector of nidium, `tools/inspector`, in a new nidium) or `noopen` (nothing: a tool connects by itself). `--inspect=9300,noopen`, `--inspect=nidium`. The environment variable `NIDIUM_INSPECT_OPEN=edge|nidium|none` overrides it.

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

The **Sources** panel lists the scripts the application loaded, in their folders: the framework (`src/Embed`) and the application. They can be read and searched, and the application debugged:

- breakpoints (a click on a line number, or Ctrl+B), conditional ones, and the `debugger` statement. A breakpoint set before its script is loaded is placed when it loads;
- when paused: the call stack, the scopes of each frame (Local, Closure, Block, Script, Global) with their values, the console and the hover of a variable evaluate in the selected frame;
- resume (F8), step over (F10), step into (F11), step out (Shift+F11), continue to here, pause (it stops at the next JS that runs: an idle application has none until a timer, an event or a frame), deactivate the breakpoints, pause on exceptions (caught or not).

While paused, nidium only answers DevTools: the window isn't drawn and gets no events, timers wait (they don't run all at once afterwards), and the title of the window says `(paused in the debugger)`. On Windows the window isn't marked as not responding. A pause in a frame (in a `requestAnimationFrame()` callback, the layout or a `paint()`) prints a warning in the console: changing the elements from the console then may break the frame; `document.inFrame` tells it. The highlight of the Elements panel and the edits of the tree and of the styles are refused until the application resumes. Closing DevTools resumes the application.

## Profiling the JavaScript

nidium samples the stack of the JavaScript of the main thread, and gives what it saw as a CPU profile (the format of V8, `.cpuprofile`): the Profiler domain of the protocol (`Profiler.start`/`stop`, `setSamplingInterval`). The Performance panel of the DevTools of a JavaScript target (`js_app.html`, the one of Node) records with it: the flame chart, Bottom-up and Call tree, with the time of each function and of each of its lines. The Performance panel of the default window (`devtools_app.html`) asks for a trace (the Tracing domain) and shows nothing yet.

A thread wakes up at each interval (1 ms by default, 100 µs at least; Windows doesn't wake a thread up more often than every 0.5 ms) and asks the engine to stop the JavaScript at its next check (a loop, a call), where the stack is recorded. A sample taken while no JavaScript runs is `(garbage collector)` during a collection, `(program)` during a frame of nidium (layout, drawing) or when JavaScript ran but ended before it could be stopped, and `(idle)` when the loop waits. A long native call made by the JavaScript (a big `readFileSync()`) is counted in the function that called it. The functions are the ones of SpiderMonkey's stack: a function compiled inline in another one still has its own frame. Only the main thread is profiled (not the `Thread`s nor the audio thread), and the scripts of the debugger (`RemoteDebug.js`, `RemoteInput.js`) are left out: their time goes to their caller.

What it costs: nothing while it doesn't record (no thread; the engine never stops). Recording at 1 kHz, about 5 to 10 µs per sample for a stack of 20 functions, 30 µs for 120: 0.5 to 1 % of the time of a busy loop of 22 nested calls, 3 % with 120. Mission Control (`demos/showcase/mission-control`, 2.4 ms of JavaScript per frame) and Reel (0.5 ms) run their frames in the same time with and without it (within the noise of the measure, 2 %).

The same profiler is a module for the applications and the tests, in both products:

```javascript
const Profiler = require("Profiler");
Profiler.start(1000);           // the interval, in µs. false if a profile is already being recorded
work();
const profile = Profiler.stop(); // null if nothing was recorded
// {startTime, endTime, interval, frames: [{functionName, url, lineNumber, columnNumber}],
//  parents, nodeFrames, samples, timestamps}: times in µs, lines and columns from 1
```

`frames` are the places the samples saw (where each function was, not where it starts), `parents[node]` and `nodeFrames[node]` describe the tree of the stacks (the node 0 is the root), and each sample is a node, with its time. `RemoteDebug.cpuProfile()` makes a profile of the protocol of it.

The times are the ones of `performance.now()`, in microseconds (its milliseconds times 1000), so a profile lines up with the `now` of the frame records. A profile can also run all the time and be read while it runs: `Profiler.start(1000, {ring: 10})` keeps only the samples of the last 10 seconds, and `Profiler.take(since)` gives the ones after `since` (the `endTime` of the previous one) without stopping; the frames and the nodes keep their numbers from one take to the next. Over the protocol, `Nidium.profilerStart({interval, ring})` and `Nidium.profilerTake({since})` do the same (the inspector of nidium uses them), and `Profiler.stop` ends such a profile.

## What doesn't work

- Changing a variable from the Scope panel, restarting a frame, and editing a script live.
- The JS run by DevTools itself (an evaluation in the console, a getter expanded) never pauses, and neither do the scripts of the debugger (`RemoteDebug.js`, `RemoteInput.js`).
- Stepping goes from statement to statement; a step out stops at the next statement of the caller, not right after the call.
- Debugging threads (`Thread`) and the audio thread.
- The Network, Memory and Application panels show nothing, and the Performance panel only with `js_app.html` (see Profiling).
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

## The nidium inspector

`tools/inspector` is a debugger written with nidium itself, for what the DevTools of a browser don't show: the canvases, the frames, the stores. It connects to the same port as DevTools (both can be connected at once):

```sh
bin\nidium.exe tools\inspector\index.nml
```

It connects to `ws://127.0.0.1:9223/` (resolved through `/json/list`). A click on the LINK area, or TARGETS in the radial menu, scans the ports 9222 to 9240 and lists the applications to choose from.

The inspector only uses `Runtime.evaluate`: it installs an agent in the application (`tools/inspector/agent.js`, `globalThis.__nidiumAgent`), which answers in JSON and is polled every 50 ms. The agent wraps `console`, the timers, `requestAnimationFrame()`, `requestPaint()`, the `paint()` of the classes that paint in JS, `Canvas.prototype.emit`, `HTTP.prototype.request` and `WebSocket.prototype.send` to see what the application does; `__nidiumAgent.dispose()` puts them back.

The panels:

- **Element tree** and **node**: hovering an element highlights it in the application (margin, padding, content), a click selects it. Its box model, its layout (Yoga) and paint styles, its props and the properties of its canvas are shown; a click on a value edits it live (Up/Down change a number, Shift by 10), "+ add a property" adds a style.
- **Hologram**: each canvas of the application as a plane in depth, by depth in the tree or by order of composition. Planes flash when their element asks to be painted, the parts of the window the last frame drew are drawn under the stack. Drag to turn it, the wheel to zoom, Shift + wheel to spread the planes, a click selects.
- **Frame stream**: one bar per frame over the last 4 seconds, the time of each step stacked (JS, layout, layerize, composition, draw, flush, events, and the `paint()` of the elements), with the frames drawn, partly drawn or skipped, the area drawn and the repaints. Hovering a bar gives the details of the frame; a click on a frame pauses the stream and opens its x-ray, a click elsewhere resumes.
- **Views of the middle panel**: tabs in its title (or Ctrl+1 to Ctrl+5) switch between the hologram, the sound, the GPU, the memory and the profiler.
- **Sound**: for an application that uses `require("Sound")`. The level of the output (peak, RMS, gain reduction of the master), its spectrum (16 bands), the time of the blocks of the audio thread against the time a block lasts, the voices, the loops that play with their parameters as they are set, and over 10 seconds what was asked (hits, ui sounds, notes, loops started and stopped, ambience, score), one lane per bus. The agent wraps the calls of the module and reads the reports of its engine (`Sound.onmeter()`): what was started before the inspector connected has no name.
- **GPU**: the steps of the frames that are the GPU's (the wait for the frame before last, the drawing of the window, the flush of Skia), then a card per WebGL canvas: its time on the GPU per frame (WebGL 2, with `EXT_disjoint_timer_query_webgl2`), its draw calls, vertices, clears, program switches, texture and buffer uploads, and shader compilations. The agent wraps the methods of the WebGL contexts only while this view is shown.
- **Memory**: the JS heap over 30 seconds with the slices of the garbage collector under it (and a red line where a collection freed memory), then what the canvases own, from `document.getMemoryStats()`: the window, the surfaces (and why a canvas of the framework has one instead of recording: pixels read, a blend mode, a shader...), the records and their cached images, the framebuffers of WebGL and the surfaces left in the cache by destroyed canvases, the biggest first (hovering a row highlights its element, a click selects it). On the right, the textures and renderbuffers of each WebGL canvas, grouped by size and format: the agent sees them from the calls made since it was installed, so a texture created before the inspector connected only appears once it's bound and uploaded again.
- **Profiler**: a flame chart of the main thread, sampled by nidium at 1 kHz (`Nidium.profilerStart`, a rolling profile of 12 seconds, read with `Nidium.profilerTake`): time goes right, each function under the one that called it, on the clock of the frames, which are drawn above it (a click on one opens its x-ray). Where no JS runs it shows IDLE, NIDIUM (the frames of nidium: layout, painting, drawing) and GC. On the right, the functions that cost the most in the time shown (their own time and their total), and the share of JS, of the agent of the inspector (its wrappers, shown apart), of nidium, of the GC and of idle. The wheel zooms, a drag moves back in time (the view stays as it is until LIVE), a click on a function zooms on it. The sampler starts when the view is first shown and runs until STOP or the end of the link, so coming back to the view shows the last 12 seconds.
- **Frame x-ray** (in place of the hologram): what ran between the frame before and the end of the frame clicked. The steps of nidium on top, the JS below them as an icicle (each callback under the one that called it: `requestAnimationFrame()`, timers, events emitted, the `paint()` of each element), then the callbacks that cost the most (their own time, their total, how many calls, and the file and line that gave them to `setTimeout()`...). The wheel zooms, a drag moves, Left/Right go to the frame before/after, a click on a `paint()` selects its element, Esc or BACK closes it. The agent keeps 6 seconds of callbacks while recording; pausing keeps the 4 seconds of the stream.
- **Telemetry**: frames per second, work per frame, share of the frames drawn and of the window drawn again, and graphs of the JS, paint, repaints, damage, canvases changed, garbage collection and size of the heap.
- **Event stream**: the input (clicks, keys, wheel), the events emitted by the elements, the actions and mutations of the stores, the HTTP requests (a bar from the request to the response) over the last 10 seconds.
- **Store time travel**: every mutation and action of the stores (`Store.onEvent()`), with the state after each. Dragging the playhead puts the stores back in that state in the application; LIVE goes back to the last one.
- **Console**: the logs of the application, and a REPL evaluated in it, with previews of the objects (expandable), history and completion (Tab).

Modes, in the top bar or the radial menu (Ctrl+K or a right click): PICK (a click in the application selects the element under it), HEAT (paints over the application the time spent on each element, paint and repaints in ms per second), REC (pauses the recording of the frames). Ctrl+P finds an element by name.

The steps of the frames, the damage and the garbage collection come from `document.getFrameRecords(sinceFrame)`: the records of the last 600 frames that ran, the ones after the frame number `sinceFrame`:

```js
document.getFrameRecords(last).forEach(r => {
    // r.frame, r.now (start of the frame, in the clock of performance.now()), r.t (the same in the monotonic clock of nidium), r.wait (waited for the GPU just before r.t, OpenGL builds; 0 with Metal), r.js, r.layout, r.layerize, r.comp, r.draw, r.flush, r.events (ms),
    // r.gpu (OpenGL builds: from the first to the last command of the frame on the GPU, in ms, the moments it waits for the CPU included; absent until it's known, 2 or 3 frames later),
    // r.drawn, r.partial, r.pixels, r.damage ([x, y, width, height, ...] in pixels of the window),
    // r.composed, r.changed (canvases of the composition, and the ones whose content changed),
    // r.gcMs (garbage collection since the previous record), r.heap (bytes of the JS heap)
});
```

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
