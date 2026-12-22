# nidium-mcp: drive nidium applications from agents

An MCP server and a command line tool to use a nidium application without the real mouse and keyboard: a virtual mouse and keyboard, captures of the window, the tree of its elements, and JS. The windows are started with `NIDIUM_BACKGROUND=1`: the user doesn't see them and they never take the focus (invisible on Windows, never shown on macOS and Linux), so the user can keep working on the machine.

Node 22 or later (it has `WebSocket`), no npm dependency. The guide page is [docs/en/guide/javascript/automation.md](../../docs/en/guide/javascript/automation.md).

## How it works

`nidium.exe app.nml --control[=PORT]` opens a control channel: a WebSocket on 127.0.0.1 (a free port when none is given) that takes JSON commands. It prints `[control] ws://127.0.0.1:PORT` on stdout. The channel is `src/Embed/lib/RemoteInput.js`. It gives the events to the application through `window.simulateMouse()`, `window.simulateKey()` and `window.simulateText()`, the same path as the events of the system. Captures are read back from the surface of the window (`window.captureWindow()`), not from the screen, so they work while the window is behind others.

`core.js` launches the instances and keeps one file per instance in `%TEMP%\nidium-mcp` (pid, port, NML, log files). Every MCP server and every `ctl.js` on the machine sees the same instances: several agents can drive one instance together, or each can drive its own.

## From a shell: ctl.js

```sh
node tools/nidium-mcp/ctl.js launch demos/basics/todo-nml2/index.nml   # prints the id, e.g. todo-nml2-k3f9
node tools/nidium-mcp/ctl.js tree todo-nml2-k3f9                         # one line per element, with its rectangle
node tools/nidium-mcp/ctl.js click todo-nml2-k3f9 "#new"                 # or X Y
node tools/nidium-mcp/ctl.js type todo-nml2-k3f9 "Buy milk"
node tools/nidium-mcp/ctl.js key todo-nml2-k3f9 Enter                    # "Ctrl+A", "Backspace", "Shift+Tab"...
node tools/nidium-mcp/ctl.js shot todo-nml2-k3f9 out.png
node tools/nidium-mcp/ctl.js eval todo-nml2-k3f9 "window.title"
node tools/nidium-mcp/ctl.js quit todo-nml2-k3f9                         # or: quit all
```

Run `node ctl.js` alone for every command (`move`, `drag`, `wheel`, `find`, `wait`, `logs`, `list`, `attach`, `call`). The exit code is 1 on error. `--pointer NAME` names the virtual pointer of the command.

## As an MCP server

`.mcp.json` at the root of the repository registers it for Claude Code (project scope): `node tools/nidium-mcp/server.js`, stdio, protocol 2025-06-18.

| tool | what it does |
|---|---|
| `nidium_launch(nml, width?, height?, show_pointers?, dev?)` | starts nidium in the background, returns the instance id |
| `nidium_list`, `nidium_attach(port)` | the running instances; uses one started elsewhere with `--control=PORT` |
| `nidium_click(id, x, y \| selector, button?, count?)` | a press and a release (`count: 2`: a double click) |
| `nidium_move`, `nidium_drag(id, x0, y0, x1, y1)`, `nidium_wheel(id, x, y, delta_y)` | the other mouse actions |
| `nidium_key(id, key)` | a key with its modifiers: `"Enter"`, `"Ctrl+Z"` |
| `nidium_type(id, text)` | typed text, in what has the focus (click an input first) |
| `nidium_screenshot(id)` | the window as an image |
| `nidium_tree(id, selector?)` | the elements: `tag#id.class [x,y wxh] "text"` |
| `nidium_eval(id, js)` | runs JS in the application, returns its value as JSON (promises are awaited) |
| `nidium_wait(id, selector \| js, timeout?)` | waits for a visible element or a condition |
| `nidium_logs(id, lines?)` | the last lines of its stdout and stderr |
| `nidium_quit(id)` | closes it |
| `nidium_typecheck(path?)` | runs `tools/nidium-ts/check.js --json` and returns structured TypeScript diagnostics |
| `nidium_test(suite?, project?, frontend?)` | runs a project's tests via `nidium-cli` or `tests/jsunittest` via `nidium-server` / `nidium --frontend` |
| `nidium_build(project, targets?, noCheck?)` | builds a Nidium project via `tools/nidium-cli/nidium.js build` |

Each MCP session has its own virtual pointer, named after the client. With `show_pointers` (or `NIDIUM_SHOW_POINTERS=1` in the environment of the server, or `--show-pointers` given to nidium), each pointer is drawn over the window as a small labelled cursor. The cursors let the mouse through them. The application still has one mouse: a hover follows the last pointer that moved, and each click first moves the mouse to its own position.

## Coordinates

`x` and `y`, and the rectangles of `nidium_tree`, are in the window as `nidium_screenshot` shows it, with the title bar the framework draws above the application (`<titlebar>nidium</titlebar>`, the default on Windows). The application doesn't have that bar in its own coordinates: what `nidium_eval` reads there (`el.__top`, `getDimensions().atop`, the `y` of a mouse event, `window.innerHeight`) is `window.contentTop` less. Add `window.contentTop` to a place the application gives before clicking there. It's 0 without such a bar.

## Selectors

`"#id"`, `"tag"`, `".class"`, `"tag.class"`, `"text=Save"` (the deepest element whose text, label or title contains it, case ignored), and `"ui-button:text=Save"`. The first visible match is used, at its center. Some components draw their parts themselves (the tabs of `<ui-tabs>`, the items of a list drawn on one canvas): their parts are hidden elements or none at all. Use coordinates for them: from `nidium_tree`, or from a screenshot.

## The protocol of the control channel

A message is `{ "id": 1, "method": "Nidium.click", "params": { "x": 10, "y": 20 } }`. The answer is `{ "id": 1, "result": {...} }` or `{ "id": 1, "error": { "message": "..." } }`. The methods are listed at the top of `src/Embed/lib/RemoteInput.js`:

- `Nidium.*`: `click`, `move`, `drag`, `wheel`, `key`, `type`, `capture`, `eval`, `tree`, `find`, `waitFor`, `info`, `pointers` and `quit`.
- From the Chrome DevTools Protocol: `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Page.captureScreenshot` and `Runtime.evaluate`.

`RemoteInput.register(handle)` gives all of them to another server.
