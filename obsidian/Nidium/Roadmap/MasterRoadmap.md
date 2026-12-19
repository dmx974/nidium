# Master Roadmap — nidium

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

[[now|Current work]] · [[Architecture|Code map]] · [[Audio2]] · [[NSS-NML-Engine]] · [[Reactive-Platform]]

This is the single planning document for all platforms. The 2026-12-12 review compared both planning lists with the implementation, build options and checked-in test baselines. Historical test results below describe their original runs. A source review does not certify a new platform build.

## Now

0. **V8 and the in-tree loop (on `master` since 2026-12-18, pushed)** — what is left to verify: macOS and Linux builds. Checked on Windows on 2026-12-18: DevTools with the frontend of a real Edge, `tests/dom`, `tests/webgl`, and a build of everything from a clean clone. See [[now]] and the Runtime section below.
1. **Audio 2** — finish the Phase 1 kernel and parameter work, native file decoding and DAW peak mipmaps before moving mixing into the device callback. See [[Audio2]].
2. **Native UI** — measure the incremental frame work in [[NSS-NML-Engine]] and the native signal prototype at gate R0 in [[Reactive-Platform]]. Add the nested `demos/showcase/photoreal/` scenes to `demos/launcher/catalog.js`.
3. **Graphics** — run WebGPU under the macOS frontend sanitizers. Keep the two WebGL conformance baselines stable. The Linux build gates the next ANGLE backend.

## How to maintain this note

- **Next** means agreed work. **Later** marks a candidate. **Decision** names an unresolved choice. **On hold** records a deliberate pause and the date when known. A checked box records an implemented milestone within the stated platform scope.
- Keep this short list current. Record open work in the relevant section with its reason, code location, dependency and effort where known. Move completed details to the code reference and commit history. Keep platform milestones and evidence here where they prevent duplicate work.
- Use [[now]] for the next session and [CLAUDE.md](../../../CLAUDE.md) for implementation details. New roadmap entries belong here.

## Platform snapshot

| Target | Current implementation | Next verification |
| --- | --- | --- |
| macOS arm64 | Ganesh on Metal, ANGLE on Metal with generated WebGL 1 and 2, Dawn WebGPU, VideoToolbox and cubeb | Sanitizers, display changes, device loss and packaging |
| Windows x64 | WGL and Ganesh, system OpenGL WebGL 1 and 2 with ANGLE shader translation, Dawn WebGPU on Direct3D 12, D3D11VA, WASAPI and optional PortAudio | DPI, large streams, native modules and certificate trust on a clean checkout |
| Linux | CMake support and the system OpenGL path are present. No post-port build is recorded. | Build the server, then the GTK/X11 frontend before replacing graphics backends |
| Intel Mac and Android | Intel Mac is unverified. Android sources were removed. | Retest Intel Mac later. Keep Android on hold pending a SpiderMonkey 153 port. |

Two products share the C++ core. The frontend runs NML and the headless server runs JS and ES modules. The December port uses V8 15.9 (SpiderMonkey 153 ESR until 2026-12-17), Skia m159, Yoga 3, HarfBuzz 15.2, SDL3, FFmpeg 9.1, OpenSSL 4, CMake and Ninja. Check `CMakeLists.txt`, `src/CMakeLists.txt` and `cmake/Dependencies.cmake` for platform gates.

## Windows port and shared engine milestones

The original Windows target was native Windows 10 x64 on an RTX 4090, using clang-cl, CMake and Ninja. The port started with OpenGL on 2026-12-10. The toolchain locations below record that workstation's existing setup. Keep future project downloads and generated files inside their owning project as described in [[Home]].

### Phase 0 — Toolchain ✅ (2026-12-10, no admin rights needed)

Portable Windows build tools used for the initial port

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

### Phase 2 — the loop on Windows ✅ (2026-12-10)

- [x] `nl_event_wepoll.c`: reads level-triggered, `EPOLLOUT` only while a write would block (`events_want_write()`), cleared once reported
- [x] Winsock: `port/windows.h` + `nl_port_windows.c` (WSA errors → errno, `writev` → `WSASend`, `vasprintf`, random bytes), no `sendfile()`
- [x] `NL_loop_wakeup()`: pair of loopback UDP sockets; `timeBeginPeriod(1)` for the timers. Since 2026-12-17: a packet posted to the completion port of wepoll (`epoll_wake()`), 1.7 µs instead of 4.7 µs (`tests/bench/loop-wake`)
- [x] Clock: `QueryPerformanceCounter`
- [x] `network-unittests`: 67 / 67

### Phase 3 — nidium-server ✅ (2026-12-10)

- [x] `src/Port/windows`: POSIX compatibility layer (pthreads, semaphores, dirent, dlfcn, mmap, getopt_long, unistd...), force-included `Port.h`, crash stack printer
- [x] No `fork()` (`NIDIUM_NO_FORK` forced), no daemon, REPL without linenoise
- [x] `Core::Path`: drive prefixes, `Path::IsAbsolutePath()`; UTF-8 code page by manifest
- [x] JS tests: 117 / 121 (2 symlinks, 2 `setOwner`: can't pass on Windows); `libnidiumcore-unittests` 108 / 108. They pass since 2026-12-18 (221 of 221): `realpath()` follows links, and the port has the user and group functions of POSIX
- [x] **2026-12-18** — an HTTP stream of unknown length reserves its 1 GiB and commits it as the body comes, by steps of 1 MB (`HTTPStream::commitBuffer()`; `mmap(PROT_NONE)` is `MEM_RESERVE` and `mprotect()` `MEM_COMMIT` in `src/Port/windows/Port.cpp`). 8 such streams: 8221.8 MB of commit charge before, 24.8 MB after.
- [ ] **Later** — test Windows native modules. `dlopen()` delegates to `LoadLibraryA()` in the Windows port.

### Phase 4 — Frontend nidium (OpenGL, audio, video) ✅ (2026-12-10)

- [x] `cmake/skia` for Windows: DirectWrite fonts, WIC images and PNG encoder (`SkPngEncoder_WIC.cpp`), Ganesh on OpenGL through WGL; `patch/skia_windows.patch` (no `IDWriteFontSet4` in SDK 10.0.20348)
- [x] ANGLE: shader translator (`NIDIUM_WEBGL_ANGLE=OFF`); Yoga, HarfBuzz, libzip, SDL3 (static), rapidxml (`patch --binary`)
- [x] OpenGL loader: `Graphics/GLFunctions_win.inc` + `LoadGLFunctions()` (opengl32.dll only exports GL 1.1)
- [x] `src/Interface/windows`: `UIWindowsInterface` (display link = `IDXGIOutput::WaitForVBlank()` thread, file dialog `IFileOpenDialog`, SDL cursors) + `System`
- [x] `src/Frontend/app/windows/main.cpp`
- [x] Audio & video: native WASAPI output (`IAudioClient3`/MMCSS) + PortAudio fallback, FFmpeg 9.1 with clang-cl, D3D11VA zero-copy GPU video decoding (`WGL_NV_DX_interop2`), 17 native DSP nodes, MIDI input
- [x] Frontend tests (~470 including AV/DSP/UIKit/WebGL 2/NML 2/RichText/Debugger): all pass except the 4 server ones, `Canvas.fillRect`/`Canvas.left`, and the 2 `SourceNode open in*` (as on macOS)
- [ ] HiDPI: `backingStorePixelRatio()` is 1 (the window has the size of the application in pixels)
- [ ] **Later** — verify Windows system root certificates from a clean checkout. `src/Loop/nl_ssl.c` reads the Windows ROOT store. Test trust and rejection before closing this item.

Bugs found by the port, on every system: the GL coop shader didn't make `gl_FragCoord` relative to the canvas, `JSImage` deleted its path twice when the stream couldn't be created, new surfaces weren't cleared.

### Phase 4b — Title bar drawn by the application ✅ on Windows (2026-12-10)

The current default is `nidium` with a 10 px radius. Supported options include `<titlebar>custom</titlebar>` and `<titlebar>nidium</titlebar>`, `<backdrop>` and `<radius>` in `<meta>`; `window.backdrop`, `window.cornerRadius`, `window.setTitleBarArea()`, `minimize()`/`maximize()`/`restore()`/`maximized`, `window._onmouseleave`; the `<windowbar>` element of the framework, styled by NSS. Demo: `examples/titlebar`, every option is a button.

Windows 10 uses a blur fallback during movement and an alpha backbuffer for smooth corners. Verify the Windows 10 shadow, Windows 11 native corners and Mica, snap layouts (`HTMAXBUTTON`) and macOS title bar parity.

### Phase 4c — Native element engine and reactive platform (in progress)

- [x] NSS/NML phase 0: bugs of the ShadowRoot, repaints, regression tests (`tests/jsunittest/NSS.js`)
- [x] NSS/NML phase 1 (boxes): native box painting (`Canvas.setBox()`/`drawBox()`, 4–5× faster frames and memory on 10k boxes)
- [x] Framework reactivity, NML 2 templates/stores/imports, Tailwind v4 resolver, `<import>` tag, Router (`src/Embed/lib/Router.js`), `--dev` hot reload, `tools/nidium-mcp` (+ `nidium_typecheck`/`nidium_test`/`nidium_build`) + `--control` + `simulateMouse`
- [x] Native TypeScript (`oxc` Rust staticlib in `third-party/nidium-ts/`, `Nidium.stripTypes()`, `require(esm)`, `.nts` Vue-3 SFCs), `types/nidium.d.ts`, `tsgo` checker (`tools/nidium-ts/check.js`), Nidium CLI (`tools/nidium-cli/`, `nidium-cli`), pre-commit hook (`.githooks/pre-commit`), `demos/boilerplate/` & `demos/ts-showcase/`
- [x] Native C++ Tailwind v4 engine (`src/Graphics/TailwindEngine.{h,cpp}`, FNV-1a L1 cache, `new Canvas("tailwind...")`, `setTransformFast()`, `setTransformsBatch()`), portable Skia/SkSL optimizations (analytical SkSL rounded-box shadow, `drawPlainBox` fast paths, inline SBO in `Events`/`Messages`, flat `m_CanvasSlots`, 12B `CanvasProperty<T>`, pre-computed `m_BoxHash`), active render-loop timing (`document.getFrameStats().renderMs`), and 50-test 5,000-element benchmark (`tests/bench/tailwind-5000/RESULTS.md`: **50 / 50 wins vs Chrome**, **3.49×** GeoMean un-VSync'd render loop)
- [ ] NSS/NML phases 2–6: incremental frames, compiled shared styles, native text in Yoga, NSS 2, compiled NML templates. See [[NSS-NML-Engine]]
- [ ] Reactive platform (native): C++ signal graph (gate R0), native stores, `nidium pack` single-binary bundle, system accessibility. See [[Reactive-Platform]]

### Phase 4d — Audio 2 (DAW-grade engine, in progress)

See [[Audio2]] for the full architecture, latency targets, and benchmarks.

- [x] Phase 1 (mostly done): native DSP nodes (`src/AV/dsp`), native `"input"` capture node (WASAPI/loopback/virtual + sinc resampler), MIDI input, WASAPI low-latency output + device clock, click-free & 2-level non-uniform convolver, true peak, `require("DSP")`, `require("Sound")`, audio demos (`daw`, `analog-rack`, `spectral`, `tracker`, `polysynth`, `studio`, `piano`)
- [ ] Phase 1 remaining: extract plain kernel classes + `ParamSet`, native file decoding & peak mipmaps for the DAW
- [ ] Phase 2: lock-free real-time core running in the device callback (`Program`, SPSC command/state rings, decoupled JS nodes with PDC) behind `NIDIUM_AUDIO_ENGINE=2`
- [ ] Phases 3–6: multi-core live + prefetch (ASIO-Guard style), DAW timeline/disk streaming/recording, ASIO/CoreAudio/PipeWire/JACK/ALSA, CLAP/VST3/AU plugins

### Phase 4e — Inspector and developer tools

- [x] Native inspector with tree, live property and Tailwind edits, component state, write breakpoints, 3D selection focus, frame analysis and system telemetry. Reuse an existing inspector, preserve window bounds and reconnect across target reloads. See [[now]] for regression coverage.
- [x] Offline Lucide icons, NML tags, cached vector paths and the icon browser in `demos/icones/`.

### Phase 5 — WebGPU on Dawn

Started 2026-12-10. The platform gate is `NIDIUM_WEBGPU`, enabled by default on macOS and, since 2026-12-18, on Windows (Dawn on Direct3D 12, next to a window drawn with OpenGL). Native WebGPU on Linux remains open.

- [x] Metal-only Dawn dependency and generated API from the WebGPU IDL. See `cmake/Dependencies.cmake`, `tools/webgpu/generate.py` and `src/Binding/JSWebGPU.cpp`.
- [x] `__nidium__.gpu`, standard DOM `navigator.gpu`, WGSL compute and render pipelines, mapped buffers, texture uploads and `canvas.getContext("webgpu")`. See `tests/jsunittest/WebGPU.js` and the three.js WebGPU showcase.
- [x] GPU composition on macOS. `src/Graphics/GPUSwapChain.{h,cpp}` alternates two IOSurfaces between Dawn textures and Skia images. The queues are separate and ordered at presentation.
- [x] **2026-12-18** — WebGPU on Windows. Dawn is built with its Direct3D 12 backend (`cmake/Dependencies.cmake`: the headers of DirectX-Headers before the ones of the SDK of the Build Tools, the Direct3D components of System32, no C++ modules). `src/Graphics/GPUSwapChain_win.cpp` shares a Direct3D 11 texture with Dawn by a handle of NT, waits for the fence of its queue, and gives what was drawn to Skia through `WGL_NV_DX_interop2` (a copy by Direct3D 11 into a texture OpenGL accepts, then one by Skia), or through the CPU without the extension and for the first image. The 25 tests of `tests/jsunittest/WebGPU.js` pass both ways and with the collector under stress, the frontend suite is at 843 of 843, and three.js draws with its WebGPU renderer (`tests/dom/run.sh targets`: `three-scene` 9 of 9).
- [ ] **Later** — Windows: measure a WebGPU canvas that fills a large window (two copies by the GPU per image, and a wait until the GPU drew it), and try the path on the drivers of AMD and Intel (only NVIDIA was run). Dawn compiles its shaders with FXC there: shipping DXC would give `shader-f16` and faster compilations.
- [x] The [WebGPU guide](../../../docs/en/guide/graphics/webgpu.md) and [API reference source](../../../docs/JSWebGPU.cpp.py) cover entry points, formats, supported sources and limits.
- [ ] **Next** — run the frontend suite with `sanitize-frontend` on macOS. Exercise buffer mapping, compute readback, canvas presentation, resize, teardown and external image copies. ASan and UBSan cover the binding and swap chain. Dawn itself is outside that instrumentation. Record the results.
- [ ] **Later** — implement true video external textures. `GPUDevice.importExternalTexture()` is unsupported in `tools/webgpu/rules.py`. A video can already be copied with `copyExternalImageToTexture()`.
- [ ] **Later** — support a WebGPU canvas as input to `copyExternalImageToTexture()`, `drawImage()` and `texImage2D()`. Define device ownership and synchronization first.
- [ ] **Later** — replace repeated CPU readback in `JSWebGPU.cpp` with shared Skia or WebGL textures where possible. Measure per-frame sources separately from one-time uploads.
- [ ] **Later** — apply canvas `colorSpace`, `toneMapping`, Display P3 and extended range to presentation. Apply destination color space to image copies. Coordinate with window color management below.
- [ ] **Later** — report buffer and texture allocations to the JS collector. Measure memory retained until collection when callers omit `destroy()`.
- [ ] **Later** — exercise real device loss and recovery. The callback reports `device.lost`. Define how a canvas replaces the last image after loss.
- [ ] **Later** — add compatibility feature level, `compilationHints` and worker access as applications require them. The current binding runs in the main context.

### Phase 6 — Graphics backends and presentation

- [ ] **Decision** — prototype Skia Graphite on Dawn before replacing Ganesh. Measure the value of a shared 2D and WebGPU device and queue. ANGLE still needs texture sharing. The migration affects `SkiaContext`, `CanvasSurface` and composition, moving from `GrDirectContext` to Graphite context and recorder APIs. Large.
- [ ] **Later** — target D3D12 for Windows, Vulkan for Linux and Metal for macOS. Investigate ANGLE on D3D11 for Windows, preserve GPU video delivery through D3D11VA and evaluate Vulkan Video.
- [ ] **Later** — test up-front MSAA allocation across canvases, GPU path coverage and VRAM use. Profile the previously observed ~22 ms mid-animation cost in `SkiaContext::updateMultisampling()`.
- [ ] **Later** — evaluate DXGI flip presentation, variable refresh, HDR, low latency and partial redraw. For Linux OpenGL, test `EGL_EXT_buffer_age` to avoid full redraw when previous buffer content is known.
- [ ] **Later** — test interactive Metal resize, moving between displays, HDR and wide-gamut screens, and dual-GPU Macs. Window IOSurfaces currently lack an explicit color space.
- [ ] **Next when Linux builds** — keep system OpenGL working until a replacement ships. For Dawn on Linux, enable Vulkan and share DMA-BUFs or Vulkan images with Skia in place of IOSurfaces.

## WebGL

The IDL work started on 2026-12-11. `src/CMakeLists.txt` chooses generated Khronos bindings with ANGLE on Metal. With `NIDIUM_WEBGL_ANGLE=OFF` it builds **both** `JSWebGLLegacy.cpp` and `JSWebGL2Legacy.cpp`. The latter implements WebGL 2 and additional WebGL 1 operations on system OpenGL. Older hand-written WebGL 1 counts predate this combination.

| Checked-in baseline | Pages with every check passing | Remaining pages | Source |
| --- | ---: | ---: | --- |
| WebGL 1, ANGLE (macOS) | 903 / 940 | 37 | [cts.expected](../../../tests/webgl/cts.expected) |
| WebGL 2, ANGLE (macOS) | 1,932 / 2,072 | 140 | [cts2.expected](../../../tests/webgl/cts2.expected) |
| WebGL 1, system OpenGL (Windows, NVIDIA) | 745 / 940 | 195 | [cts.windows.expected](../../../tests/webgl/cts.windows.expected) |
| WebGL 2, system OpenGL (Windows, NVIDIA) | 1,559 / 2,072 | 513 | [cts2.windows.expected](../../../tests/webgl/cts2.windows.expected) |

A page needs at least one check and equal passed and total counts. The remaining pages include zero-check results. `run.sh` compares with `cts.<platform>.expected` when the platform has one: Windows does, its WebGL is the OpenGL binding. After binding changes run `tests/webgl/run.sh` and `tests/webgl/run.sh --version 2` and review any baseline updates.

- [ ] **Next after Linux bring-up** — implement the 2026-12-11 ANGLE decision. Build an OpenGL or Vulkan backend in `cmake/angle`, choose EGL or GLX display integration, and share a DMA-BUF or texture with Skia on a real Linux driver. Compare both suites before retiring translation and emulation on any platform that depends on them.
- [ ] **Later** — investigate video texture colors, rotation and waiting tests, embedded profiles, 10/16-bit channels, EXIF orientation and premultiplication close to zero alpha. SVG image support remains out of scope.
- [ ] **Later** — triage `new ImageData()`, pre-layout `clientHeight`, workers and reloads. Record browser-origin cases separately because Nidium has a different origin model.
- [ ] **Later** — cover double underscores in shader names, the two non-ASCII harness throws and the remaining framebuffer, scissor and blend cases.
- [ ] **Later** — reproduce WebGL 2 uploads to 3D textures from canvases taller than 16,384 pixels and ANGLE framebuffer completeness with base level beyond the last level (`immutable-tex-render-feedback`).
- [x] **2026-12-18** — `tests/webgl` on Windows, which the OpenGL binding had never been run against: 13 pages of WebGL 1 and 62 of WebGL 2 crashed, in a thread of the driver. A buffer that only a vertex attribute (or the indices of a vertex array) used was collected and deleted, and the next draw read the null pointer of the application OpenGL then has there; deleting an object unbound whatever had its last target since; `texImage*()` and `readPixels()` took arrays too small for what they were asked, numbers for addresses, and more of a picture than it has; a draw from an empty buffer read at address 0 (the contexts have robust buffer access now); a transform feedback was given more vertices than its buffers take, up to a count that overflows; a level of a texture was copied from another level of the same one; and what nidium reads and makes itself in the context (the picture of the canvas, its drawing buffer at each resize) followed the pixel parameters and buffers of the application, which ended the process. No page crashes anymore: 745 of 940 and 1,559 of 2,072 pass every check (695 and 1,259 before). With it: the part of a picture `UNPACK_SKIP_PIXELS` and `UNPACK_SKIP_ROWS` ask for, `UNPACK_FLIP_Y_WEBGL` for a canvas read by the CPU, `null` to detach from a framebuffer. `CLAUDE.md`, WebGL, has what the binding checks; `tests/jsunittest/WebGL2.js` has the cases.
- [ ] **Later** — the OpenGL binding, what `tests/webgl` still fails there without crashing: the indices of a draw aren't checked against the buffers (harmless with robust access, WebGL wants `INVALID_OPERATION`), a WebGL canvas isn't a source of `texImage2D()` (it throws), `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL` aren't applied to arrays, and `khr-parallel-shader-compile` blocks for 25 s once the driver has cached its shaders. Read `cts.windows.expected` and `cts2.windows.expected` for the pages; most of it is only worth doing with the generated binding (ANGLE on Direct3D 11, in Runtime).
- [x] **2026-12-18** — the OpenGL binding (`JSWebGL2Legacy.cpp`, what Windows builds) listed `WEBGL_lose_context` with a `loseContext()` and a `restoreContext()` that did nothing: an application that lost its context to test what it does about it waited for `webglcontextlost` without end (`tests/dom/run.sh display` stopped there on Windows). The extension isn't listed anymore, `getExtension()` gives null as upstream's binding does. A context that is really lost and restored there (every native a no-op meanwhile, the objects of before refused, the state of a new context) is only worth doing with the generated binding.
- [ ] **Later** — cover `EXT_disjoint_timer_query` and `EXT_disjoint_timer_query_webgl2` on the generated path. The legacy binding lists the WebGL 2 extension. Track `OVR_multiview2` separately because ANGLE Metal lacks it. See `tools/webgl/rules.py`.
- [ ] **Later** — add `drawingBufferStorage()`, JPEG encoding for `toDataURL()` and `toBlob()`. PNG export is implemented. Schedule the separate dEQP suite.

## Audio and video

The 2026-12-10 media review established playback against the audible device clock, exact seeks, GPU-backed 8/10-bit images and PQ-to-SDR conversion. The original film sync check was by ear. See `src/AV/Video.cpp`, `src/Binding/JSVideo.cpp`, `tests/jsunittest/AV/Video.js` and [[Audio2]] for the separate audio engine plan.

### Playback and tracks

- [x] **Video lifetime and sizing** — `JSVideo::updateRoot()` roots opening and playing videos and releases inactive ones. `JSVideo::setSize()` defers drawing until the canvas has dimensions and responds to resize events. Keep regressions for collection after pause and construction before layout.
- [ ] **On hold since 2026-12-10** — video over HTTP. `Video::open()` passes a path to FFmpeg. Add a stream reader with seek support comparable to `AVStreamReader`. Isolate stalled sources so `Audio.cpp` readiness checks do not block unrelated sounds. Moderate.
- [ ] **Later** — if 24 fps judder is visible at 60/120 Hz, select the image for the predicted display time in the frame loop. `Video::displayFrame()` currently uses millisecond timers. Small to moderate.
- [ ] **Later** — measure skipping unreferenced pictures during keyframe-to-target decoding with FFmpeg `skip_frame`. The original 4K60 example took 0.6 s with four-second keyframes. Small.
- [ ] **Later** — normalize nonzero `start_time` across seek, clock, duration and `currentTime`. Let pictures start before delayed audio. Test the two cases independently.
- [ ] **Later** — enumerate `audioTracks` and preserve position when switching. The current reader chooses the first audio stream. Expose position on the node returned by `video.getAudioNode()`. Small to moderate.
- [ ] **Decision** — support embedded SubRip/ASS and external WebVTT via `<track>`? Synchronize with the media clock and render with Skia paragraphs. Moderate to large.

### Standard DOM media

The native `<ui-video-player>` already has controls. The following items concern `src/Embed/dom/media.js`.

- [ ] **Later** — support `playbackRate` beyond 1 and decide how to resample or mute sound at other speeds.
- [ ] **Later** — provide built-in `controls` for audio and video, source selection via `<source>`, and lazy opening via `preload`.
- [ ] **Later** — expose `progress` and network state alongside streaming. Handle audio-only files presented to `<video>`.

### Color and display

- [ ] **Decision** — preserve HDR on capable displays? This requires color-managed compositor surfaces and extended range on macOS. Large.
- [ ] **Later** — extend `Graphics::VideoFrameColorFilter()` beyond PQ with an HLG curve and convert SDR BT.2020 primaries to BT.709 in addition to the current matrix handling. Small.
- [ ] **Later** — handle HDR10+ and Dolby Vision scene metadata. Static HDR10 and Dolby Vision base-layer playback are the baseline. Moderate for HDR10+, large for Dolby Vision.

### Reliability and build choices

- [ ] **Later** — remove mutex-based queue signaling from `Audio::OutputCallback()` (`NIDIUM_PTHREAD_SIGNAL`). Coordinate with the lock-free Phase 2 design.
- [ ] **Later** — test output device changes with headphones and display unplug events. Verify cubeb default-device following, WASAPI recovery and PortAudio behavior before changing code.
- [ ] **Later** — if the sparse-video audio-gap test underruns again, trace queue activity at the empty callback. The OpenGL suite saw one underrun in two runs and none in ten traced repeats.
- [ ] **Decision** — implement or retire the legacy `reverb` node. `AudioNodeReverb::process()` in `src/AV/AudioNode.cpp` returns immediately. The separate `fdn-reverb` DSP in `src/AV/dsp/Reverb.cpp` already renders audio.
- [ ] **Decision** — select the supported FFmpeg formats per target. The Windows configuration already uses `--disable-everything` and explicit codecs. The common configuration enables lists without narrowing all defaults. Measure footprint and compatibility before changing it.
- [ ] **Later** — evaluate the tradeoffs of private CoreAudio APIs. The cubeb Rust build sets `NO_PRIVATE_APIS_IN_COREAUDIO`.
- [ ] **Later, with Linux** — verify VAAPI decoding and GPU texture sharing. Compare cubeb-pulse-rs with the C PulseAudio and ALSA backends.

## Standard DOM and the NML framework

The standard DOM targets React and Vue compatibility. It remains opt-in via `<application dom="standard">`. `src/Embed/default.nml` still loads framework components and NSS. Native UI components, Tailwind and SFCs have their own implementation milestones in Phase 4c.

- [ ] **On hold** — ask before starting standard DOM geometry and observers (`getBoundingClientRect()`, `ResizeObserver`, `IntersectionObserver`).
- [ ] **On hold** — ask before implementing the remaining form controls, interactive `<select>`, validation and submission.
- [ ] **Decision before each step** — revisit the 2026-12-10 migration sequence against the current NML 2 platform. First consider standard DOM as the default and migrate `default.nml`. Then port or retire affected frontend tests, `tests/bench` and demos. Only consider removing the old canvas-based framework, NSS and components once callers have a replacement.
- [ ] **Later** — track remaining layout, scrolling, text, painting, canvas and text-field compatibility limits alongside the DOM sections of [CLAUDE.md](../../../CLAUDE.md). Preserve [[Wheel]] across both paths.

## Platform bring-up and distribution

- [ ] **Later** — build Linux after the December port. Start with the headless server in a container, then test GTK/X11, SDL3 X11 integration and the Skia GN build on a graphics-capable machine. Evaluate reusing `cmake/skia`. This gates Linux ANGLE, Dawn, video and audio work.
- [ ] **Later** — retest Intel Macs and run the macOS DMG step in `tools/package.py`. Validate Windows packaging and the installer independently.
- [ ] **On hold** — Android depends on a SpiderMonkey 153 port before restoring the removed platform sources.
- [ ] **Decision** — determine whether worktrees should share dependency builds. `cmake/NidiumDependency.cmake` includes checkout paths in stamps. Avoid invalidating another tree's sources. A change to key generation would trigger a one-time rebuild.
- [ ] **On hold** — continuous integration remains deferred.

## Performance: what was slow by design (surveyed and worked through on 2026-12-18)

Three read-only surveys of the code that dates from 2016-2018 (`src/Embed/framework`, the core and the loop, bindings and graphics), then one pass over every item of them, by four worktrees, each change measured before and after on Windows (release, a machine that was building at the same time: the numbers are ranges). A checked item says what it gave. One left open says what was measured and why nothing was changed: don't start it again without a case that shows it. Effort: S hours, M days, L weeks. The L items were left out on purpose: HTTP/2, a loop on IOCP, a startup snapshot of V8, the generated WebGL binding on ANGLE with Direct3D 11, dirty bits in the tree of canvases.

Startup and engine:

- [x] **2026-12-18** — `require("Tailwind")` ran for each element with a class (`framework/elements/element.js`, `processClasses()`): 2000 elements in 126 ms, 16 ms once asked for once.
- [x] **2026-12-18** — `require()` from a file that was `load()`ed resolved again at each call (the caller looked up on the stack, a `Path` with `realpath()`, stream probes, and only then the cache). What a name resolves to is kept by where it's asked from (`JSModules::m_Resolved`): 2000 `require("Tailwind")` 107.6 → 3.6 ms, `require("OS")` 135.7 → 3.0 ms. The callers inside methods of the UI kit ask once, at the top of their file.
- [x] **2026-12-18** — no V8 code cache: the framework was parsed and compiled at each start. The frontend keeps what V8 compiled in `v8-code/` of the cache of the user (`Binding/JSCodeCache.h`): a file per source of 1 KB and more, named after a hash of the source, of the version of V8 and of its flags, written 2 s after the source was first compiled (1 ms at a time), in a directory trimmed to 64 MB. `NIDIUM_NO_CODE_CACHE=1` disables it. Now that the UI kit is read on demand, compiling was only 4 to 5 ms of the 33 ms of the framework: the default application has its framework loaded in 28.9 ms instead of 32.9 and its first picture at the same time (it waits for the OpenGL driver), `demos/kit/gallery.nml` shows its first picture at 170 ms instead of 182. The WebGL binding of 2016 keeps what the translator of ANGLE makes of a shader the same way: `demos/showcase/city` (36 shaders) 18.7 → 1.6 ms of translation. Left as it is: TypeScript is transpiled again each time (oxc takes 0.44 ms for the 32 KB of `demos/ts-showcase`, less than opening a file per source), the server has no code cache, and a startup snapshot is still later (L).
- [x] **2026-12-18** — the framework loaded everything at startup. A file of the UI kit is read when something it adds is first asked for (`framework/ui/index.js`, the `FILES` table), `nunjucks.js` when a template is first compiled, `dom/standard.js` only for `dom="standard"`: "framework loaded" 71-78 → 31 ms of JS, done 67 ms after the process starts instead of 131.
- [ ] **Later** — the first picture didn't follow the framework: 183 to 196 ms after the process starts (220 to 233 with the framework of before on the same loaded machine, 190 on a quiet one). The window is created 157 ms in, when the thread that loads the OpenGL driver is done (110 ms, NVIDIA), then 25 ms go to the window, the root canvas, the title bar and the layout (`NIDIUM_STARTUP_TIMING=1`). What is left is there, not in JS. M.
- [ ] **Later** — the collector: `maybeGC()` asks for a moderate memory pressure every 3 s while JS runs (`src/Binding/NidiumJS.cpp`), which V8 runs as a collection that reduces the footprint (minimal heap growth, new space shrunk, more compaction: `heap.cc`), and V8 knows nothing of what native objects hold (surfaces, images, video frames, WebGL). Tell it with `v8::ExternalMemoryAccounter`, then ask for ordinary collections or none. M. Read; measure with `--trace-gc`.

Framework of 2016 and NML 2 (`src/Embed`):

- [ ] **Later** — NML 2 templates and `<script setup>` run inside `with (Proxy)` (`lib/Template.js`): 15 us per expression against 0.02 on a plain object, measured; 263 uses in 47 demo files. Compile templates to functions that name their scope. M. (Code of 2026, not 2016.)
- [x] **2026-12-18** — a text node measured every line at each paint and read the dimensions of its parent for nothing: it measures for `textAlign` center and right only (`framework/elements/textnode.js`). 10.2 → 6.6 us per paint of a line at the left.
- [ ] **Later** — a text node is still a canvas painted by JS with its own 2D context. The native `Paragraph` (`canvas.setMeasure()`, `setBox(style, paragraph)`) wasn't put there: its line breaking and the place of its glyphs aren't the ones of `breakText()` and `fillText()` (one font, no shaping), so the text of every application would move by a pixel or more. To do with the applications at hand, picture by picture. M.
- [x] **2026-12-18** — inherited styles (`color`, `fontSize`...) were read through a chain of Proxies, one per canvas. They are read by walking up the parents over plain objects (`ElementStyle.readInherit()`, `additions/Canvas.js`), and a write asks a repaint of what paints itself only (every box nidium paints under it was scheduled again). 100 000 reads at depth 23: 73.5 → 58.7 ms; 1000 sets of `color` on the parent of 200 text nodes: 165 → 42 ms.
- [x] **2026-12-18** — inline `style=` and `on:` attributes were compiled by `VM.run()` for each element: once per text now (`framework/core/inline.js`). 2000 elements with a `style=`: 18.1 → 14.7 ms.
- [x] **2026-12-18** — the legacy `<button>` kept frames running for good after a click shorter than 50 ms (the timer of the shader of its pressed layer was only stopped at the end of a fade: 60 frames in 400 ms, none now), and each one added a listener to the root that kept it alive. `stopActiveElement()` in `framework/elements/element.js`, one listener for all; `NSS.js` has the test.
- [x] **2026-12-18** — the registries of a shadow root (tags, ids) kept every element for good: they hold them weakly (`ShadowRoot.js`). 20 000 elements dropped: 20 001 entries → 1, heap 10.3 → 8.0 MB.
- [ ] **Now** — `<img>` of the framework shares one `Image` per URL (`framework/elements/img.js`, 64 URLs kept: 300 times the same icon 14.7 → 4.9 ms, 30 times a PNG of 2048 pixels 32.1 → 4.7 ms). As it is, a file changed on disk keeps its old picture, a failed load is kept, and the same `src` set again doesn't load again: to fix or to take out.
- [ ] **Later** — measured and left: mouse events run a handler on every ancestor of the target (`elements/node.js`), which is the bubbling the framework relies on, microseconds per event, no frame that shows it; the filter around `Canvas.prototype.getChildren` (`lib/Template.js`) costs nothing (142.2 against 142.3 ms for 100 calls on 10 000 children: the native list is the cost).
- [x] **2026-12-18** — dead code removed: `src/Embed/MVVM.js`, `modules/css-parse.js`, `framework/core/observer.js`, `lib/nidium.js` with `lib/Modal.js` (1482 lines); `src/Loop/nl_array.c`, the gzip, case and Latin-1 helpers of `nl_buffer.c`, the `_nco`/`_ndec` counters (449 lines, a buffer is 32 bytes instead of 40).

Graphics, audio and video (read, not measured, unless said):

- [x] **2026-12-18** — a `custom` or `custom-source` audio node made new JS objects and arrays at every block, on the audio thread. The `frames` object and its arrays are made once per node (`JSAudioNodeBuffers`), and what a processor replaced in `frames.data` is put back at the next block. `Processor()`: 43-67 → 27-30 us per block; nothing left for the collector there.
- [ ] **Later** — Windows video (`Graphics/VideoFrameImage_win.cpp`), measured and left: with `colors-709.mp4` the decoder is the GPU, 50 pictures shown, none dropped, and the wait for the conversion is ten `Sleep(0)` then one `Sleep(1)` per picture: about 1 ms of a frame of 33 (16 ms on the first ones, waiting for the decoder). A ring of shared targets without the copy has to go around what the file does for the driver of NVIDIA (the first picture of a target read black one time in seven), and only a 320x240 test video is here to check it. M, with real videos.
- [x] **2026-12-18** — WebGL of 2016 (`JSWebGLLegacy.cpp`): what is bound to a target is in a table of the context, not a JS property written at each bind (`bindBuffer()` 0.17 → 0.06 us, `activeTexture()` + `bindTexture()` 0.21 → 0.08 us; `demos/showcase/city` for 5 s: 197 → 74 ms in the two), and small typed arrays are read where they are (`uniformMatrix4fv(new Float32Array(16))` 0.342 → 0.098 us).
- [ ] **Later** — WebGL on Windows and Linux is still the binding of 2016: a GL context per canvas switched around each call, a full reset of Skia after each canvas. The generated binding on ANGLE with Direct3D 11 would also give WebGL 2 there (L). Measured and left: typed uniforms (`uniform1f()` is 0.04 us, the call of the driver), a cache for `getUniformLocation()` (1.4 to 1.8 us, which no demo calls per frame).
- [x] **2026-12-18** — the lists of a frame (what is composed, what each canvas shows, the composition) were allocated at each frame: they are kept by the `Context` and given back by each frame (`m_CompListScratch`..., a nested frame makes its own). 5000 moving canvases: layerize 0.40 → 0.30 ms, composition list 0.49 → 0.37 ms.
- [ ] **Later** — each frame that runs still walks the whole tree (`CanvasHandler::layerize()`, Yoga rounding the whole tree for one dirty node): what is skipped is the drawing, not the walk. Matters from a few thousand canvases. Dirty bits and kept subtrees. L.
- [x] **2026-12-18** — events: a mouse or scroll event is only built for a canvas that listens (`hasJSListener()`), property names are internalized once per isolate (`JSUtils::Name()`), and `JSObjectBuilder` sets plain properties. A move through 40 canvases that all listen: 7.4-9.2 → 3.1 us per event; when only the innermost listens, 41 events built per move → 1 (115 → 7 us). The properties of an event can be written now.
- [ ] **Later** — measured and left: the setters of the 2D context (`fillStyle` 0.06 to 0.12 us, `font` with the same value 0.21 us, `save()` + `restore()` 0.10 us: under a microsecond per label), a `resetGrBackendContext()` narrowed to one group of state (it only marks state: the 0.8 ms of drawing didn't move).
- [x] **2026-12-18** — a 2D canvas with a shader on OpenGL asked the driver which program was current around each uniform, and which sampler and unit around each composition (`AutoGLProgram`, `Canvas2DContext::drawTexture()`): nothing is asked anymore, Skia is told what changed. 100 canvases with a shader and two uniforms each: 0.40 → 0.02 ms of JS per frame.
- [ ] **Later** — measured and left: `getImageData()` is 0.04 to 0.07 ms for a pixel and 0.21 ms for a canvas of 400 by 300 that has its surface, with no stall of the GPU on this machine (a canvas in memory or a read that doesn't wait is a new API for no measured gain); the copy of a mouse event per canvas isn't measurable.
- [x] **2026-12-18** — images were decoded on the main thread the first time they were drawn, inside the frame. A worker decodes the pixels and their mipmaps before `load` (`JSImage::DecodeTask()`), within 256 MB of decoded pixels for the process: over it an image stays lazy, as all were. A PNG of 4000 by 3000: the first `drawImage()` 35 → 16 ms on the main thread (what is left is the upload), `load` 15 → 60 ms after `src`. 50 such images kept: 1833 MB before, 2099 MB with the budget (3171 without it).
- [ ] **Later** — an application at rest still wakes two threads at each refresh of the display (`UIInterface::displayTick()`). Measured and left: 166 ticks a second cost 62 ms of processor over 30 s (0.2%). Parking the link needs a timer that still reads the events of the window (only `SDL_PollEvent()` on the thread of the loop does), so a timer of 60 Hz for a thread, and up to 16 ms more before the first input after a rest.

Network and core (read, not measured):

- [x] **2026-12-18** — HTTP client: the connections a server keeps are shared by the objects of a thread (`ConnectionPool` in `src/Net/HTTP.cpp`: 6 per origin, 32 in all, 30 s), where each `HTTP.get()`, image or stream connected and went through a TLS handshake. A request on a new object, loopback: https 2.4-11.4 → 0.20-0.34 ms, http 0.4-3.9 → 0.22-0.24 ms. The `HTTP` of JS asks for `gzip` and `deflate` and decodes as the body comes: a JSON of 1.42 MB is 162 KB received; a compressed body cut short is an error.
- [ ] **Later** — HTTP client, measured and left: the body reserved from `Content-Length` and given to a stream without `HTTP::m_Data` gave nothing above the noise (a GET of 64 MB 115-150 → 99-144 ms, a stream of 256 MB 488-688 → 442-495 ms: JS copies the body in its `ArrayBuffer`s, the read of the socket is what counts). The patch is not in the tree. HTTP/2 is L.
- [x] **2026-12-18** — sockets: what is read is given in parts of 256 kB at most and a buffer over 64 kB is freed once given (16 MB through a socket: one read of 16 MB → 64 of 259 kB, 20-29 → 9-10 ms, buffer kept 19.5 MB → 0); `SSL_MODE_RELEASE_BUFFERS` (an idle TLS connection 110 → 80 KB); a file sent where `sendfile()` can't be used (Windows, TLS) is read a chunk at a time as the socket takes it (256 MB: the loop kept 104-108 → 1 ms, peak commit 266-270 → 45.5 MB).
- [x] **2026-12-18** — the jobs of a socket were wrong once two slots had been used, which only a file that blocked did (so `sendfile()` on POSIX since 2016, and Windows once a file became a job): a slot used again kept its old type and its job was dropped, and after a drain the next write that blocked waited in a slot nothing read, for good. Found by reading the change above; `Socket/basic.js` has the case (the client got 8 MB of 16).
- [ ] **Later** — measured and left: gathering the TLS writes of several queued packets in one `SSL_write()` (only reached once a write blocked, the retry must give OpenSSL the same bytes, and nothing here runs a TLS server to test it).
- [x] **2026-12-18** — WebSocket (`src/Loop/nl_websocket.c`): a message in several frames (continuation frames) was dropped, it's gathered and given whole, within the limit of a frame (64 MB); a client masked the buffer it was given (the `ArrayBuffer` of `ws.send()` came back masked), it masks a copy; a frame half received is freed with its connection (`nl_ws_release()`).
- [x] **2026-12-18** — WebSocket: a payload is masked and unmasked 8 bytes at a time, the reader takes at once what the buffer has of it, and the keys of a client are read from the system 64 at a time. 16 messages of 8 MB between a client and a server of one process: 291-366 → 156-177 ms.
- [ ] **Later** — HTTP server, measured and left: `JSHTTPServer::onData()` is empty, JS gets the body whole as `request.data`, so `m_Body` is what is used; and the poll of 20 ms for a client that reads slowly never shows (two pipelined requests behind a response of 8 or 64 MB: 0.00 to 0.03 ms between the end of the first response and the second). To do with a streaming API for uploads. M.
- [x] **2026-12-18** — `Core::Hash`/`nl_hash` had 8209 buckets from the start (64 KB a table, however few entries) and never grew: a power of two, 16 to start with, doubled once there are more entries than buckets, integer keys mixed first. An empty table: 65 672 → 128 bytes. 200 000 string keys: four seeks of each 204-229 → 61-63 ms.
- [x] **2026-12-18** — `Messages`: an object that goes took its messages out by going through every message that waited: each target has the chain of its own (`SharedMessages::Chain`). 2000 objects going while 100 000 messages of another wait: 1196-1271 → 0.2 ms. Measured and left: the one lock taken per message (1 000 000 messages from 4 threads cost 265-288 ns each either way).
- [x] **2026-12-18** — `nl_hash` hashed a string key as it's written and compared it without case: two keys that only differ by case were two entries, or one when they fell in the same bucket (one time in 32 for the listeners of an event target). Keys are compared byte for byte (`src/Loop/nl_hash.c`); nothing relied on the other (font names are stored and looked up in lower case).
- [x] **2026-12-18** — a name is connected to its next IPv4 address when a connection fails (`nl_socket_connect_next()`, `src/Loop/nl_socket.c`), where the first one was the only one tried. A name whose first address refuses: connected after 2.0 s on Windows (the time it takes to tell).
- [ ] **Later** — measured and left: wepoll told twice for each write that blocks (nothing to measure it with next to the write; the fix is the loop on IOCP); a `FileStream` gives 1.5 to 2.1 GB/s with a task and a message per packet; an `nl_buffer` in two allocations shows nowhere; the `stat()` before each open is 2.4 ms of a startup.
- [ ] **Later** — module resolution probes the disk: 558 `File::exists()` at the startup of `default.nml` (of 730 `stat()`, 14 us each, 8 ms), from `JSModules`. Keep what a directory has, or resolve from a table for `embed://`. S-M. `DB` calls LevelDB on the thread of the loop (callers not checked).
- The 1 GiB of an HTTP stream without `Content-Length` is done (Phase 3), IPv6 is below (Runtime and network).

## Runtime and network

- [x] **2026-12-17** — the loop is `src/Loop` (`nidiumloop`), no submodule. Windows wakes it through its completion port.
- [x] **2026-12-18** — V8 15.9 replaces SpiderMonkey (upstream's port merged with the fork), merged in `master`. Server and frontend build, link and pass their suites on Windows but for the items below; see [[now]] for the numbers.
- [x] **2026-12-17** — DevTools on V8: the Debugger, Profiler and HeapProfiler domains are V8's inspector (`src/Binding/JSInspector`, `require("Inspector")`), forwarded by `lib/RemoteDebug.js`. `Debugger.js` and `Profiler.js` pass.
- [x] **2026-12-18** — the sampling profiler on Windows: a profile asked at 500 µs had 400 samples in 200 ms or 200, one run in three, and `Profiler - Profiler domain of the DevTools` failed then. The timers of Windows end a wait on a tick of the clock of the system, 0.51 ms or a millisecond apart depending on what else runs (measured with the high resolution timer `nanosleep()` of `src/Port/windows` uses): under a millisecond the sampler now waits for the time of each sample without sleeping, as the profiler of V8 does there (`kShortestSleep` in `src/Binding/JSProfiler.cpp`), and a core is busy for as long as such a profile records. 100 µs is now 100 µs, it was 0.5 ms at best. The test also closes its client when it fails: left connected with its Debugger domain enabled, the `debugger` statement of a later suite (`Template.js`) waited for it without end.
- [x] **2026-12-18** — DevTools on V8 with the frontend of a real Edge (159, headless, driven through its own protocol: no window on the desktop): the target, the console, 75 scripts with their sources, the tree of the Elements panel, a breakpoint by URL, a pause with its stack, its scopes and an evaluation in its frame, a step, a CPU profile (15,000 samples in 1.5 s) and a heap snapshot (5.5 MB) all work. Found and fixed in `lib/RemoteDebug.js`: `parseStack()` only read the stacks of SpiderMonkey, so a message of the console had no place and an error no stack; the scripts of V8 were told by their path and shown without a domain, one name each (they are told by a `file:///` URL, and a breakpoint by URL is mapped back); `Network.emulateNetworkConditionsByRule` was answered an empty result, an exception in the frontend at each start; each script told at `Debugger.enable` said it came from `RemoteDebug.js` (the stack of the call). `Debugger.js` has a test of the first two.
- [ ] **Later** — DevTools, what is still untried or missing (`lib/RemoteDebug.js`, `src/Binding/JSInspector.cpp`): `DOM.querySelector` finds nothing (selectors aren't matched there); the Styles pane and the Network panel with the real frontend; a visible DevTools window opened by `--inspect` itself; the HeapProfiler domain has no unit test; `Debugger.setVariableValue`, `restartFrame` and `setScriptSource` go to V8 untested; `Runtime.callFunctionOn` and `getProperties` on V8's objects were only used through the scopes of `Debugger.js`; V8's own `executionContextCreated` is dropped, so an evaluation that names V8's context id is not routed; only the main context is debugged, not the scripts of a `Thread`; the Profiler finds where a function starts by scanning for its brace (strings and comments are not skipped); a pause during a frame prints no warning as the SpiderMonkey path did.
- [x] **2026-12-18** — the dependencies build from a clean clone on Windows: a clone next to the checkout, `cmake --preset release -DNIDIUM_UNIT_TESTS=ON` with nothing built before, then the build. 35 minutes with the downloads, 6 GB. Its executables pass what the ones of the checkout pass: the C++ tests (155 and 73), the 236 server tests and the 850 frontend ones. Two things didn't build. V8: ninja runs a compiler per processor and two more, 26 on this machine (24 threads, 32 GB), and the files Torque generates take 2 GB and more each: the system ran out of memory at half of V8 (the checkout had been built with `V8_JOBS=12` by hand). `tools/v8/build.sh` now takes the jobs the memory has room for, 2.5 GB each. Skia: `cmake/skia` compiled the Vulkan backend of Ganesh wherever the platform isn't Apple's, so on Windows too, without `SK_VULKAN` nor the allocator (`'vk_mem_alloc.h' file not found`); it's Linux only now. The build directories of the checkout didn't show either: their Skia was built before the merge and they are frozen.
- [ ] **Decision** — the build directories of the Windows checkout are still configured with `NIDIUM_DEPS_FROZEN=ON` (dependencies built before the merge with upstream's `v8` branch, but V8, Yoga and Dawn). A clean clone builds and passes everything since 2026-12-18, so the option can go: `cmake --preset release -DNIDIUM_DEPS_FROZEN=OFF` there builds again what its stamps say changed (nearly all of them, V8 included for its build script: half an hour), then the suites.
- [ ] **Later** — `NIDIUM_JS_PERF` (a CMake option) does nothing since V8: it built SpiderMonkey so that `perf` could name compiled JS. Remove it, or wire what V8 has for that.
- [ ] **Next** — build and test on macOS and Linux: upstream did before the merge, nobody after. `CLAUDE.md` says which of its numbers are upstream's.
- [x] **2026-12-17** — V8, frontend: the crash after an explicit `gc()` (`NIDIUM_V8_FLAGS=--expose-gc`). A `GLState` (the vertex array and the buffers a WebGL canvas, or a 2D canvas with a shader, is composed with) makes, binds and deletes its objects in the main OpenGL context, which is the one Skia draws with, and Skia remembers what it bound: a state made by a script or destroyed by the collector left Skia with a buffer binding that was no more, and the next frame drew with a null one (the driver of NVIDIA crashed in one of its threads). `GLState` now tells Skia each time (`MainContextChanged()`), and its objects are deleted with the main context current, not the one that was used last. It wasn't specific to `gc()` nor to V8: `gc()` only runs the finalizers at a time nothing else does. Found with the crash handler, which now prints the stack of the main thread when another one crashes (`src/Port/windows/Port.cpp`).
- [x] **2026-12-18** — Windows: the images of the DOM didn't load (`<img>`, `background-image`), nor the stylesheets of `<link>` and the files of `<video>`. `document.baseURI` was the path of the NML, `C:/dir/`, which the `URL` class reads as a URL whose scheme is `c:` and writes back in lower case; `images.js` gave `c:/dir/pixels.png` to the `Image` of nidium, and `Stream::Create()` refused it. The base of a document is now a `file:///C:/dir/` URL, and what opens a file by its path takes the slash before the drive away (`src/Embed/dom/files.js`). `tests/dom/run.sh interact` passes its 61 checks there.
- [x] **2026-12-18** — Windows: `tests/dom/run.sh display` passes its 210 checks (13 failed and it never ended). What it found in nidium: a `WEBGL_lose_context` that did nothing on the OpenGL binding (the run waited for its events: see WebGL), the generic fonts of CSS, which were the ones of macOS everywhere (`dom/fonts.js`), the `font` of the 2D context of a `<canvas>`, which was the native one of the fork and not the one of HTML, the ends of lines of an NML checked out with CRLF, which rapidxml left in the text (`NormalizeLineEnds()`), and a slow scroll that never left an end on a display with one pixel per point (`BoundScroll()` in `CanvasHandler.cpp`). What was the test's: heights of lines of the fonts of macOS, the cmd and alt shortcuts, a pixel read at the top of a line, a half rounded as Metal does.
- [ ] **Decision** — `Temporal` on V8: SpiderMonkey 153 had it, this build of V8 doesn't (`v8_enable_temporal_support = false` in `tools/v8/build.sh`: it needs the Rust toolchain of V8). Nothing in `src/Embed`, the demos or the tests uses it.
- [ ] **Later** — fetch the ICU sources Skia needs alone: the SpiderMonkey archive is still downloaded for them (`cmake/Dependencies.cmake`), nothing of it is built.
- [ ] **Later** — look for what upstream removed of the framework of 2016 outside of the conflicts of the merge (see [[now]]): compare each demo on `v8` and `master`.
- [x] **2026-12-19** — DNS: a process started before the network was up, or that outlived a change of network, never resolved a name again, because c-ares reads the name servers once, when its channel is made. A lookup now reads them again when they may have changed (`nl_dns_refresh()` in `src/Loop/nl_dns.c`): on macOS and Linux when `/etc/resolv.conf` isn't what it was, as upstream does (libapenetwork `d5693f6`, the submodule this fork no longer has: ported by hand); on Windows, which has no such file, 5 s after the time before (under a millisecond each time). Verified on Windows only: `network-unittests` 74 of 74 with the new `DNS.Refresh`, and three names resolved 0, 6 and 12 s after the start by `nidium-server`. The macOS and Linux branch was never compiled here.
- [x] **2026-12-19** — upstream's `master` was compared: 78 commits after the merge-base `44b69e19`, still on SpiderMonkey (its `v8` branch isn't merged there), so what touches `src/Binding` is to write again, not to pick. The eleven that apply as they are were picked, in this order and without their `ROADMAP.md`, `docs/` and `notes/` parts: `84718d49` (DOM: an image that failed is asked for again), `65c079d9` (`querySelectorAll()` four times faster), `2cf9cb1c` (the selectors Stylo left out, `:has(> a + b)` in `selectors.js`, and `tests/dom/styles`), `5a256d81` (a display tree finalized before its texts), `f8905323` and `52ae2d89` (Linux: GTK, the start on x86_64 with X11), `38dadc96` and `e3b965f1` (the `.dmg` script, `tools/release.py`), `e5371523` (GLSL 4.60 translated for 4.50), `2e8de8d8` (`Paragraph.js`), `a217b30d` (macOS: a window without title bar). `tests/dom/styles` needed `dom="standard"` here. On Windows after them: `tests/dom/run.sh` `interact` 61 of 61, `display` 210 of 210 (also with `NIDIUM_STYLE_MATCH=check`: no mismatch), `styles` 71112 of 71112, `wpt` 21694 of 35617 (one file better, none worse). The Linux and macOS parts weren't compiled.
- [x] **2026-12-19** — upstream's HTTP cache (`f64d8db4`, `src/Net/HTTPCache.cpp`) is in, on by default as upstream has it: what `HTTPStream` loads by its URL (images, fonts, modules) is kept on disk with the rules of RFC 9111, 256 MB at most, frontend only, `NIDIUM_HTTP_CACHE=0` turns it off. `CLAUDE.md` has the rules (Architecture, `src/IO`). What it needed here: the names of the loop of this fork, and for Windows, in `src/Port/windows`, `O_CLOEXEC`, `pread()`, `futimens()`, `utimensat()`, `truncate()`, `mkdtemp()`, `timegm()`, a `rename()` that replaces, and a private writable map of a file (a copy in memory there, so that a file that is used can be replaced and removed); `tests/gunittest/port.cpp` checks them as POSIX has them. One bug of upstream fixed: a 304 that says `no-store` removed the entry, then stored it again. Tests added: `HTTPCache.Renew`, and `tests/jsunittest/HTTP/HTTPCache.js` (frontend). On Windows: `libnidiumcore-unittests` 167 of 167, the server suite 236 of 236, the frontend suite 851 of 851. The POSIX side is upstream's code, not compiled on this fork.
- [ ] **Later** — the HTTP cache: a second read of a URL started before the first response ended (from `onavailabledata` of a stream read by packets) asks the server again, the content being kept when the response ends. The suites of the tests server keep nothing (its responses don't say they can be): the only tests of the cache with a stream are the ones of `HTTP/HTTPCache.js`.
- [ ] **Decision** — Stylo as the only style engine of the DOM. Upstream's `6092ab53` and the commits after it (`ecd21d62`, `30904c2f`, `e8ca22c2`, `cf6c615d`, `a219dba1`) remove the engines in JS (`cascade.js`, `css.js`, `cssvalues.js`, most of `display.js`), `src/Style` (`StyleNode`, `StyleRules`) and the `NIDIUM_STYLO` option; the rule objects of a sheet (`cssRules`, `insertRule()`) go with them. Stylo as an option is what upstream had up to `062ae5fb` (`2cf9cb1c`, `32afdda8`, `c3e36129`, `062ae5fb`: `NIDIUM_DISPLAY=js` gives the JS engines back); these four weren't tried in sequence here. Before either on Windows: the host isn't built there (`NIDIUM_STYLO` is on for Apple only; `cmake/Dependencies.cmake` names `libnidium_stylo.a` and links `-lpthread -lm`; rustc 1.100 for MSVC is installed), and the natives these commits add to `JSDisplay.cpp` are SpiderMonkey's. The framework of 2016 uses none of it: only `dom="standard"` is concerned.
- [ ] **Later** — from upstream's `master`, bindings to write for V8: `6348fba8` (the headers of the WebSocket handshake), `2a31f2b7` (background effects, blur and filters behind a canvas). With a macOS or Linux build to check them: `4519024f` (Vulkan on the display itself and `NIDIUM_TURN`, for a Linux device without a compositor), `495461c3` (a Linux executable that runs on other distributions; its `ImageFormats.js` test can be taken alone), `d5a09021` (hardened runtime, Developer ID and notarization on macOS), and what makes the executables smaller (`e9d2a937` FFmpeg, `573a6e33` OpenSSL, `d0df62cb` exports: they change the description of dependencies the Windows checkout keeps frozen). Not to take: `3d709807` (the microphone: this fork has its own `AudioInput`), `08b87b29` (`dispatchMouseEvents()` already gives the document the moves and the release out of the window), `0392efd6` (already here), `f868019e` (the ICU data of SpiderMonkey).
- [ ] **Later** — add IPv6 DNS resolution and verify address handling in the loop (`src/Loop/nl_dns.c`). The current path assumes IPv4.
- [ ] **Later** — replace the old gyp/konstructor module generator (`module_kreator.py` in NidiumTools) with a CMake module example. Test the Windows loader from Phase 3.
- [ ] **Later** — reproduce startup of an HTTP-served application. Scripts and modules can run, but embedded framework dependencies such as `AnimationBlock` previously failed to resolve.
- [ ] **Later** — guard resource loading on HTTP 4xx/5xx. `src/Net/HTTP.cpp` calls `onHeader()` with the status switch disabled. `HTTPStream::onError()` has an error branch, yet a missing script can still be passed its error body. Test script rejection and preserve access to status and body for general HTTP callers.
- [x] **2026-12-18** — `process.setOwner()` called `initgroups()` after `setuid()`, where only root could have, and took its success for a failure. It's called before `setgid()` and `setuid()`, and `EPERM` (a process that isn't root) is not an error there (`src/Binding/JSProcess.cpp`). Fixed by reading: Windows runs the same code with the functions of `src/Port/windows`, macOS and Linux weren't run. Left as it was: without a group argument the primary group isn't changed, so `setOwner("nobody")` as root keeps the group of root.
- [ ] **Later** — replace `sem_init()` in `src/Server/REPL.cpp` on macOS and check that output arrives before the next prompt.
- [ ] **Later** — connect SpiderMonkey's `FinalizationRegistry` cleanup hook to the job queue and test callbacks.
- [ ] **Later** — support ES modules in `Thread`. `JSModuleLoader.cpp` currently rejects imports from a thread.
- [ ] **Later** — migrate the remaining `Json::Reader` use in `src/Binding/JSModules.cpp`. `JSModuleLoader.cpp` already uses `Json::CharReaderBuilder`.
