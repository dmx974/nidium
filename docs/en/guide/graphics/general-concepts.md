---
description: General concept - nidium
---

# Graphics: general concepts

Every element in a nidium application is a node in a single retained tree (`CanvasHandler`). Understanding how nodes are laid out, painted, and composed helps you write UIs and scenes that stay locked to the refresh rate of the display (120–165 fps).

## The element tree and layout

- **Everything is a `Canvas`**: layout elements (`<section>`, `<div>`, `<ui-button>`) and drawing surfaces (`<canvas>`) share the same native `CanvasHandler` tree.
- **Flexbox by Yoga 3**: sizes and positions are computed once per frame before painting. Elements with `display: none` or size `0` paint nothing.
- **Out-of-flow positioning**: `position: "relative"` positions an element relative to its parent (`left`/`top`); `position: "absolute"` positions it relative to the window.

## Three painting paths

nidium chooses the cheapest representation for each element automatically:

1. **Native box painting (fastest, zero surface)**: declarative elements with background, border, radius, or shadow that do not define a custom `paint()` call `Canvas.setBox()`. The compositor draws them directly in C++ via Skia without creating a 2D context, a picture recorder, or firing a JS `paint` event.
2. **Recorded 2D drawing (`SkPicture`, `ownSurface = false`)**: framework elements with a custom `paint()` record their 2D commands into a lightweight `SkPicture` and replay it onto the window framebuffer during composition. Expensive recordings (paths, shadows) that stay unchanged for several frames are automatically cached into a GPU texture (`SurfaceCache`).
3. **Dedicated surface (`<canvas>` or `ownSurface = true`)**: raw `<canvas>` elements, pixel-read/write canvases (`getImageData`/`putImageData`), shader canvases, and WebGL / WebGL 2 canvases own a GPU surface that is composed onto the window as a texture (or rendered directly via `preComposeOn()` on OpenGL).

## Composition, partial redraw, and frame skipping

- **Event-driven frames**: an application at rest runs no frames and uses 0% GPU. A frame runs only when JS executes, a message arrives, an input event occurs, or a `requestAnimationFrame()` callback is scheduled.
- **Frame skipping**: before drawing the window, nidium compares the current composition list (every visible canvas, its bounds, transform, opacity, and content generation ID) with the previous frame. If nothing visible changed, the GPU draw and swap are skipped.
- **Partial redraw**: when only part of the window changed, nidium computes the damage rectangles and redraws only the affected regions (both on Metal/macOS and OpenGL/Windows). Set `NIDIUM_FRAME_TIMING=1` to inspect per-step frame timings (`JS`, `layout`, `layerize`, `draw`, `flush`, `gc`, `wait`).

## GPU-composited transforms

Any canvas or element accepts `scale`, `scaleX`, `scaleY`, `rotate` (degrees), `translateX`, `translateY`, and `originX`/`originY` (fraction of size, `0.5` by default). Transforms are applied during composition without re-running layout; children inherit their parent's matrix, mouse hit-testing follows the transformed shape, and `UI.windowRect(el)` returns the transformed window bounding box.

## Shaders, WebGL 2, vectors, and text

- **2D canvas shaders**: attach a WebGL GLSL fragment shader to any 2D canvas (`canvas.shader(...)`) to post-process its output (`n_texture`) with custom uniforms (`uniform1f`–`4f`, `uniform1i`–`4i`).
- **WebGL & WebGL 2**: see [WebGL and WebGL 2](webgl.md) for GPU-friendly buffer patterns, MSAA, video/canvas textures, and avoiding CPU/GPU stalls.
- **Vectors**: see [Vector graphics (Path2D)](vector.md) for `Path2D`, stroking, flattening, tessellation, and SVG rendering.
- **Text**: `TextLayout` + `<ui-rich-text>` ([Rich text](../ui/rich-text.md)) and Skia `Paragraph` (`new Paragraph()`, `ctx.drawParagraph()`) both shape text with **HarfBuzz 15.2**.
