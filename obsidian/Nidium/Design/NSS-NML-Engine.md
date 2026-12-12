# NSS / NML engine: state in 2026 and the plan to make it 100x faster

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

Measured on Windows 10, RTX 4090, release build, OpenGL (2026-12-10). The benchmarks are N divs of 8x6 pixels with a background, all visible. See [[MasterRoadmap]].

## What exists (the design of 2016)

- NML is XML (rapidxml). `BuildLSTFromNode` turns it into plain JS objects, then `NML.CreateTree` (additions/NML.js) creates each element with `Elements.Create()` and `add()`, one at a time.
- NSS is a JS object literal: the text of `<nss>` is wrapped as `(function(){return {...}})()` and run by `VM.run`. A class is a key, matching is `nss[className]`. There are no selectors, no cascade, no states. The styles are scoped by `ShadowRoot` (components).
- Each element is a native `Canvas` (CanvasHandler + Yoga node + JS wrapper). Once it paints, it also has a native 2D context, a SkiaContext and a SkPictureRecorder, and its `paint()` runs in JS through an event.
- Styles are applied by JS setters, one per property per element. Inherited properties (color, font...) are read through a chain of Proxies up the parents, at every paint.

That was a good design for its time: no CSS parser, JS expressions in styles, scoping by component, flexbox through Yoga, a "canvas per element" model that made custom painting trivial. Its cost is what the canvas per element and the JS in the hot paths imply.

## Measurements

| | 1 000 | 5 000 | 10 000 |
|---|---|---|---|
| Create + add (ms) | 7 | 24 | ~50 |
| First 3 frames after creation (ms) | 14 | 48 | 107 |
| Repaint all, per frame (ms) | 6.4 | 28 | 60 |
| Width of all changed, per frame (ms) | 7.6 | 37 | 81 |
| One element changed, per frame (ms) | 6.35 | 7.65 | 16.7 |
| Memory of painted elements | 50 to 75 KB each, ~480 MB for 10 000 | | |
| Idle | 6.35 ms per frame, 0 frame drawn | | |

Per element: ~6 us per repaint (2.3 us of JS `onpaint`, ~3 us native), ~0.7 to 1 us per frame for the O(n) walk (layerize, composition key, full window replay on OpenGL) even when one element changes. A class of 10 properties costs 2.4 us per element (JS setters). Text: one `setTimeout` per text node, a second layout pass, `breakText` and `measureText` from JS at every paint.

## Top hotspots

1. A 2D context, a recorder and a picture per painted element: memory (50-75 KB) and ~10 us at first paint.
2. Paint is a JS event per element: message allocation, synchronous post, `onpaint`, 8-12 context calls.
3. O(n) work per frame whatever changed: `layerize`, the composition key, the whole window replayed on OpenGL.
4. A size change fires a synchronous `resize` event per element and rebuilds its recording.
5. Text measured and broken in JS, after a timer, with a second layout pass.
6. Classes applied by JS setters, nothing shared between elements of the same classes.
7. Inline `style="..."` compiled per element.
8. Inherited properties read through Proxies and native `getParent()` at every paint.
9. `Elements.Create`/`Node` overhead (redundant `defineProperty`, attribute parsing).
10. `addNSS` after the first computation evaluates every block again (O(blocks²)).

Bugs found: `ShadowRoot.add()` registers every node under the tag "undefined" (`this.tagName`), `rm()` removes the last node of the list instead of the removed one (`indexOf()` of the wrong value is -1, `splice(-1, 1)`), `nodeExists()` calls an undefined function; removed elements stay referenced (leak). `borderColor`, `borderWidth`, `radius`, `shadow*` don't repaint when changed. The `_tagName` guard of `Elements.Create` never matches.

## Targets

| | now (10 000) | target |
|---|---|---|
| Repaint all | 60 ms | < 1 ms (native painting, no JS per element) |
| One element changed | +10 ms | < 0.05 ms (work proportional to what changed) |
| Memory | ~480 MB | < 10 MB (~500 bytes per declarative element) |
| Create 10 000 | ~50 ms | < 2 ms (batched native creation, shared styles) |
| Apply a class | 2.4 us / element | ~0.02 us (a pointer to a shared resolved style) |

100x is reachable because the costs are structural, not micro: a picture and a JS event per element, and O(n) per frame. The SOTA of 2026 does the opposite everywhere: retained native display lists, incremental invalidation, shared immutable computed styles, compositor-side animations, compiled templates.

## Design: one native style engine, two syntaxes

Compatibility rule: **every NSS 1 application keeps working unchanged**. Both syntaxes compile to the same native engine, so the old applications get the speed too. NSS 2 is opt-in: `<nss version="2">`.

### 1. Native box painting (hotspots 1, 2) — biggest win

A declarative element (background, border, radius, shadow, text, image, opacity) is painted by C++ from its resolved style, straight into the display list of its layer: no 2D context, no recorder, no JS event. Same split as the render objects of Flutter or the display items of Chromium.

Painting by hand stays a first class feature, at every level (the user's requirement):

- Native painting is only the default of an element that doesn't paint itself. A `paint()` anywhere in the chain of its class (its class, a base class, or `Elements.Element.prototype.paint` replaced for the whole application) gives it the JS path, with the full 2D context, as today.
- Hooks around the native box: `paintBefore(ctx, w, h)` (under the background) and `paintAfter(ctx, w, h)` (over the text), for an element that only adds something.
- `ctx.drawBox(style, w, h)` gives the native box painter to a custom `paint()`: draw the standard box, then anything on top, without rewriting it in JS (not done yet: `super.paint(ctx, w, h)` does it in JS).
- Opt out: `nativePaint: false` in the style of an element or a class, `Elements.nativePaint = false` for the application (everything painted by element.js as today).
- The JS path gets cheaper too: what `paint()` draws is recorded by a recorder shared by the frame into a picture per element (no 2D context, SkiaContext and recorder per element: the 50-75 KB), and replayed until `requestPaint()` (not done yet).

Done (2026-12-10): `Canvas.setBox()`/`clearBox()`, `CanvasHandler::drawBox()` called by the frame (no picture, no paint event), `element.js` gives the box once per script (microtask). The pixels are the ones of the JS painting (`tests/jsunittest/NSS.js` compares both, translucent and shadowed boxes included). 10 000 painted divs (`c_div_10000`, OpenGL, RTX 4090):

| | JS painting | native box |
|---|---|---|
| First frames | 89 ms | 19 ms |
| Change the background of all | 53 ms/frame | 11.9 ms/frame |
| Change the width of all | 72 ms/frame | 20 ms/frame |
| `requestPaint()` of all | 53 ms/frame | no frame drawn (nothing changed) |
| Change one element | 10.9 ms/frame | 8.7 ms/frame |
| Peak memory | 915 MB | 205 MB |
| Create + add | 45 ms | 48 ms |

What is left per frame is O(n): the layout walk, the composition list and the whole window drawn again on OpenGL (phase 2), and the `resize` event fired in JS for each element whose size changes.

### 2. Incremental frames (hotspots 3, 4)

Dirty bits per node (style, layout, paint, composite) propagated to the root; the frame walks only dirty subtrees. Static subtrees become cached layers (a picture or a texture, like `cachePicture()` today, but for groups), animated nodes are layers of their own. The composition key compares changed layers only. Damage rectangles also on OpenGL (keep the back buffer: blit, or `EGL_EXT_buffer_age` / DXGI flip with dirty rects). `resize` events only for elements that listen.

### 3. Compiled, shared styles (hotspots 6, 7, 8, 10)

NSS is compiled once into a native style sheet: interned property ids, typed values (colors parsed, lengths, enums). Elements with the same classes and parent style share one immutable `ComputedStyle` (style sharing, as Blink and Stylo do): applying classes is a hash lookup and a pointer. Inheritance is resolved when styles are resolved, not read through parents. Inline styles are cached by their text. `el.style.x = v` stays: it writes an override layer and marks the node dirty.

### 4. Native text (hotspot 5)

Line breaking and measurement in C++ during layout (Yoga measure function), shaped text blobs cached by (text, font, width). No timer, no second layout pass.

### 5. NSS 2 (opt-in)

```
<nss version="2">
    @tokens { accent: oklch(0.72 0.19 285); radius: 10; }

    .card {
        backgroundColor: rgba(255, 255, 255, 0.06);
        radius: $radius;
        transition: backgroundColor 150ms ease-out, transform 400ms spring(1, 120, 14);

        &:hover { backgroundColor: mix($accent, transparent, 20%); }
        &.selected > .title { color: white; }
        @container (width < 400) { flexDirection: column; }
    }

    @theme light { @tokens { accent: oklch(0.55 0.2 285); } }
</nss>
```

- Selectors: class, tag, id, compound, child and descendant (matched right to left with rule buckets keyed by the rightmost class, and a bloom filter of the ancestors, as Blink/Stylo). States `:hover :active :focus :disabled` set natively by the input handler (nidium has no hover event today).
- Tokens (variables), nesting, themes, container queries (Yoga gives the sizes), `oklch()`/`mix()` colors.
- Declarative transitions and animations run natively; `opacity` and a new `transform` (translate, scale, rotate) animate in the compositor without repaint nor JS.
- NSS 1 blocks stay JS object literals evaluated as today, then converted into the same native sheet.

### 6. NML (creation)

Templates compiled once into a flat list of instructions, instantiated by one native call (clone of a prepared subtree), as the compiled templates of Solid/Svelte/Vue Vapor. JS wrappers created lazily, when a script touches an element. Bindings `{{expr}}` later, on signals.

## Phases

| Phase | Content | Expected |
|---|---|---|
| 0 | Bugs above, missing repaints, `addNSS` incremental, inline style cache, text nodes measured in one batch, cheap fixes of `Create`/`Node`. No API change | correctness, 1.5-3x on creation and text |
| 1 | Native box painting (done for boxes, 4-5x) | 10x repaint, 50x memory |
| 2 | Incremental frames, damage on OpenGL | one change O(changed) |
| 3 | Compiled shared styles, native inheritance | 10-100x class application |
| 4 | Native text | text no longer the bottleneck |
| 5 | NSS 2 syntax, states, native transitions and transforms | features |
| 6 | Compiled NML templates, lazy wrappers | 10-20x creation |

Each phase: the 244 frontend tests (Metal and both OpenGL builds on macOS, OpenGL on Windows), a benchmark of the scenarios above (`tests/bench-ui`), NSS 1 regression tests added before the change.
