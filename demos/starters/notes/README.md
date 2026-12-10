# Inkwell, a notes starter

A block based notes app (in the spirit of the popular wiki-style note tools), with generic names, built on the nidium UI kit.

```sh
bin\nidium.exe demos\starters\notes\index.nml
```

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
- The state is a `reactive()` store, saved after each change (400 ms debounce) in the `DB` of nidium (LevelDB, name `inkwell`; set `window.INKWELL_DB` before the assets to use another one). Delete the DB folder to get the sample pages back.

## Files

- `index.nml`: layout (NSS) and the editor logic (blocks, actions, preview, palette).
- `inkwell.js`: the data (sample pages, persistence) and the components `ui-ink-block`, `ui-ink-tree`, `ui-ink-outline`, in an `<assets>` script.

## Notes

- The code block is drawn by the block itself (monospace on a card), without syntax colors. `<ui-code-block>` could replace it for a read-only view.
- Test without the keyboard: `UI.focused().onText("x")` and `UI.focused().onKeyDown({ keyCode: 13 })`. After a key that moves the focus (Enter), wait a moment before the next one: the focus changes on the next tick.
