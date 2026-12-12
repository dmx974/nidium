# Master Roadmap — nidium

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

See also: [[now]] (where we are, next action) · [[Architecture]] (map of the code) · [[Audio2]] (next audio engine)

## Context

- C++ rendering engine for JS apps without a browser (2016-2018), ported in December 2026 to arm64 macOS and Windows x64: SpiderMonkey 153 ESR, Skia m159 (Metal / OpenGL), ANGLE, Yoga 3, HarfBuzz 15.2, SDL3, FFmpeg 9.1, WASAPI / PortAudio, OpenSSL 4, CMake + Ninja.
- Two products: `nidium.app` / `nidium.exe` (frontend, `.nml` files) and `nidium-server` (headless, `.js` / `.mjs`).
- **macOS & Windows work** (branch `windows`). Linux: CMake written but never built. Android: removed.

## Main goal: native nidium on Windows 10 x64 (RTX 4090)

Decision (2026-12-10): **native, no WSL, no Docker.** Toolchain: clang-cl + CMake + Ninja. OpenGL rendering first (the Linux path, NVIDIA OpenGL 4.6 driver), Direct3D later through ANGLE / Dawn.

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
- [x] No separate preset: `server` and `release` work on Windows from `devenv.cmd`
- [x] googletest (`NIDIUM_UNIT_TESTS`)
- [x] Frontend dependencies: yoga, HarfBuzz 15.2, SDL3, libzip, rapidxml, Skia, ANGLE (shader translator), PortAudio, FFmpeg 9.1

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

### Phase 4 — Frontend nidium.exe (OpenGL, audio, video) ✅ (2026-12-10)

- [x] `cmake/skia` for Windows: DirectWrite fonts, WIC images and PNG encoder (`SkPngEncoder_WIC.cpp`), Ganesh on OpenGL through WGL; `patch/skia_windows.patch` (no `IDWriteFontSet4` in SDK 10.0.20348)
- [x] ANGLE: shader translator (`NIDIUM_WEBGL_ANGLE=OFF`); Yoga, HarfBuzz, libzip, SDL3 (static), rapidxml (`patch --binary`)
- [x] OpenGL loader: `Graphics/GLFunctions_win.inc` + `LoadGLFunctions()` (opengl32.dll only exports GL 1.1)
- [x] `src/Interface/windows`: `UIWindowsInterface` (display link = `IDXGIOutput::WaitForVBlank()` thread, file dialog `IFileOpenDialog`, SDL cursors) + `System`
- [x] `src/Frontend/app/windows/main.cpp`
- [x] Audio & video: native WASAPI output (`IAudioClient3`/MMCSS) + PortAudio fallback, FFmpeg 9.1 with clang-cl, D3D11VA zero-copy GPU video decoding (`WGL_NV_DX_interop2`), 17 native DSP nodes, MIDI input
- [x] Frontend tests (~470 including AV/DSP/UIKit/WebGL 2/NML 2/RichText/Debugger): all pass except the 4 server ones, `Canvas.fillRect`/`Canvas.left`, and the 2 `SourceNode open in*` (as on macOS)
- [ ] HiDPI: `backingStorePixelRatio()` is 1 (the window has the size of the application in pixels)
- [ ] TLS: the certificates of the system aren't found (`[SSL] ... set SSL_CERT_FILE`): read the store of Windows

Bugs found by the port, on every system: the GL coop shader didn't make `gl_FragCoord` relative to the canvas, `JSImage` deleted its path twice when the stream couldn't be created, new surfaces weren't cleared.

### Phase 4b — Title bar drawn by the application ✅ on Windows (2026-12-10)

Done: `<titlebar>custom</titlebar>` and `<titlebar>nidium</titlebar>`, `<backdrop>` and `<radius>` in `<meta>`; `window.backdrop`, `window.cornerRadius`, `window.setTitleBarArea()`, `minimize()`/`maximize()`/`restore()`/`maximized`, `window._onmouseleave`; the `<windowbar>` element of the framework, styled by NSS. Demo: `examples/titlebar`, every option is a button.

Windows 10 limits: the acrylic lags behind the mouse while the window moves (a plain blur meanwhile, measured: the window follows the cursor), and the rounded corners are a region (aliased, no shadow). Windows 11 does both natively (`DWMWA_WINDOW_CORNER_PREFERENCE`, Mica), untested. Left: macOS, snap layouts (`HTMAXBUTTON`), a shadow on Windows 10 with rounded corners.

### Phase 4c — Native element engine and reactive platform (in progress)

- [x] NSS/NML phase 0: bugs of the ShadowRoot, repaints, regression tests (`tests/jsunittest/NSS.js`)
- [x] NSS/NML phase 1 (boxes): native box painting (`Canvas.setBox()`/`drawBox()`, 4–5× faster frames and memory on 10k boxes)
- [x] Framework reactivity, NML 2 templates/stores/imports, Tailwind v4 resolver, `<import>` tag, Router (`src/Embed/lib/Router.js`), `--dev` hot reload, `tools/nidium-mcp` (+ `nidium_typecheck`/`nidium_test`/`nidium_build`) + `--control` + `simulateMouse`
- [x] Native TypeScript (`oxc` Rust staticlib in `third-party/nidium-ts/`, `Nidium.stripTypes()`, `require(esm)`, `.nts` Vue-3 SFCs), `types/nidium.d.ts`, `tsgo` checker (`tools/nidium-ts/check.js`), Nidium CLI (`tools/nidium-cli/`, `bin/nidium-cli.cmd`), pre-commit hook (`.githooks/pre-commit`), `demos/boilerplate/` & `demos/ts-showcase/`
- [x] Native C++ Tailwind v4 engine (`src/Graphics/TailwindEngine.{h,cpp}`, FNV-1a L1 cache, `new Canvas("tailwind...")`, `setTransformFast()`, `setTransformsBatch()`), portable Skia/SkSL optimizations (analytical SkSL rounded-box shadow, `drawPlainBox` fast paths, inline SBO in `Events`/`Messages`, flat `m_CanvasSlots`, 12B `CanvasProperty<T>`, pre-computed `m_BoxHash`), active render-loop timing (`document.getFrameStats().renderMs`), and 50-test 5,000-element benchmark (`tests/bench/tailwind-5000/RESULTS.md`: **50 / 50 wins vs Chrome**, **3.49×** GeoMean un-VSync'd render loop)
- [ ] NSS/NML phases 2–6: incremental frames, compiled shared styles, native text in Yoga, NSS 2, compiled NML templates. See [[NSS-NML-Engine]]
- [ ] Reactive platform (native): C++ signal graph (gate R0), native stores, `nidium pack` single-binary bundle, system accessibility. See [[Reactive-Platform]]

### Phase 4d — Audio 2 (DAW-grade engine, in progress)

See [[Audio2]] for the full architecture, latency targets, and benchmarks.

- [x] Phase 1 (mostly done): native DSP nodes (`src/AV/dsp`), native `"input"` capture node (WASAPI/loopback/virtual + sinc resampler), MIDI input, WASAPI low-latency output + device clock, click-free & 2-level non-uniform convolver, true peak, `require("DSP")`, `require("Sound")`, audio demos (`daw`, `analog-rack`, `spectral`, `tracker`, `polysynth`, `studio`, `piano`)
- [ ] Phase 1 remaining: extract plain kernel classes + `ParamSet`, native file decoding & peak mipmaps for the DAW
- [ ] Phase 2: lock-free real-time core running in the device callback (`Program`, SPSC command/state rings, decoupled JS nodes with PDC) behind `NIDIUM_AUDIO_ENGINE=2`
- [ ] Phases 3–6: multi-core live + prefetch (ASIO-Guard style), DAW timeline/disk streaming/recording, ASIO/CoreAudio/PipeWire/JACK/ALSA, CLAP/VST3/AU plugins

### Phase 5 — WebGPU (Dawn)

- [ ] Dawn as a dependency (it builds with CMake; its third parties: abseil, SPIRV-Tools, Tint...)
- [ ] WebGPU exposed to JS: `navigator.gpu`, a `"webgpu"` context of `Canvas`, bound to `webgpu.h` with `ClassMapper`. Compute shaders: what would really use the GPU from JS (inference, physics, DSP)
- [ ] The WebGPU canvas composed without copy (same device as the renderer, see Phase 6)

### Phase 6 — Skia Graphite on Dawn

- [ ] One renderer for the three systems: D3D12 on Windows, Vulkan on Linux, Metal on macOS (replaces OpenGL, then the Ganesh/Metal path). `SkiaContext`, `CanvasSurface` and the composition move from `GrDirectContext` to `skgpu::graphite::Context`/`Recorder`
- [ ] MSAA for every canvas (24 GB of VRAM): no path drawn by the CPU
- [ ] Presentation: DXGI flip model (VRR/G-Sync, HDR, low latency) + partial redraw (as with Metal)
- [ ] WebGL on ANGLE (Direct3D 11 on Windows), video by D3D11VA / Vulkan Video without leaving the GPU
- [ ] Packaging (`tools/package.py`), installer

## Other leads (from CLAUDE.md, "Ideas for what's next")

- Linux: build it once, fix the CMake files (Skia through GN never tested → reuse `cmake/skia`)
- IPv6 (DNS is IPv4 only)
- `FinalizationRegistry` without callbacks, no `import()` in a `Thread`
- An app served over HTTP doesn't start (`require()` of the embedded libraries)
- A `Video` is rooted forever (never collected)
- Native modules: no CMake build
- `Json::Reader` deprecated → `Json::CharReaderBuilder`
