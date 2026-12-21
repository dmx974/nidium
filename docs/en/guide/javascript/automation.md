---
description: Drive a nidium application from scripts and AI agents with a virtual mouse and keyboard, captures of the window and its element tree, from a shell or through MCP
---

# Automation: driving an application from tools and agents

A nidium application can be driven without the real mouse and keyboard of the machine. A script, a test or an AI agent clicks, types, reads the tree of elements and captures the window, while the user keeps working: the window stays behind the other windows and never takes the focus.

There are three layers, each built on the one before:

| layer | what it is | for |
|---|---|---|
| `window.simulateMouse()`, `simulateKey()`, `simulateText()`, `captureWindow()` | functions of the application itself | tests written in JS (`tests/jsunittest/Mouse.js`, `Keyboard.js`) |
| `--control` | a WebSocket of JSON commands in the application (`src/Embed/lib/RemoteInput.js`) | any tool, in any language |
| `tools/nidium-mcp` | a command line tool (`ctl.js`) and an MCP server (`server.js`) | shells, scripts and AI agents |

## In the application: simulated input

These functions give the application events as if they came from the system: the same path, the same events.

```js
window.simulateMouse("click", 120, 40);          // "move", "down", "up", "click", "dblclick"
window.simulateMouse("wheel", 120, 300, 0, 200);  // deltaX, deltaY in pixels: a positive deltaY scrolls down
window.touch("start", 1, 120, 40);                // a finger of a touch screen: "start", "move", "end", "cancel"
window.touch("end", 1, 120, 40);                  // the second argument tells the fingers apart
window.simulateKey("press", 13);                  // "down", "up" or "press" (down then up), a DOM keyCode
window.simulateKey("down", 65, { shift: true, ctrl: false, alt: false, meta: false, location: 0, repeat: false });
window.simulateText("héllo");                     // typed text: the "keypress" event and window._ontextinput
const png = window.captureWindow();               // an ArrayBuffer with a PNG of what the window shows
window.captureWindow("shot.png");                 // or a file, in a directory the application can write
```

- Coordinates are in the window, in CSS pixels. A mouse event reaches the canvas under it at the next frame, with bubbling and drags.
- `touch()` gives a finger as a touch screen does: the `finger` event of the window at once (the pointer and touch events of a standard document), the mouse the first finger makes at the next frame, and what scrolls under a finger that moves.
- `simulateKey()` fires the `keydown` and `keyup` events of `window` and the legacy `_onkeydown`/`_onkeyup` callbacks. The text a key types isn't part of it: `simulateText()` gives it, as a keyboard gives both.
- The simulated keyboard holds its modifiers: after `simulateKey("down", 16)` (Shift), the keys and the mouse events have `shiftKey` until `simulateKey("up", 16)`. A Shift+click is a Shift down, a click and a Shift up.
- While the application is driven this way, the real mouse (its wheel included) and the real keyboard are ignored until 1 s after the last simulated event (`simulateMouse()`, `simulateKey()`, `simulateText()`), so a user passing the cursor over the window doesn't move a hover, nor scroll it: Windows gives the wheel to the window under the cursor, even behind the others.
- `captureWindow()` reads the surface of the window back, it doesn't capture the screen: it works for a window behind others. Its size is in device pixels. With OpenGL the picture is the one the last frames drew: give a change a frame or two (`requestAnimationFrame()`).

## The control channel: --control

```
nidium index.nml --control
nidium index.nml --control=9400
```

Run either command in the NML folder. The first selects a free port between 9330 and 9429. The second requests port 9400. nidium prints `[control] ws://127.0.0.1:PORT` on stdout once it listens. With `NIDIUM_BACKGROUND=1` in its environment, the window opens behind the others and never becomes active: use it for anything automated.

A message is a JSON object, as in the protocol of the DevTools: `{ "id": 1, "method": "Nidium.click", "params": { "selector": "#save" } }` gives `{ "id": 1, "result": {...} }`, or `{ "id": 1, "error": { "message": "..." } }`.

| method | params | result |
|---|---|---|
| `Nidium.click` | `x, y` or `selector`, `button` (`left`, `middle`, `right`), `count` (2: a double click) | `{ x, y }` |
| `Nidium.move` | `x, y` or `selector` | `{ x, y }` |
| `Nidium.drag` | `from: [x, y]` or `fromSelector`, `to: [x, y]` or `toSelector`, `steps` (10) | `{ from, to }` |
| `Nidium.wheel` | `x, y` or `selector`, `deltaX`, `deltaY` | `{ x, y }` |
| `Nidium.key` | `key`: `"Enter"`, `"Escape"`, `"ArrowLeft"`, `"F5"`, `"a"`, `"Ctrl+Shift+Z"`... or `keyCode`; `type` (`press`, `down`, `up`) | `{}` |
| `Nidium.type` | `text` (a newline presses Enter) | `{}` |
| `Nidium.capture` | `path` (optional) | `{ data }`: a base64 PNG, or `{ path }` |
| `Nidium.eval` | `js`: an expression or statements, a promise is awaited | `{ type, value }` |
| `Nidium.tree` | `selector`, `depth` (optional) | `{ tree }`: `{ tag, id, class, rect, text, hidden, children }` |
| `Nidium.find` | `selector` | `{ elements: [{ tag, id, rect, visible, text }] }` |
| `Nidium.waitFor` | `selector` (a visible match) or `js` (a true value), `timeout` (5000 ms) | `{ ok, elapsed }`, or an error |
| `Nidium.info` | | `{ title, width, height }` |
| `Nidium.pointers` | `show` (optional) | `{ show, pointers: [{ name, x, y }] }` |
| `Nidium.quit` | | `{}` |

The methods that move the mouse wait for the next frame before they answer: what they caused is laid out when the next command runs.

The methods of the DevTools protocol that tools such as Puppeteer use are there too: `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Page.captureScreenshot` and `Runtime.evaluate`. With `--inspect` (see [Debugging with DevTools](devtools.md)), all of these methods are also served on the DevTools port: one port for the DevTools and the automation.

### Selectors

Where `x, y` are expected, a `selector` gives the center of an element instead:

| selector | matches |
|---|---|
| `#save` | the element whose `id` is `save` |
| `ui-button` | a tag |
| `.primary`, `ui-button.primary` | a class, with or without a tag |
| `text=Save` | the deepest element whose text, label, title, value or placeholder contains `Save` (case ignored) |
| `ui-button:text=Save` | the same, with this tag |

The first visible match is used. Some components draw their parts themselves: the tabs of `<ui-tabs>`, the rows of a list drawn on one canvas. Their parts are hidden elements, or not elements at all, and a selector can't reach them: give coordinates, read from the tree or from a capture.

## From a shell: ctl.js

`tools/nidium-mcp/ctl.js` (Node 22 or later, no dependency) launches instances and sends them commands. Each command is a process: it can be used from any shell or script.

```sh
node tools/nidium-mcp/ctl.js launch demos/basics/todo-nml2/index.nml   # prints the id: todo-nml2-k3f9
node tools/nidium-mcp/ctl.js tree todo-nml2-k3f9
node tools/nidium-mcp/ctl.js click todo-nml2-k3f9 "#new"
node tools/nidium-mcp/ctl.js type todo-nml2-k3f9 "Buy milk"
node tools/nidium-mcp/ctl.js key todo-nml2-k3f9 Enter
node tools/nidium-mcp/ctl.js wait todo-nml2-k3f9 "text=Buy milk"
node tools/nidium-mcp/ctl.js shot todo-nml2-k3f9 todo.png
node tools/nidium-mcp/ctl.js quit todo-nml2-k3f9
```

`launch` always starts nidium with `NIDIUM_BACKGROUND=1` and `--control`, on a free port, and waits until the channel answers. `--width` and `--height` resize the window, `--dev` turns the [dev mode](../ui/dev-mode.md) on.

The tree is printed one element per line, with its rectangle in the window, which is what the mouse commands take:

```
view.page [0,0 480x520]
  span.title [30,20 420x30]
    textnode "Todo"
  section.row [30,62 420x38]
    ui-input#new [30,62 240x38] "What needs doing?"
    ui-button [278,65 48x32] "Add"
```

The other commands: `move ID X Y`, `drag ID X0 Y0 X1 Y1`, `wheel ID X Y DY`, `find ID SELECTOR`, `eval ID JS`, `logs ID [lines]`, `list`, `attach PORT`, `call ID METHOD JSON` (any method of the channel), and `quit all`. `node ctl.js` alone prints them. The exit code is 1 on error, with the message on stderr.

## For AI agents: the MCP server

`tools/nidium-mcp/server.js` is an MCP server: stdio, protocol 2025-06-18, no dependency. The `.mcp.json` at the root of the repository registers it as `nidium` for Claude Code. Elsewhere, configure a stdio server that runs `node tools/nidium-mcp/server.js`.

| tool | arguments |
|---|---|
| `nidium_launch` | `nml`, `width`, `height`, `show_pointers`, `dev` (all but `nml` optional): returns the id |
| `nidium_list` | the running instances |
| `nidium_attach` | `port`: an instance started elsewhere with `--control=PORT` |
| `nidium_click` | `id`, `x, y` or `selector`, `button`, `count` |
| `nidium_move` | `id`, `x, y` or `selector` |
| `nidium_drag` | `id`, `x0, y0, x1, y1` or `from_selector`, `to_selector`, `steps` |
| `nidium_wheel` | `id`, `x, y` or `selector`, `delta_x`, `delta_y` |
| `nidium_key` | `id`, `key` (`"Enter"`, `"Ctrl+A"`...), `type` |
| `nidium_type` | `id`, `text` |
| `nidium_screenshot` | `id`: the window as an image |
| `nidium_tree` | `id`, `selector`, `depth`, `all` (the hidden elements too) |
| `nidium_eval` | `id`, `js` |
| `nidium_wait` | `id`, `selector` or `js`, `timeout` |
| `nidium_logs` | `id`, `lines`: the end of its stdout and stderr |
| `nidium_quit` | `id` |

A session usually goes: `nidium_launch`, `nidium_tree` (or `nidium_screenshot`) to see the application, the mouse and keyboard tools to use it, `nidium_wait` for what should appear, `nidium_screenshot` to check, and `nidium_quit`.

## Several agents, one application or each its own

The instances are known to every `ctl.js` and every MCP server of the machine: each one has a file in `%TEMP%\nidium-mcp` (its id, process, port, NML and log files; `$TMPDIR/nidium-mcp` elsewhere, or `NIDIUM_MCP_STATE`). An agent can drive the instance another one launched (`nidium_list`, then its id), and the instances of a finished process are forgotten by the next `list`.

- **Each its own:** every agent launches its instance. They are separate processes and windows, nothing is shared.
- **One together:** the agents use the same id. Each MCP session has its own virtual pointer, named after its client (`claude-code-x3f`); `ctl.js` uses `ctl`, or the name given by `--pointer`.

The application has one mouse: a pointer moves it, so a hover follows the last pointer that moved, and each click first moves the mouse to the position of its own pointer. Two agents typing at the same time type in the same focused element: share the work by parts of the application, not by keystrokes.

### Seeing the pointers

With `show_pointers` (`nidium_launch`), `--show-pointers` (`ctl.js launch`, or nidium itself), `NIDIUM_SHOW_POINTERS=1` in the environment of the MCP server, or `Nidium.pointers` with `{ "show": true }` at any time, each pointer is drawn over the window as a small cursor with its name, in its own color. They let the mouse through them, are left out of the tree, and appear in the captures: a capture shows where each agent is.

## Safety

The control channel listens on 127.0.0.1 only, and has no authentication: any process of the machine can drive the application and run JS in it, with the rights of the application. Only use `--control` for applications under development or test, as `--inspect`.

Use `NIDIUM_BACKGROUND=1` for anything automated (`ctl.js` and the MCP server always do): a window in front of the user's would take their keyboard. Never drive a nidium window with the real mouse or keyboard events of the system (`SendInput`, AppleScript): they move the user's cursor and go to whatever window has the focus.
