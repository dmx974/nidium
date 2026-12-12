# Parley, a messenger starter

A chat application in the spirit of the popular messengers, with generic names, built on the nidium UI kit.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Left column: search (filters by name), 30 conversations (avatar with initials, online dot, last message cut with an ellipsis, time, unread badge), the selected one highlighted with a tween.
- Chat pane: header (`<ui-avatar>`, name, status that becomes "typing..."), day separators, bubbles left and right with times and read ticks (one grey tick when sent, two blue when read), composer (`<ui-input>` and `<ui-button>`).
- Sending (Enter, or the button) appends the bubble with a slide-in animation and scrolls to the bottom. About 200 ms later a "typing..." indicator shows, and a fake reply arrives after 1.2 s (the sent message turns read). A reply to a conversation that is no longer open raises its unread badge.

## Files

- `index.nml`: NML 2: a `<script setup>` of a few lines (scroll bookkeeping, `send()`), the layout with `n-for` over `chats.filtered` and `chats.items`, `n-model` on the search and the draft, `{{ }}` in the header.
- `store.js`: `defineStore("parley")`: the generated conversations and messages, getters (`current`, `filtered`, `items` with the day separators, `statusText`) and actions (`select()`, `send()` with the fake reply).
- `parley.js`: three components that paint themselves, fed by props: `ui-parley-row` (a conversation; emits `pick`), `ui-parley-msg` (a bubble or a day separator, measured from its wrapped text) and `ui-parley-typing`.

## Notes for your own app

- Rows and bubbles paint themselves (`UI.Component`, `paint()`): a few hundred of them cost nothing, and the animation is a `tween()` asked from `paint()`.
- The engine lays out the rows added to a `<ui-scroll-area>` on the next frame: set `area.scroller.content` (the height you know) and scroll after a short `setTimeout` (`scrollBottom()` in `index.nml`).
- Test without the mouse: `input.onText("hi")`, `input.onKeyDown({ keyCode: 13 })`, and `window.simulateMouse("click", x, y, 1)` with `UI.bounds(el)` for the position.
