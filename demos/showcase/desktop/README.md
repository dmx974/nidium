# nidium OS (desktop shell)

The seed of "nidium as an OS": a desktop shell in one NML application (1600x900, resizable).

```
cd bin
.\nidium.exe ..\demos\showcase\desktop\index.nml
.\nidium.exe ..\demos\showcase\desktop\index.nml --selftest    # drives the mouse (see selfTest() in shell.js)
```

## What it has

- **Wallpaper**: a 2D canvas with a fragment shader (domain-warped noise, flowing ribbons). It animates while you
  use the shell, slows down and stops 20 s after the last input, and starts again with the next one.
- **Status bar**: the active app, menus, and volume, Wi-Fi, battery and clock glyphs (the clock repaints once a
  minute). A click on the right side opens the **control center**: a `UI.popover` with `<ui-switch>`es (Wi-Fi,
  Do not disturb, Dark mode, Live wallpaper) and `<ui-slider>`s (Brightness of the wallpaper, Volume).
- **Windows**: drag by the title bar, resize from the corner, raise on click. Open and close (scale and fade),
  minimize (a genie into its dock icon: the window narrows toward the column of the icon, then falls into it and
  gets short; the icon brings it back the same way), maximize. Open, close and minimize only change the native
  transform of the window (`scaleX/Y`, `translateX/Y`, `originX/Y`): nothing is laid out again, the window keeps
  its size. The genie is affine, so the window stays a rectangle (a real genie bends it: that needs a mesh). Drop a window on the left or right
  edge to snap it to that half, or on the top to maximize it; a preview shows the zone while you drag. Dragging a
  snapped window gives it back its size.
- **Dock**: icons magnify under the pointer with a gaussian falloff, a label shows above the hovered icon, an icon
  bounces when its app launches, and a dot marks the running apps.
- **Launcher**: Ctrl+Space or the first icon of the dock. It's `UI.command()` listing the apps and system
  commands (theme, notification).
- **Notifications**: `UI.toast()` (welcome, a message, notes saved). The kit stacks them at the bottom right.
- **Apps** (`apps.js`):
  - Notes: `<ui-textarea>` and buttons.
  - Terminal: its own component; commands `help`, `apps`, `open <app>`, `theme dark|light`, `notify`, `date`,
    `uptime`, `clear`.
  - Calculator: a grid of `<ui-button>`s.
  - Photos: generative landscapes, previous / next.
  - Settings: theme switch (`UI.setTheme`), live wallpaper, wallpaper color, Do not disturb.

## Rendering

Everything is drawn by the elements themselves: windows, dock and status bar are `UI.Component`s that paint.
Animations run only while something moves: `UI.Overlays.animate` for the windows, `_uiRepaintSoon()` from the
dock's `paint()` while the scales settle, and the wallpaper's own loop.

Measured with `document.getFrameStats()` in `--selftest`:
- about 165 frames per second (the refresh rate of the display) while things move;
- 3 frames in 5 s at rest, once the wallpaper has stopped.
