# Default scrolling in Nidium

**Wheel down moves page content up and the scrollbar thumb down.** This is the default with zero options.

| Wheel motion | SDL Y | Nidium relY | scrollTop | Content | Thumb |
|---|---|---|---|---|---|
| Down, towards you | −1 | positive | increases | up | down |
| Up, away from you | +1 | negative | decreases | down | up |

The engine inverts the vertical SDL axis once in `src/Interface/sdl/SDLUIInterface.cpp` (`handleEvent()`). On Windows one notch is 64 logical pixels. Both the canvas scroll event and the window wheel event use this convention. An input already expressed in pixels, such as `window.simulateMouse("wheel", x, y, 0, 64)`, already has the desired sign.

`<ui-scroll-area>` and `<ui-virtual-list>` work with **no direction attributes**. Leave `UI.Scroller.invert` and per-widget `invert` false. A component should add the received delta to its scroll offset. Do not copy a workaround that negates it again.

For a deliberate user preference, set `window.scrollDirection = "reverse"` in JavaScript. Restore `"normal"` for the default. Neither scrollbar dragging nor programmatic scrolling changes direction.

## Regression checks

1. Rebuild the frontend and reopen all test windows when a native change lands. Ctrl+R reloads JS in the current executable.
2. Run `tests/jsunittest/Mouse.js` and `UIKit.js`. `Mouse.js` also scrolls by gestures of 0.4 point a step (`window.scrollWheel()`), from the start and back from the end: what is left of a pixel adds up there too (`BoundScroll()` in `CanvasHandler.cpp`), which a display with one pixel per point needs for any slow trackpad scroll. The latter mounts a plain ScrollArea, injects a physical wheel step through `_systemEvent`, and checks the content position and the thumb, including over the scrollbar.
3. Check Styles → Layout, the tree and Scripts in the inspector. Start at the top of an overflowing list. Wheel down should reveal later rows. Test wheel up from the middle.

See [[Architecture]] and [[now]].
