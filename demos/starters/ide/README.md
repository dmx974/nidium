# Forge, a code editor starter

A small code editor (in the spirit of the popular desktop code editors), with generic names, built on the nidium UI kit and its `<ui-code-editor>`.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Left: the file tree of the project (folders open and close, the open file is highlighted). A click opens a file.
- Center: the tabs of the open files (a dot when modified, the close button on the active or hovered tab) and one `<ui-code-editor>` per open file, so each keeps its caret, scroll and undo history.
  - Colors from `UI.highlight()` (js, css, json, html, cpp, sh), line numbers, the current line, indent guides, the matching bracket, a blinking caret.
  - Mouse selection (drag, Shift+click, double click for a word, triple click or the gutter for lines), the wheel, the scroll bar.
  - Shift+arrows, Ctrl+arrows (words), Home / End, Page Up / Down, Tab / Shift+Tab (indent the selected lines), auto indentation on Enter, brackets and quotes by pairs, Ctrl+Z / Ctrl+Y, Ctrl+D (duplicate the line), Ctrl+C / X / V (the clipboard of the system, `document.setPasteBuffer()` / `getPasteBuffer()`; without a selection, the line).
  - Ctrl+F: the find bar (matches highlighted in the text and on the scroll bar, Enter / Shift+Enter, F3, Escape).
- Bottom: a fake terminal. `help`, `ls`, `cat`, `open`, `run` (runs a JavaScript file of the project: its imports are rewritten, `console.log` prints in the terminal), `grep`, `wc`, `bench` (opens a generated file of 10 000 lines), `clear`, `history`. Up / Down for the history.
- The panes are two nested `<ui-resizable>`: drag the handles.
- Status bar: the line and column of the caret, the size of the selection, the number of lines, the language.
- Ctrl+P (or the search box of the title bar) opens the command palette (`UI.command`) over the files. Ctrl+S saves the file in memory, Ctrl+W closes it, Ctrl+Tab goes to the next tab.

The files are in memory (`files.js`): nothing is written on disk.

## Files

- `index.nml`: the layout (NSS) and the logic (open files, tabs, palette, terminal commands).
- `forge.js`: the components `ui-forge-tree`, `ui-forge-tabs`, `ui-forge-terminal`, `ui-forge-status`, and `ui-forge-search`.
- `files.js`: the sample project and the generator of the big file.

## Notes

- Only the visible lines of an editor are painted: a file of 10 000 lines scrolls at the refresh rate (the paint of a frame takes less than 1 ms). The colors of a line are cached, and the state at the start of each line (in a block comment, in a template string) is computed once, up to the last visible line.
- `<ui-code-editor>` emits `input` after each change (nidium already fires `change` on layout changes) and `cursor` with `{ line, column }` (1-based); read the text with `editor.value`.
- Test without the keyboard: `window._ontextinput({ val: "x" })` types in the focused editor, `window.emit("keydown", { keyCode: 13 })` sends a key, `window.simulateMouse()` drives the mouse.
