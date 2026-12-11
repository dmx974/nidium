# Architecture — map of the code

See [[MasterRoadmap]] · [[now]] · [[Audio2]]. The detailed (and up to date) reference is `CLAUDE.md` at the root of the repository.

## Products

| Product | Executable (macOS / Windows) | Input | Own code |
|---|---|---|---|
| frontend | `bin/nidium.app` / `bin/nidium.exe` | `.nml` (markup + JS/TS/`.nts`) | `src/Frontend`, `src/Graphics`, `src/Interface`, `src/AV`, `src/Embed` |
| server | `bin/nidium-server` / `bin/nidium-server.exe` | `.js` / `.mjs` / `.ts` / `.mts` (REPL with `-i`) | `src/Server` |

`libnidiumcore` (Core, IO, Net, most of Binding) is shared, and built once per product.

## Directories of `src/`

- **libapenetwork** (C, submodule): event loop, timers (binary heap), sockets, DNS (c-ares), TLS (OpenSSL 4). Everything, rendering included, is driven by its timers. Backends: `ape_event_kqueue.c` (macOS), `ape_event_epoll.c` (Linux), `ape_event_wepoll.c` (Windows).
- **Core**: context, messages between threads (`Messages`), `TaskManager` (8 workers at most), paths & URL schemes (`Path`), LevelDB (`DB`).
- **IO / Net**: streams (`file://`, `http://`, `embed://`, `user://`, `private://`), `HTTPStream` (anonymous memory through `mmap`/`VirtualAlloc`), HTTP server (llhttp), WebSocket.
- **Binding**: everything exposed to JS. `NidiumJS` owns the SpiderMonkey 153 runtime. Classes through `ClassMapper<T>`, typed methods (`CLASSMAPPER_FN_TYPED`), ES modules (`JSModuleLoader` + synchronous `require(esm)`), native TypeScript stripping (`TypeScript.{h,cpp}` backed by Rust `oxc` staticlib in `third-party/nidium-ts/`), DevTools CDP debugger & sampling profiler.
- **Graphics**: `CanvasHandler` (node of the tree, Yoga 3 layout, transforms, native box painting, events) + a 2D (Skia m159) or WebGL / WebGL 2 `CanvasContext` (`preserveDrawingBuffer`, `toDataURL()`, GL-to-2D `drawImage()`), `Path2D`, `TextLayout` + HarfBuzz 15.2 shaping. Elements without a surface record what they draw (`SkPicture`).
- **Frontend**: NML loading, frames (`Context::frame()`): the window is only drawn when something changed, and only the parts that changed (partial redraw on Metal and OpenGL).
- **Interface**: window and OS, one directory per platform (`osx/`, `windows/`, `linux/` never built). SDL3 for the window and input.
- **AV**: audio graph (native WASAPI `IAudioClient3` on Windows, PortAudio fallback, native DSP nodes in `src/AV/dsp`, MIDI input, custom JS audio-thread nodes), video (FFmpeg 9.1, VideoToolbox on macOS, D3D11VA zero-copy via `WGL_NV_DX_interop2` on Windows).
- **Embed**: JS framework (elements, UI kit `<ui-*>`, NML 2 templates/`.nc`/`.nts` SFCs/stores/Tailwind v4/`<import>`/Router/dev mode, `require("Sound")`, `require("DSP")`), read at run time, `preload.js` first.
- **Tooling**: `types/nidium.d.ts` + `tsconfig.base.json`, `tools/nidium-ts/check.js` (`tsgo` checker), `tools/nidium-cli/nidium.js` + `bin/nidium-cli.cmd` (`init`/`install`/`remove`/`run dev`/`check`/`test`/`build`), `tools/nidium-mcp/server.js` (automation + `nidium_typecheck`/`nidium_test`/`nidium_build`), `.githooks/pre-commit`.
- **Port/windows**: POSIX compatibility layer for Windows (pthreads, dirent, dlfcn, mmap, getopt_long, unistd, crash stack printer).

## Build

- CMake + Ninja, presets: `release`, `debug`, `server`, `sanitize`, `sanitize-frontend`.
- Dependencies are downloaded (URL + SHA-256) and built **when cmake configures**, in `build/deps` (`cmake/Dependencies.cmake`, `nidium_dependency()`), via MozillaBuild bash on Windows (`tools/windows/devenv.cmd`).
- `cmake/skia`, `cmake/angle`, `cmake/yoga`, `cmake/harfbuzz` replace the upstream builds (no GN, no depot_tools).
- SpiderMonkey: extracted from Firefox ESR (`tools/mozjs/fetch.sh`), built with `mach` (`tools/mozjs/build.sh`).

## Tests

- JS: `tests/jsunittest` (121 server tests, ~470 frontend tests including AV, DSP, UIKit, NML 2, RichText, Debugger, WebGL 2), Python tests server in `tests/tests-server`.
- C++ (gtest) with `-DNIDIUM_UNIT_TESTS=ON`: `libnidiumcore-unittests` (108), `network-unittests` (67).
- Docs link/style checker: `tools/windows/check-docs.ps1`.
- Sound demos verifier: `node tools/sound/check-demos.js`.
