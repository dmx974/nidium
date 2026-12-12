# Inkwell, a notes starter

A block based notes app (in the spirit of the popular wiki-style note tools), with generic names, built on the nidium UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Left: a tree of pages. Folders open and close (an animated chevron), pages open on click, rows drag to reorder (and to move a page in or out of a folder), the `+` button creates a page (in the folder of the selected one) and focuses its title.
- Center: the page. The title and every block are `ui-ink-block`, a subclass of `UI.Textarea` (the editing of `<ui-input>`: caret, selection, mouse, wrapping) that paints itself as a paragraph, a heading (1 to 3), a to-do with an animated check mark, a bullet, a quote or a code block.
  - Enter splits the block at the caret (a bullet or to-do continues the list; Enter on an empty list item becomes a paragraph; Ctrl+Enter leaves a code block).
  - Backspace on an empty block removes it, at the start of a non-empty one it turns a list item into a paragraph, or merges a paragraph into the previous block.
  - Up and Down at the first or last line move to the neighbour block.
  - `/` on an empty block opens the type menu (`UI.menu`). Markdown shortcuts work too: `# `, `## `, `### `, `- `, `[] `, `> `.
- Toolbar: a breadcrumb and a Preview toggle that renders the page as markdown (`<ui-markdown>`).
- Right: the outline of the headings, a click scrolls to the block. It hides under 1000 px.
- Ctrl+K opens the command palette (`UI.command.bind`) to jump to a page, grouped by folder.
- The state is a store (`defineStore`, `store.js`), saved by the store itself (`persist`, in the shared `private://stores` database, key `inkwell`) after each change. Reset it with `new DB("private://stores").delete("inkwell")`.

## Files

This is the reference port of an imperative starter to NML 2 (templates, a store, imported components).

- `index.nml`: the template (`{{ }}`, `n-for`, `n-model`, `n-if`, `@event`) and the `<script setup>`: what the window decides (columns, outline), the focus and the menus. No `getElementById()` for the structure, no `watchEffect()` written to keep the elements up to date.
- `store.js`: the data (sample pages), its getters (the rows of the tree, the outline, the markdown, the breadcrumb) and its actions (split, merge, convert, move...), as a Pinia style store.
- `blocks.js`: `ui-ink-block` (a subclass of `UI.Textarea` that paints itself), `ui-ink-tree` and `ui-ink-outline`. They draw themselves (the right tool for an editor and a tree with drag), take their data as props and tell what the user did with events (`blockaction`, `open`, `toggle`, `move`, `jump`).

## Notes

- The code block is drawn by the block itself (monospace on a card), without syntax colors. `<ui-code-block>` could replace it for a read-only view.
- Test without the keyboard: `UI.focused().onText("x")` and `UI.focused().onKeyDown({ keyCode: 13 })`. After a key that moves the focus (Enter), wait a moment before the next one: the focus changes on the next tick.
