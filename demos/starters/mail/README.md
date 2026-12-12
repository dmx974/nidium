# Relay, a mail client starter

A three pane mail client with generic names and 5 000 generated messages, built on the nidium UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Left: folders (Inbox with its unread count, Starred, Sent, Drafts, Archive, Trash), colored labels with their unread count, and a Compose button. `ui-relay-nav` paints everything and reads the store.
- Middle: the thread list is a `<ui-virtual-list>` (64 px rows, 5 000 messages, about 15 rows exist). Each row is painted by hand through `row.paintContent`: a check box, avatar, sender (bold when unread, with the thread size), subject, snippet, time, label dots and a star. Clicks on the check box and the star are told apart in `onPointerDown`. The search box filters on sender, subject and text, the title checkbox selects the first 50, and a bulk toolbar (archive, delete, mark read) appears when something is checked.
- Right: the reading pane (`ui-relay-thread`). Every message of the thread is collapsed except the last, a click on a header opens or closes it; Reply and Forward open the composer with the quote, Archive, Trash and Star act on the thread.
- Compose: a floating window at the bottom right (it follows the window size) that minimizes to its title bar. The To field makes `ui-badge` chips on Enter, comma, semicolon or space (Backspace on an empty field removes the last one), then a subject and a `ui-textarea`. Send adds the message to Sent.
- Archive and Trash show a toast with Undo (`UI.toast(..., { action })`), and the next conversation opens, as in the real thing.
- Keyboard (when no text field has the focus): `j` / `k` next and previous, `e` archive (the checked ones, or the open one), `s` star, `c` compose, `r` reply, `/` search, `Delete` trash. Escape leaves a text field.
- State: a `reactive()` store (`Relay.store`: folder, label, query, current, a revision counter) and `watch()` that refreshes the list. The 5 000 messages are plain objects (not proxies) and call `Relay.bump()` after a change.

## Files

- `index.nml`: layout, compose logic, keys.
- `relay.js`: data generator (seeded), store, `ui-relay-nav`, `ui-relay-thread` and the row painter.

## Notes

- The text of a span is laid out when it is created: a span inside an element that starts hidden (the composer) wraps at its first space, hence the non-breaking space in the title.
