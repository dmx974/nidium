---
description: What is nidium
---

# Introduction

**nidium** is a native C++ rendering engine and JavaScript runtime for desktop applications, creative tools, games, and network servers — without a browser.

Unlike Electron or webview wrappers, nidium does not ship Chromium, Blink, WebKit, or Node.js. It implements its own lightweight rendering, layout, audio, video, and networking stack directly in C++ on top of **SpiderMonkey 153 ESR**, **Skia m159** (Metal on macOS, Direct3D 12 on Windows, OpenGL 3.2+ core on Linux), **ANGLE**, **Yoga 3**, **HarfBuzz 15.2**, **SDL3**, **FFmpeg 9.1**, **WASAPI / PortAudio**, and its own event loop (OpenSSL 4 + c-ares).

Related topic: [Reinventing the wheel](../misc/reinventing-the-wheel.md).

## Two products, one core

- **Frontend (`nidium`)**: runs `.nml` applications (markup, NSS styles, JavaScript/ES modules) with 2D/WebGL/WebGL 2 graphics, HarfBuzz rich text, native UI components, real-time audio/DSP, MIDI, and hardware-decoded video.
- **Server (`nidium-server`)**: headless runtime for `.js` / `.mjs` scripts, HTTP/WebSocket servers, TCP/UDP networking, LevelDB storage, and an interactive REPL (`-i`).

## What nidium provides

- **Graphics & Text**: Skia 2D canvas, `Path2D` (tessellation and extrusion), SVG images, custom fragment shaders on any 2D canvas, WebGL and WebGL 2, GPU-composited element transforms (`scale`, `rotate`, `translate`), partial redraw and frame skipping, `TextLayout` + HarfBuzz 15.2 shaping, and Skia `Paragraph` (`SkParagraph`).
- **UI & Reactivity**: Yoga 3 flexbox, native C++ box painting, 60+ `<ui-*>` components (including WebGL 2 `<ui-chart3d>` and `<ui-globe>`), NML 2 templates (`{{ }}`, `:prop`, `@event`, `n-if`, `n-for`, `n-model`), `.nc` single-file components, `defineStore()`, and a Web DOM layer.
- **Real-Time Audio & Video**: Threaded audio graph with feedback loops, low-latency native WASAPI output, 17 native C++ DSP nodes, capture `"input"` node with clock-drift resampling, MIDI input, `require("Sound")`, `require("DSP")`, and zero-copy hardware video decoding (VideoToolbox on macOS, D3D11VA on Windows).
- **Modern JavaScript & Web APIs**: ES modules (`import` / `import()`), CommonJS & npm package loading, `URL`, `URLSearchParams`, `TextEncoder`/`TextDecoder`, `structuredClone`, `performance.now()`, `Thread` workers, and LevelDB (`DB`).
- **Built-in Tooling**: `--dev` hot reload (no bundler required), Chrome DevTools Protocol (`--inspect` with breakpoints, stepping, scopes, and CPU sampling profiler), visual Inspector (`tools/inspector`), and automation / MCP server (`--control`, `tools/nidium-mcp`).

## Where to go next

- Write your first app in [Hello World](hello-world.md).
- Build from source in [Installing](installing.md) and [Building from the sources](../misc/building.md).
- See everything added recently in [What's new](whats-new.md).
- Open the [demo folder](../../../../demos/README.md), then double-click `index.nml` or run `nidium index.nml` to browse the examples.
