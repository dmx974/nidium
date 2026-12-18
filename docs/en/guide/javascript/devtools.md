---
description: Inspect a nidium application with the DevTools of Chrome or Edge, see its logs, evaluate JavaScript and edit its styles live
---

# Debugging with DevTools

A nidium application speaks the protocol of the DevTools of Chrome and Edge: the console of the application (its logs, its errors, evaluation), its tree of elements with their styles, and its scripts, in the DevTools window of the browser. This is also the way to see the logs of an application started from the desktop: on Windows, `nidium` has no console.

It is written in JavaScript (`src/Embed/lib/RemoteDebug.js`), and only loaded when it is turned on: an application that doesn't use it pays nothing.

## Turning it on

With the `--inspect` argument, for any application:

```
nidium index.nml --inspect
nidium index.nml --inspect=9300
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

A thread wakes up at each interval (1 ms by default, 100 µs at least; on Windows, under a millisecond it waits for the time of each sample without sleeping, the timers of the system being coarser, and a core is busy for as long as such a profile records) and asks the engine to stop the JavaScript at its next check (a loop, a call), where the stack is recorded. A sample taken while no JavaScript runs is `(garbage collector)` during a collection, `(program)` during a frame of nidium (layout, drawing) or when JavaScript ran but ended before it could be stopped, and `(idle)` when the loop waits. A long native call made by the JavaScript (a big `readFileSync()`) is counted in the function that called it. The functions are the ones of SpiderMonkey's stack: a function compiled inline in another one still has its own frame. Only the main thread is profiled (not the `Thread`s nor the audio thread), and the scripts of the debugger (`RemoteDebug.js`, `RemoteInput.js`) are left out: their time goes to their caller.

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

## The Nidium inspector

Press **F12** or **Ctrl+D** in a running application. To launch the inspector with a demo, run this command from the folder containing its NML file.

```sh
nidium index.nml --inspect=nidium
```

For an existing target, open the [inspector folder](../../../../tools/inspector/) and run `nidium index.nml --target=ws://127.0.0.1:9223/`. Ctrl+D and F12 reuse the inspector for that app. On Windows the shortcut brings its window forward even while the target is reloading. The inspector remembers its position, normal size and maximized state.

Ctrl+R replaces the application's JavaScript context and WebSocket. The native window keeps the port. The inspector retains the last image, discovers the new page through `/json/list`, and reinstalls its agent automatically. If you close the app and leave the inspector open, the next Nidium app started with the same Windows executable can reuse the waiting inspector. A separate explicit debug port takes precedence. Background tests and interactive apps use separate windows and preferences.

### From a pixel to the write that changed it

1. In **Elements**, click the arrow in the demo's preview. **Pick** (Ctrl+Shift+C) also lets you click directly in the target. The inspector reveals the element in the tree. Open **3D** to see it centred at its actual depth. Drag to rotate, scroll to zoom, Shift+scroll to spread the layers and use Reset for the whole scene.
2. In **Signals**, click the dot beside `size`. Change size in the target. The inspector arms a one-shot data breakpoint on this component's ref. Assigning the same value does nothing. A different value stops JavaScript **before** the write. Clicking the armed control cancels it. Refs changed internally via `trigger()` and in-place changes to objects are outside the scope of this breakpoint.
3. **Sources** shows the writer, the call stack and local variables. The first frame holds `previous` and `next`. **F8** pauses at the next JavaScript execution or resumes. Step with **F10**, **F11** and **Shift+F11**. Click line numbers to toggle ordinary breakpoints. Clicking the source row in Signals opens the generated setup of a component. Lines refer to SpiderMonkey's generated JavaScript, including the wrapper and any TypeScript transformation.
4. **Resume & compare** pins the last preview and resumes the target. Drag the divider over the two snapshots. Click the changed count to cycle through moved or resized canvases. The outline shows their old bounds and the label gives the geometry deltas. **Compare** can also pin an image manually. Elements requests up to 30 previews per second while the target changes. Only one capture and decode is in flight. The target scales the image before readback and skips unchanged frames. Each image and its layer list are requested together and may differ by a frame during animation.
5. Hover a bar under the preview to hold the visible frames, then click to open **X-Ray**. Choose **X-Ray peak** to inspect the most expensive active frame in the strip. The compositor map shows damage and the changed slots. Click a surviving canvas to return to its element. Left/Right moves between frames, Esc returns to telemetry. A JavaScript callback timeline covers recorded callbacks retained for the last six seconds.

### Working with the inspector

- **Ctrl+P** focuses the element filter or script filter. Match tags, `#id`, `.class` or text. Navigate the tree with the arrow keys. Use the buttons in the tree and property headers to collapse or restore those panes. Drag a divider to resize a pane, including Frames. The five theme controls at the top change the layout and the title bar. Ctrl+1 through Ctrl+9 and Ctrl+0 select the ten tabs. Connection state and timing live in the bottom status bar.
- **Styles** shows the box model and resolved properties. Type a Tailwind or NSS class to preview it. Edits to properties, writable signals and store values apply as you type. Use Up/Down to adjust numbers (Shift for 10), Enter to keep a change and Escape to restore the previous value. Changes affect the running instance. Signals includes versions and subscriber counts. Reading a lazy computed value does not force evaluation.
- **Heat** overlays repaints. The recording control stops or starts the trace. The pause control freezes measurements while the application continues to run. Use F8 in Sources to pause JavaScript itself.
- **Performance** includes telemetry, X-Ray, the sampling profiler, memory and GPU views. Click a row under Surfaces and Records to pin its details in Memory. Click it again to release it. Charts use target timestamps and a short display buffer to scroll between packets. The pipeline separates GPU wait from active work. A long pause at a breakpoint can appear in the frame that contains it.
- **System** reads host CPU and physical memory, process CPU, resident memory, I/O, page faults and handles through `require("OS").stats()`. **Nidium** reports frame and render stages, heap, caches, SFCs, template operations, stores and component counts. Select a row to inspect the instance with the most measured JS paint time in the last half-second, or the first instance if idle. These panels sample while visible, at approximately two samples per second. A dash indicates missing platform counters or an insufficient sampling interval.
- **Stores** edits state and restores recorded snapshots. **Router** inspects routes and navigates. **Console** displays logs and events, evaluates code in the running target or selected paused frame, and offers history and completion. **Audio** displays the output meter, spectrum, voices and audio events.

The inspector is itself a Nidium application. Its CDP client injects `tools/inspector/agent.js` in the target. The agent wraps callbacks, console and painting. Disconnecting the last native inspector removes the instrumentation, even when another CDP client stays connected. The image preview, per-component breakdown and profiler are demand driven.

### Engine measurements

- **Audio** uses reports from `Sound.onmeter()`. Sounds started before the connection may have no name.
- **GPU** reports WebGL draw calls, vertex counts, switches, uploads and shader compilations. WebGL 2 timing requires `EXT_disjoint_timer_query_webgl2`. WebGL draw hooks are active while the GPU view is open.
- **Memory** combines heap and GC history with records, surfaces, cached images and WebGL storage. Resources created before attachment become visible to the agent when bound and uploaded again.
- **CPU Profiler** samples the main thread at 1 kHz with `Nidium.profilerStart` and `Nidium.profilerTake`. Drag to move back in time, click a function to zoom and use LIVE to follow the target again. Leaving the view stops the sampler started by the inspector.

`document.getFrameRecords(sinceFrame)` returns records newer than the given number in a 600-frame buffer. Passing `true` as a second argument enables compositor details for the **next** 120 frames. The agent renews tracing during recording. `document.getFrameChanges(frame)` returns up to 64 changed slots, an empty array if unchanged, or `null` for expired and untraced frames. Each slot contains a canvas index, a kind, logical bounds including the antialiasing margin, and a bit mask.

| Bit | Change |
| --- | --- |
| 1 | Content or draw kind |
| 2 | Position |
| 4 | Opacity |
| 8 | Clip |
| 16 | Transform |
| 32 | Geometry or other composition state |
| 64 | Rebuilt list or different canvas at this slot |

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
