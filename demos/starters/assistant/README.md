# Muse, an AI assistant starter

A chat UI for an AI assistant with generic names, built on the nidium UI kit. There is no model: the replies are canned and streamed word by word.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Sidebar: conversations grouped by date (Today, Yesterday, Last week), a New chat button and a search field that filters by title and by content.
- Thread: every reply is a `<ui-markdown>` (headings, lists, tables, quotes, highlighted code blocks); the user's messages are bubbles. An empty chat shows suggestion chips that send a prompt.
- Streaming: a reply grows by one to three words per tick (the speed follows the model picker) with a blinking dot at its end. The send button becomes a Stop button while it streams, and Stop keeps what was written.
- Scrolling: the thread is a `<ui-scroll-area>` with `stickToBottom`, so it follows the stream. Scroll up and it stops following, and a "Jump to bottom" pill appears above the composer.
- Composer: `ui-muse-composer`, a `<ui-textarea>` subclass that grows from 1 to 8 lines with its text. Enter sends, Shift+Enter adds a line. An attach button adds file chips (click a chip to remove it), and a `<ui-select>` picks the model.
- Actions on hover: Copy, Retry (regenerates the last reply with another canned answer) and thumbs up / down (a toggle) show under the reply the mouse is over.

## Files

- `index.nml`: layout (NSS), messages, streaming and the sidebar logic.
- `muse.js`: the canned replies and conversations, `ui-muse-conv-row` and `ui-muse-composer`, in an `<assets>` script.

## Notes

- Copy puts the reply in the system clipboard (`document.setPasteBuffer()`) and flashes a check mark. Stub it in automated runs: it is the user's real clipboard.
- Containers made with `UI.create("stack")` apply their props in a microtask, which overwrites styles set right after: use a plain element (`box()` in `muse.js`) for a flex container built in JS.
- A hidden section (`display: "none"`) that holds components can leave a stray painted dot: the empty state is removed from the tree and added back instead.
- Streaming rebuilds the markdown of the reply at each tick (about every 70 ms), which is fine for replies of a few screens.
