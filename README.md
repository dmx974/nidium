<p align="center">
  <img src="https://github.com/nidium/Nidium/raw/master/resources/icons/nidium.iconset/nidium_128x128.png" alt="nidium logo" width="128" height="128" /><br />
  <strong>nidium</strong><br />
  <em>A native C++ rendering engine and JavaScript runtime for desktop apps, creative tools, and servers — without a browser.</em>
</p>

---

## Overview

**nidium** lets you build high-framerate graphical applications, audio/video tools, 3D scenes, and network services in JavaScript — without shipping Chromium, Blink, WebKit, or Node.js. Designed from scratch in C++, it pairs **SpiderMonkey 153 ESR** with **Skia m159**, **ANGLE**, **Yoga 3**, **HarfBuzz 15.2**, **SDL3**, **FFmpeg 9.1**, **WASAPI / PortAudio**, and its own event loop (OpenSSL 4 + c-ares).

Two products share the same C++ core (`libnidiumcore`):

| Product | Executable | Input | Purpose |
|---|---|---|---|
| **Frontend** | `nidium` | `.nml` (markup, NSS styles, JS/ESM) | GPU-accelerated GUI, 2D/3D graphics, audio, video |
| **Server** | `nidium-server` | `.js` / `.mjs` (or `-i` REPL) | Headless networking, HTTP/WebSocket servers, scripts |

---

## Features

### Graphics, Text & Windowing
- **Skia m159 GPU backend**: Metal on macOS, Direct3D 12 on Windows, OpenGL 3.2+ core on Linux, with partial redraw (damage rectangles), frame skipping, and bounded frames-in-flight.
- **WebGL & WebGL 2**: Hardware-accelerated 3D rendering (ANGLE on Metal for macOS and on Direct3D 11 for Windows, core OpenGL with ANGLE shader translation on Linux), plus custom fragment shaders on any 2D canvas.
- **Vector & Rich Text**: `Canvas 2D`, `Path2D` (stroking, flattening, tessellation, 3D extrusion), SVG images, and `TextLayout` shaped by **HarfBuzz 15.2** (multi-column flow around moving exclusions, selection, editing via `<ui-rich-text>`).
- **Composited Transforms & Custom Chrome**: GPU-composited `scale`, `rotate`, and `translateX/Y` on any element (with transformed hit-testing and `UI.windowRect()`), plus frameless / custom translucent title bars (`<titlebar>nidium|custom</titlebar>`, acrylic/blur/mica backdrops, rounded corners).

### UI Framework, NML 2 & Reactivity
- **Yoga 3 Flexbox & Native Box Painting**: Fast layout and native C++ box painting (`Canvas.setBox()`) while keeping full hand-drawn `paint()` hooks first-class.
- **NML 2 & Single-File Components**: Reactive templates (`{{ }}`, `:prop`, `@event`, `n-if`, `n-for`, `n-model`, `ref`), `.nc` components (`defineProps`, `defineEmits`, slots), ES module imports of `.nc` / `.nss` / `.json`, and Pinia-style `defineStore()`.
- **60+ Built-in `<ui-*>` Components**: Forms, data tables, virtualized lists/trees, drawers, overlays, code editor, markdown, kanban, node editor, plus WebGL 2 `<ui-chart3d>` and `<ui-globe>`.
- **Live Dev Mode**: `--dev` / `<dev>true</dev>` watches source files and hot-reloads changes in place with inline markup error reporting.

### Real-Time Audio & Hardware Video
- **Low-Latency Audio Graph**: Dedicated real-time graph with feedback loops, native **WASAPI** output on Windows (`IAudioClient3` + MMCSS, 16 ms at 128 samples, PortAudio fallback), output device clock, and custom JS nodes running on the audio thread (`require("DSP")`).
- **17 Native C++ DSP Nodes**: `eq`, `filter`/`svf`/`biquad`, `ladder`, `compressor`, `limiter` (true peak), `chorus`, `flanger`, `ensemble`, `phaser`, `fdn-reverb`, two-level non-uniform partitioned `convolver` (click-free swaps), `analyser` (LUFS, true peak, spectrum, scope), `stereo-delay`, `tape-delay`, 8× oversampled `saturator`, and `bitcrusher` — with sample-accurate parameter automation.
- **MIDI & Procedural Sound**: Timestamped MIDI input (`winmm` + virtual device for tests) and `require("Sound")`, a self-contained procedural audio/music engine.
- **Zero-Copy Hardware Video**: FFmpeg 9.1 decoding with **VideoToolbox** on macOS and **D3D11VA** (`WGL_NV_DX_interop2`) on Windows so frames stay on the GPU.

### Networking, Storage & Concurrency
- **Event Loop (`src/Loop`)**: Non-blocking I/O over `kqueue` (macOS), `epoll` (Linux), and `wepoll` (Windows), with binary-heap nanosecond timers, `c-ares` async DNS, and **OpenSSL 4** TLS 1.3.
- **Protocols & Modules**: HTTP/HTTPS client & server (`llhttp`), WebSocket client & server, TCP (with optional LZ4) & UDP sockets, ES modules (`import` / `import()`) and CommonJS (`require()`).
- **Storage & Security**: Embedded **LevelDB** (`DB`), sandboxed file access (`file://`, `user://`, `private://`, `<access>` directories, and security-scoped `window.openFileDialog()`), and worker `Thread`s with a unified `performance.now()` clock.

### DevTools, Inspector & Automation
- **Chrome DevTools Protocol (`--inspect`)**: Breakpoints, stepping, scopes, pause on exceptions, console, and a JS sampling profiler.
- **Built-in Inspector (`tools/inspector`)**: Live frame X-ray, GPU stats, memory stats, sound monitor, and profiler.
- **Automation & AI Agents**: `--control`, `tools/nidium-mcp` MCP server, virtual mouse/keyboard input (`window.simulateMouse()`), and invisible/silent background runs (`NIDIUM_BACKGROUND=1`).

---

## Quick Start & Demos

[Set up Nidium](docs/en/guide/getting-started/installing.md) once. In the [demos folder](demos/), double-click `index.nml` or run the same command in Windows Command Prompt, macOS Terminal or a Linux shell.

```sh
nidium index.nml
```

For live reload, use `nidium index.nml --dev`. Run each example from the folder containing its own NML file.

The `demos/` directory ([demos/README.md](demos/README.md)) includes over 70 runnable apps across seven categories:

- **Audio**: 64-track `daw`, physical-modelling concert grand `piano` (224 waveguide strings, no samples), 16,384-partial `spectral` synth, MOD/XM/S3M `tracker`, `analog-rack` mastering chain, `polysynth`, and modular `studio`.
- **Showcase**: 6 glTF PBR `photoreal` scenes (`cathedral`, `showroom`, `night-city`, `forest`, `atelier`, `scan`), `city` (Neon Bay), `paper-city`, `physics-lab` (1M GPU particles & rigid-body destruction), `physics` (15,000 UI components in 3D), `foundry-3d`, `orbit-3d` (Kessler Watch), `vector`, `typeset`, and `desktop`.
- **Starters, UI Kit, Basics, Hello & Perf**: ~24 full starter apps, component galleries, tutorials, and 165 fps benchmarks (`1M` virtual list rows, `10k` animated boxes).

For large assets, run `install.bat` on Windows or `sh install.sh` on macOS and Linux from the relevant demo folder. The demo README lists its dependencies.

Run the server example from the [Hello folder](demos/hello/) or start a REPL.

```sh
nidium-server hello-server.js
nidium-server -i
```

---

## Installation & Building from Source

nidium uses **CMake 3.25+** and **Ninja**:

```sh
git clone https://github.com/nidium/Nidium.git
cd Nidium
```

On the first configure, CMake downloads and builds all dependencies into `build/deps` from pinned URLs verified by SHA-256 ([cmake/Dependencies.cmake](cmake/Dependencies.cmake)). Expect ~4 GB of disk space and 5–30 minutes on the first configure; subsequent rebuilds are incremental and fast. Dependency logs live in `build/deps/.log`.

### macOS (Apple Silicon)

**Prerequisites**: Xcode (with command-line tools), CMake 3.25+, Ninja, Python 3 and Rust.

```sh
brew install cmake ninja rust
cmake --preset release
cmake --build --preset release
```

### Windows 10 / 11 (x64, Native)

nidium builds and runs natively on Windows with **clang-cl + CMake + Ninja** (no WSL, no Docker, no administrator rights required).

**Prerequisites**:
1. Visual Studio 2022 (or Build Tools) with *Desktop development with C++* (MSVC headers/libs and Windows SDK).
2. CMake 3.25+, Ninja, Python 3, Git, and Rust (`rustup`, MSVC target).
3. Portable build tools extracted into `%USERPROFILE%\nidium-tools` (or `%NIDIUM_TOOLS%`):
   - `llvm`: [LLVM](https://github.com/llvm/llvm-project/releases) `x86_64-pc-windows-msvc` (`clang-cl`, `lld-link` — required by SpiderMonkey).
   - `mozilla-build`: [MozillaBuild](https://wiki.mozilla.org/MozillaBuild) 4.2.1 (extract installer with 7-Zip without admin, then create `msys2\tmp`, `msys2\dev\shm`, `msys2\dev\mqueue`; if bash `fork()` fails, rebase `usr\bin\*.dll` excluding `msys-2.0.dll` with `usr\bin\rebase.exe -s -b 0x2000000000 -T <list>`).
   - `make`: `mozmake.exe` (Strawberry Perl's `mingw32-make.exe` + its two DLLs) and MSYS2 `make.exe` in `mozilla-build\msys2\usr\bin` (required by FFmpeg).
   - `strawberry-perl` (portable zip; only `perl\bin` in `PATH`) and `nasm` (for OpenSSL).

**Build** from Windows Command Prompt

```bat
tools\windows\devenv.cmd

:: Server only (fast, no graphical dependencies)
cmake --preset server
cmake --build --preset server

:: Full frontend + server
cmake --preset release
cmake --build --preset release
```

**Windows notes**:
- On Windows, double-clicking opens the GUI. Use `nidium index.nml --console` to see logs or `start /wait nidium index.nml` to wait for exit.
- Use `tools\windows\link.ps1 [-Preset release] [-Target nidium]` to rebuild while another `nidium` instance is running.
- Use forward slashes for relative asset paths. Windows uses a UTF-8 process code page.
- Unhandled crashes print a symbolized stack trace from `.pdb` to stderr (`NIDIUM_NO_CRASH_HANDLER=1` disables it for external debuggers).
- The server runs JS in the main process (`NIDIUM_SERVER_NO_FORK=ON`, no `--daemon`, no `ctypes`). `process.setOwner()` only accepts the user the process already runs as.
- One test fixture is a symbolic link: clone with `git clone -c core.symlinks=true` (needs Developer Mode, or an administrator account). Without it three tests fail and say why.

### Linux (Experimental)

Linux CMake rules are in place, though Linux has not yet been fully built and verified since the SpiderMonkey 153 / Skia m159 / SDL3 upgrade. Expected Debian/Ubuntu packages:

```sh
sudo apt-get install git cmake ninja-build clang make patch curl python3 pkg-config \
    cargo nasm libgtk-3-dev libx11-dev libgl-dev \
    libfontconfig1-dev libfreetype-dev libasound2-dev
```

### CMake Presets & Options

| Preset | Description | Output |
|---|---|---|
| `release` | Optimized build with debug symbols (`RelWithDebInfo`) | `bin/` |
| `debug` | Debug build including debug SpiderMonkey | `bin-debug/` |
| `server` | `nidium-server` only (no graphical/AV dependencies) | `bin/` |
| `sanitize` / `sanitize-frontend` | ASan + UBSan instrumented builds | `build/sanitize/bin` / `bin-sanitize/` |

Common options (pass via `cmake --preset release -D<OPT>=<VAL>`):

| Option | Default | Description |
|---|---|---|
| `NIDIUM_FRONTEND`, `NIDIUM_SERVER` | `ON` | Select products to build |
| `NIDIUM_AUDIO`, `NIDIUM_WEBGL`, `NIDIUM_UI_CONSOLE` | `ON` | Enable frontend subsystems |
| `NIDIUM_METAL` | `ON` (macOS) | Use Skia Metal backend (`OFF` selects OpenGL) |
| `NIDIUM_D3D12` | `ON` (Windows) | Draw with Direct3D 12 and Skia Graphite (`OFF` selects OpenGL) |
| `NIDIUM_WEBGL_ANGLE` | `ON` (macOS, Windows) | Use ANGLE for WebGL, on Metal or Direct3D 11 (`OFF` uses system OpenGL) |
| `NIDIUM_EMBED` | `OFF` | Bundle `src/Embed` inside the executable instead of reading from disk |
| `NIDIUM_GL_DEBUG` | `ON` (debug) | Check OpenGL errors after each call |
| `NIDIUM_SERVER_NO_FORK` | `OFF` | Run server JS in the main process (forced `ON` on Windows) |
| `NIDIUM_SANITIZE` | empty | Sanitizers (`address,undefined` or `thread`) |
| `NIDIUM_UNIT_TESTS` | `OFF` | Build C++ GoogleTest suites (`libnidiumcore-unittests`, `network-unittests`) |
| `NIDIUM_DEPS_DIR` | `build/deps` | Shared dependency cache across presets |

Packaging: `python3 tools/package.py frontend` (or `server`) creates a distributable package in `build/package`.

---

## Testing

Start the local test server (required for HTTP/TLS/WebSocket/ESM tests):

```sh
cd tests/tests-server
python3 server.py --ssl
```

Run the JavaScript test suites:

```sh
# Server suite (221 tests)
cd tests/jsunittest
nidium-server unittests.js
nidium-server unittests.js --file File/File.js

# Frontend suite (785 tests including AV, DSP, UIKit, NML 2, RichText, Debugger)
nidium unittests.nml --frontend
```

Run C++ unit tests (with `-DNIDIUM_UNIT_TESTS=ON`):

- `bin/libnidiumcore-unittests` (146 tests)
- `bin/network-unittests` (71 tests)

Additional checks:

```sh
node tools/sound/check-demos.js                                                    # verify procedural sound demos
powershell -NoProfile -ExecutionPolicy Bypass -File tools\windows\check-docs.ps1   # verify Markdown links & anchors
```

---

## Documentation

All documentation lives in this repository:

- **Developer Guides**: [docs/en/guide](docs/en/guide) — start with [Introduction](docs/en/guide/getting-started/introduction.md), [Hello World](docs/en/guide/getting-started/hello-world.md), and [What's new](docs/en/guide/getting-started/whats-new.md).
- **Topic Guides**: [NML 2](docs/en/guide/ui/nml2.md), [UI Kit](docs/en/guide/ui/ui-kit.md), [3D Components](docs/en/guide/ui/3d.md), [Rich Text](docs/en/guide/ui/rich-text.md), [Dev Mode](docs/en/guide/ui/dev-mode.md), [WebGL & WebGL 2](docs/en/guide/graphics/webgl.md), [Vector / Path2D](docs/en/guide/graphics/vector.md), [Animation](docs/en/guide/graphics/animation.md), [Audio & DSP](docs/en/guide/media/audio.md), [Procedural Sound](docs/en/guide/media/sound.md), [DevTools](docs/en/guide/javascript/devtools.md), [Automation & MCP](docs/en/guide/javascript/automation.md), and [Modules](docs/en/guide/javascript/modules.md).
- **API Reference**: Generated from `docs/*.py` into `docs/en/api` via `tools/doc2md.py`.
- **Architecture & Roadmap**: [CLAUDE.md](CLAUDE.md) and the Obsidian vault at [obsidian/Nidium/Home.md](obsidian/Nidium/Home.md).

> **Security note**: `nidium.com` no longer belongs to this project — do not download anything from it.

---

## Roadmap

Key upcoming milestones (tracked in [obsidian/Nidium/Roadmap/MasterRoadmap.md](obsidian/Nidium/Roadmap/MasterRoadmap.md)):

1. **Audio 2** ([Audio2.md](obsidian/Nidium/Architecture/Audio2.md)): Lock-free real-time core running directly in the device callback, multi-core live/prefetch paths, DAW timeline & disk streaming, ASIO/CoreAudio/PipeWire drivers, and CLAP/VST3/AU plugins.
2. **Native UI and reactivity** — [incremental frames, shared styles, Yoga text and NSS 2](obsidian/Nidium/Design/NSS-NML-Engine.md), [native signals, stores and `nidium pack`](obsidian/Nidium/Design/Reactive-Platform.md). TypeScript stripping with `oxc` is available today.
3. **Graphics** — harden [Dawn WebGPU](docs/en/guide/graphics/webgpu.md) (macOS on Metal, Windows on Direct3D 12), bring up Linux graphics and evaluate Skia Graphite for D3D12, Vulkan and Metal.

---

## Contributing & Issues

Bug reports, benchmarks, and pull requests are welcome on [GitHub Issues](https://github.com/nidium/Nidium/issues). See [Contributing](docs/en/guide/misc/contributing.md) for guidelines.

## License

Copyright 2017 Nidium Inc. All rights reserved.
Released under the **MIT License** — see [LICENSE](LICENSE) for details.
