---
description: What changed in nidium in December 2026, for the developers of applications
---

# What's new (December 2026)

This page lists the changes of December 2026 that matter to someone who writes an application. The sources of
the framework are in `src/Embed`, the demos in `demos/`. Each line names the change and, when there is one, the
page of this guide that explains it.

## Platform & Engine

- **Native Windows 10/11 x64 port**: both `nidium-server` and `nidium` build natively with `clang-cl` + CMake + Ninja (OpenGL 3.2+, DirectWrite, WIC, native WASAPI, D3D11VA hardware video decoding). See [Building from the sources](../misc/building.md).
- **Custom & translucent title bars**: `<titlebar>nidium</titlebar>` and `<titlebar>custom</titlebar>`, `<backdrop>` (`acrylic`, `mica`, `blur`, `transparent`), `<radius>`, `window.setTitleBarArea()`, `minimize()`, `maximize()`, `restore()`.
- **Hardware video decoding (Windows)**: H.264/HEVC/VP9/AV1 decoded via **D3D11VA** and shared zero-copy with OpenGL (`WGL_NV_DX_interop2`); `video.decoder` reports `"gpu"`, `"gpu-copy"`, or `"cpu"`.
- **Web platform globals & DOM**: `URL`, `URLSearchParams` (`ada` 4.1.1), `TextEncoder`, `TextDecoder`, `structuredClone`, `queueMicrotask`, `btoa`/`atob`, `process.env`, IME text composition (`window._ontextedit`, `window.setTextInputArea()`), scrollbars, and a Web DOM layer (`src/Embed/dom/`).
- **Modules & npm packages**: CommonJS and ESM npm packages (`exports` conditions, `node_modules` lookup), `.nc`/`.nss`/`.json` imports as default exports, and Windows absolute paths in `require()`. See [Modules](../javascript/modules.md).
- **Scoped file dialog access**: files selected via `window.openFileDialog()` (that file only) and directories via `window.openDirDialog()` are automatically readable; `<access>dir</access>` grants directory access in `<meta>`; `window.simulateFileDialog(paths)` supports automated tests.
- **Unified `performance.now()`**: shared monotonic clock and `timeOrigin` across the main thread, the audio thread, and `Thread` workers.
- **`window.openApplication(path)`**: launches another nidium window on an NML file (Windows).
- **`File.statSync(path)`**: returns `size`, `mtime` (`Date`), `isDir`, and `isFile`, or `null`.
- **`NML.parse(text, error)`**: populates `error.line` and `error.message` on markup errors.
- **`cancelAnimationFrame()`**: `requestAnimationFrame()` returns an id, and callbacks execute in registration order.
- **`document.getElementsByTagName()`**: queries elements by tag name.
- **Conditional incremental GC**: skips collections when no JS garbage or native allocations occurred (`document.getMemoryStats()`).
- **Text files & inline scripts**: UTF-8 BOMs are stripped on read; `__dirname` works in inline NML scripts without crashing; `padding` and `margin` support 1-to-4 value shorthands; inherited style changes repaint children.

## Graphics & Text

- **WebGL 2 & OpenGL performance**: full WebGL 2 context (`getContext("webgl2")`), partial redraw and frame skipping on OpenGL, max 2 frames in flight (`NIDIUM_FRAME_TIMING=1`), and `texImage2D` GPU copy from 2D canvases and video. See [WebGL and WebGL 2](../graphics/webgl.md).
- **Vector graphics (`Path2D`) & SVG**: `Path2D` with `stroked()`, `flattened()`, `tessellate()` for 3D extrusion, `ellipse()`, and native SVG images. See [Vector graphics](../graphics/vector.md).
- **HarfBuzz 15.2 text shaping**: `TextLayout` and `<ui-rich-text>` shape paragraphs with HarfBuzz (multi-column flow around moving shapes, selection, editing). See [Rich text](../ui/rich-text.md).
- **Skia `Paragraph` & `TextStyle`**: native rich-text paragraph layout (`new Paragraph()`, `ctx.drawParagraph()`) backed by HarfBuzz 15.2 and system Unicode (`CoreFoundation` on macOS, `icu.dll` on Windows).
- **Real font faces & native box painting**: `ctx.font` / `fontWeight` / `fontStyle` pick real bold/italic faces; declarative elements paint directly in C++ (`Canvas.setBox()`, 4–5× faster frames and memory on 10k boxes) while keeping custom `paint()` first-class.
- **Composited transforms**: `scale`, `rotate`, and `translateX/Y` on any element (including WebGL and shader canvases), with transformed hit-testing and `UI.windowRect()` (`canvas.__windowRect`).
- **2D canvas shaders**: `uniform2f`/`3f`/`4f` and integer `2i`/`3i`/`4i` uniforms work on 2D canvas shader programs; `drawBoxBorders()` and `drawBoxShadow()` support per-side rounded borders and shadows.

## Audio & DSP

See [Audio](../media/audio.md) and [Procedural Sound](../media/sound.md).

- **Native WASAPI low-latency output (Windows)**: event-driven `IAudioClient3` + MMCSS "Pro Audio" (16 ms at 128 samples, PortAudio fallback) with hardware output device clock.
- **18 native C++ DSP nodes**: `eq`, `filter`/`svf`/`biquad`, `ladder`, `compressor`, `limiter` (true peak), `chorus`, `flanger`, `ensemble`, `phaser`, `fdn-reverb`, two-level non-uniform partitioned `convolver` (click-free swaps), `analyser` (LUFS, true peak, spectrum, scope), `stereo-delay`, `tape-delay`, 8× oversampled `saturator`, `bitcrusher`, and `clip` (samples in memory, played from an exact sample and shared by any number of nodes), all with sample-accurate automation.
- **The graph on several cores**: a block is shared between threads once its nodes take a quarter of its duration, with the same samples. `analyser.keepSpectrum()` has the spectra made there too.
- **Native `"input"` capture node**: `Audio.inputs()` + `dsp.createNode("input", 0, 2)` with WASAPI shared, `"loopback"`, and `"virtual"` devices, 48-tap windowed-sinc resampler, and hardware output-clock drift loop.
- **MIDI input & feedback loops**: timestamped MIDI input (`winmm` + `"virtual"`), feedback loops supported in the audio graph (one-block delay), `require("DSP")` audio-thread helpers, and `require("Sound")` procedural sound/music engine.

## UI kit

The components are described in [The UI kit](../ui/ui-kit.md) and [3D components](../ui/3d.md).

- **3D dashboard components**: `<ui-chart3d>` (bars, surface, scatter) and `<ui-globe>` (Earth with markers and arcs) on WebGL 2 with theme colors and ray picking.
- **New & advanced components**: `<ui-input-otp>`, `<ui-drawer>` (spring + snap points), `<ui-tree>` (virtualized, lazy children, keyboard), `<ui-stepper>`, `<ui-rating>`, `<ui-timeline>`, `<ui-chart>`, `<ui-rich-text>`, sortable lists, kanban board, node editor, code editor/block, markdown, and chat.
- **Component ergonomics**: creation without data, default sizes preserving NSS classes, `<ui-text>` row sizing, `<ui-stat inverse>`, `track` theme token, light theme support, `<ui-menubar-panel>`, and transform-aware `UI.windowRect()`.

## NML 2 and dev mode

- **NML 2 templates**: `{{ }}`, `:prop`, `@event`, `n-if`, `n-for`, `n-model`, and `ref` in `<layout>`. See [NML 2](../ui/nml2.md).
- **Faster reactivity**: the bindings of a component, and of the rows of a `n-for`, are compiled together and given to the elements in one call. 10 000 elements that move, a store and components: 165 frames a second where there were 43. Nothing to change in an application.
- **Tables in stores**: `table({ title: String, price: Number })` keeps rows by the thousand in native memory, filtered, searched, sorted and summed in C++. See [Tables](../ui/nml2.md#tables-rows-by-the-thousand).
- **Templates and styles are type-checked**: `nidium check` tells `{{ user.nmae }}`, a style that doesn't exist, a prop of the wrong type or one that is missing, at its line.
- **Single-file components**: `.nc` files with `defineProps()`, `defineEmits()`, `n-model`, and slots. See [NML 2](../ui/nml2.md).
- **File imports & stores**: `import Card from "./card.nc"`, `.nss`, `.json`, and Pinia-style `defineStore()`. See [Importing files](../ui/nml2.md#importing-files).
- **Dev mode**: `<dev>true</dev>` or `--dev` watches files and hot-reloads changes live with line-numbered markup errors. See [The dev mode](../ui/dev-mode.md).

## DevTools, Inspector & Automation

- **CDP Debugger & Profiler (`--inspect`)**: breakpoints, conditional breakpoints, stepping, scopes, pause on exceptions, and a JS sampling profiler (`require("Profiler")`). See [Debugging with DevTools](../javascript/devtools.md).
- **Visual Inspector (`tools/inspector`)**: live frame X-ray (`window.openInspector()`), GPU, memory, sound, and profiler views.
- **Automation & MCP (`--control`, `tools/nidium-mcp`)**: virtual mouse/keyboard (`window.simulateMouse()`, `simulateKey()`, `simulateText()`, real input ignored during simulation), `captureWindow()`, and invisible/silent `NIDIUM_BACKGROUND=1`. See [Automation](../javascript/automation.md).

## Demos

The demos are in `demos/` and listed in `demos/README.md`. In that folder, double-click `index.nml` or run `nidium index.nml`.

- **Launcher**: NML 2 catalog with search, category filters, previews, and keyboard navigation.
- **Audio**: `daw` (64-track arranger + automation + mixer at 165 fps), `piano` (224-string physical-modelling concert grand), `spectral` (16,384-partial inverse-FFT synth with WebGL 2 landscape), `tracker` (MOD/XM/S3M replayer), `analog-rack` (mastering chain with JS vs native DSP), `polysynth`, `studio`, and `plugin-kit`.
- **Showcase**: `photoreal` (6 glTF PBR scenes: `cathedral`, `showroom`, `night-city`, `forest`, `atelier`, `scan`), `city` (Neon Bay), `paper-city`, `imprint`, `reel`, `physics-lab` (1M GPU particles & rigid bodies), `physics` (15,000 UI bodies in 3D), `command-3d` (Helios), `market-3d` (Meridian), `orbit-3d` (Kessler Watch), `foundry-3d` (Orbital Foundry), `situation-wall`, `vector`, `typeset`, `morph`, `canvas`, and `desktop`.
- **Starters, Basics, Hello & Perf**: ~24 starter apps, NML 2/store/import tutorials, and 165 fps benchmarks (`boxes`, `list`, `text`).
