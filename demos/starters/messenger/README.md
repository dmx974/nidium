# Parley, a messenger starter

A chat application in the spirit of the popular messengers, with generic names, built on the nidium UI kit.

```sh
bin\nidium.exe demos\starters\messenger\index.nml
```

## What it shows

- Left column: search (filters by name), 30 conversations (avatar with initials, online dot, last message cut with an ellipsis, time, unread badge), the selected one highlighted with a tween.
- Chat pane: header (`<ui-avatar>`, name, status that becomes "typing..."), day separators, bubbles left and right with times and read ticks (one grey tick when sent, two blue when read), composer (`<ui-input>` and `<ui-button>`).
- Sending (Enter, or the button) appends the bubble with a slide-in animation and scrolls to the bottom. About 200 ms later a "typing..." indicator shows, and a fake reply arrives after 1.2 s (the sent message turns read). A reply to a conversation that is no longer open raises its unread badge.

## Files

- `index.nml`: the layout (NSS) and the logic (selection, sending, search, scrolling).
- `parley.js`: the data (a `reactive()` store, generated conversations and messages) and three components defined in an `<assets>` script: `ui-parley-row` (a conversation), `ui-parley-msg` (a bubble or a day separator, measured from its wrapped text) and `ui-parley-typing`.

## Notes for your own app

- Rows and bubbles paint themselves (`UI.Component`, `paint()`): a few hundred of them cost nothing, and the animation is a `tween()` asked from `paint()`.
- The engine lays out the rows added to a `<ui-scroll-area>` on the next frame: set `area.scroller.content` (the height you know) and scroll after a short `setTimeout` (`scrollBottom()` in `index.nml`).
- Test without the mouse: `input.onText("hi")`, `input.onKeyDown({ keyCode: 13 })`, and `window.simulateMouse("click", x, y, 1)` with `UI.bounds(el)` for the position.
