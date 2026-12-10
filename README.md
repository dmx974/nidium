<p align="center"><img src="https://github.com/nidium/Nidium/raw/master/resources/icons/nidium.iconset/nidium_128x128.png" /><br /><strong>nidium</strong><br /><a href="https://travis-ci.org/nidium/Nidium"><img src="https://travis-ci.org/nidium/Nidium.svg?branch=master" /></a><p>

## Introduction

nidium is an ongoing effort for a general purpose rendering engine to create apps and games that run on both desktop and mobile. It also offers a way to create server-side applications through **nidium-server** which shares all the non graphics related code base.

nidium helps you create graphical software with Javascript. It's **not** a NodeJS, QT, Chromium, or WebKit derivative. It has been designed from scratch and has a small codebase written in C++.

It leverages the combination of **Skia** Graphics from Google, and Mozilla's JavaScript Engine (**SpiderMonkey**) together with many more awesome libraries.

It supports various common and well known APIs such as:

* **WebGL**
* **Canvas 2D Context**
* **WebSocket** (client & server)
* **Module loading** (require())

And some other non standard:

* **UDP/TCP Socket** (client & server)
* **HTTP** (client & server)
* **File access**
* **Threading**
* **Threaded Audio**
* **Videos**
* **Fragment shader on 2D canvas**
* **Local Key/Value database**

It can seamlessly run various JavaScript libraries like Three.JS, PixiJS, Phaser (and probably a lot more without much modification).

## What problem(s) is nidium trying to solve

To put it simply, nidium aims to expose something close to web technology but in an easily hackable environment.

We're not trying to copy the Web. Think of it as a sandbox where you can quickly prototype new things, without any dependency to blink/webkit (e.g. like Electron does). This allows us to add various optimizations and non standard things. Moreover, nidium is small (nidium statically linked with all of its dependencies is about 20 MB).

Also, nidium aims to target a large spectrum of devices and our short term goal is to run it on low-power devices (mobile, rpi, ...)

By the way, it uses SpiderMonkey as its JavaScript engine, and we believe that Mozilla needs some love too!

## Work in progress

nidium is still a **work in progress** and several key features are missing:

* App distribution (create actual app out of nidium)
* Microsoft Windows support (the server and the frontend work, audio and video included: see [Windows](#windows) below)
* Good documentation

## Layout engine

nidium ships with its own layout engine. That is, every element has its own memory buffer (retained mode), pretty similar to HTML elements.

The layout engine allows several "layout" operations to be made on each element (relative position, opacity, drag'n'drop, margin, scrolling, overflow, and so on).

It also implements a simple HTML DOM compatility layer and is mature enough to run a MVVM framework like [Vue.js](https://github.com/vuejs/vue) and probably [React](https://github.com/facebook/react) with little to no effort.

## Network and event loop

nidium uses its own high-performance library ([libapenetwork](https://github.com/nidium/libapenetwork)) which handles all the networking operations in a non-blocking, async way.

## Building nidium

nidium is built with [CMake](https://cmake.org). `src/libapenetwork` is a git submodule, clone with `--recursive`.

On macOS (Apple Silicon) you need Xcode, CMake 3.25 or later, Ninja, Python 3, Rust and cbindgen (both used by SpiderMonkey):

```
$ brew install cmake ninja rust cbindgen
$ git clone --recursive https://github.com/nidium/Nidium.git
$ cd Nidium
$ cmake --preset release
$ cmake --build --preset release
$ ./bin/nidium.app/Contents/MacOS/nidium
```

`cmake --preset release` downloads and builds the dependencies in `build/deps`, the first time only. Each one is an archive
of a release or of a commit, checked with the SHA-256 written in [cmake/Dependencies.cmake](cmake/Dependencies.cmake):
nothing else is downloaded. It needs about 4GB of disk space and from 5 minutes to an hour, depending on the computer.
The log of each dependency is in `build/deps/.log`. `cmake --build` then builds `bin/nidium.app` and `bin/nidium-server`.

| Preset | | Executables |
|---|---|---|
| `release` | Optimized, with symbols | `bin/` |
| `debug` | Debug build, with a debug build of SpiderMonkey | `bin-debug/` |
| `server` | `nidium-server` alone, without the graphical dependencies | `bin/` |

Options (`cmake --preset release -DNIDIUM_EMBED=ON`):

| Option | Default | |
|---|---|---|
| `NIDIUM_FRONTEND`, `NIDIUM_SERVER` | `ON` | The products to build |
| `NIDIUM_AUDIO`, `NIDIUM_WEBGL`, `NIDIUM_UI_CONSOLE` | `ON` | Features of the frontend |
| `NIDIUM_METAL` | `ON` on macOS | Draw with Metal. `OFF`: with OpenGL, the only choice on the other systems |
| `NIDIUM_WEBGL_ANGLE` | `ON` on macOS | WebGL through ANGLE, on Metal. `OFF` (which also turns `NIDIUM_METAL` off): on the OpenGL of the system |
| `NIDIUM_EMBED` | `OFF` | Package the framework (`src/Embed`) in the executable. It is read from the sources otherwise |
| `NIDIUM_GL_DEBUG` | `ON` in debug | Check the errors of OpenGL after each call |
| `NIDIUM_SERVER_NO_FORK` | `OFF` | Run the JS in the main process of the server, to debug it |
| `NIDIUM_SANITIZE` | empty | Sanitizers, e.g. `address,undefined` or `thread` (`NIDIUM_ASAN=ON` is `address`) |
| `NIDIUM_UNIT_TESTS` | `OFF` | Build the C++ unit tests (`libnidiumcore-unittests`, `network-unittests`) |
| `NIDIUM_DEPS_DIR` | `build/deps` | Where the dependencies are downloaded and built |

`tools/package.py frontend` (or `server`) builds a package in `build/package`.

Linux was not built since nidium was updated (SpiderMonkey 153, Skia m159, SDL3...): the CMake files have what it needs,
but expect some work. On a Debian based system the dependencies should be:

```
$ apt-get install git cmake ninja-build clang make patch curl python3 pkg-config cargo cbindgen nasm libgtk-3-dev libnotify-dev libx11-dev libgl-dev libfontconfig1-dev libfreetype-dev libasound2-dev
```

### Windows

`nidium-server` and the frontend `nidium.exe` build and run natively on Windows 10/11 x64 (clang-cl, CMake + Ninja,
no WSL): the server tests pass but the 4 that need symbolic links or `setOwner()`, the frontend ones but the same 4 and
those that fail on macOS too, and all the C++ tests (`network-unittests`, `libnidiumcore-unittests`). The frontend draws with OpenGL, as on Linux; audio goes through native WASAPI (`IAudioClient3`, PortAudio fallback) and video uses D3D11VA hardware decoding on the GPU (CPU fallback via FFmpeg).

**Tools.** Visual Studio 2022 or its Build Tools with *Desktop development with C++* (MSVC headers and libraries, Windows
SDK), CMake 3.25+, Ninja, Python 3, Rust (rustup, MSVC target) and `cargo install cbindgen`. The rest needs no
administrator rights, in `%USERPROFILE%\nidium-tools` (or `%NIDIUM_TOOLS%`):

- `llvm`: the [LLVM release](https://github.com/llvm/llvm-project/releases) for `x86_64-pc-windows-msvc` (clang-cl,
  lld-link: SpiderMonkey needs clang-cl, MSVC alone isn't enough)
- `mozilla-build`: [MozillaBuild](https://wiki.mozilla.org/MozillaBuild) 4.2.1, the shell of `mach` and of the shell steps
  of the dependencies. Its installer asks for administrator rights: `7z x MozillaBuildSetup-4.2.1.exe -omozilla-build`
  gives the same files, then create `msys2\tmp`, `msys2\dev\shm` and `msys2\dev\mqueue`. If `fork()` fails in its bash
  ("Loaded to different address"), rebase its DLLs once: in `msys2`, list `usr\bin\*.dll` (all but `msys-2.0.dll`)
  in a file and run `usr\bin\rebase.exe -s -b 0x2000000000 -T <file>`
- `make`: a GNU make named `mozmake.exe` (the `mingw32-make.exe` of Strawberry Perl, with its two DLLs), and the
  `make.exe` of the msys2 `make` package in `mozilla-build\msys2\usr\bin` (FFmpeg needs it)
- `strawberry-perl` (the portable zip: only `perl\bin` goes in the `PATH`) and `nasm`: OpenSSL

**Build and run**, in `cmd.exe`: `devenv.cmd` sets the environment (Visual Studio x64, then the tools above), the
configure builds the dependencies in `build\deps` (once: OpenSSL and SpiderMonkey take most of the time), and the
build gives `bin\nidium-server.exe`.

```bat
tools\windows\devenv.cmd
cmake --preset server
cmake --build --preset server
bin\nidium-server.exe script.js
bin\nidium-server.exe -i
```

The frontend (the `release` preset):

```bat
cmake --preset release
cmake --build --preset release
bin\nidium.exe
bin\nidium.exe path\to\app.nml
cd bin && start /wait nidium.exe ..\tests\jsunittest\unittests.nml --frontend
```

`nidium.exe` has no console window, also when a `.nml` is opened from the desktop (`tools\windows\register.ps1`). Its logs go to the terminal that started it, or to the pipe or file it is given; `--console` opens a console for them. An interactive `cmd` doesn't wait for it to end: `start /wait` does (bash and PowerShell with a pipe wait too).

Add `-DNIDIUM_UNIT_TESTS=ON` to the configure for the C++ tests. The JS tests run as on macOS, with the tests server
in a virtualenv (`python -m venv .venv`, `.venv\Scripts\python server.py --ssl`).

What differs on Windows:

- The JS always runs in the main process (no `fork()`: `NIDIUM_SERVER_NO_FORK` is forced), `--daemon` is refused.
- Paths use `/`, from the drive: `C:/dir/file`. The process uses UTF-8 as its code page (`src/Port/windows/nidium.manifest`).
- No `ctypes`, no `process.setOwner()` (`getOwner()` gives the user name and ids of 0), no line editing library in
  the REPL (the console of Windows edits the line and keeps the history).
- A crash prints its stack from the `.pdb` (`NIDIUM_NO_CRASH_HANDLER=1` leaves it to the system, to attach a debugger).
- The 4 server tests that fail: two load a symbolic link (git checks it out as a text file without the developer
  mode), two use `process.setOwner()`.
- The C++ tests of `Path` need a `C:\tmp` directory.
- A title bar drawn by the application, over acrylic: `bin\nidium.exe ..\examples\titlebar\index.nml`
  (`<titlebar>custom</titlebar>` and `<backdrop>acrylic</backdrop>` in its `<meta>`).
- The frontend: fonts by DirectWrite, images by WIC, Skia on the OpenGL of the driver. The 6 frontend tests that fail:
  the 4 above, and `Canvas.fillRect`/`Canvas.left` (they need `skdiff`, as on macOS).

What POSIX has and Windows doesn't (pthreads, `dirent.h`, `mmap()`, `getopt_long()`...) is in `src/Port/windows`,
without changing the code that uses it. libapenetwork polls with [wepoll](https://github.com/piscisaureus/wepoll).

Still to do:

1. **WebGPU**: Dawn, exposed to JS, then Skia Graphite on Dawn as the renderer (D3D12 on Windows, Vulkan on Linux,
   Metal on macOS). WebGL on ANGLE (Direct3D 11).
2. **Audio 2**: DAW-grade real-time engine (processing in the device callback, multi-core live/prefetch, ASIO/CoreAudio/PipeWire, CLAP/VST3/AU plugins). See `obsidian/Nidium/Architecture/Audio2.md`.

## Documentation

The documentation is in this repository: the [guides](docs/en/guide), starting with [hello world](docs/en/guide/getting-started/hello-world.md), and the API reference (`docs/*.py`, written as markdown in `docs/en/api` by `tools/doc2md.py`).

There is no nidium website anymore: `nidium.com` doesn't belong to the project, don't download anything from it.

## Videos - nidium in action

- [http://p.nf/nidium-vids/](http://p.nf/nidium-vids/)

## Bug reports and Collaboration

Feel free to report any bug or issue [to us](https://github.com/nidium/Nidium/issues).

If you feel that something is not clear, that could be an issue worth reporting and solving.

## License

Copyright 2017 Nidium Inc. All rights reserved.
Use of this source code is governed by a MIT license that can be found in the LICENSE file.
