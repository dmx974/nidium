# Architecture — map of the code

See [[MasterRoadmap]] · [[now]]. The detailed (and up to date) reference is `CLAUDE.md` at the root of the repository.

## Products

| Product | Executable (macOS) | Input | Own code |
|---|---|---|---|
| frontend | `bin/nidium.app` | `.nml` (markup + JS) | `src/Frontend`, `src/Graphics`, `src/Interface`, `src/AV`, `src/Embed` |
| server | `bin/nidium-server` | `.js` (REPL with `-i`) | `src/Server` |

`libnidiumcore` (Core, IO, Net, most of Binding) is shared, and built once per product.

## Directories of `src/`

- **libapenetwork** (C, submodule): event loop, timers (binary heap), sockets, DNS (c-ares), TLS (OpenSSL 4). Everything, rendering included, is driven by its timers. Backends: `ape_event_kqueue.c`, `ape_event_epoll.c`. **The hard part of the Windows port.**
- **Core**: context, messages between threads (`Messages`), `TaskManager` (8 workers at most), paths & URL schemes (`Path`), LevelDB (`DB`).
- **IO / Net**: streams (`file://`, `http://`, `embed://`, `user://`, `private://`), `HTTPStream` (anonymous memory through `mmap`), HTTP server (llhttp), WebSocket.
- **Binding**: everything exposed to JS. `NidiumJS` owns the SpiderMonkey runtime. Classes through `ClassMapper<T>`, typed methods (`CLASSMAPPER_FN_TYPED`). ES modules (`JSModuleLoader`).
- **Graphics**: `CanvasHandler` (node of the tree, Yoga layout, events) + a 2D (Skia) or WebGL `CanvasContext`. Elements without a surface record what they draw (`SkPicture`).
- **Frontend**: NML loading, frames (`Context::frame()`): the window is only drawn when something changed, and only the parts that changed (Metal).
- **Interface**: window and OS, one directory per platform (`osx/`, `linux/` never built). SDL3 for the window and input.
- **AV**: audio graph (PortAudio, queue thread), video (FFmpeg, VideoToolbox on macOS, YUV frames drawn by the GPU).
- **Embed**: JS framework (elements, components, styles), read at run time, `preload.js` first.

## Build

- CMake + Ninja, presets: `release`, `debug`, `server`, `sanitize`, `sanitize-frontend`.
- The dependencies are downloaded (URL + SHA-256) and built **when cmake configures**, in `build/deps` (`cmake/Dependencies.cmake`, `nidium_dependency()`). Today all of them through `sh`/`make`/`configure` → `.a`: to adapt for Windows.
- `cmake/skia`, `cmake/angle`, `cmake/yoga` replace the upstream builds (no GN, no depot_tools).
- SpiderMonkey: extracted from the sources of Firefox ESR (`tools/mozjs/fetch.sh`), built with `mach` (`tools/mozjs/build.sh`).

## Tests

- JS: `tests/jsunittest` (121 server, 244 frontend), Python tests server in `tests/tests-server`.
- C++ (gtest) with `-DNIDIUM_UNIT_TESTS=ON`: `libnidiumcore-unittests` (108), `network-unittests` (67).

## POSIX surface (to port for Windows)

- `fork()`/`waitpid`/signals: `src/Server/Server.cpp`
- `mmap`: `src/Net/HTTPStream.cpp`, `src/IO/File.cpp`
- pthreads: ~25 files (Core, AV, Binding, Frontend, Server)
- `<unistd.h>`: ~30 files; `<dirent.h>`: 4; `dlopen`: 1
- libapenetwork: BSD sockets, eventfd/`EVFILT_USER`, `writev`, `TCP_CORK`
