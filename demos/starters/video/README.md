# Streamline, a video platform starter

A video site in the spirit of the big ones, with generic names. There is no video decoding on Windows yet, so the thumbnails and the player are generated: gradients, drifting shapes and a headline, drawn on canvases.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Top bar: menu (collapses the `<ui-sidebar>` with a tween), logo (back home), `<ui-input>` search with a button (Enter or click), avatar.
- Home: category chips (`<ui-toggle-group>`), a responsive grid of 40 cards (at least 270 px wide, as many columns as fit, recomputed on resize and when the sidebar collapses). A card has the thumbnail with a duration badge, the channel avatar, the title on 2 lines, the channel and "views, age". Hovering a card grows and animates the thumbnail and fills a preview progress bar.
- Watch page: the player (a generated picture that animates while playing, click to pause), play/pause, a seek `<ui-slider>`, the time, mute and a volume slider, a theater button (hides the recommendations), the title, the channel row with a subscribe button that toggles, like/dislike (exclusive), the description in a `<ui-collapsible>`, comments, and a column of 12 recommendations. Back button or the logo returns home.
- The state is a `reactive()` store (`page`, `category`, `query`, `current`, `playing`, `time`, `volume`, `subscribed`, `liked`...).

## Files

- `index.nml`: layout (NSS) and logic.
- `streamline.js`: the data, the generative thumbnails (`drawThumb()`) and four components in an `<assets>` script: `ui-video-card`, `ui-rec-card`, `ui-comment-row`, `ui-player`.

## Notes

- The frame loop only runs while the video plays (`requestAnimationFrame` from `tick()`), the rest is event driven.
- The cards are a pool of 40 objects added to and removed from the grid when the filter changes.
- The overlay scroll bar of `<ui-scroll-area>` is laid out at the left of its area: `relayout()` moves it to the right edge.
- `<ui-scroll-area>` needs `scroller.content` when its content is dynamic: `relayout()` computes it.
