# Master Roadmap — nidium

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

[[now|Current work]] · [[Architecture|Code map]] · [[Audio2]] · [[NSS-NML-Engine]] · [[Reactive-Platform]]

This is the single planning document for all platforms. The 2026-12-12 review compared both planning lists with the implementation, build options and checked-in test baselines. Historical test results below describe their original runs. A source review does not certify a new platform build.

## Now

0. **V8 and the in-tree loop (on `master` since 2026-12-18, not pushed)** — what is left to verify: DevTools with a real browser, a dependency build from a clean clone on Windows, macOS and Linux builds, `tests/dom` and `tests/webgl`. See [[now]] and the Runtime section below.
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
| Windows x64 | WGL and Ganesh, system OpenGL WebGL 1 and 2 with ANGLE shader translation, D3D11VA, WASAPI and optional PortAudio | DPI, large streams, native modules and certificate trust on a clean checkout |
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
- [ ] **Later** — reserve the 1 GiB mapping for unknown-length HTTP streams and commit pages as data arrives. `src/Net/HTTPStream.cpp` uses `MAP_NORESERVE`, but `src/Port/windows/Port.cpp` combines `MEM_RESERVE` and `MEM_COMMIT`.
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

Started 2026-12-10. The platform gate is `NIDIUM_WEBGPU`, enabled by default on macOS. The Windows release build uses OpenGL. Native WebGPU on Windows and Linux remains open.

- [x] Metal-only Dawn dependency and generated API from the WebGPU IDL. See `cmake/Dependencies.cmake`, `tools/webgpu/generate.py` and `src/Binding/JSWebGPU.cpp`.
- [x] `__nidium__.gpu`, standard DOM `navigator.gpu`, WGSL compute and render pipelines, mapped buffers, texture uploads and `canvas.getContext("webgpu")`. See `tests/jsunittest/WebGPU.js` and the three.js WebGPU showcase.
- [x] GPU composition on macOS. `src/Graphics/GPUSwapChain.{h,cpp}` alternates two IOSurfaces between Dawn textures and Skia images. The queues are separate and ordered at presentation.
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

| Checked-in ANGLE baseline | Pages with every check passing | Remaining pages | Source |
| --- | ---: | ---: | --- |
| WebGL 1 | 903 / 940 | 37 | [cts.expected](../../../tests/webgl/cts.expected) |
| WebGL 2 | 1,932 / 2,072 | 140 | [cts2.expected](../../../tests/webgl/cts2.expected) |

A page needs at least one check and equal passed and total counts. The remaining pages include zero-check results. These baselines do not measure Windows system OpenGL. After binding changes run `tests/webgl/run.sh` and `tests/webgl/run.sh --version 2` and review any baseline updates.

- [ ] **Next after Linux bring-up** — implement the 2026-12-11 ANGLE decision. Build an OpenGL or Vulkan backend in `cmake/angle`, choose EGL or GLX display integration, and share a DMA-BUF or texture with Skia on a real Linux driver. Compare both suites before retiring translation and emulation on any platform that depends on them.
- [ ] **Later** — investigate video texture colors, rotation and waiting tests, embedded profiles, 10/16-bit channels, EXIF orientation and premultiplication close to zero alpha. SVG image support remains out of scope.
- [ ] **Later** — triage `new ImageData()`, pre-layout `clientHeight`, workers and reloads. Record browser-origin cases separately because Nidium has a different origin model.
- [ ] **Later** — cover double underscores in shader names, the two non-ASCII harness throws and the remaining framebuffer, scissor and blend cases.
- [ ] **Later** — reproduce WebGL 2 uploads to 3D textures from canvases taller than 16,384 pixels and ANGLE framebuffer completeness with base level beyond the last level (`immutable-tex-render-feedback`).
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

## Performance: what is slow by design (surveyed 2026-12-18)

Three read-only surveys of the code that dates from 2016-2018 (`src/Embed/framework`, the core and the loop, bindings and graphics). "Measured" is a number taken on Windows (release, one run); "read" is a mechanism found in the code that nobody timed: measure before starting one. Fast paths that exist were checked first (timers, wakeups, NSS lookups, shaping and typeface caches, partial redraw). Effort: S hours, M days, L weeks.

Startup and engine:

- [x] **2026-12-18** — `require("Tailwind")` ran for each element with a class (`framework/elements/element.js`, `processClasses()`): 2000 elements in 126 ms, 16 ms once asked for once.
- [ ] **Later** — `require()` from a file that was `load()`ed resolves again at each call, 50 us measured (`JSModule::require()`, `src/Binding/JSModules.cpp`: the caller looked up on the stack, a `Path` with `realpath()`, a `JSModule` and stream probes, and only then the cache). Cache the module by caller and name. Callers inside methods: `ui/hover-card.js`, `ui/select.js`, `ui/code-block.js`, `components/button.nc`. S-M.
- [ ] **Later** — no V8 code cache: the framework is parsed and compiled at each start ("framework loaded" is 79 ms of the 190 ms to the first picture, measured) and TypeScript is transpiled again each time (`JSModuleLoader.cpp`). Keep `ScriptCompiler::CreateCodeCache()` per file, keyed by its content and the version of V8, next to `private://`. S-M; a startup snapshot later (L).
- [ ] **Later** — the framework loads everything at startup: the 76 files of the UI kit (870 KB), `nunjucks.js` (208 KB, used by nothing), `lib/HotReload.js` and `lib/RemoteInput.js`, and `preload.js` imports the whole DOM (25 files, 840 KB; the step is 22 to 28 ms measured) in every mode. Load a UI kit file when its tag is first used, and the DOM only with `dom="standard"`. S-M.
- [ ] **Later** — the collector: `maybeGC()` asks for a moderate memory pressure every 3 s while JS runs (`src/Binding/NidiumJS.cpp`), which V8 runs as a collection that reduces the footprint (minimal heap growth, new space shrunk, more compaction: `heap.cc`), and V8 knows nothing of what native objects hold (surfaces, images, video frames, WebGL). Tell it with `v8::ExternalMemoryAccounter`, then ask for ordinary collections or none. M. Read; measure with `--trace-gc`.

Framework of 2016 and NML 2 (`src/Embed`):

- [ ] **Later** — NML 2 templates and `<script setup>` run inside `with (Proxy)` (`lib/Template.js`): 15 us per expression against 0.02 on a plain object, measured; 263 uses in 47 demo files. Compile templates to functions that name their scope. M. (Code of 2026, not 2016.)
- [ ] **Later** — a text node is a canvas painted by JS with its own 2D context (`framework/elements/textnode.js`): 8.5 us per paint, laid out twice (a 1 ms timer), painted twice when its value changes, and measuring gives the root canvas a JS paint. Use `Paragraph` with `canvas.setMeasure()` and `setBox(style, paragraph)`, as the display tree does. M.
- [ ] **Later** — inherited styles (`color`, `fontSize`...) are read through a chain of Proxies, one per canvas (`additions/Canvas.js`, `lib/ElementsStyles.js`): 0.77 us at depth 23 against 0.023 native, and setting `color` on a parent of 200 text nodes is 179 us (the whole subtree is asked to paint), measured. Plain objects chained by prototype. S-M.
- [ ] **Later** — inline `style=`, `on:` and `js:` attributes are compiled by `VM.run()` for each element (7.5 us, 18 with a scope, measured): cache by text. S.
- [x] **2026-12-18** — the legacy `<button>` kept frames running for good after a click shorter than 50 ms (the timer of the shader of its pressed layer was only stopped at the end of a fade: 60 frames in 400 ms, none now), and each one added a listener to the root that kept it alive. `stopActiveElement()` in `framework/elements/element.js`, one listener for all; `NSS.js` has the test.
- [ ] **Later** — read, not measured: mouse events run a handler on every ancestor of the target (`elements/node.js`: a timer and two closures per ancestor at each press), `Canvas.prototype.getChildren` is wrapped with a filter (`lib/Template.js`), elements are never released from the registries of their shadow root (`ShadowRoot.js` has a FIXME), and `<img>` of the framework has no cache by URL.
- [ ] **Later** — dead code to remove: `src/Embed/MVVM.js`, `modules/css-parse.js`, `framework/core/observer.js`, `lib/nidium.js` with `lib/Modal.js`; `src/Loop/nl_array.c`, the gzip and case helpers of `nl_buffer.c`, the `_nco`/`_ndec` counters.

Graphics, audio and video (read, not measured, unless said):

- [ ] **Later** — a `custom` or `custom-source` audio node makes new JS objects and copies each channel in and out at every block, on the audio thread (`JSAudioNodeCustomBase::Processor()`, which has an XXX about it): garbage for a context that collects in one go, so pauses there are underruns. Every demo that uses `Sound` runs it. Make the buffers once per node, over the frames of the node. S-M.
- [ ] **Later** — Windows video: each frame waits for the GPU on the main thread (a spin on a D3D11 query, up to 100 ms), is copied two or three times on the GPU and resets the state of Skia three times (`Graphics/VideoFrameImage_win.cpp`, `JSVideo::frameCallback()`). A ring of shared targets given to the compositor as images, as IOSurfaces are on macOS. M.
- [ ] **Later** — WebGL on Windows and Linux is the binding of 2016 (`JSWebGLLegacy.cpp`): a GL context per canvas switched around each call, a JS property written at each bind, uniforms parsed by hand, the translator run at each compile, a full reset of Skia after each canvas. The generated binding on ANGLE with Direct3D 11 would also give WebGL 2 (L); short of that, native binding slots and typed uniforms (M).
- [ ] **Later** — each frame that runs walks the whole tree (`CanvasHandler::layerize()`, the composition lists allocated per frame, Yoga rounding the whole tree for one dirty node): what is skipped is the drawing, not the walk. Matters from a few thousand canvases. Dirty bits and kept subtrees (L); the vectors alone (S).
- [ ] **Later** — small costs per call: events built by property name (a native object and a dozen string lookups per mouse move, `ClassMapperWithEvents::fireJSEvent()`), the setters of the 2D context that convert and allocate at each assignment and `font` resolving its typeface again, `save()` copying the whole state on the heap, typed arrays of 64 bytes or less moved off the heap the first time a native reads them (`JSUtils::GetBufferData()`: use `ArrayBufferView::GetContents()`), a full `resetGrBackendContext()` where one group of state changed. S each.
- [ ] **Later** — `getImageData()` waits for the GPU and gives the canvas a surface for good (`SkiaContext.cpp`, `useSurface("pixels read")`): a surface in memory for a canvas that reads often, or a read that doesn't wait. M. A 2D canvas with a shader on OpenGL asks the driver which program is current around each uniform it sets (`AutoGLProgram`, `JSCanvas2DContext.cpp`): keep it natively. S. A mouse event is copied for each canvas under the pointer and one copy is kept (`CanvasHandler::dispatchMouseEvents()`). S.
- [ ] **Later** — images are decoded on the main thread the first time they are drawn, inside the frame (`Graphics/Image.cpp`): decode on a worker before `load`. M.
- [ ] **Later** — an application at rest still wakes two threads at each refresh of the display (`UIInterface::displayTick()`): park the display link while no frame is needed. S-M.

Network and core (read, not measured):

- [ ] **Later** — HTTP client: a connection per object and no pool, no `Accept-Encoding`, no HTTP/2, a body buffer that starts at 2 KB whatever `Content-Length` says, three copies of each byte to a stream (`src/Net/HTTP.cpp`, `HTTPStream.cpp`). A keep-alive pool per origin (M), the body reserved and given straight to the stream (S), gzip with the zlib that is linked (M).
- [ ] **Later** — sockets: reads into a buffer that starts at 2 KB and grows, everything read given at once without a cap, buffers that never shrink (`nl_socket_read()`); a TLS write per queued packet and no `SSL_MODE_RELEASE_BUFFERS`; `NL_sendfile()` reads the whole file on the thread of the loop on Windows and for TLS. S-M each.
- [x] **2026-12-18** — WebSocket (`src/Loop/nl_websocket.c`): a message in several frames (continuation frames) was dropped, it's gathered and given whole, within the limit of a frame (64 MB); a client masked the buffer it was given (the `ArrayBuffer` of `ws.send()` came back masked), it masks a copy; a frame half received is freed with its connection (`nl_ws_release()`).
- [ ] **Later** — WebSocket: frames are unmasked and masked byte by byte, and a client makes a system call per frame for its mask. Words of 8 bytes, keys from a pool. S.
- [ ] **Later** — HTTP server: an upload is kept whole in `m_Body` even when JS reads it as it comes, and a client that reads slowly is polled every 20 ms because the loop never calls `on_drain` (`src/Net/HTTPServer.cpp`). S-M.
- [ ] **Later** — `Core::Hash`/`nl_hash` have a fixed number of buckets (64 for the table of every native instance of a thread, with pointers as keys; 8209 by default, 64 KB each) and never grow; `Messages` has one lock, taken per message, and scans every queued message when an object goes. M each.
- [x] **2026-12-18** — `nl_hash` hashed a string key as it's written and compared it without case: two keys that only differ by case were two entries, or one when they fell in the same bucket (one time in 32 for the listeners of an event target). Keys are compared byte for byte (`src/Loop/nl_hash.c`); nothing relied on the other (font names are stored and looked up in lower case).
- [ ] **Later** — smaller, read: wepoll is told twice for each write that blocks (`EPOLL_CTL_MOD` to ask for `EPOLLOUT`, then to drop it: `nl_events.c`, `nl_event_wepoll.c`); a name is connected to its first IPv4 address only, with no retry on the next (`nl_dns.c`); a `FileStream` costs a task, a message and a copy per packet (`src/IO/FileStream.cpp`); `File::open()` asks `stat()` of the CRT before it opens and `Path::Sanitize()` allocates a vector of strings per path; an `nl_buffer` is two allocations. `DB` calls LevelDB on the thread of the loop (callers not checked). Measure before any of them.
- The 1 GB committed on Windows for an HTTP stream without `Content-Length` and IPv6 are above (Phase 3, Runtime and network).

## Runtime and network

- [x] **2026-12-17** — the loop is `src/Loop` (`nidiumloop`), no submodule. Windows wakes it through its completion port.
- [x] **2026-12-18** — V8 15.9 replaces SpiderMonkey (upstream's port merged with the fork), merged in `master`. Server and frontend build, link and pass their suites on Windows but for the items below; see [[now]] for the numbers.
- [x] **2026-12-17** — DevTools on V8: the Debugger, Profiler and HeapProfiler domains are V8's inspector (`src/Binding/JSInspector`, `require("Inspector")`), forwarded by `lib/RemoteDebug.js`. `Debugger.js` and `Profiler.js` pass.
- [ ] **Next** — try DevTools on V8 with a real Chrome or Edge window (`--inspect`): breakpoints, stepping, scopes, a CPU profile, a heap snapshot. Only the protocol client of the tests was used. Known gaps (`lib/RemoteDebug.js`, `src/Binding/JSInspector.cpp`): the HeapProfiler domain is forwarded but has no test; `Debugger.setVariableValue`, `restartFrame` and `setScriptSource` go to V8 untested; `Runtime.callFunctionOn` and `getProperties` on V8's objects were only used through the scopes of `Debugger.js`; V8's own `executionContextCreated` is dropped, so an evaluation that names V8's context id is not routed; only the main context is debugged, not the scripts of a `Thread`; the Profiler finds where a function starts by scanning for its brace (strings and comments are not skipped); a pause during a frame prints no warning as the SpiderMonkey path did.
- [ ] **Next** — build the dependencies from a clean clone on Windows (the build directories use `NIDIUM_DEPS_FROZEN` on the ones built for SpiderMonkey): Skia with the changed `cmake/skia`, and the others whose description changed. V8 was built by `tools/v8` (also once from scratch in a new directory), and Yoga was built again alone on 2026-12-18 with `patch/yoga_flex_freeze.patch`: `Layout flexShrink` passes since.
- [ ] **Later** — `NIDIUM_JS_PERF` (a CMake option) does nothing since V8: it built SpiderMonkey so that `perf` could name compiled JS. Remove it, or wire what V8 has for that.
- [ ] **Next** — build and test on macOS and Linux: upstream did before the merge, nobody after. `CLAUDE.md` says which of its numbers are upstream's.
- [x] **2026-12-17** — V8, frontend: the crash after an explicit `gc()` (`NIDIUM_V8_FLAGS=--expose-gc`). A `GLState` (the vertex array and the buffers a WebGL canvas, or a 2D canvas with a shader, is composed with) makes, binds and deletes its objects in the main OpenGL context, which is the one Skia draws with, and Skia remembers what it bound: a state made by a script or destroyed by the collector left Skia with a buffer binding that was no more, and the next frame drew with a null one (the driver of NVIDIA crashed in one of its threads). `GLState` now tells Skia each time (`MainContextChanged()`), and its objects are deleted with the main context current, not the one that was used last. It wasn't specific to `gc()` nor to V8: `gc()` only runs the finalizers at a time nothing else does. Found with the crash handler, which now prints the stack of the main thread when another one crashes (`src/Port/windows/Port.cpp`).
- [ ] **Next** — Windows: the images of the DOM don't load (`<img>`, `background-image`; on `master` too). `document.baseURI` is the path of the NML, `C:/dir/`, which the `URL` class reads as a URL whose scheme is `c:` and writes back in lower case; `images.js` gives `c:/dir/pixels.png` to the `Image` of nidium, and `Stream::Create()` refuses it (`Invalid path`: `C:/dir/pixels.png` loads). Either the base of a document is a `file:///C:/dir/` URL, or `Core::Path` takes a drive letter in any case. `tests/dom/display` has 17 failing checks on Windows, most of them from this and from the fonts and keys of macOS it expects; it also never ends there.
- [ ] **Decision** — `Temporal` on V8: SpiderMonkey 153 had it, this build of V8 doesn't (`v8_enable_temporal_support = false` in `tools/v8/build.sh`: it needs the Rust toolchain of V8). Nothing in `src/Embed`, the demos or the tests uses it.
- [ ] **Later** — fetch the ICU sources Skia needs alone: the SpiderMonkey archive is still downloaded for them (`cmake/Dependencies.cmake`), nothing of it is built.
- [ ] **Later** — look for what upstream removed of the framework of 2016 outside of the conflicts of the merge (see [[now]]): compare each demo on `v8` and `master`.
- [ ] **Later** — add IPv6 DNS resolution and verify address handling in the loop (`src/Loop/nl_dns.c`). The current path assumes IPv4.
- [ ] **Later** — replace the old gyp/konstructor module generator (`module_kreator.py` in NidiumTools) with a CMake module example. Test the Windows loader from Phase 3.
- [ ] **Later** — reproduce startup of an HTTP-served application. Scripts and modules can run, but embedded framework dependencies such as `AnimationBlock` previously failed to resolve.
- [ ] **Later** — guard resource loading on HTTP 4xx/5xx. `src/Net/HTTP.cpp` calls `onHeader()` with the status switch disabled. `HTTPStream::onError()` has an error branch, yet a missing script can still be passed its error body. Test script rejection and preserve access to status and body for general HTTP callers.
- [x] **2026-12-18** — `process.setOwner()` called `initgroups()` after `setuid()`, where only root could have, and took its success for a failure. It's called before `setgid()` and `setuid()`, and `EPERM` (a process that isn't root) is not an error there (`src/Binding/JSProcess.cpp`). Fixed by reading: Windows runs the same code with the functions of `src/Port/windows`, macOS and Linux weren't run. Left as it was: without a group argument the primary group isn't changed, so `setOwner("nobody")` as root keeps the group of root.
- [ ] **Later** — replace `sem_init()` in `src/Server/REPL.cpp` on macOS and check that output arrives before the next prompt.
- [ ] **Later** — connect SpiderMonkey's `FinalizationRegistry` cleanup hook to the job queue and test callbacks.
- [ ] **Later** — support ES modules in `Thread`. `JSModuleLoader.cpp` currently rejects imports from a thread.
- [ ] **Later** — migrate the remaining `Json::Reader` use in `src/Binding/JSModules.cpp`. `JSModuleLoader.cpp` already uses `Json::CharReaderBuilder`.
