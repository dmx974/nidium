---
description: Building nidium from the sources
---

# Building from the sources

nidium is built with [CMake](https://cmake.org) (3.25+) and **Ninja**. `src/libapenetwork` is a git submodule, so clone recursively:

```sh
git clone --recursive https://github.com/nidium/Nidium.git
cd Nidium
```

The first `cmake --preset ...` downloads and builds all third-party dependencies in `build/deps` from pinned URLs verified by SHA-256 (`cmake/Dependencies.cmake`). Expect about 4 GB of disk space and 5–30 minutes on the first configure; subsequent builds are incremental and fast. Dependency build logs are written to `build/deps/.log/`.

## macOS (Apple Silicon)

**Prerequisites**: Xcode (with command-line tools), CMake 3.25+, Ninja, Python 3, Rust, and `cbindgen`:

```sh
brew install cmake ninja rust cbindgen
cmake --preset release
cmake --build --preset release
```

The build includes the desktop app (Metal, ANGLE and VideoToolbox) and the server. [Set up the command and double-click support](../getting-started/installing.md).

## Windows 10 / 11 (x64, native)

nidium builds and runs natively on Windows using **clang-cl + CMake + Ninja** (no WSL, no Docker, no administrator rights required).

**Prerequisites**:
1. Visual Studio 2022 (or Build Tools) with *Desktop development with C++* (MSVC headers/libs and Windows SDK).
2. CMake 3.25+, Ninja, Python 3, Git, Rust (`rustup`, MSVC target), and `cargo install cbindgen`.
3. Portable build tools extracted under `%USERPROFILE%\nidium-tools` (or `%NIDIUM_TOOLS%`):
   - `llvm`: LLVM release for `x86_64-pc-windows-msvc` (`clang-cl`, `lld-link` — required by SpiderMonkey).
   - `mozilla-build`: MozillaBuild 4.2.1 (can be extracted with 7-Zip without admin; create `msys2\tmp`, `msys2\dev\shm`, `msys2\dev\mqueue`).
   - `make`: `mozmake.exe` (Strawberry Perl's `mingw32-make.exe` + its two DLLs) and MSYS2 `make.exe` in `mozilla-build\msys2\usr\bin` (required by FFmpeg).
   - `strawberry-perl` (portable zip; only `perl\bin` in `PATH`) and `nasm` (for OpenSSL).

**Build** from Windows Command Prompt

```bat
tools\windows\devenv.cmd

:: Server only (no graphical or AV dependencies)
cmake --preset server
cmake --build --preset server

:: Full frontend + server (OpenGL, WASAPI, D3D11VA)
cmake --preset release
cmake --build --preset release
```

After the build, [configure launch and file associations](../getting-started/installing.md). For an incremental link while the app is running, use the Windows build helper.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\windows\link.ps1 -Preset release
```

## GNU/Linux (experimental)

Linux has not yet been fully built and verified since the SpiderMonkey 153 / Skia m159 / SDL3 update, so expect some work. Expected Debian/Ubuntu packages:

```sh
sudo apt-get install git cmake ninja-build clang make patch curl python3 pkg-config \
    cargo cbindgen nasm libgtk-3-dev libnotify-dev libx11-dev libgl-dev \
    libfontconfig1-dev libfreetype-dev libasound2-dev
```

## Presets, options, and tests

| Preset | Purpose | Output |
|---|---|---|
| `release` | Optimized with debug symbols (`RelWithDebInfo`) | `bin/` |
| `debug` | Debug build (including debug SpiderMonkey) | `bin-debug/` |
| `server` | `nidium-server` alone | `bin/` |
| `sanitize` / `sanitize-frontend` | ASan + UBSan builds | `build/sanitize/bin` / `bin-sanitize/` |

Pass `-DNIDIUM_UNIT_TESTS=ON` to build the C++ GoogleTest binaries (`libnidiumcore-unittests` and `network-unittests`). See the root `README.md` for the full table of CMake options (`NIDIUM_METAL`, `NIDIUM_WEBGL_ANGLE`, `NIDIUM_AUDIO`, `NIDIUM_EMBED`, etc.) and packaging (`tools/package.py`).
