# Vault, a fintech starter

A phone-like (430 x 900) wallet app built on the nidium UI kit, with a native 3D-ish card deck, a virtualized activity list and a send money flow.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Card deck (`ui-vault-deck`): swipe sideways, the front card leaves with a rotation and a scale while the next ones rise behind it. Each card is an element moved with the native `translateX`, `translateY`, `scale`, `rotate` and `opacity` (composed by the window, nothing is laid out again), driven by the pointer and by an inertia/snap animation (`requestAnimationFrame`). The stacking order follows the distance to the front (`bringToFront()`).
- Gloss: a translucent diagonal band painted over the card (linear gradient) follows the pointer while you drag and eases back when you let go.
- Balance with a count-up (ease out, 900 ms) each time the front card changes, and a `<ui-chart>` of the spending per week of the card (the new values animate in).
- Activity tab: a `<ui-virtual-list>` of 2 000 generated transactions (56 px rows painted by hand through `row.paintContent`) grouped by day. The sticky day header (`ui-vault-sticky`) is a separate element on top of the list showing the day of the first visible row, and the next header pushes it out as it arrives.
- Send money (`ui-vault-send`, one painted full-window component): contact picker, a numeric keypad drawn by hand (no text input: digits, decimal point with two decimals at most, backspace, "not enough balance" check), a confirmation summary, then a press-and-hold button that fills in 1.1 s (let go early and it resets). The success screen animates rings, a check mark that draws itself and confetti. Done subtracts the amount (balance counts down), adds the transfer on top of the activity list.
- Dark and light themes with `UI.setTheme()` (the Light toggle on the home screen); every painted part reads `UI.theme`.

## Notes

- A custom element has to be registered (`UI.define`) before its `style.width/height/position` are honored: an unregistered subclass of `UI.Component` was laid out 430 x 0.
- Frame time while swiping (`NIDIUM_FRAME_TIMING=1`): draw about 0.3 ms, flush 0.2 to 0.4 ms, layerize 0.1 ms, layout 0.
