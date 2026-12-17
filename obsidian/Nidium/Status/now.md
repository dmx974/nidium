# Now — status on 2026-12-12

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

See [[MasterRoadmap]] · [[Architecture]] · [[Audio2]]

## Where we are

- **Framework title bar: the application is under it (2026-12-17)**. `<titlebar>nidium</titlebar>` no longer overlaps what scripts add to the window. `window.contentTop` is the height of the bar (`Frontend::Context::setContentTop()`, set by `preload.js` before the scripts of the application run) and the bindings give JS the window without it: `innerHeight`, the `resize` event, mouse, scroll and touch events, `__top`, `getVisibleRect()`, `getDimensions().atop`, `simulateMouse()`, `setTextInputArea()`, `document.getScreenData()`; a canvas with `position: "absolute"` starts under the bar. Natively the canvases, the events and the frame stay in window coordinates. The bar is the second canvas of the root, after the document, which is in the flow of the root under a Yoga padding; `CanvasHandler::dispatchMouseEvents()` keeps the outside-window capture for the document only, and the bar leaves the document the move and release of a press that started in it. `window.captureWindow()`, `setTitleBarArea()`, the control channel (`lib/RemoteInput.js`) and DevTools (`lib/RemoteDebug.js`) stay in whole-window coordinates. The DAW, the analog rack and the inspector no longer offset themselves by 32 px. `contentTop` is 0 without the framework bar, so always on macOS and Linux: nothing changes there, but neither was built after this change.

- **Windowing, Resize, Video Player & Rounded Corners (2026-12-12)** (`20a31808`, `195bf5ce`, `56843b7b`, `2fbd97ef`):
  - **Native `<ui-video-player>` & Nidium Cinema (`demos/video-player/`)**: GPU zero-copy 4K 39.4 Mbps HEVC 10-bit playback at **60.0 FPS · 0 drop · 0.02–0.03 ms** render loop + optional live WebGL 2 Cinema shader pass; live aspect-ratio resize in `JSVideo::setSize()` & `video-player.js`.
  - **Default translucent Nidium titlebar**: `titleBarStyle="nidium"`, `cornerRadius=10`, `backdrop="acrylic"`, `buttons="right"` across apps (`NML.cpp` + `preload.js`), Z-order guard keeping `<windowbar>` above raw canvases (`demos/audio/daw/`), and outside-window mouse drag capture (`SDL_CaptureMouse` for scrollbars/knobs).
  - **Live Windows resize/move (zero animation or network freeze)**: DXGI VBlank `displayLinkThread` posts coalesced normal-priority `WM_NIDIUM_SIZEMOVE_TICK` during Win32 `WM_ENTERSIZEMOVE`, pumping non-blocking `libapenetwork` sockets (`events_poll(0)`), `ape_timers_process(m_Gnet)`, `Core::Messages::DrainPending()`, and `Context::frame(true)` (verified live during real `SC_SIZE`/`SC_MOVE` modal loops: ~60 FPS 4K video + 1–2 ms live CDP WebSocket round-trip latency + ~236 FPS `rAF`); `JSWindow::fireResize()` wired in `Context::sizeChanged()`; `Ctrl+R` refresh drift fixed (`dx=0, dy=0`).
  - **SOTA OS aspect-ratio lock (`window.setAspectRatio()` / `window.aspectRatio`)**: direct Win32 `WM_SIZING` constraint across all 8 edges/corners (`W / (H - barH) == ratio`, avoiding SDL's `AdjustWindowRectEx` caption-height conflict with `WM_NCCALCSIZE`), wired on `demos/audio/analog-rack/` (`1.6000` lock, zero bottom blur gap).
  - **Crisp GPU-antialiased rounded corners on Windows 10 & 11**: 8-bit alpha backbuffer enabled pre-`createWindow()`, Skia `clipRRect(..., true)` + crisp dark/light dual antialiased rim & `DwmExtendFrameIntoClientArea({0,0,0,0})` on Windows 10 (eliminating Win10's square `SetWindowCompositionAttribute` blur bleed, jagged `CreateRoundRectRgn`, and square DWM drop shadow), and native `DWMWA_SYSTEMBACKDROP_TYPE` + `DwmExtendFrameIntoClientArea({-1,-1,-1,-1})` without legacy `DwmEnableBlurBehindWindow` conflict on Windows 11; `setWindowAspectRatio()` also updates Skia root canvas immediately so no top gap appears on launch.
  - **Default wheel direction on all platforms**. Wheel down moves the page **up** and the scrollbar thumb **down**. Nidium inverts SDL Y once in `UIInterface::handleEvent` (SDL −1 → `relY` +64 on Windows → larger `scrollTop`). The earlier Windows change in `4a60595b` had the opposite effect. Canvas, DOM, UI.ScrollArea, UI.Tree and Inspector consume the normalized delta. Keep widget `invert` off by default. Check both directions with `tests/jsunittest/Mouse.js` and `window._systemEvent`. Simulated mouse events already use positive-down pixels.
    - JS sets `window.scrollDirection = "reverse"` to reverse the vertical wheel for this window. Set `"normal"` to restore the default. This is independent of scrollbar drags, simulated pixel deltas and programmatic scrolling.
  - **Native Inspector** (F12 / Ctrl+D) opens a separate Nidium app. Elements is the default, with a left tree, pixel preview, pinned A/B comparison, live frame strip and SFC editor. Pick also centres the selected plane in 3D. Five top controls change both palette and layout.
    - Ctrl+D and F12 reuse the existing inspector. Windows keeps a child process handle through startup, then finds the HWND by the bound loopback port. Ctrl+R replaces the target VM and its socket. Keep the port in `UIInterface`, rediscover the page and reinstall the agent. Only a disconnected inspector offers its port to a new app. Background tests have separate placement and rendezvous state.
    - The inspector remembers normal bounds and maximization. Each separator has a 20 px hit area, including Frames. Editable values and utility classes update live and Escape restores the previous value. The preview skips unchanged frames and caps at 30 captures/s. Graphs use the display clock and measured timestamps. [[Wheel|Wheel down moves the content up]] in Layout and every default scroll area.
    - **Signals → Sources → Resume & compare** follows a one-shot ref write through the template proxy to its caller, then compares the UI after execution. Setup scripts have SFC names and use generated JS line numbers. X-Ray links the native composition diff to live canvases. System and Nidium show host and engine telemetry on demand.
    - **Lucide in NML** uses a local Iconify catalogue and cached Skia paths. `demos/icones/index.nml` is a standalone .nts example with a virtual grid and Copy NML. Run `node tools/inspector/test.cjs` after building the frontend. See `docs/en/guide/javascript/devtools.md` for the walkthrough.

- **Branch `master` is merged and 0 commits behind `nidium/Nidium:master`** (all 57 upstream commits merged cleanly in `a6d9815e` + `397ed016`: WebGL 1+2 IDL generator, `preserveDrawingBuffer`, `Canvas.toDataURL()`, WebGL canvas in `drawImage()`, images from bytes, WebGPU/Dawn scaffolding, cubeb, AudioNode/RingBuffer, HDR Video, DOM/WPT — while preserving Windows native WASAPI `AudioOutputWasapi.cpp` and Windows OpenGL WebGL 1+2).
- The macOS code builds as before (SpiderMonkey 153, Skia m159 on Metal, partial redraw). WebGL 2 exists only with OpenGL so far: the ANGLE build guards it out (`5ecfb8d`), and that build hasn't been run since.
- **Windows: `nidium-server` and `nidium` work end-to-end, audio, video, WebGL 2, and native TypeScript included**:
  - server tests: 117 / 121 (all but the 4 that need symlinks or `process.setOwner()`) + `JS/JS_typescript.js` passing
  - frontend tests (~480 with AV, DSP, UIKit, NML 2, RichText, Debugger, WebGL 2, TypeScript/`.nts`, and native `Tailwind.js` suites): all pass except those 4, `Canvas.fillRect`/`Canvas.left`, and the 2 `SourceNode open in*` (as on macOS)
  - `network-unittests` 67 / 67, `libnidiumcore-unittests` 108 / 108, Rust `nidium-ts` 15 / 15
- **Native C++ Tailwind v4 Engine, Portable Skia/SkSL Optimizations & Chrome Benchmark** (2026-12-11):
  - Native C++ Tailwind v4 compiler & L1 FNV-1a cache (`src/Graphics/TailwindEngine.{h,cpp}`): full palette (22×11), spacing, sizing, borders, radii, shadows, flex/grid, opacity, transforms, arbitrary `[...]` values, `!` modifiers; exposed via `Canvas.applyTailwind()`, `new Canvas("tailwind...")`, `tailwindStats()`, `tailwindClearCache()`, `setTransformFast()`, and `setTransformsBatch(Float32Array, stride)`.
  - **100% portable Skia / SkSL optimizations** (strictly zero raw OpenGL in UI rendering so OpenGL, Metal, and upcoming Skia Graphite/Vulkan/D3D12 all share one path): analytical SkSL rounded-box drop-shadow (`SkRuntimeEffect::MakeForShader`, pixel-exact with `NSS.js`, ~4× faster shadows: 119.75 ms → 30.45 ms on 5,000 chips), pure-translation & bordered `drawPlainBox` fast paths, 1-slot inline SBO in `Core::Events` & `Core::Messages`, flat `std::vector m_CanvasSlots` in `Context.h`, `CanvasProperty<T>` compacted 40B → 12B, pre-computed `m_BoxHash` in `setBox()`, redundant clip/save/restore elision in `Context.cpp`.
  - Exact active render-loop breakdown (`renderMs`, `jsMs`, `layoutMs`, `layerizeMs`, `compositionMs`, `drawMs`, `flushMs`, `eventsMs`, `gpuWaitMs`, `gcMs`, `composed`, excluding VSync sleep) exposed on `document.getFrameStats()` (`src/Binding/JSDocument.cpp`, `types/nidium.d.ts`).
  - **50-test benchmark (`tests/bench/tailwind-5000/RESULTS.md`, 5,000 moving elements, Chrome no-VSync vs Nidium 165 Hz VSync)**: **Nidium wins 50 / 50** (total suite **4.35 s** vs Chrome **10.96 s**, **2.34×** GeoMean frame @ 165 Hz VSync, **3.49×** GeoMean active render loop un-VSync'd, **4.38 ms** avg animated render loop / **~228 FPS** potential, **2.11–3.25 ms / 308–474 FPS** on motion/transforms/culling, peak **9.07×**).
- **Native TypeScript (`oxc`), `.nts` SFCs, `tsgo` Checker, Router, CLI & Pre-Commit Hooks** (2026-12-11):
  - Native Rust `oxc` v0.162 staticlib (`third-party/nidium-ts/`, ~208 µs per 600-line file, ~84 MB/s) linked directly into `nidium` and `nidium-server` (`src/Binding/TypeScript.{h,cpp}`, global `Nidium.stripTypes()`).
  - Zero-build execution of `.ts`, `.mts`, `.tsx`, `<script lang="ts">`, `<script setup lang="ts">`, Vue-3 style `.nts` SFCs (`<template>` + `<script setup lang="ts">` + `<style>`), and Node-22-style synchronous `require(esm)` (`JSModuleLoader::requireSync()`).
  - Real-time IDE typings (`types/nidium.d.ts`, `tsconfig.base.json`) + ultra-fast Go `tsgo` checker (`tools/nidium-ts/check.js`, ~33–37 ms across multi-file `.ts`/`.nts`/`.nml` projects with exact line/column remapping).
  - Reactive Router (`src/Embed/lib/Router.js`), Nidium CLI (`tools/nidium-cli/nidium.js`, `nidium-cli`: `init`, `install`, `remove`, `run dev --port`, `check`, `test`, `build` for `win64/macos/linux/ios/android`).
  - MCP tools `nidium_typecheck`, `nidium_test`, `nidium_build` added to `tools/nidium-mcp/server.js`.
  - Pre-commit hook (`.githooks/pre-commit`, active via `core.hooksPath = .githooks`, ~1.6 s, bypassable via `NIDIUM_NO_HOOKS=1` / `--no-verify`).
- **Graphics, UI & platform** (December 2026):
  - WebGL 1+2 IDL bindings & extensions, `preserveDrawingBuffer`, `Canvas.toDataURL()`, WebGL canvas in `drawImage()`, images from raw bytes, partial redraw + frame skip on OpenGL (max 2 frames in flight), conditional incremental GC
  - `Path2D` (tessellate/extrude), SVG images, `TextLayout` + HarfBuzz 15.2 shaping + `<ui-rich-text>`, `ctx.font` bold/italic face selection
  - Native box painting (NSS/NML Phase 1 for boxes, 4–5× faster), element transforms (`scale`/`rotate`/`translate`) with `UI.windowRect()`
  - NML 2 (templates, `.nc`/`.nts` SFCs, stores, Router, Tailwind v4 native resolver, `<import file="..." />` partial inclusion, `--dev` hot reload, `topLevelNames()` single-pass string/comment fix), UI kit (`<ui-input>` Delete/Home/End/Shift+Arrow/Ctrl+A fixes, `UI.Scroller.invert`, `ui-chart3d`, `ui-globe`, etc.), `<titlebar>nidium|custom</titlebar>` + acrylic/blur backdrop
  - Video hardware decoding on Windows via D3D11VA zero-copy (`WGL_NV_DX_interop2`)
  - DevTools over CDP (`--inspect`, breakpoints, stepping, scopes, sampling profiler), `tools/inspector` (X-ray, memory, GPU, profiler), automation (`--control`, `tools/nidium-mcp`, virtual mouse/keyboard), `NIDIUM_BACKGROUND=1`
  - Scoped file access for `window.openFileDialog()` (`Path::AllowFile()`) and `window.simulateFileDialog()`; shared `performance.now()` across main thread, audio thread and `Thread`s
- **Audio & DSP** (December 2026):
  - Native WASAPI low-latency output (`IAudioClient3`, MMCSS, 16 ms at 128 samples; PortAudio fallback) + output device clock
  - 17 native C++ DSP nodes (`src/AV/dsp`): `eq`, `filter`/`svf`/`biquad`, `ladder`, `compressor`, `limiter` (true peak), `chorus`, `flanger`, `ensemble`, `phaser`, `fdn-reverb`, `convolver` (click-free swaps + 2-level head/tail non-uniform partitioning), `analyser` (true peak/loudness/spectrum), `stereo-delay`, `tape-delay`, `saturator` (8× oversampled), `bitcrusher`
  - Native `"input"` capture node (`AudioInput` WASAPI/loopback/virtual + 48-tap sinc resampler & hardware output clock drift loop, 7/7 tests passing)
  - MIDI input (`winmm` + `"virtual"`), feedback loops in the audio graph, `require("Sound")` procedural engine, `require("DSP")` audio-thread helpers
- **Demos** (`demos/README.md`): NML 2 launcher (`demos/index.nml`), `demos/boilerplate/` (TypeScript + `.nts` + Router + CLI reference app), `demos/ts-showcase/` (full-featured 6-route studio showcase: `oxc` live bench/playground, WebGL 2 shader + `toDataURL()` 2D blit, SoundCore FM synth + 16-band FFT, UIKit/Tailwind v4/`<import>`, dynamic `/feature/:slug`), ~24 starters, photoreal PBR suite (6 scenes: showroom, scan, night-city, forest, atelier, cathedral), Neon Bay, Paper City, Imprint, Reel, Physics Lab (1945 crates, 1M GPU particles, Gravity UI 3D), Control Rooms / Situation Wall / Helios / Meridian / Kessler Watch / Orbital Foundry, Vector, Typeset, and the Audio suite (`plugin-kit`, `polysynth`, `analog-rack`, `studio`, `daw`, `spectral`, `tracker`, `piano`).
- Building while agents run nidium: `tools\windows\link.ps1` (compiles, then renames the executables in use and links).

## Development machine

- **Workflow rule**: prefer frequent, small atomic commits (push as each verified fix lands) and keep the Obsidian vault (`Status/now.md`) updated continuously.
- Windows 10 Pro 22H2 (19045), i7-13700KF (24 threads), 32 GB, RTX 4090 (driver 32.0.16.2101)
- VS Build Tools 2022 (MSVC 14.44, SDK 10.0.20348) and 2019, CMake 4.1, Ninja, Python 3.12, Git (Git Bash)
- Tools of the port: LLVM, MozillaBuild, Strawberry Perl, NASM and 7-Zip, in the user PATH (except MozillaBuild and 7-Zip). Downloaded archives in `nidium-tools\.download` (~1.5 GB, can be deleted).
- Sessions run without admin rights: no installer that needs elevation, extract instead.
- Git `core.autocrlf=true`: `.gitattributes` keeps LF for `*.sh` and `*.patch` (MozillaBuild's bash runs them). `core.symlinks=false`: symbolic links are checked out as text files.
- Disk space: C: ~110 GB, D: 197 GB free (the dependencies take ~4 GB per build, SpiderMonkey on top).

## Gotchas found

- MozillaBuild's login profile (`bash -l`) starts an `ssh-agent`, loads `~/.ssh` keys and writes `~/.ssh/environment`, unless `EXTERNAL_TO_MOZILLABUILD_SSH_DIR` is set (`devenv.cmd` sets it).
- MozillaBuild's bash failed to `fork()` ("Loaded to different address", msys-iconv/msys-intl): its DLLs were rebased once (`rebase.exe -s -b 0x2000000000 -T list`, list of `usr/bin/*.dll` without `msys-2.0.dll`). To redo after reinstalling MozillaBuild.
- GNU tar of MSYS reads a drive prefix as a remote host: `fetch.sh` converts with `cygpath -u`.
- The Claude Code session sets `NoDefaultCurrentDirectoryInExePath=1`: in `cmd.exe`, run `.\prog.exe`, not `prog.exe`.
- vcvars64.bat runs `vswhere.exe` from the PATH (`devenv.cmd` adds the Installer directory).
- No debugger on the machine: `src/Port/windows/Port.cpp` prints the stack of a crash (`[crash]` on stderr). `0xC0000409` without it = an invalid argument given to the CRT (`close(-1)`, `setvbuf(_IOLBF, 0)`...).
- Windows-only behaviors hit: `SO_ERROR` must be read in an `int`, an open or read-only file can't be removed, C++ globals used from C need `extern "C"` (MSVC decorates them).
- Build commands used by Claude: a `.cmd` in the scratchpad that calls `devenv.cmd`, then `cmake --build --preset server -- -k 0 > build\build-server.log`.
- In Windows Command Prompt, `start /wait nidium index.nml` gives the exit code (`0xC0000374` = heap corruption, no stack printed). Its stdout is no longer buffered when redirected (December 2026).
- An NML can only read files of its own directory (plus `<access>` dirs and user-chosen `openFileDialog()` files): `img.src = "../elsewhere/x.png"` throws "Invalid path", and the rest of the script doesn't run (a test that then never calls `window.quit()` looks hung).
- The tests server is started by `tests\tests-server\.venv\Scripts\python.exe server.py --ssl` (venv not in git).

## Next up

- **Audio**: finish [[Audio2]] Phase 1 (plain kernel classes + `ParamSet`, native file decode & peak mipmaps for the DAW), then start Phase 2 (lock-free real-time core in the device callback behind `NIDIUM_AUDIO_ENGINE=2`).
- **NSS/NML & Reactive platform**: [[NSS-NML-Engine]] Phases 2–6 (incremental frames, compiled shared styles, native text in Yoga, NSS 2, compiled templates) and [[Reactive-Platform]] native signals/stores/`nidium pack`.
- **Launcher**: expose nested `demos/showcase/photoreal/*` scenes in `demos/launcher/catalog.js`.
- **Upstream (`nidium/Nidium:master`)**: fully synced (99 commits merged total: 42 DOM/Paragraph/URL + 36 WebGPU/cubeb/AudioNode/HDR Video + 21 WebGL 1+2 IDL/toDataURL/preserveDrawingBuffer/CTS) — **0 commits behind**.
- **Roadmap review (2026-12-12)** — [[MasterRoadmap]] now covers every platform. Run the macOS WebGPU sanitizer suite and preserve the ANGLE WebGL 1 and 2 baselines. Windows still needs DPI, HTTP allocation, native module and clean-checkout certificate tests. Linux bring-up gates the ANGLE migration. `JSVideo::updateRoot()` already releases inactive videos.

## Running nidium

- [Set up the runtime](../../../docs/en/guide/getting-started/installing.md) once. Open the NML directory. Double-click `index.nml` or run `nidium index.nml` in Windows Command Prompt, macOS Terminal or a Linux shell. Flags follow the file. Use `nidium-server script.js` for scripts.
