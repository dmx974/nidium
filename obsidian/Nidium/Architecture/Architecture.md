# Architecture — map of the code

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

See [[MasterRoadmap]] · [[now]] · [[Audio2]]. The detailed (and up to date) reference is `CLAUDE.md` at the root of the repository.

## Products

| Product | Executable (macOS / Windows) | Input | Own code |
|---|---|---|---|
| frontend | `nidium` | `.nml` (markup + JS/TS/`.nts`) | `src/Frontend`, `src/Graphics`, `src/Interface`, `src/AV`, `src/Embed` |
| server | `nidium-server` | `.js` / `.mjs` / `.ts` / `.mts` (REPL with `-i`) | `src/Server` |

`libnidiumcore` (Core, IO, Net, most of Binding) is shared, and built once per product.

## Directories of `src/`

- **The loop** (`src/Loop`, C, the `nidiumloop` library; libapenetwork, a git submodule, until 2026-12-17, renamed `APE_`/`ape_` → `NL_`/`nl_`): event loop, timers (binary heap), sockets, DNS (c-ares), TLS (OpenSSL 4, client sessions resumed), WebSocket frames. Everything, rendering included, is driven by its timers. Backends: `nl_event_kqueue.c` (macOS), `nl_event_epoll.c` (Linux), `nl_event_wepoll.c` (Windows, with the patched copy of wepoll in `third-party/wepoll`: the loop is woken up by a packet of its completion port, `epoll_wake()`). Hooks around a turn: `nl_global::turn.begin/end`.
- **Core**: context, messages between threads (`Messages` with 1-slot inline SBO), event bus (`Events` with 1-slot inline SBO), `TaskManager` (8 workers at most), paths & URL schemes (`Path`), LevelDB (`DB`).
- **IO / Net**: streams (`file://`, `http://`, `embed://`, `user://`, `private://`), `HTTPStream` (anonymous memory through `mmap`/`VirtualAlloc`), HTTP server (llhttp), WebSocket.
- **Binding**: everything exposed to JS. `NidiumJS` owns the SpiderMonkey 153 runtime. Classes through `ClassMapper<T>`, typed methods (`CLASSMAPPER_FN_TYPED`), ES modules (`JSModuleLoader` + synchronous `require(esm)`), native TypeScript stripping (`TypeScript.{h,cpp}` backed by Rust `oxc` staticlib in `third-party/nidium-ts/`), `document.getFrameStats()` active render-loop breakdown (`renderMs`, per-step ms), DevTools CDP debugger & sampling profiler.
- **Graphics**: `CanvasHandler` (node of the tree, Yoga 3 layout, 12B `CanvasProperty<T>`, transforms/`setTransformFast`/`setTransformsBatch`, native box painting with `drawPlainBox` fast paths & portable SkSL analytical rounded-box shadows, events), `TailwindEngine.{h,cpp}` (native C++ Tailwind v4 compiler + FNV-1a L1 cache), and a 2D (Skia m159) or WebGL / WebGL 2 `CanvasContext` (`preserveDrawingBuffer`, `toDataURL()`, GL-to-2D `drawImage()`), `Path2D`, `TextLayout` + HarfBuzz 15.2 shaping. Elements without a surface record what they draw (`SkPicture`). **Architecture invariant**: UI rendering stays strictly inside Skia (`SkCanvas` / `SkRuntimeEffect` SkSL) — never raw OpenGL — for portability across OpenGL, Metal, and Graphite (Vulkan/D3D12).
- **Frontend**: NML loading, frames (`Context::frame()` with flat `m_CanvasSlots`, partial redraw, clip/save elision): the window is only drawn when something changed, and only the parts that changed (partial redraw on Metal and OpenGL).
- **Interface**: window and OS, one directory per platform (`osx/`, `windows/`, `linux/` never built). SDL3 for the window and input.
- **AV**: audio graph (native WASAPI `IAudioClient3` on Windows, PortAudio fallback, native DSP nodes in `src/AV/dsp`, MIDI input, custom JS audio-thread nodes), video (FFmpeg 9.1, VideoToolbox on macOS, D3D11VA zero-copy via `WGL_NV_DX_interop2` on Windows).
- **Embed**: JS framework (elements, UI kit `<ui-*>`, NML 2 templates/`.nc`/`.nts` SFCs/stores/Tailwind v4/`<import>`/Router/dev mode, `require("Sound")`, `require("DSP")`), read at run time, `preload.js` first.
- **Tooling**: `types/nidium.d.ts` + `tsconfig.base.json`, `tools/nidium-ts/check.js` (`tsgo` checker), `tools/nidium-cli/nidium.js` + `nidium-cli` (`init`/`install`/`remove`/`run dev`/`check`/`test`/`build`), `tools/nidium-mcp/server.js` (automation + `nidium_typecheck`/`nidium_test`/`nidium_build`), `.githooks/pre-commit`.
- **Port/windows**: POSIX compatibility layer for Windows (pthreads, dirent, dlfcn, mmap, getopt_long, unistd, crash stack printer).

## Build

- CMake + Ninja, presets: `release`, `debug`, `server`, `sanitize`, `sanitize-frontend`.
- Dependencies are downloaded (URL + SHA-256) and built **when cmake configures**, in `build/deps` (`cmake/Dependencies.cmake`, `nidium_dependency()`), via MozillaBuild bash on Windows (`tools/windows/devenv.cmd`).
- `cmake/skia`, `cmake/angle`, `cmake/yoga`, `cmake/harfbuzz` replace the upstream builds (no GN, no depot_tools).
- SpiderMonkey: extracted from Firefox ESR (`tools/mozjs/fetch.sh`), built with `mach` (`tools/mozjs/build.sh`).

## Tests

- JS: `tests/jsunittest` (121 server tests, ~480 frontend tests including AV, DSP, UIKit, NML 2, RichText, Debugger, WebGL 2, TypeScript/`.nts`, and native `Tailwind.js`), Python tests server in `tests/tests-server`.
- Benchmarks: `tests/bench/tailwind-5000/` (`node tests/bench/tailwind-5000/run-bench.js` — 50 tests × 5,000 moving Tailwind elements, Chrome vs Nidium, report in `RESULTS.md`).
- C++ (gtest) with `-DNIDIUM_UNIT_TESTS=ON`: `libnidiumcore-unittests` (108), `network-unittests` (67).
- Docs link/style checker: `tools/windows/check-docs.ps1`.
- Sound demos verifier: `node tools/sound/check-demos.js`.
