# Master Roadmap — nidium

See also: [[now]] (where we are, next action) · [[Architecture]] (map of the code)

## Context

- C++ rendering engine for JS apps without a browser (2016-2018), ported in December 2026 to arm64 macOS:
  SpiderMonkey 153 ESR, Skia m159 (Metal), ANGLE, Yoga 3, SDL3, FFmpeg 9, OpenSSL 4, CMake + Ninja.
- Two products: `nidium.app` (frontend, `.nml` files) and `nidium-server` (headless, `.js`).
- **Only tested on macOS.** Linux: CMake written but never built. Android: removed.
- **Windows: the server works** (2026-12-10, branch `windows`), the frontend isn't ported yet.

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

### Phase 1 — Dependencies on Windows ✅ (2026-12-10)

- [x] `nidium_dependency()` runs the shell steps in the bash of MozillaBuild (`NIDIUM_SHELL`), `.lib` names (`lib_prefix`/`lib_suffix`), `/MD` everywhere
- [x] zlib, lz4, c-ares, leveldb, jsoncpp, llhttp (CMake or compiled in nidium), wepoll
- [x] OpenSSL 4.1.1: `perl Configure VC-WIN64A no-shared no-tests no-docs no-deprecated` + `nmake build_libs`
- [x] SpiderMonkey 153: `build.sh` through MozillaBuild's bash, clang-cl, no ctypes, `patch/mozilla_windows.patch` (no ATL/MFC needed) → `js_static.lib`, `jsrust.lib`, `mozglue.lib`, `STATIC_JS_API` in `js-config.h`
- [x] No separate preset: `server` (and later `release`) work on Windows from `devenv.cmd`
- [x] googletest (`NIDIUM_UNIT_TESTS`)
- [ ] For the frontend: yoga, SDL3, libzip, rapidxml, Skia, ANGLE, PortAudio, FFmpeg

### Phase 2 — libapenetwork on Windows ✅ (2026-12-10)

- [x] `ape_event_wepoll.c`: reads level-triggered, `EPOLLOUT` only while a write would block (`events_want_write()`), cleared once reported
- [x] Winsock: `port/windows.h` + `ape_port_windows.c` (WSA errors → errno, `writev` → `WSASend`, `vasprintf`, random bytes), no `sendfile()`
- [x] `APE_loop_wakeup()`: pair of loopback UDP sockets; `timeBeginPeriod(1)` for the timers
- [x] Clock: `QueryPerformanceCounter`
- [x] `network-unittests`: 67 / 67

### Phase 3 — nidium-server.exe ✅ (2026-12-10)

- [x] `src/Port/windows`: POSIX compatibility layer (pthreads, semaphores, dirent, dlfcn, mmap, getopt_long, unistd...), force-included `Port.h`, crash stack printer
- [x] No `fork()` (`NIDIUM_NO_FORK` forced), no daemon, REPL without linenoise
- [x] `Core::Path`: drive letters (`C:/dir/`), `Path::IsAbsolutePath()`; UTF-8 code page by manifest
- [x] JS tests: 117 / 121 (2 symlinks, 2 `setOwner`: can't pass on Windows); `libnidiumcore-unittests` 108 / 108
- [ ] `HTTPStream`: reserve the 1 GB, commit as data arrives (today: all committed by `VirtualAlloc`)
- [ ] Native modules (`LoadLibrary`): untested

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
