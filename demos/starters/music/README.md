# Tempo, a music player starter

A music app with generic names. There is no audio on Windows yet: playback is a clock that advances the position, and the spectrum is generated from the time.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Left: a `<ui-sidebar>` with the navigation and 6 playlists (selecting one opens it).
- Center: the playlist page: a hero with a generative cover and a tinted background, Play and Shuffle buttons, and a track table (number, cover, title and artist, album, duration). A hovered row shows a play icon, the playing row is highlighted with an animated equalizer glyph (it freezes low when paused), liked tracks show a heart. A double click on a row (or a click on its number) plays it.
- Right: the "now playing" panel (hidden under 1100 px): a large cover, title, an animated spectrum visualizer, and lyrics-like lines that scroll with the position (the current line is big and white).
- Bottom: the player bar: cover, title, like, shuffle, previous, play/pause, next, repeat, a seek `<ui-slider>` with the times, mute and a volume slider. Space toggles play.
- Playback: the end of a track plays the next one of the queue (shuffle picks a random one, repeat loops the queue). The frame loop (`tick()`) only runs while playing, the visualizer repaints only while it moves.
- The state is a `reactive()` store: `queue`, `current`, `position`, `playing`, `shuffle`, `repeat`, `volume`, `liked`.

## Files

- `index.nml`: layout (NSS) and logic (playback, queue, handlers).
- `tempo.js`: the data (80 generated tracks, 6 playlists), `drawCover()` and the components `ui-cover`, `ui-track-head`, `ui-track-row`, `ui-lyrics`, `ui-spectrum`.

## Notes

- NSS `padding` (the shorthand) is ignored: use `paddingLeft`, `paddingTop`...
- A span in a column takes its width from NSS (`width`), set one when the text is long.
- Test without the mouse: `window.handleKey({ keyCode: 32 })`, and `window.simulateMouse("click", x, y, 1)` with `UI.bounds(el)`; two clicks within 450 ms on a row make a double click.
