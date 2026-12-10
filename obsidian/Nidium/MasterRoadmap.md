# Master Roadmap — nidium

See also: [[now]] (where we are, next action) · [[Architecture]] (map of the code)

## Context

- C++ rendering engine for JS apps without a browser (2016-2018), ported in December 2026 to arm64 macOS:
  SpiderMonkey 153 ESR, Skia m159 (Metal), ANGLE, Yoga 3, SDL3, FFmpeg 9, OpenSSL 4, CMake + Ninja.
- Two products: `nidium.app` (frontend, `.nml` files) and `nidium-server` (headless, `.js`).
- **Only tested on macOS.** Linux: CMake written but never built. Android: removed.
- **Windows: nothing.** Not a single line of Windows code (the old Windows code of libapenetwork never built and was removed).

## Main goal: native nidium on Windows 10 x64 (RTX 4090)

Decision (2026-12-10): **native, no WSL, no Docker.** Toolchain: clang-cl + CMake + Ninja.
OpenGL rendering first (the Linux path, NVIDIA OpenGL 4.6 driver), Direct3D later through ANGLE.

### Phase 0 — Toolchain ✅ (2026-12-10, no admin rights needed)

Everything in `C:\Users\Admin\nidium-tools` (added to the user PATH, backup of the old PATH in `user-path-backup.txt`):

- [x] **LLVM 23.1.7** (`llvm\`): clang-cl, lld-link, llvm-lib (release tarball, SHA-256 checked) — replaces the "C++ Clang tools" component of VS, which needs admin
- [x] **MozillaBuild 4.2.1** (`mozilla-build\`): the installer needs admin, so it was extracted with 7-Zip (signature of Mozilla checked), then `msys2\tmp` and `msys2\dev\{shm,mqueue}` created. User variable `MOZILLABUILD` set
- [x] **Strawberry Perl 5.42.3.1** portable (`strawberry-perl\`, only `perl\bin` in the PATH: `c\bin` has gcc/make)
- [x] **NASM 3.02** (`nasm\`)
- [x] **7-Zip 26.06** (`7zip\`, extracted from its MSI)
- [x] Rust **1.100.1** (`rustup update`), **cbindgen 0.29.4**
- [x] Already there: VS Build Tools 2022 (MSVC 14.44, SDK 10.0.20348), CMake 4.1, Ninja, Python 3.12, Git
- [x] `tools/windows/devenv.cmd`: vcvars64 + the tools first in the PATH + `MOZILLABUILD`; checked by compiling and running a C++20 program with clang-cl (threads, Winsock)

### Phase 1 — Dependencies on Windows (`cmake/Dependencies.cmake`)

- [ ] Windows variant of `nidium_dependency()`: `.lib` libraries, commands without `sh`/`make`/`configure`
- [ ] zlib, lz4, c-ares, leveldb, jsoncpp, libzip, yoga, SDL3, llhttp: their CMake builds
- [ ] OpenSSL: `perl Configure VC-WIN64A no-shared ...` + `nmake` (or jom)
- [ ] SpiderMonkey: `tools/mozjs/build.sh` run by the bash of MozillaBuild, with clang-cl → `js_static.lib`, `mozglue`
- [ ] `windows` CMake preset (clang-cl, Ninja, run from an "x64 Native Tools Command Prompt")

### Phase 2 — libapenetwork on Windows

- [ ] Event backend: **wepoll** (epoll API on top of AFD, a single C file, BSD license) → reuse `ape_event_epoll.c`
  - ⚠️ libapenetwork registers sockets **edge-triggered** (`EPOLLET`), wepoll only has level-triggered and `EPOLLONESHOT`. Emulate: `EPOLLONESHOT`, re-armed after each event; `EPOLLOUT` only asked for when a `send()` gave `WSAEWOULDBLOCK` (otherwise a writable socket wakes the loop forever)
- [ ] Winsock: `WSAStartup()`, `closesocket()`, `WSAGetLastError()`, `ioctlsocket(FIONBIO)`, no `writev()` (`WSASend`), no `TCP_CORK` (buffer in user space)
- [ ] `APE_loop_wakeup()`: replace the eventfd with a pair of loopback sockets
- [ ] Clock: `QueryPerformanceCounter`
- [ ] Done when: `network-unittests` (67 tests) pass

### Phase 3 — nidium-server.exe

- [ ] No `fork()`: the JS runs in the main process (as with `NIDIUM_SERVER_NO_FORK`), no `waitpid`/`setrlimit`/POSIX signals (`src/Server/Server.cpp`)
- [ ] `HTTPStream`: `mmap` → `VirtualAlloc` (reserve 1 GB, then commit); `IO/File.cpp`: `mmap` → `CreateFileMapping`/`MapViewOfFile`
- [ ] Threads: pthreads in ~25 files (`Core/Messages`, `TaskManager`, `AV`, `JSThread`...) → `std::thread`/`std::mutex`, or a compatibility layer
- [ ] `<unistd.h>` (~30 files), `<dirent.h>` (4), `dlopen` → `LoadLibrary` (native modules)
- [ ] `Core::Path`: drive letters, `\`, `file:///C:/...`
- [ ] REPL (`-i`): Windows console
- [ ] Done when: `nidium-server unittests.js` → 121 tests, + `libnidiumcore-unittests` (108)

### Phase 4 — Frontend nidium.exe (OpenGL)

- [ ] `cmake/skia` for Windows: DirectWrite fonts, WIC images (`SkImageGeneratorWIC`, a PNG encoder instead of `SkPngEncoder_CG`), Ganesh on OpenGL through WGL
- [ ] ANGLE: only the shader translator (as on Linux, `NIDIUM_WEBGL_ANGLE=OFF`)
- [ ] `src/Interface/windows`: `WinUIInterface` + `System` (SDL3 does most of it; `src/Embed` found through `GetModuleFileName`, dialogs, notifications)
- [ ] `src/Frontend/app/windows/main.cpp`
- [ ] PortAudio on WASAPI, FFmpeg (MSYS build of MozillaBuild, or LGPL binaries)
- [ ] Done when: `nidium.exe ..\tests\jsunittest\unittests.nml --frontend` → ~240/244, demos of `~/dev/nidium-demo`

### Phase 5 — Later

- [ ] ANGLE on Direct3D 11 for WebGL and the canvas shaders (the equivalent of the Metal path)
- [ ] DXGI flip model presentation + partial redraw (as with Metal)
- [ ] D3D11VA video decoding
- [ ] Packaging (`tools/package.py`), installer

## Other leads (from CLAUDE.md, "Ideas for what's next")

- Linux: build it once, fix the CMake files (Skia through GN never tested → reuse `cmake/skia`)
- IPv6 (DNS is IPv4 only)
- Audio graph: feedback loops are never processed
- `FinalizationRegistry` without callbacks, no `import()` in a `Thread`
- An app served over HTTP doesn't start (`require()` of the embedded libraries)
- A `Video` is rooted forever (never collected)
- Native modules: no CMake build
- `Json::Reader` deprecated → `Json::CharReaderBuilder`
