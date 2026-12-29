# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

nidium is a C++ rendering engine/runtime for apps written in JavaScript, without a browser: V8 15.9 (JS),
Skia m159 (2D: on Metal on macOS, on Direct3D 12 on Windows, on OpenGL 3.2 core otherwise), ANGLE (WebGL: GLES on
Metal on macOS, on Direct3D 11 on Windows, shader translation otherwise), Yoga 3 (layout), HarfBuzz 15 (text, through the paragraphs of Skia), SDL3 (window/input),
FFmpeg 9 (audio/video), the audio output of each platform (cubeb, WASAPI on Windows; PortAudio is an option) and its
own event loop (`src/Loop`: sockets, TLS with OpenSSL 4, DNS with c-ares).

Two products share the same core:

- **frontend**: `nidium`, runs `.nml` files (markup + JS)
- **server**: `nidium-server`, headless, runs `.js` files (has a REPL with `-i`)

The code dates from 2016-2018. In December 2026 it was ported to arm64 macOS / Python 3, to SpiderMonkey 153 and
Skia m159, built again on Linux (Ubuntu 26.04 arm64, see Build), ported to Windows (the server and the frontend, on
OpenGL, with audio and video: see the Windows section), then to V8. Intel macs weren't tested since. Android isn't
supported anymore: its sources were removed (git has them, before December 2026).

This repository is a fork of nidium/Nidium (the `upstream` remote). What it has of its own:

- **V8 since 2026-12-17**: upstream's `v8` branch merged with this fork. The V8 section has the rules for the
  bindings; `V8_PORT.md` is upstream's account of the port and of what it measured. The last commit on SpiderMonkey
  is `d7816adb`.
- **The loop is in the tree** (`src/Loop`, the `nidiumloop` library): the submodule it was is gone.
- **The framework of 2016 is what an NML file gets** (see "Writing apps with the framework"): upstream removed it
  and made the DOM the default. What upstream removed of its native support outside of the conflicts of the merge
  had to be found by its effects (NSS, the wheel of the elements that scroll by themselves): when an application
  breaks here, compare with `d7816adb` first.
- **`require()` and CommonJS files**, which upstream removed (see `src/Binding`, in Architecture).
- **Windows is where it's built and tested** (release, Direct3D 12, and OpenGL as an option: the Windows section has the numbers). macOS is built and
  tested by hand since 2026-12-21 (a MacBook Pro, arm64, Metal, a display with 2 pixels per point: Tests has the
  numbers), Linux by the CI only: what this file says of Linux, and of macOS where it doesn't say otherwise, was
  measured by upstream or on SpiderMonkey.
- The applications this file names under `~/dev/nidium-demo/` are upstream's and aren't here: the ones of this fork
  are in `demos/` and `examples/`.

## Git & Obsidian Workflow

- **English only**. Write source, comments, UI strings, test fixtures, examples, documentation,
  vault notes and commit messages in English. Locale identifiers and user-provided content can use
  their own language. Review the staged diff and commit message before committing.
- **Keep each project self-contained**. A demo owns its directory. Keep downloads, optional
  runtimes, libraries, model weights, archives, caches, temporary files, logs and test captures
  inside that directory. Ignore local artifacts in its own `.gitignore`. Use existing build tools
  and the Nidium binary in place. Never install packages, change system settings, create a global
  cache or start services on launch. Every demo README puts Installation before Run. For optional
  dependencies, provide explicit `install.bat` (Windows Command Prompt) and `install.sh` (macOS and
  Linux). Include required empty directories with tracked placeholders. Avoid chained launchers.
  Start in the NML folder. Double-click `index.nml` or run `nidium index.nml` with flags after the
  actual entry filename. Never hard-code a drive, user directory, executable suffix or build path
  in demo commands. See [runtime setup](docs/en/guide/getting-started/installing.md).
  Run `node tools/check-demo-docs.cjs` from the repository root to verify the demo guides.

- **An application or a demo is written as `demos/boilerplate` is**: TypeScript, a typed store, `.nts` components,
  reactive state, one role per file, never everything in one script; and with the controls that exist (the knobs
  and faders of `demos/audio/lib/plugin-ui.js`, the UI kit) before any drawn by hand. Read
  [the conventions](obsidian/Nidium/Design/App-Conventions.md) before making one.

- **Scrolling invariant**. Wheel down → page content moves up → scrollbar thumb moves down. This must work
  with a plain `<ui-scroll-area>` and zero options. Nidium inverts SDL Y once. Keep `invert` off by default.
  See [the wheel contract and regression tests](obsidian/Nidium/Architecture/Wheel.md).

- **Prefer frequent, small, atomic commits**: commit and push each logical fix/change as soon as it is verified rather than batching unrelated work into large commits.
- **Keep the Obsidian vault up to date**: update `obsidian/Nidium/Status/now.md` (and relevant architecture/roadmap notes) as changes land.
- **Never commit** untracked scratch/WIP directories (e.g., `demos/browser/`), local Obsidian UI state (`obsidian/Nidium/.obsidian/appearance.json`) unless explicitly requested.

## Build

CMake only (3.25+, with Ninja): no other repository, no submodule, no `PYTHONPATH`.
On macOS this needs Xcode, `cmake`, `ninja`, `python3`, `git` and `rust` (cargo builds the macOS backend of cubeb
and the host of Stylo; `cbindgen` was for SpiderMonkey, which isn't built anymore). Windows: see its section.

```sh
cmake --preset release            # build/release, also downloads and builds the dependencies (once; V8 is the long one)
cmake --build --preset release    # desktop and server in bin/
```

- Presets: `release` (RelWithDebInfo, `bin/`), `debug` (with a debug V8, which checks how its API is used;
  `bin-debug/`; not built on Windows yet), `server` (no frontend, so no graphical dependency), `sanitize` and
  `sanitize-frontend` (see Tests), `ios-sim` and `ios` (see iOS, below). The builds are independent, all can be built at any time.
- Options: `NIDIUM_FRONTEND`, `NIDIUM_SERVER`, `NIDIUM_AUDIO`, `NIDIUM_AUDIO_BACKEND` (`cubeb`, the default, or `portaudio`; `wasapi` on Windows, `audiounit` on iOS), `NIDIUM_CUBEB_RUST`, `NIDIUM_STYLO`, `NIDIUM_WEBGL`, `NIDIUM_WEBGL_ANGLE`, `NIDIUM_WEBGPU`, `NIDIUM_METAL`, `NIDIUM_VULKAN`, `NIDIUM_UI_CONSOLE`, `NIDIUM_EMBED`,
  `NIDIUM_GL_DEBUG`, `NIDIUM_SERVER_NO_FORK`, `NIDIUM_SANITIZE`, `NIDIUM_UNIT_TESTS`, `NIDIUM_MODULES`, `NIDIUM_DEPS_DIR`, `NIDIUM_DEPS_FROZEN`, `NIDIUM_DEPS_OWN`, `NIDIUM_BIN_DIR`, `NIDIUM_SIGN_IDENTITY`.
- The targets are in `src/CMakeLists.txt` (and `src/Loop/CMakeLists.txt`, the loop: `nidiumloop`). `libnidiumcore` is built once per product (`nidiumcore-server`, `nidiumcore-frontend`):
  some of its files depend on `NIDIUM_PRODUCT_FRONTEND`.
- The dependencies are described in `cmake/Dependencies.cmake` with `nidium_dependency()` (`cmake/NidiumDependency.cmake`):
  an archive (URL + SHA-256) or a fetch command, patches, shell commands, and what nidium uses. They are downloaded and
  built **when cmake configures**, in `build/deps` (shared by all the presets, `NIDIUM_DEPS_DIR`), and used through the
  `dep::<name>` targets. Logs: `build/deps/.log/<name>.log`.
- A dependency is fetched again when its description or one of its patches changes, and built again when its commands,
  a dependency or a watched file (`cmake/skia`, `cmake/angle`, `cmake/yoga`, `cmake/harfbuzz`, `tools/v8`) changes: the stamps in
  `build/deps/.stamp` are hashes of all that, and ninja reruns cmake when one of these files changes. To force a
  dependency: delete its `.stamp/<name>.build` (or `.fetch`) and rerun `cmake --preset ...`.
- The stamps have the paths of the sources (the scripts of `tools/`): another checkout (a git worktree)
  configured with the same `NIDIUM_DEPS_DIR` fetches V8 again there, which removes what was built for
  the first one. Give a second checkout its own directory (the default), build other commits in place, or
  configure it with `-DNIDIUM_DEPS_FROZEN=ON`: what is built in the directory is then used as it is, whatever its
  stamp says, and only what isn't there yet is fetched and built.
- `-DNIDIUM_DEPS_OWN=yoga` gives a build its own copy of a dependency (`<build>/own-deps`), whatever the shared
  directory has: how another version is tried without touching what the other checkouts use. Yoga only, so far.
- The build directories of this checkout on Windows are configured with `NIDIUM_DEPS_FROZEN=ON`, and must stay so
  until someone means otherwise: their dependencies were built before the merge with upstream's `v8` branch, which
  changed the description of several of them (`cmake/skia`...). Only V8, Yoga (for its patch) and Dawn were built
  since. Without the option the next configure builds the others again. To build one of them again there: delete
  its two stamps, as above.
  Everything builds from nothing there, and its executables pass the same tests as the ones of this checkout:
  the option is only kept for the time the others take to build. A clean clone on 2026-12-18
  (`cmake --preset release -DNIDIUM_UNIT_TESTS=ON` in another directory: 35 minutes with the downloads, 6 GB),
  and on 2026-12-21, once Skia took its ICU from V8 and the build files had iOS, another dependency directory
  of this checkout (`cmake --preset release -B build/clean -DNIDIUM_DEPS_DIR=<root>/build/clean-deps
  -DNIDIUM_BIN_DIR=<root>/build/clean/bin -DNIDIUM_EMBED=ON -DNIDIUM_SERVER=OFF`, with `V8_JOBS=12`: 26 minutes
  with the archives copied from `build/deps/.download`, V8 and Dawn being fetched, and 3.1 GB without the
  sources of SpiderMonkey; the frontend suites and `tests/dom/run.sh` `interact`, `display` and `targets` pass
  with its executable). It's how a change of the description of a dependency made on another machine is
  checked here without building the frozen ones again.
- The frontend finds `src/Embed` relatively to its bundle (`<root>/<dir>/nidium.app`), so the executables must be in a
  directory of the root of the sources, unless `NIDIUM_EMBED` is used: `src/Embed` is then an image in the
  executable, which runs from anywhere. `tools/dir2nvfs.py` packs it (upstream's, here since 2026-12-21: a
  script, since a build for iOS can't run what it makes, and no shell nor `xxd` on Windows; the tool in C++ it
  replaces is gone), but what has a name that starts with a dot: the `.nidium-cache` a type check leaves, a
  `.DS_Store`. A script read from it keeps its URL as a name
  (`embed://preload.js`, `Assets::Item::download()`), so that its `import "./dom/index.js"` is looked for in
  the image. It's what a package has (`tools/package.py`) and what iOS runs. Checked on Windows (2026-12-21,
  `cmake --preset release -B build/embed -DNIDIUM_EMBED=ON -DNIDIUM_DEPS_FROZEN=ON -DNIDIUM_SERVER=OFF
  -DNIDIUM_BIN_DIR=<root>/build/embed/bin`, then `NIDIUM=build/embed/bin/nidium.exe tests/dom/run.sh`): the
  frontend tests, also with `NIDIUM_NO_JIT=1`, and every suite of `tests/dom`, as with the files on disk.
  Until then a standard application didn't start in such a build: `require()` read every file of `embed://`
  as CommonJS, and `preload.js` requires `dom/standard.js`, a module (`JSModules.cpp`: a file that has the
  syntax of a module is one wherever it's read from). Not built so on Linux nor macOS since the merge of V8.
- macOS: `-DNIDIUM_SIGN_IDENTITY="Apple Development"` signs `nidium.app` with a certificate at each build (since
  2026-12-22; also when only the `nidium` target is built). macOS keeps what the user allowed an application (the
  files of the Desktop, the microphone) with its signature: without identity, the default and what the CI has, that
  is the hash of the executable, and each build is another application that asks again. Not the hardened runtime of
  a package. `0 valid identities found` for a certificate Xcode made: the intermediate authority of Apple that
  issued it isn't in the keychain (`openssl x509 -noout -issuer` names it, "G3"; the one a Mac came with can be the
  first, expired in 2023), <https://www.apple.com/certificateauthority/> has it.
- macOS: the loop runs in a callback of AppKit, whose frames swallow what is thrown under it and go on with
  a window nothing runs anymore (buttons dead, Cmd+Q quits). Since 2026-12-21 what an event of the system
  throws is caught where SDL has AppKit dispatch it (`UICocoaInterface::pollEvents()`) and the next event is
  handled; anything else thrown under the loop ends the application with the reason. Both write the
  exception and its stack on stderr and in `~/Library/Logs/nidium/exceptions.log`: the first thing to read
  when a window freezes there. What it found the first day: SDL takes the aspect ratio of a window away with
  a ratio of 0 by 0, and AppKit then gives the next size of a window that shows a height that is no number
  (`UICocoaInterface::setWindowAspectRatio()` takes it away with resize increments instead). Every
  application that ends has its ratio taken away, so `document.run()` to an application of another size,
  which is what the launcher of the demos does, left a white window. A hidden window doesn't throw: no test
  sees it, try the launcher and a demo of another size with a window that shows.
- `-DNIDIUM_SERVER_NO_FORK=ON` runs the JS in the main process. Use it to debug: otherwise a crashed worker is restarted
  (with a delay up to 16s), and `lldb` with `follow-fork-mode` ends up with hundreds of processes.
- `build/<preset>/compile_commands.json` is generated for the editors.
- `tools/package.py frontend|server` builds a package in `build/package` (the `.dmg` step wasn't run since it was ported).
  On macOS what it packages is signed with the hardened runtime and the entitlements of
  `resources/osx/nidium.entitlements` (the JIT of V8, libraries nidium didn't sign for ctypes and native modules,
  the microphone); `--sign IDENTITY` signs with a Developer ID and `--notarize [PROFILE]` has Apple notarize it
  (upstream's `d5a09021`, here since 2026-12-19: never run on this fork).
- Linux (Ubuntu 26.04 arm64, clang 21): the packages are `build-essential clang lld llvm libclang-dev cmake
  ninja-build python3 pkg-config git curl m4 nasm rustc cargo libgtk-3-dev libx11-dev libxext-dev
  libxrandr-dev libxcursor-dev libxi-dev libxss-dev libxfixes-dev libxtst-dev libxkbcommon-dev libfontconfig-dev
  libfreetype-dev libgl-dev libegl-dev libgles-dev libdrm-dev libgbm-dev libasound2-dev libpulse-dev`, and
  `libffi-dev` (ctypes calls with the libffi of the system; `cbindgen` was only for SpiderMonkey). Not libpng,
  libjpeg, libwebp nor libnotify anymore (see below; `nasm` is for the libjpeg-turbo of x86_64).
  On the Mac the Linux build runs in the `ubuntu` machine of OrbStack (`orb -m ubuntu <command>`), on the sources
  of this tree (the machine sees `/Users`), with its own build and dependency directories on its disk, and the
  executables in `bin-linux/` (ignored by `.git/info/exclude`):
  `. ~/nidium-build/env.sh && cmake -S $SRC -B ~/nidium-build/release -G Ninja
  -DCMAKE_BUILD_TYPE=RelWithDebInfo -DNIDIUM_DEPS_DIR=$HOME/nidium-deps -DNIDIUM_BIN_DIR=$SRC/bin-linux`
  (`$SRC` is this checkout, by its path on the Mac; `env.sh` puts `~/.cargo/bin` first in the `PATH` and sets `CC=clang CXX=clang++`). An edit made on the Mac
  doesn't always make ninja configure again there (the times of the files through the mount): run `cmake
  ~/nidium-build/release` after changing a CMake file. The frontend runs under Xvfb (no display in the machine):
  `xvfb-run -a -s "-screen 0 1600x1000x24" bin-linux/nidium ...`, with the OpenGL of Mesa. The tests server of
  the Mac is `host.orb.internal` from there: give `--tests-server host.orb.internal` to the suites (and
  `--tests-server-port`, `--tests-server-secure-port` when it doesn't listen on 8888 and 8443), their default
  is 127.0.0.1. Expected, as upstream measured on V8 before the merge (2026-12-16, `V8_PORT.md`): the 203 server
  tests, and 386 of the 394 frontend ones (the two that compare screenshots, `WebGL points & lines` and five of
  the composition). On Linux the cache (`private://`) is `$XDG_CACHE_HOME/nidium/`.
- What is specific to Linux (`src/Interface/linux`, `src/Frontend/app/linux`):
  - An executable is meant to run on other distributions than the one that built it (upstream's `495461c3`, here
    since 2026-12-19, not built on this fork yet: the CI is what tells). The image libraries Skia decodes with are
    dependencies nidium builds, static (libpng, libjpeg-turbo, libwebp: Debian and Ubuntu have `libjpeg.so.8`, the
    others `libjpeg.so.62`, and an executable linked with one doesn't start where the other is); it only asks
    for the shared libraries it calls (`-Wl,--as-needed`); libnotify is loaded when the first notification is
    sent (`Interface/linux/System.cpp`), and a system without ICU gets a message instead of an abort in Skia.
    What it asks the system for is then libc, libm, libstdc++, GTK 3 with GLib, fontconfig, FreeType and libGL,
    and it loads X11 or Wayland, PulseAudio or ALSA, ICU and libnotify. Upstream also puts the C++ library in the
    executable (`-static-libstdc++`): not here, where the executables export every symbol for the native modules
    (`-rdynamic`), the ones of that library included, which the C++ libraries of the system (ICU, Mesa) would
    then use instead of their own; it needs the list of exports upstream has (`d0df62cb`), written for V8.
    `tools/ci/linux-env.sh` installs what builds a release in a container of Ubuntu 22.04 (glibc 2.35: an
    executable runs with the C library it was built with and the later ones), and
    `tools/ci/linux-distro-test.sh` runs an executable in the container of another distribution.
  - Nothing calls X11 or GLX directly: the window, the events and the cursors are the ones of SDL, and Skia gets
    the OpenGL functions from `SDL_GL_GetProcAddress()` (`GLContext::createInterface()`, through
    `UIInterface::getGLProcAddress()`), so the same executable
    runs with X11 (GLX) and Wayland (EGL). SDL is asked for X11 first, then Wayland (`SDL_HINT_VIDEO_DRIVER`
    in `SDLUIInterface::createWindowNow()`): X11 is what the tests run with, `SDL_VIDEODRIVER=wayland` forces the
    other (checked in a headless weston only). The window has one pixel per point (no
    `SDL_WINDOW_HIGH_PIXEL_DENSITY` and a pixel ratio of 1): a compositor that scales enlarges it.
  - GTK (dialogs, the console window) is initialized with `gtk_init_check()` after the window exists; without a
    display for it `System::initSystemUI()` returns false and an alert is written to stderr.
  - `main()` sets the locale of the user but keeps `LC_NUMERIC` to "C", and GTK is told not to set it
    (`gtk_disable_setlocale()`): with a decimal comma (fr_FR, de_DE...) `strtod()` and `printf()` would read
    and write "0,5", and no `rgba()` color nor length would parse. `OS.language` is a BCP 47 tag made from
    `LC_MESSAGES` ("fr_FR.UTF-8" gives "fr-FR").
- iOS (since 2026-12-21, on a Mac with the whole Xcode, its iOS platform, `brew install llvm` for `llvm-ar`, and
  the Rust of rustup with `rustup target add aarch64-apple-ios-sim aarch64-apple-ios`):
  `cmake --preset ios-sim && cmake --build --preset ios-sim` makes `bin-ios-sim/nidium.app` for the simulator
  (arm64, iOS 18.0 and later), the `ios` preset `bin-ios/nidium.app` for devices. `CMAKE_SYSTEM_NAME` is iOS
  (`NIDIUM_IOS`): only the frontend, with Metal, `NIDIUM_EMBED`, `NIDIUM_AUDIO_BACKEND=audiounit`, no SDL, no
  ctypes, no Stylo, no server nor unit tests (the root `CMakeLists.txt` refuses the rest).
  - Every dependency is cross-compiled, in a directory of its own (`build/deps-ios-sim`, `build/deps-ios`:
    2.4 GB each, 25 minutes, most of them V8). Its compiler is a script (`<deps>/.toolchain/cc`, `c++`) that gives the target
    and the SDK to the clang of Xcode, so nothing is in `CFLAGS`, which the tools a build makes for the Mac
    would get too; `NIDIUM_DEPS_ENV` also names the compiler of the Mac for the crates of Rust (`HOST_CC`).
    CMake projects get the system, the SDK and the deployment target (`cmake_configure`), configure scripts
    `--host` (`autoconf_host`), OpenSSL its `iossimulator-arm64-xcrun` or `ios64-xcrun` target, FFmpeg
    `--enable-cross-compile`. No SDL3 and no cubeb there; Dawn gets `patch/dawn_ios_vendor.patch`, only for iOS.
  - V8 is `tools/v8/build.sh ios-sim` (or `ios`): `target_os = "ios"`, `v8_jitless` (the interpreter alone, no
    WebAssembly: an application of the App Store may not make memory executable), no pointer compression and
    no caged heap (the cages reserve 4 GB of addresses, which iOS refuses), the tools it builds for the Mac
    linked with the linker of Xcode (a line of `build/toolchain/mac/BUILD.gn` is changed, the build stops if
    it isn't there anymore), archived with the `llvm-ar` of an LLVM (`NIDIUM_LLVM_AR`, or the one of Homebrew).
    45 MB. It links `BrowserEngineCore`.
  - The application (`if(NIDIUM_IOS)` in `src/CMakeLists.txt`) is a flat bundle: `Interface/ios`,
    `Frontend/app/ios/main.mm`, `resources/ios/Info.plist` (through `configure_file()`), the privacy manifest,
    signed without identity, which is what the simulator runs. It runs the NML it's given as an argument,
    else `embed://default.nml`. `-DNIDIUM_APP=<dir>` makes the bundle of an application: its files in `app/`,
    the `<identifier>` and the `<title>` of its NML (`NIDIUM_APP_NML`, `index.nml`), its `icon.png` (`actool`),
    its native modules (`<dir>/native/*/CMakeLists.txt`, linked as the ones of `NIDIUM_MODULES`). A device needs
    `NIDIUM_IOS_PROFILE`, `NIDIUM_IOS_TEAM` and `NIDIUM_IOS_SIGN_IDENTITY`. A phone (since 2026-12-22, an iPhone
    15 Pro Max) has to trust the Mac and have its developer mode on (`xcrun devicectl list devices
    --json-output <file>`: `pairingState` paired, `developerModeStatus` enabled; `unsupported` is a cable to plug
    again with the phone unlocked). The profile is made by building any small Xcode project for it with
    `xcodebuild -allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM=<team>`, which
    registers the phone with the account of the user: ask first. It's then in
    `~/Library/Developer/Xcode/UserData/Provisioning Profiles`; never commit it, nor the team. `xcrun devicectl
    device install app`, then `device process launch --console [--environment-variables '{...}'] <identifier>
    <nml> <flags>`: a path is in `Documents` (`device copy to --domain-type appDataContainer`) or absolute, in
    the bundle. Ending that command ends the application too. `third-party/nidium-ts` is built by
    cargo for the target of Rust (`NIDIUM_RUST_TARGET`).
  - A change of `cmake/`, `patch/` or `tools/v8/` for iOS must leave the commands and the environment of the
    desktop as they are (they are the keys of its dependencies): what is for iOS is added in a variable that
    is empty elsewhere (`${autoconf_host}`, `${openssl_target}`, `${dawn_patches}`).
- A process never ends with `exit()` nor by returning from `main()` once the JS engine runs:
  `Core::Utils::Exit()` (`_exit()` after a flush). `exit()` runs the destructors of the globals while the threads
  of the engine still run: with SpiderMonkey every exit crashed on Linux (its helper threads waited on a mutex
  glibc refused to destroy: the frontend, the server on SIGTERM and `dir2nvfs`), and macOS hit it once in a
  while. The platform of V8 has worker threads too: the rule stays.

## Run

```sh
nidium                # src/Embed/default.nml
nidium index.nml
nidium-server script.js
```

Cocoa handles any argument that doesn't start with `-` as a file to open.
The frontend reads its JS (`preload.js`, the DOM) from `src/Embed/` at runtime (`embed://`), so changes to these files need no build.
The default document (`src/Embed/default.nml`, `src/Embed/default/src`, since 2026-12-21) is a diagnostic
dashboard of the runtime, laid out as `demos/boilerplate` (TypeScript, a store, single file components): a
WebGL 1 scene, four dials and three tabs of real values. It names its files relatively (since 2026-12-22 a
relative path is found when the application is in `embed://`, inside of its directory: `Path.cpp`), keeps what a phone covers free
itself (`safearea="manual"`), and is what a build without an application shows, the simulator of iOS included.
The bare executable has no `--help`: it opens that document in a window.

## Tests

The JS tests are in `tests/jsunittest`, the list of suites in `unittests.js`. The suites are ES modules, imported
by the runner (`tests/testrunner.js`): what they share is on the global object (`Tests`, `Assert`, the locations
of the tests server). The frontend runs them with the default document of this fork (`tests/jsunittest/unittests.nml`: the framework of 2016, whose
`document.canvas` is the root canvas; the suites of NSS, the UI kit... need it); `tests/bench` and `tests/webgl` use `dom="none"`. Options are
`--key value`, or `--key=value` for the frontend (Cocoa takes a value alone for a file to open). The network ones need `tests/tests-server`
running locally (see its README): 127.0.0.1, ports 8888 & 8443 unless the options below say otherwise.
`nidium.com` and its subdomains don't belong to the project anymore: nothing (test, example, link) may use them.

```sh
cd tests/jsunittest
nidium-server unittests.js                                      # tests server on ports 8888 & 8443
nidium-server unittests.js --tests-server 127.0.0.1 --tests-server-port 18888 --tests-server-secure-port 18443
nidium-server unittests.js --file File/File.js                  # a single suite
nidium unittests.nml --frontend
```

Expected on Windows (release, Direct3D 12 and OpenGL, 2026-12-29): the 268 server tests and the 1064 frontend ones (67 suites) all
pass; the Windows section says what the checkout needs for that, and only one run of the suites at a time. On macOS
(release, Metal, 2026-12-21; the frontend 2026-12-22): the 251 server tests (the 243 of Windows and the 8 of ctypes), the 904 frontend ones
(64 suites) and `tests/dom/run.sh` (`interact` 103, `display` 214, `styles` 71112, the four targets, `wpt` 21695
of 35617 with no file that passes less) all pass; its two OpenGL builds (see `NIDIUM_METAL` in the Skia section),
`tests/webgl` and `-DNIDIUM_STYLO=OFF` weren't run on this fork. The Mac has 2 pixels per point where the Windows
machine has 1: a test that reads pixels or sizes gives a canvas its bitmap (`setSurfaceSize()`) or counts in
points times the ratio, and what was only run on one of the two is to run on the other. The simulator of iOS
has 3 (2026-12-22: 892 frontend tests pass there, see iOS in Architecture): a ratio that isn't a power of two,
where a point times the ratio is no exact number of pixels, and where Skia cuts the curves of a path drawn
with a matrix and of the same path in pixels in different lines, a quarter of a pixel from the curve each
(`Canvas2D.ellipse()` of `CanvasPixels.js`). A test takes the ratio from `window.devicePixelRatio`, never from
what it finds in the pixels.

Picture tests (`Tests.registerVisual()`: `Canvas.fillRect` and `Canvas.left`) compare the whole window with a
reference picture, in the runner (`comparePictures()` in `tests/testrunner.js`). Until 2026-12-18 the runner ran
`skdiff` for that, a tool of Skia that nothing built: the two tests failed everywhere.

- A reference is a PNG of the window at one pixel per point: `gr/base/<test>.png`, shared by every platform, or
  `gr/base/<test>.<platform>.png` where a platform draws something of its own (a text, with its fonts), which wins.
  A display with several pixels per point is compared by the pixel in the middle of each block.
- A channel can differ by 3 (`PICTURE_TOLERANCE`), no pixel by more. A failure says how many pixels differ, between
  which corners, and the first one with its two colors; what was shown is kept in `gr/comparison/` and what
  differs, in red over the reference, in `gr/results/` (both ignored by git).
- `--save` records what is shown as the references, `--save=platform` as the ones of this platform only (on a
  display with one pixel per point). Look at a picture before committing it: the references of macOS had red
  where the tests draw blue from 2016 until they were removed.
- A whole window is for what a list of pixels wouldn't describe. Otherwise add graphical tests to `CanvasPixels.js`,
  which checks the color of some pixels, and layout tests to `Layout.js`, which checks the geometry computed by Yoga.

`Global/dummy_symlink.js` is a symbolic link, the only one of the repository: git writes it as a text file where
it can't make links (Windows with `core.symlinks=false`, which is what git chooses there when the account can't),
and the three tests that use it then fail saying so. See the Windows section.

The tests of `JS/JS_modules.js` need the `/http/module-*.js` routes of the tests server, and the PUT and DELETE ones of
`HTTP/HTTPClient.js` its `/http/method` route: restart (or rebuild the Docker
image of) one started before they were added.

`--part=2/4` runs the second quarter of the tests of what is chosen: a long suite (`UIKit.js`) in several processes.

An asynchronous test that can stop at several places tells the runner how far it went (`Tests.step("the client
is connected")`): the message of its timeout then has the steps it reached with their times (`Timeout reached
after: the server has a client +2 ms, ...`), and none when nothing happened at all. It's how a failure only a
machine of the CI has is read.

`NIDIUM_MUTE=1` makes the audio output silent (the graph runs as usual, the samples that go out are zeros): what runs
tests or applications nobody listens to sets it, as `tests/dom/run.sh` does.
`NIDIUM_HIDDEN_WINDOW=1` never shows the window, and on macOS the application has no icon and doesn't come to the
front (`SDLUIInterface::createWindowNow()`; `NIDIUM_BACKGROUND=1`, what the tools of `tools/nidium-mcp` start a window
with, is the same thing out of Windows since 2026-12-22: until then their windows showed on the desktop of a Mac): everything else runs as usual, frames are drawn at each refresh and the
window can be read back (`getScreenData()`), so the tests that read pixels pass with it. For test runs on a
desktop somebody uses: `tests/webgl/run.sh` starts hundreds of them.
On macOS such a window is still the nidium that runs for the system, which gives it what the user opens (the
application, an NML, a link) and starts no other: since 2026-12-22 it has another one opened for it
(`giveToAnother:` in `AppDelegate.mm`). Until then nothing showed for as long as a test ran.
What is opened inherits the variables of who opens it: `giveToAnother:` takes the `NIDIUM_*` ones out. And no
window is restored by the system (`main.mm`): after a few crashes it asked "reopen its windows?" before anything
of nidium ran, and a hidden one waited for the answer forever.
`NIDIUM_DEVICE_PIXEL_RATIO=2` makes `window.devicePixelRatio` answer 2 (`JSWindow::JSGetter_devicePixelRatio()`,
0.125 to 8), whatever the display has: a canvas that asks for that ratio gets as many pixels and is stretched
to the window, which keeps its own. It's how what an application draws for a Retina display is looked at, and
compared with ratio 1, on a machine that has none; the window, the 2D canvases and the text stay at 1.

`tests/webgl` runs the WebGL conformance tests of Khronos against the WebGL of nidium (see its README):
`setup.sh` fetches them, `run.sh` runs the 940 pages of WebGL 1, each in its own hidden nidium, and compares
with `cts.expected` as `tests/dom/run.sh wpt` does with `wpt.expected`; `run.sh --version 2` runs the 2072
pages of WebGL 2 on a WebGL 2 context and compares with `cts2.expected`. A platform whose WebGL isn't the one
of the others has its own two files, `cts.<platform>.expected` and `cts2.<platform>.expected`, which `run.sh`
then compares with and updates: `windows` (the OpenGL of the system, where the others were recorded with ANGLE).

C++ tests (gtest, `tests/gunittest` and `src/Loop/tests`) are built by `-DNIDIUM_UNIT_TESTS=ON`:
`libnidiumcore-unittests` (197 tests) and `network-unittests` (the loop: 99 tests on Windows, 98 elsewhere: one is about its completion port) in the directory of the executables, all pass.
A test of the loop that stops at a failed assertion leaves its loop, and a thread has one: it's destroyed after
each test (`unittest_0.cpp`), the next one crashed otherwise. A test that is about time asks the machine first
(`loop_lateness()` in `unittest_timersng.cpp`): the loop of a virtual machine wakes up milliseconds late, and
not steadily (a macOS runner was on time while it was asked, then late enough to skip calls of the interval
that followed): `TimersNg.IntervalWithoutDrift` tries an interval the machine didn't keep again four times
longer, three times in all, since a timer that drifts is late by a part of its interval whatever the interval,
and `TimersNg.Order` compares the schedules of the timers, not their delays. The
tests of `Profiler.js` count samples, which is what the machine let the thread of the sampler take: a profile
that hasn't the samples a test counts on is taken again, three times in all (`steady()`, `retake()`; on the
macOS runners of the CI that thread isn't run for tens of milliseconds now and then). A sampler that is late
by itself is late each time.

Sanitizers (only nidium and its loop are instrumented, not the dependencies), on macOS and Linux. They weren't
run on this fork since the merge: upstream ran the first one on V8 (the server tests and the gtest targets,
without a report), not the thread sanitizer nor the sanitized frontend:

```sh
cmake --preset sanitize && cmake --build --preset sanitize        # ASan + UBSan : build/sanitize/bin (server, gtest)
cmake --preset sanitize -B build/tsan -DNIDIUM_SANITIZE=thread -DNIDIUM_BIN_DIR=$PWD/build/tsan/bin   # TSan
cmake --preset sanitize-frontend && cmake --build --preset sanitize-frontend   # ASan + UBSan : bin-sanitize/nidium.app
export PATH="$PWD/build/sanitize/bin:$PATH"
cd tests/jsunittest
ASAN_OPTIONS=detect_leaks=0 UBSAN_OPTIONS=print_stacktrace=1 nidium-server unittests.js ...
```

- The address sanitizer changes the layout of the classes of Skia (`SK_SANITIZE_ADDRESS` adds a member to `TArray`): the
  frontend then needs a Skia built with it, which cmake builds next to the normal one (`out/Static-asan`). A crash in
  `GrGLInterface::validate()` at startup means the two don't match.
- Leaks aren't detected on macOS (`detect_leaks` isn't supported by the clang of Xcode).
- V8 isn't instrumented and has the containers of the same C++ library: the annotations of a `std::vector` are
  sometimes made and sometimes not, which ASan reports in code that is all V8's, so a sanitized build doesn't
  check them (`__asan_default_options()` in `NidiumJS.cpp`). On Linux `detect_stack_use_after_return=0` will be
  needed too: the collector scans the stack for handles, and wouldn't find the ones ASan moved (not tried).

CI (`.github/workflows/build.yml`, GitHub Actions, since 2026-12-19): each push to `master` that changes more
than documents or demos configures, builds and tests Linux x86_64 (`ubuntu-26.04`, the frontend under Xvfb
with the OpenGL of Mesa) and macOS arm64 (`macos-26`, `NIDIUM_HIDDEN_WINDOW=1`): the two gtest targets, the
server suite against the tests server, the frontend suites and `tests/dom/run.sh interact`. Windows has no
runner: it's built and tested by hand, as this file says.

- A step runs through `tools/ci/run.sh <name> <command>`, which keeps what it prints (the logs are an artifact
  of the run) and, when it fails, gives the end of it as annotations of the job (`tools/ci/annotate.py`: the
  lines that say something went wrong with the ones after, and with `CI_BEFORE` the ones before, which is
  what a test printed before it failed, and its name). The
  logs of a run need an account; its jobs, their steps and their annotations don't
  (`api.github.com/repos/<owner>/<repo>/actions/runs`, `.../runs/<id>/jobs`, `.../check-runs/<job id>/annotations`,
  60 requests an hour): it's how a failure is read from a machine that isn't signed in.
- `build/deps` is cached by system, compiler, rustc and what describes the dependencies (`cmake/`, `patch/`, the
  scripts of `tools/`), and saved even when the run fails after it built some: a job that finds nothing kept
  builds V8 and the others for hours (2 h 40 on macOS), the next ones take what is there and last 10 minutes.
  Nothing else of the toolchain names what is kept: until 2026-12-19 cmake, ninja, python and the target of the
  compiler (which has the version of the system on macOS) did, and a job that got a runner with Python 3.15.2
  where the one before had 3.15.3 built everything again. The `Dependencies of <system>` notice of a job says
  what it found. A run that started isn't cancelled by a push
  (`cancel-in-progress: false`): the pushes that come meanwhile wait, and only the last one runs.
- Green on both since 2026-12-19, the first builds of this fork on Linux and macOS since the merge of V8: the
  build, the two gtest targets, the tests of the server (the 243 of Windows and the 8 of ctypes),
  `tests/dom/run.sh interact`, and ten suites of the frontend that need no real GPU, audio device nor font
  (`Tests of the frontend that pass anywhere`). The whole frontend suite runs too and doesn't decide
  (`continue-on-error`). On Linux it has a PulseAudio whose output goes nowhere, for that step only (the runner
  has no sound card, and 60 tests failed without): 844 of its 854 tests pass, and what is left is two tests
  that time the sound (a third one now and then), seven of text, with the only font of the runner (DejaVu),
  and one of the UI kit. On macOS it stops in the WebGL suite, after three tests of text. The roadmap has them.
- What crashes on Linux leaves its memory in `/tmp/cores` (`kernel.core_pattern`, `CI_CORES`), and
  `tools/ci/run.sh` has gdb read it when its command was ended by a signal: the stack of the thread that
  crashed is an annotation of the job (`<step>: the stack of the crash`), and the stacks of every thread are
  in `<step>.crash.log` of the logs. Not seen at work yet: nothing crashed there since it was added.
- Two bugs it found were in nidium and not in a test, and Windows never showed them: a socket whose listen
  failed had its descriptor closed twice (see the loop), and a canvas that goes read a child its display tree
  had just deleted (`~CanvasHandler()`: the list of the children is read once the tree was told). A test that
  fails one run in eight there is to read as these were, not to run again.

Other tools:

- `.clang-format` describes the style, but the tree was never formatted in one pass: format the lines you change
  (`git clang-format`), not whole files. `clang-format` is in Xcode (`xcrun clang-format`).
- `.clang-tidy` has the checks worth reading (155 findings left in December 2026, mostly style and false positives of the
  analyzer). `clang-tidy` isn't in Xcode: `brew install llvm`, then
  `run-clang-tidy -p build/release -extra-arg=-isysroot -extra-arg=$(xcrun --show-sdk-path) 'src/(Core|IO|Net)/'`.
- `tests/bench` is a benchmark application (N canvases; static, moving, repainted or idle), see its README.
- `NIDIUM_NO_JIT=1` runs the engine without anything that compiles to machine code (`--jitless`,
  `NidiumJS::Init()`): the interpreter of bytecode alone, no compiler, no compiled regular expressions, no
  WebAssembly. What a platform that forbids it would have (iOS): to see what an application costs there.
  Everything passes with it on Windows (2026-12-21): the server tests, the frontend ones, and
  `tests/dom/run.sh` (`interact`, `display`, `styles`, the four targets, and `wpt` without a file that passes
  less: an expectation of `wpt.expected` can end with `needs=WebAssembly`, and its file isn't run by an engine
  that has none; two files of `encoding/` take the `SharedArrayBuffer` constructor from it).
- `NIDIUM_TRACE_FRAMES=1` prints a line each second, from the thread of the display (so also while the main
  one waits), with how many times each stage of a frame ran (`Interface/FrameTrace.h`): the refreshes of the
  display, the loop woken for them, the ticks, the frames needed, run and drawn, the images given to the
  window and the ones sent to the window server, the resizes, and for the canvases of WebGPU the textures
  asked, the images that came of them and what was shown. The stage after which the numbers are zero is where
  a window that doesn't show what it should stops.
- `NIDIUM_NATIVE_PROFILE=5` prints, every 5 seconds on stderr, what the natives cost (`Binding/NativeProfile.h`):
  for each method, getter and setter of the classes made with `ClassMapper` (they all go through `JSCall()` and
  the like, where the scope is), how many calls, the time in the native itself and with what it called, and
  what a call costs. `NIDIUM_PROFILE_SCOPE("a name")` times something else the same way: a frame
  (`Context::frame()`), the `requestAnimationFrame()` callbacks, the two hooks of the DOM, what a WebGPU canvas
  shows. The self time of "frame callbacks" is what was JS in them, the natives they called are counted
  apart: it's how the JS and the bindings of an application are told apart. Without the variable it's the test
  of a boolean in each native. JS opens scopes of the same table with `__nidium__.profile.begin("a name")` and
  `end()` (`__nidium__.profile.enabled` tells if anything is timed): `src/Embed/dom/profile.js` does it for
  what the DOM does (the rules an element matches, the styles computed, the boxes, the text, the paint...),
  by wrapping the methods of `StyleEngine` and `Display` when the profile is on, and only then.
- `NIDIUM_NATIVE_SAMPLES=<seconds>[,<first>]` (Windows, since 2026-12-23) says where the main thread is, a thousand
  times a second: the functions of nidium and of its libraries by their time, on stderr. It's what the table of the
  natives doesn't tell: what a frame spends out of any native.
- `NIDIUM_VERIFY_LAYOUT=1` lays everything out again at each frame and says on stderr what isn't where the
  incremental layout left it (`Graphics/YogaMove.h`): run `Layout.js` and an application with it after a change there.
- `NIDIUM_V8_FLAGS` gives V8 any of its flags (see the V8 section). `-DNIDIUM_JS_PERF=ON`, which built SpiderMonkey
  so that `perf` could name the JS it compiled, is still declared and does nothing: what V8 has for that isn't wired.

## Architecture

- `src/Core`: context, messages between threads (`Messages`/`SharedMessages`), paths & URL schemes (`Path`), LevelDB (`DB`).
  The tasks of a `Managed` object (`addTask()`) run one after the other, in order, on worker threads created when they
  are needed (8 at most, `TaskManager`): an object with tasks waits in one list shared by the workers, which take one
  task at a time, so a slow object doesn't delay the others. A task that is dropped (`cancelTasks()`, end of the
  manager) gets its disposer called instead (`Task::setDisposer()`), to release what its arguments own.
  A class running tasks calls `cancelTasks()` first in its destructor, and one that owns the
  payload of its messages (`onMessageLost()`) calls `cleanupMessages()` there: the base destructors run too late for both.
  A message isn't addressed to its `Messages` object but to the target of the object, a block that outlives it (each
  message and each handle has a reference): `postMessage()` returns false once the object stopped accepting messages
  (`cleanupMessages()`, destructor), the message is deleted and what it refers to is left to the caller. A thread whose
  life isn't bound to the one of the object keeps a `Messages::Handle` (`messagesHandle()`), never a pointer: the
  sources of `src/AV` send their events this way (`AVSourceEventInterface::setEventTarget()`). Messages are always
  given to `onMessage()` by the thread of the loop, so the object must be destroyed by that thread.
  The list of the messages that wait is linked both ways, and each target has the chain of its own
  (`SharedMessages::Chain`, under the lock of the list): an object that goes takes its messages out without
  going through the ones of the others.
  `Core::Parallel` (since 2026-12-23) cuts the long lists of a frame between a few threads that are kept
  (`Parallel::Run(parts, work)` returns once all is done; `NIDIUM_FRAME_THREADS=<n>`, half of the cores and 6 at most
  otherwise): the vertices of the boxes, the columns of a table. No JS, OpenGL nor shared writes in a part.
  `Core::DataTable` (since 2026-12-23) is rows kept by columns: `query()` filters, searches and sorts them on these
  threads, `summary()` sums them, the order of a column is kept until it changes. `Binding/JSDataTable` gives it to JS
  as `DataTable` (the numbers are typed arrays both sides have, a write crosses nothing), and `src/Embed/lib/Table.js`
  makes of it the `table()` of the `Store` module: rows that are objects, views that are signals
  (`docs/en/guide/ui/nml2.md` has it, with its times). Tests: `DataTable.*` (what the threads give is what a loop
  does), `tests/jsunittest/Table.js`.
- `src/Style`: a style engine that is C++ and the standard library only, and knows nothing of the DOM of
  nidium (what is native must be useful to an application that doesn't use the DOM, and the DOM be one user
  of it). What is there: `Style::Node`, a node of a tree with a name, an id,
  classes, attributes and states (names are atoms, `Intern()`), which doesn't own its children; and
  `Style::Selector`, a list of selectors parsed once (`Selector::Parse()`) and matched from the last
  compound to the first (`match()` gives which selector of the list matched, for its specificity; `closest()`,
  `first()`, `all()`). What is about the tree is answered there; any other pseudo-class is a state of the
  node by its name (`:hover` is the state "hover"), asked to `Selector::Context::state` when the node doesn't
  say. What HTML has of its own is given, not known: `Node::setFoldsCase()` (names compared in lowercase),
  `Selector::SetInsensitiveAttributes()`. `Style::RuleSet` is rules: selectors known by the number they
  were added as, with a layer, indexed by what their last compound asks (an id, a class, a name), and
  `match(node)` gives the ones that apply in the order of the cascade (layer, specificity, order); what a
  rule declares is kept by who adds it. JS has them as `StyleNode` and `StyleRules` (`Binding/JSStyleNode.cpp`, in every
  context, documented in `docs/apps/native/style.md`): a node traces what it's in and what it has, so a tree
  lasts as long as one of its nodes. Tests: `tests/gunittest/style.cpp` (the selectors),
  `tests/jsunittest/Style/StyleNode.js`.
  `RuleSet::signature()` is a number for what a node matches (the same for the nodes that match the same
  rules by the same selectors: what is made of the rules is made once per number), `Node::setNamespace()`
  tells apart the types that have the same name, and from JS `StyleRules.defineState(name, fn)` gives who
  to ask for a state a node doesn't say (the function is called while a node is matched). The DOM is its
  first user, for the rules an element matches (see Styles, in the DOM section: `NIDIUM_STYLE_MATCH`).
- **Stylo**, the style engine of Servo and Firefox, is what styles the display tree with `NIDIUM_DISPLAY=stylo`
  (below). `tools/stylo-host` (Rust, a C interface: `capi.rs`) hosts it, and `Binding/StyloLibrary.h` is what
  calls the host (`NIDIUM_STYLO_FUNCTIONS` is the list of its functions: one added to `capi.rs` is added there).
  It can also be given the nodes and the sheets of the DOM by `NIDIUM_STYLE_MATCH=stylo` (the `Stylo` and
  `StyloNode` classes of `Binding/JSStylo.cpp`, which only exist then), where it styles next to the JS, whose
  styles stay the ones displayed: to measure and compare (`NIDIUM_STYLO_COMPARE`), not to run applications on.
  Stylo has no stable interface: `Cargo.toml` pins the commit the host was written against.
  What the system says of the window is given to the host as its size is (`nstylo_set_environment()`, from
  `DisplayTree::styleFlush()`, since 2026-12-22): dark or light, and the safe area. Stylo always answers zero to
  `env(safe-area-inset-*)` outside of Firefox: the host reads it as `var(--nidium-safe-area-inset-*)`, which a
  sheet of its own declares on the root (`with_safe_area()`, `declare_safe_area()`). A document is
  `color-scheme: light` unless it says otherwise: without that Stylo gives a dark system the dark system colors
  (the text of a field) over light backgrounds. The host has tests: `cargo test --locked --lib` in
  `tools/stylo-host`, with a `--target-dir` out of the tree.
  The host is a dependency (`NIDIUM_STYLO`, on by default on macOS, off on Linux where it wasn't tried):
  cargo builds `tools/stylo-host` as a static library when cmake configures (the crates of its `Cargo.lock`
  are downloaded then), again when its sources change, and the frontend links it. It's built as one unit (fat
  LTO): the executable exports its symbols, and its linker would otherwise keep the whole library.
  `NIDIUM_STYLO_LIB` names another build of the host to load instead (the `.dylib` that `cargo build --release`
  makes there), which is how a change of the host is tried without configuring again.
- `src/IO`, `src/Net`: streams. `Path::CreateStream()` picks the `Stream` class from the scheme: `file://`, `http://`,
  `embed://`, `user://`, `private://`, ...
  `HTTPStream` keeps the body in anonymous memory that never moves (packets are read by the audio thread while data
  arrives). Without `Content-Length` it reserves 1 GB of address space, committed as the body comes
  (`HTTPStream::commitBuffer()`, by steps of 1 MB: `mmap(PROT_NONE)` then `mprotect()`, which Port makes
  `VirtualAlloc()` reserve, then commit, on Windows); a stream read by packets discards what was read.
  What an `HTTPStream` loads from its start is kept for the next time (`Net/HTTPCache.h`, upstream's `f64d8db4`,
  here since 2026-12-19): an image, a font, a module, 16 MB at most, and not a stream read by packets that
  discarded what it read (`m_StartPosition` isn't 0 when its response ends); not what the `HTTP` class
  of JS asks. The rules are the ones of RFC 9111 for a private cache: a 200 to a GET without `Range` nor
  credentials, that has no `Set-Cookie`, no `no-store`, no `Vary` but on `Accept-Encoding`, `Origin` or
  `User-Agent`, and that says how long it's good (`max-age`, `Expires`) or how to confirm it (`ETag`,
  `Last-Modified`). While it's fresh the server isn't asked; then it's confirmed (`If-None-Match`,
  `If-Modified-Since`: a 304 renews it, or removes it when it says `no-store`), and it's what is given when the
  server can't be reached, unless the response said `must-revalidate` or `no-cache`. One file per URL in `http/` of
  the cache directory of the user (the body, what is known of it, a checksum; written apart then renamed, so
  several processes share the directory), 256 MB in all: over it, another thread removes the ones used the longest
  ago, down to 200 MB. Only the frontend enables it (`Frontend::Context`); `NIDIUM_HTTP_CACHE=0` leaves it off,
  which is what to set when a server is being worked on and its responses say they can be kept. The body that is
  kept is a private map of its file; on Windows that is a copy in memory (Port), the file is never held. The
  content of a stream is given when its response ended, and kept then: a second read started from
  `onavailabledata` of the first one asks the server again. Tests: `HTTPCache.*` of `libnidiumcore-unittests`
  (the rules, the files) and `tests/jsunittest/HTTP/HTTPCache.js` (frontend: a stream against a socket that
  counts what it's asked; it uses a URL nobody asked before and leaves nothing kept).
- HTTP (`src/Net`): `HTTPParser` (`HTTPParser.h`) is the only code that calls llhttp, for the client (`HTTP`), the
  connections of the server (`HTTPClientConnection`) and the handshake of a WebSocket client. `parse()` is given
  what was received and stops at the end of each message (llhttp is paused in `on_message_complete`): what a
  complete message leads to (a response to write, the next request, the connection closed, the object deleted) is
  done by the caller once `parse()` returned, never from a callback of llhttp, which is what made the binding
  fragile before 2026-12-15. The two hooks that run inside (`onHTTPHeaders()`, `onHTTPBody()`) can call `reset()`,
  which is applied when llhttp returns (`kStatus_Aborted`), nothing more. It keeps the headers (`HTTPHeaders`:
  lower case names, the values of a name joined; the trailers of a chunked body are read and dropped, merged
  they would pass for headers), and has the limits (64 KB of headers, 512 of them, a body size).
  `HTTPURL` (`HTTP.h`) is the URLs of `http(s)://` and `ws(s)://`, read by ada: nothing else parses one.
  - Client (`HTTP`, one connection, one request at a time): the delegate is told last (`onRequest()`, `onError()`),
    and can start another request from there (`m_Generation` tells what follows that the request isn't the same
    anymore). Interim responses (1xx) are skipped, redirections (301, 302, 303, 307, 308) are followed in
    `responseEnded()`, the timeout is about silence (`m_LastActivity`), and a kept connection the server closed
    before any byte of the response is replaced once (`m_Reused`).
    A connection the server keeps goes to a pool of the thread when the response ends (`ConnectionPool` in
    `HTTP.cpp`: 6 per origin, 32 in all, closed after 30 s, or when the server sends anything or closes it
    meanwhile), and the next request to the same origin takes it, whichever object makes it (the `HTTP` of JS,
    an `HTTPStream`); one that wasn't verified isn't given to a request that wants it to be, and `stop()`
    closes the one its object kept last unless another took it. The `HTTP` of JS asks for `gzip` and `deflate`
    (`HTTPRequest::setDecodeContent()`) and gives the body decoded as it comes (`HTTP::decodeBody()`, zlib): a
    compressed body that ends before its data does is `ERROR_RESPONSE`, a part of one (206) is given as it's
    sent, and so is the body of a request that has its own `Accept-Encoding`. Streams don't ask for it.
  - Server: the requests of a connection are handled one at a time. What a client sends while its response isn't
    ended waits in `m_Backlog` (1 MB at most) and is read from a timer of 0 ms once it is (`Drain`). It also
    waits while the client has more than 1 MB of responses to read (`outputBlocked()`, what the socket still has
    to send: the loop queues what can't be written without any limit, and never calls `on_drain`, so the
    timer asks again every 20 ms). A `CONNECT` is answered 405 and closed: llhttp ends it at its headers. A connection
    is never deleted while one of its functions runs (`m_Busy`, `m_Destroyed`): JS called from there can stop the
    server. `HTTPResponse` is detached from its connection when either goes: `write()` and `end()` then do
    nothing and return false. The headers `writeHead()` gives are sent with the first write, with `end()`, or when
    the handler returns.
  - Tests: `tests/gunittest/http.cpp` (the parser fed any number of bytes at a time, the limits, the URLs, the
    request line), and `tests/jsunittest/HTTP`: the client against servers that are sockets, which answer exact
    bytes (`fakeServer()`), the server with clients that are sockets (`raw()`). A new case goes there, not to the
    tests server.
- `src/Binding`: everything exposed to JS. `NidiumJS` owns the engine of its thread (an isolate of V8 and its
  context). A class is exposed with `ClassMapper<T>`
  (`ClassMapperWithEvents<T>` for event targets): declare with `NIDIUM_DECL_JSCALL(foo)`, implement `JS_foo()`, list it with
  `CLASSMAPPER_FN`. The V8 section has the rules.
  A method that only needs its arguments is a typed native (`Binding/JSArgs.h`): declare it with C++ parameters
  (`void JS_drawArrays(GLenum mode, GLint first, GLsizei count)`) and list it with `CLASSMAPPER_FN_TYPED(cls, drawArrays)`.
  The arguments are converted from the types of the parameters: numbers, `bool`, `v8::Local<v8::String>`,
  `v8::Local<v8::Object>` (empty for null and undefined), `v8::Local<v8::Value>`,
  `Foo &` for a native object that must be given and `Foo *` when null is accepted ("Invalid argument" otherwise),
  `std::optional<>` for the last arguments that can be left out, and `v8::Isolate *` first if needed. What it returns
  is the result (an empty object or string is null for JS, or the failure of the native if the method threw).
  The other natives convert with `ConvertArgs(cx, args, required, &a, &b...)`, also chosen by the type of each
  variable (a `v8::Local` for strings, objects and values); what isn't given is left untouched.
  ES modules are loaded by `JSModuleLoader` (static imports and `import()`):
  a module is known by the location `Core::Path` gives, files are read at once when their scheme allows it and through
  the messages of their `Stream` otherwise (each file once, every import of it waits in its `Fetch`). V8 links a
  graph in one call and can't wait for a file: the loader fetches the whole graph first, then links and evaluates.
  `preload.js` and the `<script type="module">` of `<assets>` are main modules, and so is the file given to the
  server when its name says so (`.mjs`, `.mts`) or when it imports or exports; otherwise it's a classic script
  (`NidiumJS::LoadModule*()`, `LoadScript()`). The errors nobody handles are reported like any unhandled rejection.
  **`require()` and CommonJS are still there on this fork** (`Binding/JSModules.cpp`; upstream removed them in
  December 2026): `require()` takes a native module (`require("OS")`), a file, or a package of the `node_modules`
  of the parent directories, in a classic script as in a module. What a name resolves to is kept by where it's
  asked from (`JSModules::m_Resolved`: the current directory, the file or the module that asks, the name), so a
  `require()` inside a function costs a lookup from the second time on. A CommonJS file is a function whose
  arguments are `require`, `exports` and `module` (`RunCommonJS()`, since 2026-12-22): until then they were found in
  an object before the global one, as `with()` does, and every global name such a file read (`Map`, `Math`: the whole
  framework is such files) was looked for by the runtime of V8, a hundred times slower. A file that replaces `module`,
  or declares one of the three names, still runs that way. `import` takes a CommonJS file as its default
  export when it's a `.cjs` file, or a file of a package (`node_modules`, `modules`) whose `package.json` says
  `"type": "commonjs"` or which reads like one (`module.exports`, `exports.`, `require(`, and no `import` nor
  `export`): React from npm is imported as it's published. Any other file is read as a module, where `module`
  and `exports` don't exist. Plain names
  are first the native modules of nidium (`JSModuleLoader::RegisterNative()`: `OS`, `VM`, `DB`): the object a
  module makes is the default export, and each of its own properties, the methods included, a named export
  (`import OS, { platform } from "OS"`, `loadNative()`). Then packages (`modules`, `node_modules`, `package.json`:
  `exports` with the `nidium`, `browser`, `import`, `module` and `default` conditions, `module`, `main`), then the
  directories of `NIDIUM_MODULE_PATH`. A shared library (`.dylib`, `.so`, `NIDIUM_JS_REGISTER_MODULE()`) is
  imported by its path. `load()` still runs a classic script in the global scope. See
  `docs/en/guide/javascript/modules.md`. Only the main context has a loader: `import()` is rejected in a `Thread`.
  A native module can also be linked into the application (upstream's `0a2ded84`, here since 2026-12-21: the only
  way where no library is loaded, iOS and Windows): its source ends with `NIDIUM_JS_MODULE("name", Register)`
  (`Binding/NativeModule.h`: with `NIDIUM_LINKED_MODULE` it registers its name before `main()`,
  `JSModuleLoader::RegisterLinked()`; without, it's the shared library above), its directory has a
  `CMakeLists.txt` that calls `nidium_module(<name> SOURCES ...)` (`cmake/NidiumModule.cmake`: compiled with the
  headers and the options of the core of the frontend, `$<COMPILE_ONLY>`, so CMake 3.27, and linked whole,
  nothing calls it), and `-DNIDIUM_MODULES=<absolute directories>` lists the ones of a build. Its name is then
  found after the native modules of nidium and before the packages, by `import`, by `require()`, and by the
  `nativeModule(name)` function the frontend gives every context (the main one, a `Thread`, the thread of the
  audio, where nothing is imported): all give the object `Register` filled, made once per context and kept on
  the global object under a private symbol (`MakeLinked()`). `JSUtils::WithTypedArray<T>()` gives a native the
  memory of a typed array. `nidium_cargo_library()` (a crate of Rust as a static library) is for the platforms
  of Apple and was never run here. `tests/jsunittest/Modules` is a module (`hello.cpp`) and its suite
  (`Modules_linked.js`, which only checks that the name isn't linked in a build without it): after a change,
  configure a build with `-DNIDIUM_MODULES=<root>/tests/jsunittest/Modules` (the `build/embed` directory of this
  checkout has it) and run the suite there, 6 tests. `docs/en/guide/javascript/native-modules.md` is the guide.
- `src/Graphics`: `CanvasHandler` is the node of the tree of elements (position, Yoga layout, events) and owns a
  `CanvasContext`, either 2D (`SkiaContext`/`Canvas2DContext`), WebGL (`Canvas3DContext`) or WebGPU (`JSGPUCanvasContext`, see the WebGPU section). `Frontend::Context` composes the
  tree on screen (`Context::frame()`): Skia draws the 2D canvases in the framebuffer of the window, each run of them
  as one set of images (`CanvasContext::composeImage()` gives the texture of a canvas, not a copy; drawing them one
  by one is ten times slower, Skia tries to merge each draw with the previous ones). A canvas with its own OpenGL
  program (a shader, deformed vertices, WebGL) is drawn directly (`preComposeOn()`): Skia is flushed before, and
  its state reset after.
  A canvas without context but with a box (`CanvasHandler::setBox()`: background, border, radius, shadow, given by
  the elements that don't paint themselves) gets no `paint` event: the frame draws its box
  (`CanvasHandler::drawBox()`, the same Skia calls as `Elements.Element.paint()` on a record), identified in the
  composition by a hash of the box and of its size (`boxArea()`). The pixels are the same, but for a box that is
  translucent as a whole and has a border: its background and its border get the opacity each, without a
  layer (20 us), and where they share antialiased pixels, around round corners, these differ by 8 of 255 at
  most (`NSS.js`, "NSS native painting, the same pixels as JS").
  The border and the shadow of such a box are drawn around its canvas whether it has a coating or not
  (`paintBox()`, what `drawBox()` and `drawPlainBox()` both draw; the UI kit gives a coating, the `shadow-*`
  classes of `lib/Tailwind.js` don't), and they are a part of what it can change in the window (`boxAround()`,
  joined to `Composed::boxArea`; `boxReach()` in `layerize()`). Until 2026-12-19 they weren't in its `bounds`:
  something drawn again in the shadow of a box, next to it, erased the shadow there (by 34 of 255 for a blur
  of 40), and a box that was clipped had no shadow out of its coating while the others had. The shadow is a
  shader that works out each pixel alone (`DrawAnalyticalShadow()`), on both paths: the blurred mask Skia
  makes otherwise is made for what is drawn of it, and a part of the window drawn again then differed from
  the whole by a level or two.
  The boxes of a frame are drawn together (`Graphics/BoxBatch`, since 2026-12-22): the ones of the framework
  (`CanvasHandler::boxQuads()`) and the ones of a `BoxStyle` (`BoxBatch::Quads()`, kept by the `BoxContext`, whose
  record only has the text then) are quads, one per fill, border, outline and shadow, in one mesh of Skia whose
  shader works out each pixel alone (the blur is a formula, no mask is made). A wall of 14 000 boxes with 15 500
  shadows went from 122 ms of drawing to 10. What isn't a box (a text, an image, what JS paints) is put on levels
  with them (`BoxBatch::add()`, `wait()`): on each level the boxes come first, and a canvas is on the lowest level
  that keeps it over everything it covers. A canvas with an effect, a transformation or its own OpenGL program
  ends the batch. Not in it, painted by Skia as before: a `BoxStyle` whose borders differ, a box that is
  translucent and draws several things, a transformed one. `NIDIUM_NO_BOX_BATCH=1` draws every box so, to compare.
  The vertices are written by several threads straight in the memory of the GPU (since 2026-12-23,
  `NIDIUM_NO_DIRECT_VERTICES=1` to compare). `[redraw] MISMATCH` lines of one or two pixels off by 1 of 255 are how the
  shader rounds in a part of the window, not a forgotten part.
  The boxes a script changed are given in one call (`Canvas.applyBoxes()`), and a canvas out of the flow whose
  `left` or `top` alone changed is moved without a layout (`Graphics/YogaMove`: `MoveNode()`).
  A 2D canvas with `ownSurface = false` (every element of the framework but `<canvas>`) has no surface: its
  `SkiaContext` records what is drawn (`CreateRecording()`), and the frame draws the record on the window
  (`composePicture()`), clipped to the size the surface would have. Repainting it costs no render pass, and it has no
  texture. A record that costs to draw again (a path, a shadow: `willDraw(cost)`) and wasn't changed for 3 frames is
  drawn once in a texture (`cachePicture()`), dropped when the canvas is drawn again. A translucent canvas
  is drawn as a whole (in a layer, 20 us each) unless its record is one shape (`willDraw(cost, flat)`,
  `recordNeedsLayer()`): the frame then plays it with paints that have its opacity (`OpacityCanvas` in
  `Context.cpp`), which is what hundreds of translucent elements that move need. What needs pixels gives the
  context a surface for good (`useSurface()`: reading or writing pixels, `clearRect()` of a part, another blend mode,
  a shader, 5 frames drawn over each other without `clear()`). The state of the SkCanvas is rebuilt on the new canvas
  each time (`restoreCanvasState()`: `_State` keeps the clips and the matrix of each `save()`), so add what changes
  the SkCanvas state there. A function of `SkiaContext` that draws calls `willDraw()`.
  A canvas can also be a box of CSS (`canvas.setBox(boxStyle, paragraph)`, `CanvasHandler::setBox()`): its context
  is a `BoxContext` (`CONTEXT_BOX`), native and owned by the `CanvasHandler`, which paints a background, borders,
  shadows, an outline and a text from a shared `BoxStyle`, with the functions of `SkiaContext` (so the same pixels
  as JS gives). It draws through a `SkiaContext` it makes for the time of the painting and only keeps its
  record (`SkiaContext::takeRecord()`, a `CanvasRecord`: the picture and what the compositor needs to know of it,
  also what a 2D context that records has), which is much lighter than a context. No `paint` event, no JS when it's
  painted (`docs/apps/native/canvas.md` for applications).
  A canvas can have something drawn behind it (`canvas.backgroundEffect`, the `effect` of a `BoxStyle`: a
  `Graphics::BackgroundEffect`, `Binding/JSBackgroundEffect.cpp`; upstream's `2a31f2b7`, here since 2026-12-19):
  what the window shows under it, blurred or with the filter functions of CSS, and/or an SkSL shader that can read
  it (`uniform shader backdrop`), in round corners (its own, else the ones of the box), also around the canvas
  (`spread`). Such a canvas is in the composition list whether it has a context or not, and the frame draws its
  effect before the canvas (`compose()` in `Context::frame()`). What it read and filtered is an image its canvas
  keeps (`CanvasHandler::backdrop()`), with a hash of everything that was drawn under it before it
  (`Composed::under`: the keys of the canvases before it that touch what it reads): it's only made again when that
  changes, so what moves over it or next to it costs no blur (`getFrameStats().backdrops` counts the times one was
  made). The effect has its own part of the key (`Composition::effect`, `effectBounds`): a canvas drawn again
  over its effect doesn't damage what the effect covers around it (`addChange()`), and a part that draws an effect
  whose backdrop is to be made again is enlarged to all it reads, since the rest of the window image is an older
  frame with what was over it. Of this fork: a canvas that is transformed has an effect of its shape (drawn through
  its matrix, clipped in the space of its clip), reading what is at the same place of the window (the box that
  holds the shape), and its matrix is in the key; a box given with the eight arguments of the framework gives its
  radius (`getBackgroundRadius()`). A context that can't tell what it displays (`content` 0) under an effect makes
  it filter at each frame drawn. Tests: `tests/jsunittest/BackgroundEffect.js` (pixels of the window, also with
  `NIDIUM_VERIFY_REDRAW=1`).
  `Graphics/DisplayTree.{h,cpp}` makes such boxes from a tree of nodes (`DisplayTree`, `DisplayNode`,
  `DisplayStyle`; `Binding/JSDisplay.cpp` for JS, `docs/apps/native/display.md`): elements that have a style
  and texts, of which it makes the boxes, the runs (a paragraph for the text and the inline elements between two
  blocks), the spans and the atoms that `dom/display.js` makes, with the same algorithm ported function by
  function (`syncChildren()`, `collect()`, `endRun()`, `settle()`, `order()`, `layout()`, `place()`): the two
  are meant to be compared, change both. Its canvases are `CanvasHandler`s without a JS object, owned by their
  node. The frame calls `flush()` before the layout and `place()` after it (`Context::m_DisplayTrees`). Nodes
  are embedded in their JS object and finalized in any order: an item (a box, a run) takes itself out of what
  holds it when it goes, and a run keeps the text styles it was made with (`shared_ptr`, compared by value:
  the `DisplayStyle` they come from can be gone). The DOM uses it with `NIDIUM_DISPLAY=native`
  (`dom/display-native.js`: a node per node of the DOM, a `DisplayStyle` per computed style), a work in progress
  that only displays blocks, flex containers and text (`tests/dom/run.sh display` passes 41 of its first 54 checks
  with it, then stops at the fields); without the variable `dom/display.js` displays as before.
  With `NIDIUM_DISPLAY=stylo` the tree also computes the styles, with Stylo (`DisplayTree::addSheet()`, `adopt()`,
  `styleFlush()`; `Graphics/ComputedDisplayStyle.cpp` makes a `DisplayStyle` from computed values, the port of
  what `display.js` works out of a style: change both): `dom/display-stylo.js` gives each node of the DOM one
  native node and tells it what the document is told, `cascade.js` is passive. It's a `Display` (`StyloDisplay
  extends Display`): what the tree doesn't draw (a field, an image, a `<canvas>`, a control, a background with
  layers, a box that scrolls) is a canvas of `display.js` given to the node as its box (`node.setCanvas()`, a
  "foreign" box), painted and driven by the code of `display.js`, with a style read from Stylo. `getComputedStyle()`
  is answered by it too, pseudo-elements included (`cascade.setComputed()`, `node.computed(property, pseudo)`).
  It's meant to replace `display.js`, and isn't the default yet. After a change of either display, both must pass `tests/dom/run.sh interact` (103 checks
  through what an application can ask), `run.sh display` (214 on `display.js`, 212 on this one: its checks
  ask whichever display is there through the helpers at the top of the test, `place()`, `texts()`...; two
  are about how `display.js` works) and `run.sh targets`: `NIDIUM_DISPLAY=stylo tests/dom/run.sh display`.
  A canvas and its context are two JS objects: the context traces its canvas, and each one tells the other when
  it's destroyed (`CanvasHandler::detachContext()`), `CanvasContext::getHandler()` can be null.
  A canvas that is scaled or rotated, with all it has (16 canvases at least), is drawn once in a texture while its
  matrix changes (`Context::Moving`, `Graphics::ComposeGroup` from `layerize()`, since 2026-12-29): made once what it
  shows was the same for 3 frames, and released 4 frames after the matrix stopped, when everything is drawn by itself
  again (the two differ along the edges, a mean of 0.3 of 255). Not with another matrix inside, a background effect, a
  late image nor a canvas with its own OpenGL program. A group that is turned is listed whole while it moves
  (`Context::movesWhole()`), what a clip leaves out included, so that its texture stays the same at the edge of the
  window: its canvases out of the window get their `paint` event then. A canvas that is only moved isn't one: its boxes stay in the
  batch. `Composition::moving` makes the switch a change, `getFrameStats().moving` counts the textures made, and
  `NIDIUM_NO_MOVING_TEXTURE=1` never makes one. A panel of 1000 elements scaled and turned: 2.3 ms a frame, 0.5 with it.
  A canvas that clips and has 32 children or more in a column only looks at the rows near what is seen (since
  2026-12-29, `CanvasHandler::findRows()`: 10 000 rows that scroll take 0.04 ms a frame, 3 to 4 before). So whatever
  changes how far a canvas draws out of its box, or whether it shows, outside of the layout calls `inkChanged()`, and
  a place is read with `getComputedAbsoluteLeft()` and `Top()`, never `p_Left` nor `p_Top`: a row no frame went to
  has its old ones.
  The surface of a canvas has the size of its layout, in pixels of the display, unless it was given its own
  (`canvas.setSurfaceSize()`, `CanvasHandler::hasSurfaceSize()`, before its context is made): the layout then
  leaves it alone, the frame stretches it to the canvas (`Context::frame()`, and `getComposedSize()` for the ones
  drawn with `preComposeOn()`), and a unit of its contexts is a pixel of it. Each context therefore has its
  pixel ratio (`CanvasContext::getPixelRatio()`, `SkiaContext::m_Ratio`): what a context draws or measures never
  asks the system for the one of the display. A surface can also have its own pixels per point
  (`CanvasHandler::setSurfaceRatio()`, since 2026-12-21: what a WebGL context of such a canvas has, 1 unless it
  asks otherwise, see the WebGL section): it follows the layout and is stretched the same way
  (`CanvasHandler::isStretched()` is what the frame asks, for both).
  A canvas without context has no surface: it's laid out, gets the mouse events and the `paint` event, but isn't
  composed. The surfaces are kept by `SurfaceCache`: the one of a destroyed canvas is given to the next canvas of the
  same size, or released after 1 to 2s (`SurfaceCache::sweep()`). What a context does to the SkCanvas of its
  surface is above a `save()` the surface makes (`CanvasSurface::Guard()`): the first clips of a context have no
  `save()` before them, and a clip can't be made bigger, so `reset()` drops everything down to this one for the
  next canvas. Don't `restoreToCount(1)` such a canvas elsewhere.
- `src/Frontend`: NML loading (`NML`), assets, frame & input handling.
  A frame is only drawn when something may have changed (`Context::needsFrame()`): some JS ran, a message was
  delivered, an event of the window arrived or a `requestAnimationFrame()` callback waits. Native code changing what is
  displayed without any of these calls `Context::requestFrame()` (see `JSVideo::frameCallback()`).
  A frame that runs (callbacks, layout, events, `paint`) only draws and presents the window if it would show something
  else: `Context::frame()` first asks every canvas of the composition list what it displays (`composePicture()`,
  `composeImage()`), and compares the list (`Context::Composition`: the canvas, its position, clip and opacity, and
  what identifies its pixels) with the one of the last frame drawn. JS that changes nothing visible (a timer, drawing
  on a hidden canvas) then costs the layout, not a frame. The two hooks the DOM has in each frame
  (`_onbeforelayout`, `_onafterlayout`) are JS too: one that says it had nothing to do (it returns true, or
  null for the second) isn't counted (`JSWindow::idleEntries()`), so a document at rest runs no frame at all
  (it ran one at each refresh until December 2026). One that did something is counted: the listeners of the
  events it fired can have changed what is displayed after it looked. What identifies the pixels: the id of the record or of the
  snapshot of the surface (Skia changes it when something is drawn), a counter for WebGL (any call of the application:
  `useANGLE()`, or `Canvas3DContext::useGL()` with OpenGL, where the canvas is still drawn by `preComposeOn()`) and
  for a `ShaderLayer` (the program ran again). A context that can't tell leaves `Composed::content` to 0 and the window
  is always drawn: the 2D canvases with a shader of the OpenGL builds. With OpenGL the
  window is drawn in an image of Skia that keeps what was drawn in it (`SkiaContext::CreateGLSurface()`, no stencil
  until Skia needs one, `windowBytes` of `getFrameStats()`), copied to the framebuffer of the window before each swap
  (`UIInterface::copyWindowImage()`: 0.01 ms for 2560x1440 on an RTX 4090); `NIDIUM_NO_WINDOW_IMAGE=1` draws in the
  window, and the same picture is then drawn twice before frames are skipped (two buffers). With OpenGL at most 2 frames are in flight: a fence follows each
  frame presented (`UIInterface::present()`), and `tick()` waits for the one of the frame before last before reading
  the events (`waitForGPU()`, the `wait` step of the frame records and of `NIDIUM_FRAME_TIMING`); otherwise the
  driver stops the CPU 3 frames ahead in any GL call, in the JS of a frame. `NIDIUM_NO_FRAME_FENCE=1` disables it. What makes the window lose its content calls
  `Context::forceDraw()`. `document.getFrameStats()` counts the frames run and the ones drawn (used by the tests).
  `NIDIUM_NO_FRAME_SKIP=1` draws every frame that is run (what was done before, to compare), and
  `NIDIUM_CONTINUOUS_FRAMES=1` runs and draws a frame at every refresh, as in 2018.
  `NIDIUM_FRAME_TIMING=1` prints the time of each step of the frames (JS, layout, layerize, composition list,
  drawing, flush of Skia), averaged over 120 frames. "layerize" includes drawing the canvases that have a surface
  (their `paint()` record is played into it there), "draw" the records played on the window. A box that is only a background is drawn without
  `save()`/clip/transformation (`CanvasHandler::drawPlainBox()`): 10 000 moving boxes cost ~0.5 µs each to draw (Skia).
  A frame that is drawn only draws the parts of the window that changed: the difference between the
  two lists gives the damage (`damageBetween()` in `Context::frame()`: where each canvas that changed, came or went
  was and is, `Composition::bounds`; a change of order gives up and draws everything), each part is drawn alone
  (clip, clear, then only the canvases that touch it, in order), and the rest of the image is left as it is. The
  window has 2 or 3 images used in turn, and the one a frame draws in is 2 or 3 frames old: each image accumulates
  the damage of the frames it missed (`MetalContext::addDamage()`, given back by `nextSurface()`), and is drawn
  entirely the first time and after `damageAll()`. Whatever makes a canvas draw somewhere must therefore be in its
  `Composition` (the key that is compared) and inside its `bounds`: something drawn on the window that isn't there
  stays wrong on screen. `NIDIUM_VERIFY_REDRAW=1` checks it: each frame that drew a part of the window is compared,
  pixel by pixel, with the whole window drawn apart, and a difference prints a `[redraw] MISMATCH` line (also
  counted in `document.getFrameStats().mismatches`), followed by the canvases that draw where the two pictures
  differ, in their order (`[redraw]   #2 canvas 143 : record, opacity 1, -33,5 114x150, at -32,6`: what each
  one displays, its bounds, whether it's clipped or transformed). Run the frontend tests and a few applications with it after
  changing the composition; `NIDIUM_NO_PARTIAL_REDRAW=1` draws the whole window, to compare. Known
  differences, which aren't forgotten parts: a background with round corners that is a gradient or an image
  (`dom/paint.js` clips to the round shape, then fills a rectangle) is smoothed differently by Skia when
  another clip is there, so the pixels of such corners differ a little (`dom-showcase`, Animation page);
  and a record with a blurred shadow (what JS paints with `shadowBlur`: Skia blurs a mask it makes for what
  is drawn of it) that is drawn in parts before it's kept as an image, 3 frames after it was painted, which
  differs by 1 to 3 of 255 (`UIKit.js` prints four such lines: the hover card, and a tag created bare;
  nine, by 4 at most, with 2 pixels per point, where the blur is twice as wide).
  With OpenGL the
  image of the window is only one (see above), it already shows the last frame: only what changed since is drawn in
  it, and the canvases with their own OpenGL program (`preComposeOn()`) get the part drawn as their scissor.
  On macOS the frames are paced by the display: a `CVDisplayLink` thread calls `UIInterface::displayTick()` at each
  refresh, which wakes the loop up to run `UIInterface::tick()` (events of the system, then a frame if needed), and the
  buffers are swapped without waiting (swap interval 0), so the loop is never blocked by the display.
  At rest (10 ticks without a frame) the display stops on macOS and Linux (`restDisplay()`, since 2026-12-29, not built
  there yet): JS that runs, a message, `requestFrame()` or an event of the system calls `wakeDisplay()`.
  `NIDIUM_NO_REST=1` compares. On macOS each turn of the loop has its autorelease pool: an object of Cocoa or a
  `UTF8String` that is kept has to be retained or copied.
  `requestAnimationFrame()` callbacks get the time the frame will be displayed at. When the link doesn't tick (display
  asleep, or `NIDIUM_NO_DISPLAY_LINK=1`), the `HandleEvents` timer runs `tick()` every 8ms as before
- `src/Interface`: window/OS integration, one directory per platform. `UIInterface` is what the rest of nidium
  knows of a window, and knows no SDL (since 2026-12-21, the shape of upstream's `f5e59160`, for a platform
  whose window isn't made by SDL: iOS): the frames, their pacing, the late window of Windows, the title bar
  area, and what a platform turns the events of its system into (`windowFocused()`, `windowExposed()`,
  `windowCloseRequested()`, `finger()`, `mouseMoved()`, `mouseButton()`, `keyEvent()` with the keyCode of the
  DOM, `textInput()`, `textEditing()`, `textSelect()`, `scrollWheel()`). Ctrl+R and the shortcut of DevTools (Ctrl+D, Cmd+D,
  F12) are in `keyEvent()`. It also keeps what a platform says of where the application is shown (since
  2026-12-21, upstream's `7eb72a9a`, `d0d7bd8d` and the ones of the keyboard of iOS), and tells the window
  object when it changes: `setColorScheme()` (the appearance of the system: `window.colorScheme`,
  `colorschemechange`; the SDL platform says it when the window is made and on `SDL_EVENT_SYSTEM_THEME_CHANGED`,
  and `NIDIUM_COLOR_SCHEME=dark|light` says it in its place), `setSafeArea()` (`window.safeAreaInsets`,
  `safeareachange`) and `setKeyboardRect()` with `KeyboardResize` (`window.keyboardRect`, `keyboardchange`,
  `window.keyboardResize`): the last two are for a platform with a keyboard on the screen, none of these three
  sets them yet. The other way, what the application asks of a phone is kept there and applied by the platform
  that has it (since 2026-12-21, upstream's `0ca1613e` and `f1c8a15e`; none here does): `setSystemBars()`
  (`UIInterface::SystemBars`: `window.statusBarText`, `statusBarHidden`, `homeIndicatorHidden`,
  `edgeGesturesDeferred`, and `<statusbar>` in the `<meta>`, read in `onNMLLoaded()`), `haptic()` and
  `hapticPattern()` (`window.haptic()`, false without haptics; `navigator.vibrate()` is a pattern of it), and
  `<orientation>` (`NML::getMetaOrientation()`, which only a platform whose screen turns reads). A platform that
  stops asking for frames says so with `m_Suspended` (in the background: `HandleEvents()` runs none) and
  `m_DisplayIdle` (nothing was drawn for a while: `HandleEvents()` ticks every 500 ms, `tick()` says whether it
  ran a frame in `m_TickRanFrame`, and what needs one calls `wakeDisplay()`); both stay false on the three
  platforms of this tree. `UIInterface::environmentEvent()` is how tests say them
  (`window._systemEvent("colorscheme" | "safearea" | "keyboard" | "textselect", ...)`, before the platform's
  `systemEvent()`). The getters of the window read them with `peekUI()`: a document reads them while it's made,
  before the late window of Windows exists (the color scheme is then light until the window is there, and the
  first layout asks again). A platform gives `createWindowNow()`, `pollEvents()` and what the window is asked
  (title, size, position, clipboard, the OpenGL contexts as `NativeGLContext`, `getGLProcAddress()`,
  `swapGLBuffers()`...), which all do nothing by default. `Interface/sdl/SDLUIInterface` is that platform for
  Windows, macOS and Linux: everything that calls SDL for the window (`handleEvent()`, `turnEvent()`,
  `WatchEvents()`, `systemEvent()`, the mouse capture, the hit test of `onNMLLoaded()`), and
  `UIWindowsInterface`, `UICocoaInterface` and `UIX11Interface` derive from it. A behavior that is the same
  whatever makes the window goes in `UIInterface`, never in the SDL class. An application that can't be run
  (its NML is missing, can't be read or isn't valid, no window could be made) goes through
  `UIInterface::applicationFailed(reason, told)` (since 2026-12-21, after upstream's `1cdfa1bc`): here an alert
  says why, unless one already said what is wrong (`told`: the error of the parser of the NML), and the process
  ends; a platform where a process that ends looks like a crash (a phone) overrides it to show the reason.
  `displayRefresh(time)` is `displayTick()` for a display link that is on the thread of the loop (a platform
  whose system owns that thread): the frame runs at once, the loop isn't woken up for it.
  **iOS runs in the simulator** (2026-12-21) and on an iPhone (2026-12-22, the demos of `demos/mobile` only): `Interface/ios` (`UIKitUIInterface`,
  `NidiumView`, `NidiumTextInput`, `System`), `Frontend/app/ios/main.mm`, `AV/AudioUnit.mm` and `resources/ios`
  are upstream's platform written with the names of this fork (the loop, `createWindowNow()`,
  `applicationFailed(reason, told)`, the audio output and input of this tree), built by the `ios-sim` and `ios`
  presets (see iOS, in Build). In the simulator (an iPhone, iOS 27.3, 3 pixels per point, the interpreter
  alone) the default document runs at 60 frames a second, a finger scrolls, drags and taps, a field of the UI
  kit takes what the keyboard types, a video plays, the device turns (the size, the four sides of the safe
  area, `env()`, `<orientation>`, `<minsize>`), and the tests pass (2026-12-22): `tests/dom` `interact` 103,
  `display` 214 and the four targets (three.js on WebGPU is one), and the 892 of the frontend suite, on an
  iPhone held upright (402 by 874 points) and on an iPhone Duo half open (951 by 669, its status bar on the
  right side; `Tests of the simulator`, below). What a device has and the simulator doesn't was hardly run: haptics, the
    microphone and a network that only has IPv6 are what the roadmap lists (steps H4 and H6).
  - Tests of the simulator: an application there only reads its own files, so the suites are copied in the
    documents of the application and given as its arguments (`xcrun simctl install <device>
    bin-ios-sim/nidium.app`, `tests/jsunittest`, `tests/testrunner.js` and `tests/assert.js` copied to
    `$(xcrun simctl get_app_container <device> org.nidium.app data)/Documents/tests/`, `README.md` next to
    `tests`, then `xcrun simctl launch --console --terminate-running-process <device> org.nidium.app
    tests/jsunittest/unittests.nml --frontend`). `src/Embed` is an image in the executable there
    (`NIDIUM_EMBED`): a change of the framework needs a build and an install, a change of a test only a copy.
    The picture tests aren't run (the window is the screen). The simulator has the network of the Mac: the
    tests server of the Mac is its 127.0.0.1, and two simulators that run the suites at once take the ports of
    each other (`HTTP`, `Socket`, `Debugger.js`: one after the other). A test that shows something keeps
    within 400 points of width, and counts from the top of the application (`window.contentTop`).
    JS that computes the sound isn't fast enough there without a JIT: the piano demo takes 16 to 25 ms for a
    block of 5.3.
  - A rotation is animated by UIKit, which gives the view its last size at once: `NidiumView` tells the window
    the size (and the safe area) the view is shown with at each frame (`startTurn`, `turnStep`, since
    2026-12-22), the layer nidium draws in has the animation of the view, and the images the size of the step
    (`MetalContext::setImageSize()`). The page is laid out at each step, as when an edge is dragged on a
    desktop; until then it had its last size at once, in a view that was mostly white for half a second. An
    iPhone without a home button isn't turned upside down by the system: the application keeps its side.
  - What the simulator isn't: its Metal resolves no samples into an IOSurface (a WebGL context has one sample
    per pixel there, `ANGLEContext::Antialiases()`), has no texture over 8192 (`ANGLEContext::MaxSize()`), no
    `OES_texture_float_linear`, and VideoToolbox decodes nothing (the CPU does). The process runs as the user
    of the Mac, whom the system of the simulator has no name for (`process.getOwner()` gives the ids alone).
- `src/AV`: audio graph & video. Each audio source that reads a file or a stream has its decode thread
  (`AudioSource::decodeThread()`), which fills the ring buffer of the source and sleeps when it's full; `wakeup()` is
  called by what gives it work (open, seek, play, a block read by the graph). The reads of FFmpeg block in
  `AVStreamReader::_read()` until the main thread has the data; `finish()` makes them fail at once, so always call
  it before joining a thread (the main thread would wait for a read that waits for it).
  A video has its decode thread, which fills a buffer of 16 frames; the main thread displays them with a timer
  (`Video::displayFrame()`): the next picture stays in the buffer until the clock of the video reaches its time
  (`Video::clockNow()`), and the ones that are late are dropped only when a later one is due too. The clock is
  what is heard of its sound (`AudioSource::getHeardClock()`) while some gets to the device, and the time that
  passed otherwise (no sound, none at this place of the file, a sound that ends first). The first picture after
  `play()` or a seek is displayed at once and starts the sound: the next ones wait until it's heard (0.2 s with
  the speakers of a display). The sound of a video never keeps the graph waiting
  (`VideoAudioSource::isReady()`), and the graph wakes the decode thread when it took a block (`wakeup()`). It also decodes the audio of the video: what it shares with the main thread (the audio source,
  the queue of audio packets) is used under `m_AudioLock`. A round of this thread decodes one picture, then
  the sound, and goes on without waiting while the buffer has room: pictures that take longer to decode than
  they last never fill it, and the sound must not wait for that. It reads packets in advance, 64 of each stream
  (`Video::PacketQueue`, which owns them), and no more once one stream has 512 or 64 MB wait: the other may
  have none in this part of the file. The audio source of a video takes its packets from there
  (`VideoAudioSource::buffer()`), in a packet of its own like any source.
  The graph is run by the queue thread (`Audio::processQueue()`), one block per round, and only when every source that
  plays has a block (`isReady()`): a source that doesn't play gives silence, and one that ends gives what it has
  left, which is rarely a block. Each node owns one block per channel (`m_Frames`): a round goes through the nodes
  in order (`Audio::m_Order`), each one gets the sum of what its inputs are wired to in its frames (`AudioNode::run()`)
  and works there (`process()`). A wire is two entries, in the list of the output it comes from and in the one of
  the input it goes to (`NodeLink::m_Wires`). Each time a wire or a node comes or goes, with the queue locked,
  `Audio::updateGraph()` computes which nodes are processed (`m_IsConnected`: a way to a source and a way to a
  target) and their order: a node after the ones it's fed by. In a loop one of them goes first and reads the block
  the other made at the round before: a feedback is a block late.
  A round is shared between threads since 2026-12-22 (`AV/dsp/WorkGraph.h`, which knows steps and what each one
  needs, nothing of audio): once the nodes take a quarter of a block (`Audio::roundThreads()`), a node runs on
  whichever thread is free as soon as the ones it's fed by have, with one thread more for each eighth of a block of
  work, up to half of the ones of the processor and 8. So `process()` runs on any thread of the graph, another one at
  each round, and never at the same time as the nodes before or after it: what it shares with a node it isn't wired
  to needs a lock or an atomic, and it never takes the lock of the queue (the queue thread has it for the whole
  round). A node whose samples come from JS says `isPinned()`: it stays on the queue thread, whose isolate it needs,
  in the order of one thread. The samples are the same, bit for bit (`AV/Graph.js`), and the threads have the priority of
  the queue thread (MMCSS, the work interval of macOS: that part was only built by the CI). 256 tracks of effects
  take 122 % of a block with one thread and 21 % with 8 (`docs/en/guide/media/audio.md`).
  `NIDIUM_AUDIO_THREADS=<n>` gives every round n threads: run the suites of `tests/jsunittest/AV` with 4 after a
  change of `src/AV`, and `libnidiumcore-unittests --gtest_filter='WorkGraph.*'` after one of the scheduler.
  swresample converts the samples to what the graph uses (float, the channels of the source node, sample rate of
  the output). The clock of a source (`getClock()`) is what is heard of its file now: each block the graph takes
  from a source is known in the file and in what the graph gave to the output (`m_AnchorPts`, `m_AnchorFrame`,
  `Audio::m_FramesQueued`), and `Audio::getHeardFrame()` tells which of these frames is heard, from what the
  callback of the device took, when, and the latency of the device. It moves with the time (counting what waits
  in the buffers moved by steps of 10 ms). A source that doesn't play is where it will go on from.
  The effects (`"eq"`, `"compressor"`, `"convolver"`...) are kernels (`AV/dsp`, since 2026-12-22): a
  `DSP::Kernel` computes channels of samples (`process(in, out, frames, time)`), and what sets it is a
  `DSP::ParamSet`, its parameters with the ring of events another thread pushes, each applied at its sample.
  They are the `nidiumdsp` library, which links nothing: no graph, no engine, no device there, so that they run
  offline, in a test, or in another engine than the graph. `AudioNodeDSP` is a kernel in the graph, and
  `JSAudioNodeDSP` its parameters and its meters in JS. The `"input"` node has its kernel with it
  (`InputKernel`, `AudioNodeInput.cpp`: it follows the clocks of the graph and of its output). A new effect is a
  class in `AV/dsp/Kernels.h` and a line of `kTypes` in `AV/dsp/Kernel.cpp`, with the channels it can have.
  The graph runs a kernel under a `DSP::NoDenormals` (since 2026-12-22: numbers under 1e-38 are zero there; what
  goes around in a filter or a reverb whose input is silent costs up to a hundred times more otherwise, and 256
  tracks that ended together were a gap). Never around JS, nor `SoundEngine`, which is compared with its JS.
  What the main thread makes for a kernel (samples, tables) is given through a `DSP::Handover`: the audio thread
  takes it between two blocks and frees nothing. `"clip"` (since 2026-12-22) plays samples that are in memory, shared
  by any number of them, from an exact sample: a source without a thread, where `"source"` decodes a file. The spectra
  of many analysers are made by the threads of the graph (`keepSpectrum()`, `DSP::KeptSpectrum`) and copied by JS:
  256 of them cost 0.5 ms of a frame, 7 when each one is computed by the main thread.
  Their tests: `DSP.*` and `ParamSet.*` of `libnidiumcore-unittests` (what is true of every kernel: bypassed it
  changes nothing, in place or not and whatever the size of the blocks it gives the same samples), and
  `tests/jsunittest/AV/DSP.js` (what each one does to a sound). A change that isn't meant to be heard is compared
  bit for bit with the kernels of before, compiled apart: it takes a second for 32 million samples.
  `DSP::Peaks` (since 2026-12-22) is what a waveform is drawn from: the minimum and the maximum of every 64
  samples, 256, 1024... in 16 bits or floats, made as the samples come, and kept in a file whose key says what
  they were made from. Nothing uses it yet: the natives that decode a file and give both to JS are to write
  (Audio 2, phase 1), and `demos/audio/daw/peaks.js` makes its own in JS until then.
  The `"input"` node follows two clocks. The one of its device: an `AudioInput` says when it had what it writes
  (`write(..., time)`), the time of the thread that writes otherwise. The virtual device gives its own since
  2026-12-22: a thread of Windows that waits for a timer wakes up to 1.8 ms late, the loop followed that (the pitch
  moved by 200 ppm in its first seconds, 14 since), and `AV/AudioInput.js` failed now and then. And the one of the
  output (`Audio::getOutputClock()`): what WASAPI says it played, and for every other output what it asks for
  (`DSP::DeviceClock`, since 2026-12-22: the lower bound of the times of its calls, which come late and never
  early). Until then the others had a loop on the times the blocks are computed: with PortAudio the pitch was
  wrong by 1700 ppm for five seconds (33 since). cubeb and iOS have the same code: not measured there yet.
  The sound goes out through an `AudioOutput` (`AudioOutput.h`): the default device of the system, opened when the
  `target` node is created, which asks for its samples in a callback of one of its threads. It's the only code
  that knows the library behind, one file each (`AudioOutputWasapi.cpp` on Windows by default, `AudioOutputCubeb.cpp` on macOS/Linux by default, `AudioOutputPortAudio.cpp`, chosen by
  `NIDIUM_AUDIO_BACKEND`; `AudioUnit.mm` is the one of iOS, the RemoteIO unit and the session of the application,
  with its microphone, which no build lists yet: `AudioInput.cpp` leaves it the inputs of the system when
  `NIDIUM_AUDIO_AUDIOUNIT` is defined); the rest of `src/AV` builds without external output headers (`RingBuffer.h` is nidium's). Between the
  graph and the device, a ring buffer of interleaved samples: the queue thread writes a block while less than
  what the device asks for at once plus one block waits there (`Audio::canWriteFrame()`), so a round that comes a
  period late isn't a gap. A block is 1024 frames by default and the sample rate is the one of the device
  (`Audio.getContext(bufferSize, channels, sampleRate)` chooses otherwise). `Audio::getLatency()` is what waits
  there plus what the device says it takes, or what it was asked to take at once until it says (cubeb answers 0
  frames before the first callback of a stream) (`AudioContext.latency`; 0.11 s with the speakers of a display, most of
  it the device), and is what the clock of a source subtracts. `AudioContext.underruns` counts the times the
  device got less than it asked for while a source played: tests can tell a gap without hearing it. It counts from
  the first block of what plays that is given to the device (`Audio::m_Feeding`, set once that block is written)
  until a round finds nothing that plays: until 2026-12-21 the flag was set before the block was made, and what
  the device asked for meanwhile counted as a gap, for one sound in fourteen that started.
  On macOS cubeb plays with its backend in Rust (`AudioContext.backend` is `"cubeb/audiounit-rust"`), the one
  Firefox uses and the only one that is maintained: a repository of its own, fetched as a dependency, copied
  in the sources of cubeb and built by cargo with the crates its `Cargo.lock` names (downloaded when cmake
  configures; bindgen needs the libclang of Xcode), without the private APIs of CoreAudio. The older one in
  C++ is in the library too, and is the only one with `-DNIDIUM_CUBEB_RUST=OFF` (`"cubeb/audiounit"`; cubeb
  says it will remove it). The executable then has two Rust libraries, this one and the host of Stylo
  (`NIDIUM_STYLO`; V8 is built without Rust), each with its copy of the standard library: the linker warns about two
  duplicate symbols (`rust_eh_personality`, `EMPTY_PANIC`) and keeps one, which is fine as long as both are built
  by the same rustc.
  On Linux cubeb plays with its PulseAudio backend in C, patched (`patch/cubeb_pulse_latency.patch`): it
  asserted that the server never tells a negative latency, in a file that keeps its assertions in every build,
  and PipeWire tells one now and then (seen once, four minutes into a session, with a visualizer drawing; the
  process ended with `Assertion '!negative' failed`). The call fails instead, and the output gives the latency
  it was told last (`AudioOutputCubeb.cpp`), so that the clocks don't jump. Not reproduced on purpose: the
  patched build wasn't seen getting such an answer.
  The queue thread has a deadline, a block per period, and the system must know it. On Windows it has the
  "Pro Audio" priority of MMCSS. On macOS and iOS (since 2026-12-21, `BoostGraphThread()` in `Audio.cpp`) it's a
  real time thread (a time constraint: half a period of work every period) with a work interval of its own
  (`AudioWorkIntervalCreate()`, what the system asks of a thread whose cadence isn't the IO cycle of the
  device: this one feeds a ring buffer), started and finished around each burst of blocks
  (`BeginGraphWork()`, `EndGraphWork()`). Until then it only had a quality of service, and an Apple processor
  leaves a thread that works in short bursts on a slow core while nothing else keeps the machine busy: the
  piano demo took 1.7 ms a block at rest, 3.7 at worst, with rounds longer than a block, for 0.7 ms while
  every core was loaded; it's now 1.2 ms and 1.45 at worst, at rest. `NIDIUM_NO_AUDIO_REALTIME=1` is the thread
  as it was, to compare, and `NIDIUM_AUDIO_DEBUG=1` says what the system answered. Linux has neither (its
  thread has the default priority: the roadmap).
  The audio demos have self tests that count, never listen (`--selftest`: the load of a block, its peak,
  `AudioContext.underruns`): run them muted and hidden after a change of `src/AV`
  (`NIDIUM_MUTE=1 NIDIUM_HIDDEN_WINDOW=1 nidium demos/audio/<name>/index.nml --selftest`; the eight of
  `demos/audio` pass on the Mac). `Audio.getContext()` without arguments is the context that exists, whatever
  it was made with (an argument that is 0 or isn't given asks for nothing then): it's how `Sound`, `DSP` and
  the video player read the context of their application. Until 2026-12-21 a block size that wasn't given
  counted as another one, and the call ended a context made with `Audio.getContext(256, 2, 48000)`, with its
  nodes.
  On Windows, native WASAPI (`WasapiOutput` + MMCSS Pro Audio) is the default (`AudioContext.backend` is `"wasapi"`), with `IAudioClient3` low-latency shared mode and optional exclusive mode (`NIDIUM_AUDIO_EXCLUSIVE=1`).
  cubeb follows the default device when it changes (not tried), PortAudio doesn't. What the threads of `src/AV`
  share without a lock is atomic (the flags of a source, its clock). The tests of what is played
  (`tests/jsunittest/AV/Graph.js`) listen with a custom node, before a gain of 0: nothing is heard.
  The JS of the `custom` and `custom-source` nodes runs on the queue thread, in a context of its own
  (`JSAudioContext::createContext()`) that has the standard classes, `console` and `ctypes`: a node can ask a
  native library for its samples at each block (how `~/dev/nidium-demo/onde-vue` plays what a library decodes),
  `AV/Graph.js` has a test of it. The `frames` object of a processor and its arrays are made once per node and
  filled at each block (`JSAudioNodeBuffers::load()`): nothing is allocated on the audio thread, a processor
  copies what it keeps, and an element of `frames.data` it replaces is the one of the node again at the next block.
  After changing `src/AV`, also run its suites with the other output: `cmake --preset release -B build/portaudio
  -DNIDIUM_AUDIO_BACKEND=portaudio -DNIDIUM_SERVER=OFF -DNIDIUM_BIN_DIR=$PWD/bin-portaudio`.
  A source (a `source` node, a `Video`) does one seek at a time, in its decode thread: its `seek` event tells
  when it's done (`SOURCE_EVENT_SEEK`). `position` set meanwhile is ignored by a `source` node; a `Video` keeps the
  last one (`m_SeekQueued`, since 2026-12-22) and does it once the picture of the one before was displayed, which is
  also when its event is sent (`Video::seekEnded()`, main thread). The seeks have serials: `m_SeekSerial` is what was
  asked, written by the main thread alone, `m_SeekDone` what is done, by the decode thread alone. Never a flag that
  one sets and the other clears: a seek asked between the picture of the one before and its end can be lost. A paused
  video that was just sought decodes nothing in advance for 40 ms (`m_Settling`): the thread was busy with pictures
  nobody would see when the next seek came. A `Video` shows the picture
  that is on screen at the time asked (`Video::seekInternal()`: the file is read from the keyframe before, and
  the pictures before that one are decoded and left out; a time less than a second after what was decoded is
  reached from there), the last one for a time after it. Its sound is paused from the time a seek is asked
  until that picture is displayed: a source that plays and has no block keeps the whole graph waiting
  (`isReady()`), and every other sound with it. A `Video` that plays, is being opened or seeks is a root (`JSVideo::updateRoot()`: a seek the video took is
  counted from its serial until its `seek` event was given to the listeners, `m_SeeksPending`; until 2026-12-21 a
  paused video that only its own listeners referred to was collected while its thread did the seek, and the event
  never came, which the tests saw whenever a collection fell there); otherwise it's collected
  with its canvas when nothing refers to it. Durations are in seconds with their decimals (they were truncated)
- `src/Embed`: the JS of the frontend. `preload.js` is the first module of an application: it imports the DOM
  (`dom/`) and the additions to the native classes (`additions/`), then `__nidiumPreload()` (called with the attributes
  of `<application>`) picks the document: the framework of 2016 (`framework/`: elements that are canvases, NSS,
  components, the UI kit) by default, the DOM of the web with `dom="standard"`, a bare native canvas with `dom="none"`.
  DevTools (`lib/RemoteDebug.js`, `--inspect[=port][,edge|nidium|noopen]`): the Console, Elements and Sources
  domains are written in JS there, and so is the Profiler one, over the sampling profiler of nidium
  (`require("Profiler")`, `Binding/JSProfiler.cpp`: a thread that asks the engine for its stack at each interval;
  on Windows it waits without sleeping when the interval is under a millisecond, the timers of the system being
  coarser, and a core is then busy for as long as the profile records; anywhere, once a sleep ended more than
  an interval late, which skips samples (a virtual machine: 1 ms asked lasts 7 on the macOS runners of the CI),
  it waits the same way, and tries a sleep again once what that would lose is a sixteenth of the samples taken
  since. While it waits so it yields between two readings of the clock, but on macOS, where a thread that yields
  while its processor has something else to run gets the lowest priority for a while: the sampler took fewer
  samples there than when it slept. A profile starts when it was asked, however late its first sample came);
  the Debugger and HeapProfiler domains are
  the inspector of V8
  (`Binding/JSInspector`, `require("Inspector")`: `connect(onMessage)`, `dispatch(message)`, `setPump(fn)`), which
  RemoteDebug forwards them to, with the object ids of V8 kept apart from its own. A pause runs inside
  `runMessageLoopOnPause()` of the inspector, which calls the pump of RemoteDebug: `pauseLoop()` handles only the
  sockets of its server (`WebSocketServer.pump()`, `NL_loop_run_sockets()`)
  until the client resumes. Nothing else runs meanwhile (timers, frames, other sockets), `window.keepResponsive()`
  keeps Windows from marking the window as hung, and nothing pauses while a message of the protocol is handled.
  `tests/jsunittest/Debugger.js`: the client sends what the pause must do before running the code that pauses.
  Only the main context is debugged (the roadmap has the known gaps). What the clients are told is URLs: V8
  names a script by its path, and DevTools shows the files of a URL in their directories and a path as one
  name without a domain, so `Debugger.scriptParsed` and the frames of a pause get `toURL()`, and a breakpoint
  asked by a URL is given to V8 by the name it knows (`v8.names`). `parseStack()` reads the stacks of V8 and
  the ones of SpiderMonkey: the place of a message of the console and the stack of an error come from it.
  Checked on 2026-12-18 with the DevTools of a real Edge (159): its frontend runs in a headless Edge started
  with `--remote-debugging-port`, loaded from `http://127.0.0.1:<port>/devtools/devtools_app.html?ws=...` as
  `--inspect` opens it, and is driven through the protocol of that browser (its modules are imported from the
  page: `core/sdk/sdk.js`), which also gives what its own console says: an answer it doesn't expect is an
  exception there. A method that isn't known is answered an empty result (`dispatch()`): right for the ones
  that return nothing, so one that returns something gets a handler when the frontend calls it
  (`Network.emulateNetworkConditionsByRule`).
- `src/Loop` (C, the `nidiumloop` library): event loop, timers, sockets, DNS, TLS, WebSocket frames. Everything,
  rendering included, is driven by its timers. It was a git submodule until December 2026: its names have the
  prefix `NL_`/`nl_`, a variable that is the global of the loop (`nl_global`) is named `net`, and its tests are
  `network-unittests`. `nl_global::turn` has hooks called around what a
  turn of the loop runs (`begin` after the wait, `end` after the timers), and TLS clients resume the sessions of the
  servers whose certificate they verified (`nl_ssl.c`).
  `NL_loop_run()` is `NL_loop_step()` in a loop (since 2026-12-21, upstream's libapenetwork `25e4c9f`): one
  turn, which waits for events for the time it's given at most (0: doesn't wait), handles them, calls the wake
  up callbacks, runs the timers that are due and returns in how long the next one is. It's for a loop of the
  system that owns the thread (UIKit's on iOS has to have the main one), which calls it when `NL_loop_fd()`
  (the kqueue, or epoll; -1 on Windows, where the loop waits on a completion port) is readable or when the time
  the turn before returned has passed. A turn doesn't look at `NL_loop_stop()`: who calls it does.
  `NL_loop_wakeup()` is its only thread safe function: it interrupts the wait of the loop (`EVFILT_USER` with kqueue, an
  eventfd with epoll, a packet posted to the completion port of wepoll on Windows: `epoll_wake()`, added to the copy
  of wepoll in `third-party/wepoll`, see `tests/bench/loop-wake`), which then calls the wake up callbacks
  (`NL_loop_add_wakeup_callback()`, each one checks if it has something to do). `Messages::postMessage()` and the display link use it, so a message is
  delivered at once and an idle server doesn't wake up. Nothing has to poll with a short timer anymore.
  Timers are in a binary heap (`nl_timers_next.c`); the ones created or executed during `nl_timers_process()` wait in
  a list until it ends, so each runs at most once per call. A timer keeping its interval is scheduled from the time it
  should have run, not from the time it did. The loop sleeps with a timeout in nanoseconds.
  Sockets have `TCP_NODELAY`. A message written in several parts goes between `NL_socket_cork()` and
  `NL_socket_uncork()`: it's then one packet and one TLS record (up to 64 kB, more is sent directly).
  What a socket reads is given to `on_read` in parts of 256 kB at most, and a read buffer that grew over 64 kB
  is freed once given (`nl_socket_read()`); an idle TLS connection keeps no buffer (`SSL_MODE_RELEASE_BUFFERS`).
  What can't be written at once waits in the jobs of the socket (writes, a file, a shutdown), which are the
  slots of its list from the head to the current one (`nl_socket_job_get_slot()`, `nl_socket_do_jobs()`): a
  slot gets the type of its new job only, and the last one done stays the head. A file sent where `sendfile()`
  can't be used (Windows, TLS) is such a job, which reads a chunk of 64 kB when the socket can take it
  (`nl_socket_send_file_data()`); the TLS path has no test (nidium has no TLS server socket). The `sendfile()`
  of the BSDs says in its length what it sent, also when it fails: until 2026-12-19 what was sent before the
  socket was full was sent again on macOS, and a socket full before the first byte was taken for the end of
  the file (`nl_socket_sendfile_bsd()`, which Windows doesn't compile: the CI is what tells). A name is
  connected to its next IPv4 address when a connection fails (`nl_socket_connect_next()`, 8 addresses in all);
  `CARES_HOSTS` names another hosts file, which is how its test gives a name two addresses.
  A socket whose `NL_socket_listen()` failed (its port is taken) has no descriptor anymore (`s.fd` is -1) and is
  still to destroy by who made it. Until 2026-12-19 its number stayed in the socket and was closed again then: the
  system had given it to whatever the process opened since, which lost its descriptor without an error nor an
  event (a `Socket` of JS kept such a socket until its object was collected, so at any time). Whatever closes a
  descriptor and keeps the socket takes the number out of it.
  `NL_async()` runs in the order of the calls, and the loop doesn't wait while one is pending: `NL_loop_step()` works
  out its wait after `turn.end`. The logger (`nl_log.c`) is the one of the process: any thread can log, and no lock is
  held during its callback. `NL_socket_is_broken()` tells `on_disconnect` that the connection was lost (a reset, a
  write that failed) and not closed by the other end: an HTTP body without length is then an error.
  There is no TLS server: `listen("ssl")` and a `wss://` server throw, as any unknown kind of socket does.
  `nl_websocket.c` refuses what the protocol doesn't allow and closes with the code that says it (1002, 1007 for a
  text that isn't UTF-8, checked as it comes, 1009): a pong has the payload of its ping, a close its code. A client
  writes no frame before its handshake is done (`m_HandShakeDone`): `close()` then ends the connection, and `onclose`
  always comes later, also when `connect()` fails at once.
  A WebSocket message can come in several frames (`nl_websocket.c`): they are gathered (`websocket_state::message`)
  and `on_frame` is called once with the whole message, which has the limit of a frame (64 MB). A client masks what
  it sends in a copy, the data it's given is left as it is. `nl_ws_release()` frees what a connection that goes left
  of a frame or of a message. The buffer of a frame grows as its payload comes (`websocket_state::data_size`: until
  2026-12-21 it was allocated whole at the first byte, 64 MB for a peer that announced them and sent one). A payload is masked and unmasked 8 bytes at a time (`nl_ws_mask()`), with keys
  read from the system 64 at a time. The keys of a hash table (`nl_hash.c`, `Core::Hash`) are compared byte for
  byte; a table has a power of two buckets, 16 to start with, and doubles once it has more entries than
  buckets (a string key is hashed again from its `strlen()`: what every caller gives as its length), and
  integer keys, which are pointers, are mixed first. A key given again replaces its value, and a table with a
  cleaner (`Core::Hash::setAutoDelete()`) cleans the one replaced (until 2026-12-21 it cleaned the new one and
  kept it).
- `docs/*.py`: API reference, parsed by `dokumentor.py` (https://github.com/nidium/NidiumTools, Python 3).
  `tools/doc2md.py` writes it as markdown in `docs/en/api`

`libnidiumcore` (Core, IO, Net, most of Binding) is used by both products, `libnidium` is the graphical part.
A file has to be listed in `src/CMakeLists.txt` to be built.

## V8

The JS engine is V8 15.9.128 (the branch of Chrome 159, as Skia, ANGLE and Dawn), a dependency like the others:
`tools/v8/fetch.sh` gets a commit with git and what its `DEPS` file names (half a GB of sources), and
`tools/v8/build.sh` builds it with its own build files (GN) and the compiler and the C++ library of the system
(nidium and V8 must agree on the layout of what the headers of V8 have of the standard library), as one static
library: V8, its platform, ICU with its data, abseil. With pointer compression, without the sandbox, and without
Rust, so without `Temporal`. 6 minutes on the 18 cores of a Mac, 14 with 12 jobs on Windows, for each
configuration (`V8_JOBS` is how many compilers run at once; without it `build.sh` takes what the memory has
room for, 2.5 GB each: ninja alone ran 26 on a machine with 24 threads and 32 GB, which ran out of memory):
the `debug` preset has a debug V8, which checks how its API is used (a handle without a scope, the
wrong isolate...). To update it: change the version and the commit in `cmake/Dependencies.cmake`.

`NIDIUM_V8_FLAGS` gives V8 any of its flags (`NIDIUM_V8_FLAGS="--expose-gc --stress-compaction"`).
`V8_PORT.md` is the account of the port from SpiderMonkey: what was measured, what turned out otherwise than
planned, and how the files were converted (`tools/v8/port.py`, `fixup.py`).

The frontend keeps what V8 compiled from one run to the next (`Binding/JSCodeCache.h`, `NidiumJS::setCodeCache()`):
a file per source in `v8-code/` of the cache directory of the user, named after a hash of the source, of the
version of V8 and of its flags, so an edited source, another V8 or other flags is another file. Only the content
of files of 1 KB and more (what `load()`, `require()` and `import` read, the scripts of an NML), never a string
made at run time (a console, the debugger, `VM.run()`). The code is written 2 s after the source was first
compiled, so that it has the functions that ran by then and not only the top level, by the thread of the isolate
(`NidiumJS::maybeGC()` calls `flush()`), for 1 ms at a time. A file V8 refuses, or whose content doesn't match the
hash written after it, is deleted and made again. A run that wrote looks at the directory once, from another
thread: over 64 MB, the files written the longest ago go (`Trim()`). The WebGL binding of 2016 keeps there what
the translator of ANGLE makes of a shader (`get()`, `put()`: half a millisecond per shader otherwise). The server
and the threads have none. `NIDIUM_NO_CODE_CACHE=1` disables it: to time what compiling costs, or when a stale
file is suspected. On Windows the UI kit gallery shows its first picture 170 ms after the process starts instead
of 182 (the framework loads in 28 ms of JS instead of 31: what is left is running its top level and reading its
files). Tests: `CodeCache.*` of `libnidiumcore-unittests`.

Rules for the code using it (`Binding/JSApi.h` and `Binding/ClassMapper.h` say them too, where they apply):

- Include `Binding/JSApi.h`, never `<v8.h>`. The bindings kept the names they had: `cx` is the isolate of the
  thread (`v8::Isolate *`), whose context is entered for as long as the thread runs JS; `JSCallArgs`, `JSRval`,
  `JS_FN`, `JSFunctionSpec`, `JSPropertySpec` and `JSAutoByteString` are nidium's (`JSApi.h`). A static native
  that isn't one of a class goes in a table as `JSNativeCall<fn>`.
- A `v8::Local` is only valid in the `v8::HandleScope` it was made in. A native has one (V8 makes it), each call
  from C++ to JS has one (`JSAutoEntry`), and each turn of the loop has one for what is made outside of both (the
  `turn.begin` and `turn.end` hooks of the loop): a callback of the loop needs none of its own. A native that
  loops over many values makes its own.
- **Calls from C++ to JS go through `JSUtils::CallFunction*()`** (or need a `JSAutoEntry` on the stack). Once the
  outermost one returns, the jobs of the promises are executed (`PerformMicrotaskCheckpoint()`), and V8 gives the
  exceptions nobody caught to `JSUtils::ReportUncaught()`: the `_onuncaught` function of the global object, or the
  console. The tests runner sets `_onuncaught`: a test that expects such an exception says so
  (`Tests.expectUncaught`).
- A native throws (`JSUtils::ReportError()`, `JSUtils::ThrowTypeError()`...) and returns false. A call into JS
  that threw gives an empty `v8::MaybeLocal`: the helpers of `JSUtils` return false then, and the exception goes
  on to whoever called. There is no pending exception to look at: `JSAutoCatch` (a `TryCatch`) is what looking
  at it and clearing it was, and `JSAutoReport` (a verbose one) is for a call whose exception must not go up to
  who called. A native runs under a `JSNativeScope`, which its trampoline opens (`JSNativeCall<>`, the ones of
  `ClassMapper`): what it throws goes to whoever called it, JS or the engine. A native given as it is to
  `promise.then()` has no JS under it, and its error rejects the promise (until 2026-12-21 it was reported as
  uncaught and the promise was resolved with undefined: `JS/JS_async.js`). Only what throws outside of any
  native, with no JS on the stack and no `JSAutoCatch`, reports at once. A native that returns false without
  throwing gives JS undefined: a debug build (`NIDIUM_DEBUG`) stops there.
- A native that converts to a string checks `IsEmpty()` before it uses it, and never does `args[n].As<v8::String>()`
  on what it hasn't checked: both end the process when a script gives something else (a symbol, an object whose
  `toString()` throws).
- A `JSHeap` is set once its object has its cell (after `CreateObject()`, or last in a `Constructor()`): nothing
  traces it before.
- An empty `v8::Local` given as an argument crashes the engine: `JSUtils::CallFunctionValue()` fills them with
  undefined.
- A native object is plain C++ (`new`, `delete`) with a cell in the C++ heap of V8 (`JSCell`, cppgc), which is
  what its JS object wraps: the JS object keeps the cell alive, the collector asks the cell what the native
  object refers to (`jsTrace()`), and the native object is deleted with its cell, some time after its JS object
  was found dead. Destructors therefore run when cppgc sweeps, on the thread of the isolate and **in any order**:
  no JS there, and no other native object. A plain pointer to another native object may be one to an object that
  is gone: the first to go tells the others (`WebGLResource::release()`, the items of a `DisplayTree`).
  The pointer to a cell in its JS object has a tag of nidium's (`JSCell::kTag`): `Unwrap()` gives null for an
  object that something else wrapped (a native module with objects of its own).
- What a native object keeps of JS is a `JSHeap<T>` (a `v8::TracedReference`), shown to the collector in its
  `jsTrace()` with `m_Value.trace(trc)` (`NIDIUM_DECL_JSTRACER`), or a `JSPersistent<T>` (a `v8::Global`: a
  root). Never a `v8::Local` nor a raw pointer. `jsTrace()` is called on the thread of the isolate, at any time
  it allocates, and only reads: the heap of cppgc is made with incremental marking only
  (`NidiumJS::CreateJSContext()`), with the default it would run on the marker threads. Objects move, and
  nothing has to follow them; the address of an object is never a key (`GetIdentityHash()`, or a handle).
- `m_Instance` is a weak reference (`JSInstancePtr`): the JS object owns the native one. It can read as null
  between the time the JS object is found dead and the time the native one is deleted: native code reached
  without going through JS (a message, a callback of the loop) must check it, as `fireJSEvent()` does. An object
  that waits for something calls `root()` (and `unroot()` once it's done), which avoids the question. A
  constructor that roots its object (a server that listens, a request already sent) sets `m_Instance` itself
  first: `AssociateObject()`, which runs after it, keeps that root.
- A native that keeps the JS object of another native alive (a node of a tree and its parent) can't trace
  `m_Instance`, which is weak: the class says `kTracedByOthers`, which gives it a traced reference to its own
  object, and the others call `native->traceInstance(trc)` (`JSStyleNode`, `JSDisplayNode`). A canvas has
  `CanvasHandler::m_JsObj`, traced by its parent and by its context. It's only for them to trace: what finds
  a canvas otherwise than by being given it by JS (its number, its id, the canvas above or next to another)
  gives JS `JSCanvas::LiveObject(handler)`, which is empty for a canvas the collector found dead and didn't
  delete yet, where `m_JsObj` refers to nothing that can be read.
- A native object that gets a link to another one, which its `jsTrace()` follows without a `JSHeap` being set
  (a child given to a canvas, to a node of a tree), calls `nativeLinked()` (`ClassMapper`): V8 marks while JS
  runs, and a cell it already traced isn't traced again, so what is only reached through the new link would be
  collected. A `JSHeap` does it by itself when it's set. `JSCanvas` (`add()`, `insertBefore()`, `insertAfter()`),
  `JSDisplayNode` and `JSStyleNode` call it. Upstream's, here since 2026-12-21, and not seen failing without it:
  thousands of canvases added while V8 marked, held by nothing else, were all kept by the build before.
- Event listeners aren't roots: they are traced by their target (`ClassMapperWithEvents::traceEvents()`), so a target
  nobody references is collected with its listeners. One that waits for something calls `root()` until it's done.
- A mouse or scroll event is only built for a canvas that has a listener for it or an `on<name>` function
  (`ClassMapperWithEvents::hasJSListener()`): a move reaches every canvas under the mouse. What a native names
  by a C string is internalized once per isolate (`JSUtils::Name()`, `NidiumLocalContext::m_Names`, 4096 names
  at most), and `JSObjectBuilder` sets plain data properties: what an event has can be changed by who gets it
  (its properties were read only until 2026-12-18), and a property set twice has its last value.
- A typed array of 64 bytes or less lives in the heap of V8: `JSUtils::ReadView()` and `ReadBufferData()` read
  it where it is (a copy in a `ViewStorage` on the stack), `GetBufferData()` moves it out for good.
- The slots of an object (`NIDIUM_JSCLASS_HAS_SLOTS(n)`, `JSUtils::GetSlot()` and `SetSlot()`) are internal
  fields of V8. The first field isn't a slot: it tells an object of nidium from any other.
- A class is a template of its isolate: `CreateObject()` gives nothing for a class that wasn't registered in the
  isolate that asks. The audio thread registers what its nodes make (`JSAudioNodeBuffers`).
- `JSAutoByteString` is UTF-8, and always valid UTF-8: half of a surrogate pair, which a string of JS can have,
  is U+FFFD there. Use `encodeLatin1()` for binary strings only, and `JSUtils::NewString()` for text coming
  from the system.
- Each thread has its isolate, independent of the others (`NidiumJS::CreateJSContext()`): a handle is never used
  from another thread, values move with `JSTransferable` or `JSUtils::WriteStructuredClone()`, and
  `JSThread::StopAll()` runs before the main one is destroyed. The audio thread makes its isolate and enters it
  for good, with one context: its natives open a `HandleScope` (`JS_AUDIO_THREAD_PROLOGUE()`).
- The contents of an `ArrayBuffer` can't be taken from it: what kept them (the data of an audio source) keeps the
  backing store, and the buffer is detached. Memory of nidium given to JS is a backing store with a deleter.
- The data of a function is its name (`JSUtils::DefineFunction()`, the methods of a class): the engine has no
  "callee", and what tells which native runs (`NIDIUM_WEBGL_DEBUG`) reads it there.
- V8 converts to no integer of 64 bits: `JSUtils::ToInt64()`.
- What V8 posts for the thread of an isolate (the steps and the end of a collection, `FinalizationRegistry`, the
  timeout of `Atomics.waitAsync()`, its memory reducer) is run at the end of each turn of the loop
  (`NidiumJS::RunPlatformTasks()`), and wakes the loop up when it's posted (`Binding/LoopPlatform.h`, upstream's
  `98ed7609`, here since 2026-12-21): the platform V8 is given wraps the default one, a task posted for an isolate
  that has a loop calls `NL_loop_wakeup()` from whatever thread posts it, and a delayed one has a timer of the loop
  at its time (`armDelayed()`, at the end of a turn). Until then nothing made the loop turn for a task: it ran when
  something else did (up to the tick of an idle application), and on an idle server never, so the promise of a
  `waitAsync()` with a timeout was never settled. The jobs of the promises a task settles run after the tasks
  (`JSAutoEntry::RunJobs()`), not at the next call into JS; they aren't counted as JS that ran (the frames, the
  periodic collection). A `Thread` has no loop: its tasks run as before. An application at rest stays at rest
  (measured on Windows: no frame run, and the processor time of 20 s is the same with and without).
- `NidiumJS::maybeGC()` is called by the loop at each tick. It runs the tasks V8 gave its platform (the steps of
  its incremental collections are some of them), and asks for a collection every 3 s when some JS ran since the
  last one and may have left garbage: native objects were created (`ClassMapper` objects, counted in
  `NidiumLocalContext::m_NativeObjects`; a class whose objects own nothing outside the JS heap sets `kCountedForGC`
  to false, as `JSEvent` and `JSPath2D` do), or the heap grew by 1 MB or 10% since the last major collection (whoever
  started it). The engine doesn't know the memory owned by the native objects (surfaces...), its heuristics alone would
  keep them for a long time; an idle application, or an animation that allocates nothing, isn't collected at all.
  What is asked is a memory pressure notification, which starts an incremental collection unless one is in
  progress (telling V8 the external memory instead is still to do). After 10 s without any JS, one collection
  gives back all the memory it can. `NIDIUM_NO_PERIODIC_GC=1` leaves the collections to V8 alone,
  `NIDIUM_NO_INCREMENTAL_GC=1` makes each one mark in one go. The `gc` column of `NIDIUM_FRAME_TIMING` is the
  pauses V8 reports since the frame before, wherever they were.
  Native objects are therefore deleted from the loop too, between two callbacks: a destructor that makes a GL
  context current leaves it so, raw GL calls must select theirs first, and what changes the main context tells
  Skia (see OpenGL, in the Skia section).

Differences for the applications since SpiderMonkey 153: the text of the error messages and of `error.stack`
(`stack` is an own property of each error; nidium adds `lineNumber`, `columnNumber` and `fileName`, which
SpiderMonkey had and the hot reload reads: `JSGlobal::DefineErrorLocation()`); no `Temporal`, no `InternalError`,
no `WebAssembly.compileStreaming()` nor `instantiateStreaming()`; a function inside a cloned object throws (the
function itself is still cloned, for `Thread`); `DebuggerCompartment` and the `debugger` option of `VM.run()` are
gone, and so is `import.meta.native`; `--strict` is a prefix of the script. `ctypes` is nidium's
(`Binding/JSCTypes.cpp`, with the libffi of the system; not on Windows): an array is a typed array with
`address()`, an integer of 64 bits a number, and a number that doesn't fit its type wraps where js-ctypes threw.
Since SpiderMonkey 45: `window.quit()` is asynchronous, and the Mozilla extensions of JS are gone (`for each`,
array comprehensions, `toSource()`, ...). Native modules have to be ported and rebuilt.

After changing bindings, run the tests with the collector under stress: what a reference nobody traces or a
handle out of its scope breaks is seen then.

```sh
NIDIUM_V8_FLAGS="--stress-compaction" nidium-server unittests.js ...   # also --stress-scavenge=50. --gc-interval only does something in a debug V8
NIDIUM_V8_FLAGS="--expose-gc" nidium index.nml                       # gc() for the scripts: destructors run before it returns
cmake --preset debug -DNIDIUM_SERVER_NO_FORK=ON && cmake --build --preset debug    # the debug V8, bin-debug/
```

On Windows (2026-12-17) the server suite gives the same results with `--stress-compaction` and with
`--gc-interval=300`, and the frontend suite runs with `--stress-compaction` without a crash (one test of the audio
graph that counts timers fails under it). The debug V8 wasn't built there; upstream ran both suites with it on
macOS (the one of the server also with `--stress-incremental-marking --verify-heap`).

## Other dependencies

`cmake/{skia,angle}` replace the build systems of Skia and ANGLE (on Linux too): no GN, depot_tools nor third party
dependencies. They read the lists of files from the upstream `.gni`.

Versions (December 2026), declared in `cmake/Dependencies.cmake`. To update one, change its URL (a release, or the
archive of a commit on GitHub) and its `SHA256` there: cmake downloads and builds it again. Never use a branch or a tag
as URL of a GitHub archive, only a commit.

| | version | notes |
|---|---|---|
| OpenSSL | 4.1.1 | supported until 2027-11-23. The LTS is 3.5 (2030-04-08) and builds the same way |
| c-ares | 1.34.9 | |
| V8 | 15.9.128 | the JS engine, see its section |
| zlib | 1.4 | |
| LZ4 | 1.10.0 | only for the `"tcp-lz4"` sockets (the loop had a copy of 1.7.1) |
| Yoga | d2023f77 | the commit of 2026-12-25, no release has it. Built by `cmake/yoga` (upstream uses `-Werror`), with two patches (see below) |
| HarfBuzz | 15.2.0 | text shaping. Built by `cmake/harfbuzz` from its amalgamation (`src/harfbuzz.cc`), the shaper alone: no FreeType, ICU nor text API of the system. Shared by both `Graphics::TextShaper` (`TextLayout`) and Skia's `skshaper`/`skparagraph` |
| SDL | 3.4.22 | |
| FFmpeg | 9.1 | installed in `build/deps/ffmpeg/out`: its root has a `VERSION` file that `#include <version>` would pick |
| ANGLE | chromium/8154 | the branch of Chrome 159, like Skia (both from their GitHub mirrors, pinned to a commit). The translator (ESSL and GLSL outputs), and on macOS `libangle_metal.a`: GLES on Metal, for WebGL |
| Dawn | chromium/8154 | WebGPU (`NIDIUM_WEBGPU`), the branch of Chrome 159 too. No release, no archive, and no such branch on its GitHub mirror: `tools/dawn/fetch.sh` gets a commit from googlesource with git, and what its `DEPS` file names (abseil, the headers of SPIR-V and WebGPU, jinja2 for its generators, the IDL of the specification). Built by its own CMake files as one static library, with the backend of the platform only: Metal on macOS, Direct3D 12 on Windows (see the Windows section) |
| DirectX-Headers | 1.721.2 | Windows, with `NIDIUM_WEBGPU`: the declarations of Direct3D 12 that Microsoft publishes apart, given to Dawn before the ones of the SDK, which is older than what its backend is written for |
| llhttp | v9.5.0 | replaces http-parser, compiled in libnidiumcore |
| ada | 4.1.1 | the URL parser of the `URL` class (the two files of its release), compiled in libnidiumcore |
| leveldb, jsoncpp, libzip | 1.23, 1.9.8, 1.12.1 | leveldb and libzip are built with cmake |
| cubeb | a68c257 | the audio output of Firefox: no release, a commit of its master branch |
| cubeb-coreaudio-rs | 840f69c | the macOS backend of cubeb, in Rust: the commit cubeb has as a submodule (`git ls-tree <commit> src/` in cubeb gives it), to update with it |
| PortAudio | v19.7.0 | only with `-DNIDIUM_AUDIO_BACKEND=portaudio` (its last release, from 2021) |
| googletest | 1.17.0 | only with `NIDIUM_UNIT_TESTS` |
| libpng, libjpeg-turbo, libwebp | 1.6.59, 3.2.2, 1.6.0 | Linux only: the image codecs of Skia, static (macOS decodes with CoreGraphics, Windows with WIC) |
| ICU | 78.2 | the one that comes with V8 (`build/deps/v8/third_party/icu`): Skia compiles its bidi files on macOS and reads its headers elsewhere, where the library is the one of the system (`icu.dll`, `libicuuc.so`). Until 2026-12-21 these came from the sources of SpiderMonkey 153, an archive of 800 MB fetched for them alone |

Not updated: rapidxml 1.13. libcoroutine, basekit and zita-resampler were removed with the coroutines of the audio
sources (swresample resamples). giflib, gperftools, jemalloc, breakpad and the Android SDK aren't dependencies
anymore (unused or dead recipes), libnotify is the one of the system (Linux), loaded when it's needed.

- OpenSSL is built with `no-deprecated` and nidium with `OPENSSL_NO_DEPRECATED`: only the current API compiles. The default
  key share of TLS 1.3 is now post-quantum (X25519MLKEM768, a ClientHello over 1 kB): a few old servers reset such
  connections, which gives "Disconnected" instead of a TLS error.
- SHA-1, HMAC and Base64 are the ones of OpenSSL (`Core::Utils`, WebSocket handshake).
- DNS (`nl_dns.c`) uses `ares_getaddrinfo()`, IPv4 only. A timer runs while queries are pending, so an unreachable resolver
  ends with an error after about 10s. `NL_socket_connect()` returns -1 when the resolution fails synchronously.
  c-ares reads the name servers of the system when its channel is made and only follows them with its event thread,
  which the loop replaces: a lookup reads them again (`nl_dns_refresh()`: another channel reads the configuration and
  its servers are given to ours when they differ) when they may have changed, so a process started before the network
  was up, or that outlives a change of network, resolves names once it's there. On macOS and Linux that is when
  `/etc/resolv.conf` isn't what it was (its inode, size and time, as upstream does: libapenetwork `d5693f6`;
  built on macOS since 2026-12-21). Windows has no such file, and neither has iOS, where c-ares asks the system
  for its configuration (`NL_DNS_NO_CONFIG_FILE`): 5 s after the time before (`NL_DNS_RECHECK_MS`; under a
  millisecond each time on Windows, not measured on iOS). c-ares stays the resolver on iOS, where upstream took
  the one of the system (`DNSServiceGetAddrInfo`, libapenetwork `be143c9`): the roadmap says what that leaves
  open (a network that only has IPv6).
- llhttp is only called by `Net::HTTPParser` (see HTTP, in Architecture). It stays in error after a parse error
  (the connection is closed), and what it reports by pausing (the end of a message, an upgrade) leaves the rest
  of the data at `llhttp_get_error_pos()`.
- Yoga is the commit of 2026-12-25 (since 2026-12-29), and does what CSS says where v3.2.2 didn't: a new
  configuration keeps its old mistakes unless it's told not to, which `CanvasHandler::ConfigureLayout()` does for the
  canvases and for `setLayout()`. The boxes of `setLayout()` and the DOM have the automatic minimum sizes of CSS
  (`StandardLayoutConfig()`): an item isn't shrunk below its content unless it has a minimum or hides its overflow, and
  what draws itself says its size with `minContentWidth` and `minContentHeight`. The canvases of the framework have not:
  its applications count on items that shrink. A basis in percents is the size
  of the content while the one of the container isn't known: **`flex: 1` is a basis of `0%`**, as in CSS, never 0
  points, which gives nothing in a column as high as its content. Two patches: `patch/yoga_flex_items.patch` (the
  sizes of the items of a line; `Layout.js` has the cases) and `patch/yoga_round_laid_out.patch`, which only rounds to
  pixels what a pass laid out: the whole tree was gone through each time.
- Yoga 3 follows the W3C behaviors but for one errata (`Frontend::Context`): an out of flow child (`position: "relative"`
  or `"absolute"` in nidium) without `left` (or `top`) starts at the edge of its parent, not after its padding, as
  with the Yoga of 2017 (the framework of 2016 relies on it). Its size in percents is relative
  to the padding box of its parent, it was the content box with the old Yoga.
- SDL3 is built without its audio (`SDL_AUDIO=OFF`): window and events only. It doesn't enable text input by default: `SDLUIInterface` calls `SDL_StartTextInput()`. Native handles come from the
  properties of the window (`SDL_PROP_WINDOW_COCOA_WINDOW_POINTER`...); nothing asks for them on Linux.
  Its video drivers are the ones whose headers were installed when it was built (X11, Wayland, KMS), loaded at
  run time.
- FFmpeg: `src/AV` uses `avcodec_send_packet()`/`avcodec_receive_frame()` and owns its `AVCodecContext`. At the end of a
  file the decoders are drained (`m_Draining`): any seek has to flush them before they accept packets again. A source
  reading through its own `AVIOContext` frees it with `freeIOContext()`, FFmpeg doesn't. Durations and metadata
  can differ from one FFmpeg version to another (`comment-eng`, start time of Ogg files): three tests have such values.
- A seek of `Video` can be asked while the decode thread fills the buffer of frames: frames have the serial of their seek
  (`m_SeekSerial`) and `display()` drops the old ones.
- Video frames aren't copied nor converted by the CPU: the frames of the pool (`Video::m_Frames`) refer to the buffers of
  the decoder, and `Graphics::VideoFrameImage()` makes a Skia YUV image of one (the GPU converts to RGB when it's
  drawn, with the matrix and the range of the frame: BT.601/709/2020, limited or full). On macOS, H.264/HEVC/VP9... are
  decoded by VideoToolbox (`hw_device_ctx`) and the two planes of the IOSurface of a frame are textures of Metal
  (`MetalContext::WrapIOSurface()`), or rectangle textures of OpenGL (`CGLTexImageIOSurface2D`), so a frame never
  leaves the GPU. `NIDIUM_NO_HW_DECODING=1` decodes with the CPU (several threads): its planes are uploaded as
  they are. A video of 10 bits is drawn the same way, with textures of 16 bits: the planes of VideoToolbox have
  the 10 bits in the high ones, and the planes the decoders of the CPU give (the samples in the low bits) are
  first made planes of 16 bits by swscale (`Video::convertFrame()`: a shift, 4K at 24 pictures per second was 6
  when they were converted to RGBA). Only what is left (alpha, palettes, RGB, 4:2:2 from the hardware...) is
  converted to RGBA by swscale. A frame given to swscale gets the transfer function and the primaries of its
  source first: it would convert HDR its own way otherwise.
- HDR (PQ: HDR10, and the base layer of Dolby Vision) is drawn for a display that isn't: the image of such a
  frame is drawn with a color filter (`Graphics::VideoFrameColorFilter()`, a runtime effect of Skia, so on the
  GPU) that brings what is brighter than the display back in its range with the curve of BT.2390 (white is
  203 nits; the brightest of the file is what it says, `MaxCLL` or its mastering display, 1000 nits otherwise),
  converts BT.2020 to BT.709 and encodes with a gamma of 2.4: what a video that isn't HDR has. Without it
  the picture is gray and pale. `tests/jsunittest/AV/colors-pq.mp4` checks its numbers.
- A frame of the pool is "used" (`m_FrameUsed`, under `m_FramesLock`) from the time the decode thread picks it until
  the main thread has drawn or dropped it. The buffer of frames is only read under this lock, a flush included.
  Each display timer gets its `TimerItem`: all are known until they fire, so none outlives the video.

## Skia

The sources are the `chrome/m159` branch with one patch (`patch/skia_tokenizer.patch`, see the text below). Include its
headers from its root (`"include/core/SkCanvas.h"`).

- `cmake/skia/config/include/config/SkUserConfig.h` replaces the file of the same name of Skia, for both Skia and nidium: an
  option that changes the public headers goes there, not in the `CMakeLists.txt` files.
- Ganesh is built with its OpenGL backend and its Metal one on macOS (`SK_METAL`), its Vulkan one on Linux (`SK_VULKAN`,
  with the Vulkan Memory Allocator): the same Skia API for all.
- `NIDIUM_METAL` (macOS only, and the default there) builds a frontend without
  any OpenGL context: `Graphics::MetalContext` (Objective-C++ behind a C++ header) owns the device, the queue and
  the layer of the window. The images of the window are IOSurfaces (2 or 3, 4 at most): each frame draws straight in
  one the window server doesn't use anymore (`SkiaContext::useNextWindowSurface()`), then gives it to the layer as
  its content (`UIInterface::present()`). Nothing waits for the display, as with OpenGL: the drawables of a
  `CAMetalLayer` aren't used, `nextDrawable` blocks the loop (2.5 ms per frame on average at 120 Hz). The last image
  stays the surface of the root canvas until the next frame, so the window can be read back (`readScreenPixel()`).
  The IOSurfaces of WebGL and of the video frames are wrapped as
  textures of Metal (`MetalContext::WrapIOSurface()`). `Context::getGLState()` and the `m_GLState` of the contexts
  are null in such a build, and nothing may call OpenGL: it has none at all, as iOS (since 2026-12-21, upstream's
  `f5e59160`). `GLContext.cpp` and `GLState.cpp` aren't built, `NIDIUM_GL_CALL` only logs, `GLHeader.h` takes the
  OpenGL ES headers of ANGLE for the types and the names, and `OpenGL.framework` isn't linked. A raw `gl...()` call
  such a build reaches is then a link error: what calls OpenGL is under `#ifndef NIDIUM_METAL` (or
  `NIDIUM_WINDOW_RENDERER`), or after the `return` a Metal build takes first. `MetalContext::Create(layer, view)`
  draws in a layer it's given and only asks AppKit under `TARGET_OS_OSX`: the view is the one SDL makes
  (`SDLUIInterface::createWindowNow()`, which also destroys it). `setHost()` moves the layer into another one
  (a scene of iOS that was connected again), and the layer takes the size of its host at each image: AppKit
  makes it follow, UIKit doesn't. What names an IOSurface includes `<IOSurface/IOSurfaceRef.h>`, the header
  both systems have.
  What the frame and the window ask `MetalContext` (the next image, what changed, present, read back) is the
  interface `Graphics::WindowRenderer`, for another backend to have it: what is there because the window isn't
  drawn with OpenGL is under `#ifdef NIDIUM_WINDOW_RENDERER`, what is about Metal, IOSurfaces or ANGLE on Metal
  (`ShaderLayer`) under `#ifdef NIDIUM_METAL`.
  OpenGL is what Linux has by default, so it must keep building and working on macOS too. After changing what draws, also
  build and run the frontend tests of the OpenGL one, next to the default build: `cmake --preset release -B build/gl
  -DNIDIUM_WEBGL_ANGLE=OFF -DNIDIUM_SERVER=OFF -DNIDIUM_BIN_DIR=$PWD/bin-gl` (everything on the OpenGL of the system,
  as on Linux: `NIDIUM_METAL` is then off by default), and the one with `-DNIDIUM_METAL=OFF` alone (Skia on OpenGL,
  WebGL through ANGLE). A build directory configured before Metal was the default keeps `NIDIUM_METAL=OFF`
  in its cache: `cmake --preset release -UNIDIUM_METAL`.
  The shader (or the deformed vertices) of a 2D canvas is then a `Graphics::ShaderLayer`: a GLES program run by ANGLE
  in its own context, which draws the texture of the Skia surface of the canvas (used as it is: an EGL image of the
  Metal texture, ANGLE is created on the device of Skia) in an IOSurface that the compositor draws as the image of
  the canvas (`Canvas2DContext::composeImage()`), like a WebGL canvas. Skia and ANGLE have each their queue of
  commands: Skia signals a shared event once the canvas is drawn (`MetalContext::SignalWhenDrawn()`) and ANGLE waits
  for it on the GPU (`ANGLEContext::waitEvent()`); the other way, `ANGLEContext::flush()` waits until the commands
  are scheduled. A canvas that wasn't drawn again (`SkSurface::generationID()`) needs neither, and one whose program
  didn't change either keeps its image. Vertices moved out of the canvas (`setVertexOffset()`) make the IOSurface
  bigger than the canvas, by steps of 64 pixels on the sides that need it: `composeImage()` then gives where the
  image starts (`Composed::origin`). Difference with OpenGL: `u_opacity` doesn't exist (Skia applies the opacity).
  A shader that reads what the window shows under its canvas (`n_backdrop`, `n_BackdropCoord`, `n_BackdropRect`,
  and `{ backdropMargin }` of `attachFragmentShader()`: the film look of `demos/showcase/reel`, the glass of the
  HUDs) gets it there too since 2026-12-21 (it was black: the Reel demo was a black window on a Mac). OpenGL copies
  the framebuffer just before it draws the canvas; here the image of such a canvas can't be made when the frame
  lists what it shows, so it's a late image (`CanvasContext::Composed::late`, `lateContent()`, `lateReads()`,
  `composeLate()`): the frame knows its size, where it reads (`Composed::reads`) and a number for what is drawn
  there before it (`underOf()`, what the backdrop of a `BackgroundEffect` has too), and has it made when the
  canvas is drawn, once what is under it was. Skia copies that part of the window, upside down as OpenGL has its
  textures, in a surface of the layer, ANGLE copies it in a texture of its own to make the mipmaps
  (`texture2D(n_backdrop, uv, bias)` is a blur), and the copy is kept with its number: a program run again over
  the same backdrop reads nothing, and a part of the window that draws a canvas which has to read again is
  enlarged to all it reads, as for an effect. The edge of the backdrop is repeated out of it
  (`_nm_backdrop2D()`: `setShader()` rewrites the reads of `n_backdrop`, the `texture2D()` of the prologue gives
  nothing out of a texture). A canvas that is rotated reads the rectangle that holds it. Tests: "Canvas shader,
  n_backdrop" of `CanvasPixels.js`, also with `NIDIUM_VERIFY_REDRAW=1`.
  The images of the window keep what was drawn in them: a frame only draws what changed (see the frames, in
  Architecture).
- `NIDIUM_VULKAN` (Linux only, off by default, with `-DNIDIUM_WEBGL_ANGLE=ON` or `-DNIDIUM_WEBGL=OFF`) builds a frontend that draws with Vulkan 1.1:
  for a GPU without OpenGL 3.2, and to draw only what changed. `Graphics::VulkanContext` is its `WindowRenderer`. Skia
  draws in an image of ours and `present()` copies what changed in it to the next image of the swapchain, which
  keeps what it had (`clipped` is false): an image of the swapchain can't be read once presented
  (`readScreenPixel()`), and getting one waits for the display. A window that isn't displayed gives nothing back, and
  Mesa on Wayland then waits in `vkQueuePresentKHR()` without end: nothing is presented to a window SDL says is hidden,
  nor before the display took the frame before (`VK_KHR_present_wait`, `canPresent()`); what wasn't presented is
  (`presentPending()`, asked at each tick), and after a second without an answer through a new swapchain (a compositor
  whose output is off drops frames without saying). Check a change there with a window hidden, minimized, and the
  display off (`wlopm --off`), on Wayland and X11. The copy costs the GPU when the whole window changes, and the
  processor for each of its rectangles where the driver makes a job of the GPU of each (v3dv: some 11 calls of the
  kernel and 3 mappings): over `kMaxCopies` (4) rectangles, what holds them all is copied as one. SDL
  loads the library and gives the functions, nothing links with it. Not there: the shaders and the
  vertices of a 2D canvas (`attachFragmentShader()` throws): `ShaderLayer` is for Metal.
  Without a window system (`SDL_VIDEODRIVER=kmsdrm`) the window is the display (upstream's `4519024f`, here since
  2026-12-19, never built on this fork: `NIDIUM_VULKAN` is off in the CI): it has its size whatever the application
  asks (`UIInterface::hasFixedSize()`: `setWindowSize()` and what makes it resizable do nothing, the root canvas
  keeps the size of the display), and what the display had (the picture of a boot) stays until the files of the
  application are loaded and a frame was drawn since (`m_Held`, `Context::isApplicationReady()`, set by
  `JSWindow::onLoaded()`), 10 s at most. `NIDIUM_TURN=90`, `180` or `270` shows the window turned by these
  degrees, counterclockwise, for a panel mounted on its side that no compositor turns: everything is laid out
  and drawn upright (`m_Width` and `m_Height` are the ones of the picture), and two places know,
  `VulkanContext::present()`, where Skia draws what changed, turned, in the image of the swapchain in the place
  of the copy, and `SDLUIInterface::turnEvent()`, which turns the events of the mouse and of the fingers before
  they are handled. Upstream only tried 90.
  WebGL 1 and 2 are ANGLE there too (`NIDIUM_WEBGL_ANGLE`, the generated bindings), with its OpenGL backend on the
  OpenGL ES of the system, which `cmake/angle` builds on Linux (`libangle_gl.a`; it loads `libEGL.so.1` when a
  display is made, the "surfaceless" one of Mesa: no window, no X11 nor Wayland). What an IOSurface is on macOS is a
  `VulkanContext::SharedImage` here: an image of the device of the window exported as a dma-buf, in a layout of
  memory (a DRM modifier) both sides have, that ANGLE imports as an EGLImage and Skia as a texture (of the
  "external" kind: clamped, no mipmaps). ANGLE can't have it as its framebuffer 0, which is a pbuffer with the
  samples, the depth and the stencil: `ANGLEContext::resolve()` copies what was drawn to the image when it's shown,
  with the state of the application put back (the framebuffers, the scissor), for which the context has two
  extensions WebGL doesn't (`GL_OES_EGL_image`, `GL_ANGLE_framebuffer_blit`). Nothing waits: Vulkan reads after
  OpenGL ES drew because the kernel orders what is done with a dma-buf (implicit synchronization, checked with the
  V3D driver; a driver without it would need fences). Differences with macOS: a drawing buffer stops at what the GPU
  has (`ANGLEContext::MaxSize()`, 4096 on a small one), a stencil buffer comes with a depth buffer (Mesa has no
  config without), a uniform the driver optimizes out has no location, and `getContext()` is null on a device that
  can't export an image (llvmpipe: the WebGL tests need a GPU).
  After a change, run the frontend tests with the validation layers, synchronization included: they see what the
  tests don't (`VK_INSTANCE_LAYERS=VK_LAYER_KHRONOS_validation
  VK_LAYER_ENABLES=VK_VALIDATION_FEATURE_ENABLE_SYNCHRONIZATION_VALIDATION_EXT`). Known there: an overlap reported
  in the textures Skia makes of the 10 bits videos (`VUID-vkCmdCopyBufferToImage-pRegions-00173`, llvmpipe).
  The tests that fail are the ones of the shaders of a canvas, and the ones after them that find what they left.
- Images are decoded by CoreGraphics on macOS (`Image::CreateFromEncoded`) and PNG are encoded by it
  (`cmake/skia/SkPngEncoder_CG.cpp`). On Linux Skia has the codecs of the libpng, libjpeg-turbo and libwebp
  nidium builds (no GIF), its fonts are the ones of fontconfig read by FreeType, and its OpenGL functions come from GLX.
- An `Image` is decoded by a worker before its `load` event (`JSImage::DecodeTask()`: the pixels and their
  mipmaps, so that the first `drawImage()` only uploads them), within a budget of 256 MB of decoded pixels for
  the process (`kPinnedBudget`, given back when the `Image` goes or gets another `src`). Over it an image stays
  lazy, decoded by its first draw, as all were. `image.src = null` gives the
  pixels back at once: what reads pictures only to make textures of them does it, or the next ones are decoded by
  the frame that uploads them. A file whose header reads and whose data is cut gives `error`
  when it's decoded there, and `load` when it's over the budget.
- Text: `Graphics::Paragraph` is the rich text of Skia (skparagraph: styles, line breaking, bidi, fonts with fallback,
  placeholders, shaped by HarfBuzz), exposed to JS as `Paragraph` and `TextStyle` (`Binding/JSParagraph.cpp`,
  documented in `docs/JSParagraph.cpp.py`, tested by `tests/jsunittest/Paragraph.js`). `ctx.drawParagraph()` draws
  one, and `canvas.setMeasure(paragraph)` makes it the measure function of the Yoga node of a canvas, which must be a
  leaf: the height of a text is known during the layout, and its first baseline is the one of the canvas.
  The 2D context keeps its own text functions (`fillText()`, `measureText()`: one font, no shaping). When it
  names no font, a generic family (`sans-serif`, `serif`, `monospace`, `system-ui`) or a name the system doesn't
  have, its font is the one `TextLayout::ResolveTypeface()` gives (`SkiaContext::updateTypeface()`, since
  2026-12-21: macOS answered Helvetica for a regular "sans-serif", and Helvetica Neue for the other faces).
  A font another system comes with gets the one of this system that is the same kind
  (`TextLayout::FamilyLike()`: "Consolas" is Menlo on a Mac, "Menlo" Consolas on Windows, "Georgia" a serif
  where it's missing), for the 2D context, the paragraphs and the display tree: an application lays out columns
  with the monospaced font it names (`demos/audio/tracker`, the code of `demos/starters/ide`), and the default
  font isn't one.
  - Offsets are UTF-16 code units, as in JS. Skia only gives the geometry of whole characters (grapheme clusters: an
    emoji made of several, a letter and its accent): a range that cuts one has no rectangle. `Paragraph::cluster()`
    gives the character of a code unit, `caret()` uses it, and `offsetAt()` (the offset at a point) gives a side
    of the character there: Skia answers with code units (between an emoji and its variation selector).
  - The lines Skia gives are wrong after a last line break (the empty line that follows has the range of the
    one before): use `Paragraph::lines()`, which `caret()` and the `lines()` of JS do.
  - A paragraph that was laid out, drawn or asked for something is built: what is added after is ignored until
    `begin()`. `layout(width)` does nothing for the width it already has, so call it before reading any geometry
    (the measure function may have laid it out for another width since).
  - On macOS the boundaries (lines, words, graphemes) come from CoreFoundation (`SK_UNICODE_APPLE_IMPLEMENTATION`)
    and only the bidi files of ICU are compiled, from the ICU that comes with V8 (`third_party/icu/source` of
    its checkout, the ICU of Chromium, which the build files of Skia itself take; `ICU_SRC` in
    `cmake/Dependencies.cmake`): the SDK has no ICU headers. The patch: Skia created a
    `CFStringTokenizer` for each paragraph, which loads these rules each time (20 us, three quarters of the layout
    of a short text); each thread now keeps one per kind of boundary.
  - The fonts are one `FontCollection` for all the paragraphs (`Paragraph::Fonts()`): the ones loaded with
    `document.loadFont()` first, by their name, then the ones of the system, which also give the characters a font
    doesn't have. A style that names no family gets "Helvetica Neue" on macOS: CoreText knows no "sans-serif", and
    without a default each character would get the font the system finds for it alone.
  - On Linux they come from the ICU of the system (`SkUnicodes::ICU`), which `cmake/skia/SkUnicode_icu_runtime_linux.cpp`
    loads when the first paragraph is made (`libicuuc.so`, or the library of a version, and the symbols with
    their suffix). The headers are the ones of the ICU that comes with V8, for the types only. Nothing is
    linked to the system's, and the ICU V8 has in the executable keeps its own symbols: the two never mix.
- WebGL has two implementations, chosen when building (`NIDIUM_WEBGL_ANGLE`): see the WebGL section.
- With OpenGL, WebGL canvases have their own GL context, and Skia expects its own to be current whenever it's used, GC included.
  `GLContext::iface()` therefore wraps every GL function given to Skia to first switch the context. The list is in
  `GLInterfaceFunctions.inc`; `GLContext.cpp` doesn't compile if it doesn't match the one of Skia after an update.
- nidium's own GL calls use `NIDIUM_GL_CALL*`, which switches the context too. After changing the state of the main context,
  call `SkiaContext::resetGrBackendContext()`. A `GLState` (the vertex array, the buffers and the program a canvas is
  composed with: the one of each WebGL canvas, of each 2D canvas with a shader) has its objects in the main context
  whatever context it has, and tells Skia itself when it's made, changed or destroyed (`MainContextChanged()` in
  `GLState.cpp`): that happens at any time, the collector destroys them, and Skia then drew the next frame with
  the buffer of a state that was gone (the driver of NVIDIA read a null address).
  `NIDIUM_V8_FLAGS=--expose-gc` gives scripts a `gc()` that runs the finalizers before it returns: what a
  finalizer breaks is then seen at once.
- Big paths are drawn by the CPU (0.2ms each) unless the surface supports multisampling, which needs ~40 bytes per pixel. Every
  element is a canvas, so it's only enabled for the ones that draw a lot of them, see `SkiaContext::updateMultisampling()`.
- The path of a canvas (`m_CurrentPath`) is in device pixels: points are transformed when they are added. Reset the matrix
  before using it.
- What `save()` must preserve goes in `_State`.
- A canvas given to `drawImage()` is drawn in its own units (its points, or the pixels of a surface it was
  given a size for), and so is the part the form with nine arguments takes, as for an `Image` (since
  2026-12-21: both were in pixels of the surface, twice too big with 2 pixels per point).
- `Graphics::TextLayout` (`Binding/JSTextLayout.cpp`, used by `<ui-rich-text>`) lays out paragraphs of styled runs
  in frames (columns) around exclusions (rectangles, ellipses, paths) and draws them on a `SkiaContext` (a friend:
  it calls `willDraw()`). Moving an exclusion lays out again only the lines it touches; `RichText.js` checks that an
  incremental layout gives the same lines as a full one. A paragraph is shaped by HarfBuzz (`Graphics::TextShaper`,
  `TextLayout::shape()`: runs of one font, one script and the same `features`; a cluster without glyph is shaped
  again with a fallback font). Everything but the glyphs stays per code point (a "slot": styles, carets, line
  breaks, advances), the glyphs of a cluster belong to its first slot (`glyphStart`) and its advance is shared by
  the slots a caret stops at. Left to right only, no bidi; `NIDIUM_NO_TEXT_SHAPING=1` gives one glyph per code
  point, to compare.
- A stroke (`stroke()`) is drawn with the transform of the time it's drawn, as in HTML: its width and its dashes
  (`setLineDash()`, `lineDashOffset`: a path effect of the paint of the strokes, saved with the state) are scaled
  by it, while the points keep the transform they were added with (`drawCurrentPath()` brings the path back to the
  units of the context). Before December 2026 the width only had the ratio of the display.
- A shadow is in the units of what casts it and isn't changed by a transform: the one of a 2D context
  (`shadowOffsetX`, `shadowOffsetY`, `shadowBlur`: `drawWithShadow()` and `drawImageWithShadow()` scale them by the
  ratio of the context) and the one of a box nidium paints (`CanvasHandler::paintBox()`, whose `boxAround()` has
  the same numbers). Until 2026-12-21 the first was in pixels of the display, and so was the offset of the
  second: with 2 pixels per point they were half as far, and the two didn't give the same pixels.
- `window.devicePixelRatio` is the ratio of the display (it was always 1): what a standard application sizes the
  bitmap of a `<canvas>` with.

OpenGL (compositor & WebGL):

- `Graphics/GLHeader.h` only declares the core profile. Set the attributes of the context after `SDL_Init()`, SDL ignores them before.
- Write the shaders in the GLSL of WebGL and compile them with `CanvasContext::TranslateAndCompileShader()`.
- ANGLE prefixes what a shader declares with `_u` (`uniform sampler2D texture` is valid in WebGL, `texture` is a function
  for OpenGL). Give the names to OpenGL through `ShaderMappedName()` and translate the ones it returns with
  `ShaderOriginalName()` (`Graphics/ShaderNames.h`), as `JSWebGLLegacy.cpp` does. A lookup with the plain name returns -1 silently.
- The translator only has the 1.50 core and later outputs. To update ANGLE: change the commit in `cmake/Dependencies.cmake`,
  and fix the lists of `cmake/angle/CMakeLists.txt` if CMake complains (they follow the `translator` target of `BUILD.gn`).
- What WebGL has but not the core profile is emulated in `JSWebGLLegacy.cpp` (luminance & alpha textures, some parameters).
- A canvas drawn with `preComposeOn()` (`Canvas2DContext::drawTexture()`) is sampled with the parameters of
  its texture: Skia leaves the sampler it last drew with on the unit, which wins over them, so it's unbound
  for the draw. Nothing is put back, and nothing is asked to the driver around a uniform either
  (`AutoGLProgram`): Skia is told that everything changed after each such canvas
  (`resetGrBackendContext()` in `Context::frame()`), and of the program after a uniform. A 2D canvas with a shader has a
  transparent border (what its shader reads out of the canvas is nothing), a WebGL canvas is clamped to its
  edge (one that is stretched would fade along its sides). In the shader of a 2D canvas `gl_FragCoord` is
  relative to the canvas, from its bottom left corner, in pixels, as with Metal (`getCoopFragmentShader()`
  defines it; from 2017 to December 2026 it was the one of the window).
- An asynchronous test is reported once what called its `next()` returned (`TestsRunner._endTest()`, since
  2026-12-19): one that ends itself while it cleans up after a failed assertion (`finally { next(); }`) is
  still failed by the exception that follows. Before, the runner printed such a test as a success and only
  logged the exception: three tests of `CanvasPixels.js` hid the two bugs above on the OpenGL builds that
  way, and one of `NSS.js` a difference of pixels for eight days. A count of tests that all pass says nothing
  of a line `Uncaught` in the log: look for them.

To update Skia: change the commit in `cmake/Dependencies.cmake`, fix the lists of `cmake/skia/CMakeLists.txt` if CMake complains, then
compare the rendering of a few apps, not only the tests.

## Graphite and Direct3D 12 (since 2026-12-29)

`NIDIUM_GRAPHITE` has Skia draw with Graphite, its other GPU backend, in the place of Ganesh. `SkiaGPU.h` is what
nidium calls for both (the context, the submissions, a surface, an image of a texture): what is only in one of them
stays behind it. `Graphics/GraphiteContext` and `Graphics/GraphitePipelines` are what Graphite asks of who uses it.

- **Windows: `NIDIUM_D3D12`, the default since 2026-12-29** (`-DNIDIUM_D3D12=OFF` is OpenGL, which must keep building
  and working: what the other sections say of OpenGL on Windows is about that build). A build directory configured
  before keeps OpenGL: `cmake --preset release -UNIDIUM_D3D12 -UNIDIUM_GRAPHITE -UNIDIUM_WEBGL_ANGLE`. It implies `NIDIUM_GRAPHITE`,
  `NIDIUM_WEBGL_ANGLE`, `NIDIUM_DAWN`, `NIDIUM_WINDOW_RENDERER` and `NIDIUM_NO_OPENGL` (a raw `gl...()` call is a link
  error, as with Metal). Its Skia and its ANGLE are other libraries, in directories of their own of `build/deps`: both
  builds share the directory. `document.getFrameStats().renderer` tells which one runs (`"direct3d12"`, `"opengl"`,
  `"metal"`, `"vulkan"`).
  - `D3D12Context` is its `WindowRenderer`. Graphite draws through a device of Dawn in one texture that keeps the window;
    what changed is copied to a swap chain of DirectComposition (the backdrops, the windows without frame). The
    texture is made by us and given to Dawn by a handle: what Dawn has for a resource as it is needs its unsafe API.
  - WebGL is ANGLE on a device of Direct3D 11 (so WebGL 2 with the generated bindings), a WebGPU canvas has its own
    device of Dawn, the videos the one of their decoder. They share textures (`SharedImage`), and fences order them:
    the GPU waits, never the processor.
  - The driver of NVIDIA can leave a query of Direct3D 11 without an answer: a sync object of WebGL 2 is answered by
    a fence (`D3D12Context::DrawnValue()`, `IsDrawn()`), not by ANGLE.
  - A device that is lost (a driver that is updated or that crashed; since 2026-12-29) is made again, and the window
    shows what it did some 300 ms later (`UIInterface::recoverDevice()`, asked at each tick: everything that has
    something of it lets it go, then has it again). What draws with the GPU needs both halves:
    `CanvasContext::loseGraphics()` and `remakeGraphics()`, `DropDevice()` and `DeviceRestored()` (ANGLE, WebGL,
    WebGPU, the videos). Nothing of the old device may be drawn by the new one: Dawn doesn't check here, and the
    process ends in `TextureViewBase::GetTexture()` (`NIDIUM_DAWN_VALIDATION=1` says what it was). So a record that
    draws a picture of the GPU says so (`SkiaContext::willDrawTexture()`): it's emptied, as a canvas that has a surface
    is, and both get a `paint` event. A canvas drawn once, out of `paint`, stays empty then.
    WebGL loses its contexts as on the web (`webglcontextlost`, which has to be prevented to be restored), WebGPU
    settles `device.lost` ("unknown"), a video shows its picture again. `window._systemEvent("devicelost", 0)` loses
    the device for good, for `tests/jsunittest/DeviceLost.js`: run it after a change here, with the validation too.
  - Direct3D 12 makes no other device for an adapter while anything refers to the one that was lost ("The device that
    was lost still has 13 references": the recovery is then tried each second). `patch/dawn_d3d12_lost_device.patch`
    has Dawn give back all it has when its device is destroyed. **In a checkout whose dependencies are frozen**: delete
    `build/deps/.stamp/dawn.build` and `dawn.fetch`, then configure.
  - `UIInterface.cpp` is in the core library: `NIDIUM_AUDIO_ENABLED`, `NIDIUM_SVG` and `NIDIUM_WEBGL_ENABLED` aren't
    defined there, and what is under them is silently left out. `Frontend/Context.cpp` has them.
- **macOS: `-DNIDIUM_GRAPHITE=ON`**, on Metal without Dawn. Written on Windows, **not built yet**.
- Small paths (under 64 pixels) are drawn by the processor in an atlas, for the smoothness of their edges, the others
  with 4 samples. `patch/skia_graphite_small_paths.patch` has Skia draw them whole when a part of the window clips
  them: their pixels were others otherwise, and a part drawn again showed.
- A border and the background under it have pixels that differ from the ones JS paints by 7 of 255 at most (8 are
  allowed there by `NSS.js`, with this renderer only).
- `NIDIUM_NO_PRECOMPILE=1` compiles no pipeline in advance, `NIDIUM_GRAPHITE_PIPELINES=<file>` keeps the ones a run
  needed, `NIDIUM_GRAPHITE_LABELS=1` and `NIDIUM_DAWN_VALIDATION=1` are to debug, `NIDIUM_GRAPHITE_THREADS=<n>` compares.
- Measured on the RTX 4090 (hidden windows): the window is there 68 ms after the process starts instead of 133 (no
  driver of OpenGL to load); `demos/perf` has the same frames per second; the wall of 30 videos 154 instead of 157,
  with its videos closer to each other. Sending a frame costs 0.1 to 0.7 ms more of the main thread.
- After a change of what draws, run the frontend tests on both builds, with `NIDIUM_VERIFY_REDRAW=1` too:
  `cmake --preset release -B build/gl -DNIDIUM_D3D12=OFF -DNIDIUM_SERVER=OFF -DNIDIUM_BIN_DIR=<root>/bin-gl`
  (with `NIDIUM_DEPS_FROZEN=ON` in the checkout that has it). `tests/webgl` has its own expected files there.

## WebGPU (work in progress, December 2026)

`NIDIUM_WEBGPU` (macOS and Windows, on by default there) adds WebGPU with Dawn, on Metal on macOS and on
Direct3D 12 on Windows (since 2026-12-18): the API of the specification, canvases with a `webgpu` context, and
three.js drawing with its WebGPU renderer (a test target). Everything but what a canvas shows
(`Graphics::GPUSwapChain`, one file per platform) is the same code. A build directory configured before has
`NIDIUM_WEBGPU=OFF` in its cache: `cmake --preset release -DNIDIUM_WEBGPU=ON`. Not on Linux: it needs the
Vulkan backend of Dawn and a swap chain (the roadmap).
See the [WebGPU milestones and remaining work](obsidian/Nidium/Roadmap/MasterRoadmap.md#phase-5--webgpu-on-dawn).

- `__nidium__.gpu` is the `GPU` object (what `navigator.gpu` is on the web), and the classes and constants of
  the specification are globals (`GPUDevice`, `GPUBufferUsage`, `GPUValidationError`...). Only in the main
  context, not in the threads. The instance of Dawn is made the first time an adapter is asked.
- **The bindings are generated** when nidium is built, by `tools/webgpu/generate.py`, into
  `build/<preset>/src/gen/Binding/JSWebGPUGenerated.{h,cpp}`, from two files that come with Dawn:
  `third_party/gpuweb/webgpu.idl` (the interface of the specification: what JS sees) and `src/dawn/dawn.json`
  (the C API of Dawn, the file its own headers are generated from). `tools/webidl/idl.py` parses the Web IDL the
  specification uses, and stops on what it doesn't know. The two descriptions are paired by their names
  without case, spaces nor dashes (`canon()`) and by their types.
  - `tools/webgpu/rules.py` has everything that isn't deduced: what is written by hand (`CUSTOM`,
    `CUSTOM_MEMBERS`, `HANDWRITTEN`), what is left out and why (`IGNORED*`, `UNSUPPORTED*`: these throw), the
    names that differ (`MEMBER_PATHS`, `TYPES`). Something of the IDL without a pair and without a rule stops
    the generation with its name, and so does a rule nothing used: after an update of Dawn, the build says what
    changed. `NIDIUM_WEBGPU_NOTES=1` prints what was left out silently (limits Dawn doesn't have).
  - What is generated: `ToEnum()`/`FromEnum()` for each enum (the spellings of the IDL, sorted), a
    `From_<Dictionary>()` function per dictionary (it starts from the `_INIT` macro of Dawn, sets the defaults
    of the IDL, throws a `TypeError` that names the member), and a class per interface
    (`JSGPUBuffer : GPUObject<JSGPUBuffer, WGPUBuffer>`: the handle, the label, the natives).
  - `JSWebGPURuntime.h` is what the generated code and the code written by hand share: the conversions of Web
    IDL (`ToInt<T>()` with `[EnforceRange]` and `[Clamp]`, sequences from anything iterable, the dictionaries
    that are also lists like `GPUExtent3D`), `Scratch` (the memory of what a call converts, freed when it
    returns, and the roots of the objects it refers to), `GPUObject`.
  - `JSWebGPU.cpp` has what is written by hand: a method listed in `CUSTOM` is declared by the generator and
    implemented there (`JSGPUBuffer::JS_mapAsync()`). `JSWebGPUScript.h` is JS: the error classes and
    `GPUUncapturedErrorEvent`, which are plain classes of the specification with nothing native.
  - `types/webgpu.d.ts`, the TypeScript declarations, is written from the same IDL and the same rules by
    `python3 tools/webgpu/declarations.py`: run it after an update of Dawn, and commit what it writes.
  - To add what the IDL has and the binding doesn't: remove its rule and see what the generator says; write it
    by hand only if it can't be deduced.
- Promises: a method that returns one gives Dawn a `Request` (the promise as a root) with a callback in
  `AllowProcessEvents` mode: Dawn only calls it from `wgpuInstanceProcessEvents()`, which a timer of 1 ms runs
  while a request waits (`Events`, under a `JSAutoEntry`: the reactions run when it returns), and never
  otherwise: an application that awaits nothing has no timer. What Dawn has to tell without a request (a
  device lost by `destroy()`, an error no scope caught) calls `Events::Kick()`.
- A device of Dawn belongs to the thread of the loop (it's built without `ImplicitDeviceSynchronization`).
  The finalizers of the classes run there. The only thing freed elsewhere is the ArrayBuffer of a mapped
  range (`getMappedRange()`: external memory, the one of the buffer, with a reference of it): its reference
  is given to the loop to release (`Buffer_ReleaseRange()`).
- What Dawn asks its host for is `Binding/WebGPUPlatform.cpp` (since 2026-12-22): the threads that compile
  pipelines, one per core but one, 2 to 8 (2 by default in Dawn; `NIDIUM_WEBGPU_THREADS=<n>` says another number), and
  the time each step of a compilation takes, on stderr with `NIDIUM_WEBGPU_DEBUG=1` (`Metal.newLibraryWithSource.CacheMiss`
  is the compiler of Metal: a count and a sum over all the threads). Metal keeps what it compiled in the caches of the
  application: `devicectl device copy to --remove-existing-content true` empties the whole container on a phone, what
  the user kept there too, and the next start is a first one.
  What was compiled is kept from one run to the next (since 2026-12-22, `ShaderFiles`, on every platform: Dawn's
  `CachingInterface`, whose keys have the source, the version of Dawn and the GPU): a file per shader and per
  pipeline in `webgpu/` of the cache directory of the user, 128 MB in all. FXC takes tens of seconds for a long
  shader on Windows, so it's for the first run only; `NIDIUM_NO_SHADER_CACHE=1` leaves it out, to time what
  compiling costs. The files are the ones of `Core/CacheFiles`, which the code cache of V8 has too.
  An application asks for all its pipelines at the start, with `createRenderPipelineAsync()`, together: one asked after another waits
  for it, and one made by `createRenderPipeline()` stops everything meanwhile.
  An application that goes (`document.run()`, the back button, a reload) leaves requests Dawn answers later, while
  the next one runs: `JSWebGPU::Shutdown()` ends them before the engine goes (`Request::ended()`, which each callback
  asks first; what Dawn gives is released). Until 2026-12-22 that ended the process (`tests/replace/run.sh`).
- Errors: what the conversions refuse throws a `TypeError` at once; what Dawn refuses (validation) goes to
  the error scopes, then to the `uncapturederror` event of the device, then to the console
  (`WebGPU: ...`). The label of an object is in the messages: set them.
- Canvases: `canvas.getContext("webgpu")` gives a `GPUCanvasContext` (`Binding/JSWebGPUCanvas.cpp`, written
  by hand; a `CanvasContext` of mode `CONTEXT_WEBGPU`), for the canvases of nidium and the `<canvas>` of the
  DOM, where `navigator.gpu` is the `GPU` object.
  - What a configured canvas shows is a `Graphics::GPUSwapChain`. On macOS: two IOSurfaces, each imported in Dawn as
    shared texture memory (the device gets the `SharedTextureMemoryIOSurface` and `SharedFenceMTLSharedEvent`
    features of Dawn when it's asked for, without listing them: they have no name in WebGPU).
    `getCurrentTexture()` begins an access to the surface that isn't shown and gives its texture
    (`acquire()`), the same one until the frame. The frame (`composeImage()`) ends the access
    (`present()`), waits until Metal has scheduled its commands (`wgpuInstanceWaitAny()` on the fence, 500 ms
    at most; the instance has `TimedWaitAny` for this), destroys the texture and gives the surface to Skia as
    an image (`Graphics::IOSurfaceImage`, also what `ANGLEContext` shows its surface with): a texture of
    Metal, or a rectangle texture of OpenGL. Nothing is copied, and a canvas nothing was drawn in is the
    same image (`Composed::content`), so it costs no frame.
  - Formats: `bgra8unorm` (the preferred one), `rgba8unorm`, `rgba16float`; anything else is a `TypeError`.
    Alpha modes: `opaque` (the default: the alpha of the texture is read as one, with a view of Metal whose
    alpha is swizzled, or a color type of Skia without alpha with OpenGL; `kOpaque_SkAlphaType` alone isn't
    enough, Skia still blends) and `premultiplied`. `colorSpace` and `toneMapping` are kept and given back
    by `getConfiguration()`, nothing more.
  - With OpenGL, `CGLTexImageIOSurface2D()` refuses the surfaces whose bytes are RGBA, and Skia has no
    opaque type for 16 bits floats: these two are read by the CPU and given to Skia as a picture
    (`IOSurfaceImage::copy()`, once per image drawn). `bgra8unorm` is never copied.
  - A texture nothing was drawn in is cleared (the surface is zeroed by the CPU). A canvas that is
    configured and has no image yet tells the frame it has nothing to show (`Composed::empty`): it isn't
    a canvas to draw directly (`preComposeOn()`).
  - On Windows (`Graphics/GPUSwapChain_win.cpp`) Dawn draws with Direct3D 12 and Skia with OpenGL, and what
    they have in common is Direct3D 11. A device of ours, on the adapter of the device of Dawn
    (`dawn::native::d3d::GetDXGIAdapter()`), makes a texture shared by a handle of NT, which Dawn imports as
    shared texture memory (the `SharedTextureMemoryDXGISharedHandle` and `SharedFenceDXGISharedHandle`
    features). One texture for every image: `present()` ends the access and waits for the fence of the queue
    of Dawn (opened by Direct3D 11, 500 ms at most: until the GPU drew, not until it's scheduled), and
    `image()` makes an image of Skia of what was drawn. Direct3D 11 copies the texture in a second one,
    which OpenGL has through `WGL_NV_DX_interop2` (not the first: the driver of NVIDIA refuses a texture that
    has a handle of NT, `ERROR_OPEN_FAILED`, and Direct3D 12 opens no other), and Skia copies that one in a
    texture of its own while it's locked, as for the frames of a video. An opaque canvas gets its alpha of
    one in that copy (a runtime shader). The texture is read by the CPU instead (a staging texture, then a
    picture Skia uploads) without the extension, with `NIDIUM_NO_DX_INTEROP=1`, for the first image of a swap
    chain (the one OpenGL sometimes reads black, as for the videos), and when the next texture is asked
    before a frame took the image. `present()` only uses Direct3D: JS calls it when it resizes a canvas,
    where OpenGL and Skia can't be used. A swap chain presented without anything drawn shows a picture of
    zeros. `NIDIUM_WEBGPU_DEBUG=1` prints how each image got to Skia.
  - Size: the texture has the size of the bitmap of the canvas. A canvas of nidium gets its size from the
    layout, during the frame and after the `requestAnimationFrame()` callbacks: what was drawn before is
    presented and stays shown (`m_Previous`, at the size it had) until something is drawn at the new size.
    On this fork a size the application sets (`canvas.width = 30`) is the one of the context at once
    (`CanvasHandler::resizeContextNow()`), so its next texture has it. The
    `<canvas>` of the DOM has the size its `width` and `height` say, at once.
    `getContext("webgpu", { pixelRatio })` (since 2026-12-22) gives a canvas of nidium another number of pixels
    per point than the display, as WebGL has it; without it, the ones of the display.
  - A device that is destroyed, a context that is configured again or dropped with a texture that waits:
    all tested (`canvas of a device that is destroyed`, `canvases that are dropped`).
- Pictures as textures: `queue.copyExternalImageToTexture()` (by hand in `JSWebGPU.cpp`) takes an `Image`,
  a canvas with a 2D or a WebGL context, or pixels as an `ImageData` has them (`{ data, width, height }`).
  The pixels are read by the CPU (`ReadExternalImage()`), written in a temporary texture, and copied by
  `wgpuQueueCopyTextureForBrowser()`, the function of Dawn Chrome uses: it converts to the format of the
  destination, flips (`flipY`) and premultiplies or not (`premultipliedAlpha`; an image and an `ImageData`
  aren't premultiplied, canvases are). As in the specification the destination needs the `COPY_DST` and
  `RENDER_ATTACHMENT` usages. In a standard application the source can be an `<img>`, a `<canvas>` or a
  `<video>` (`html.js` wraps the method, as it does for `drawImage()`); one that has no picture yet is an
  `InvalidStateError`. The `GPUQueue` object keeps its device for this (`QueueState`).
- three.js: `tests/dom/apps/three-scene` (in `tests/dom/run.sh targets`) is `three/webgpu` from npm, as
  published, in a `<canvas>`: 9 stages that read the window (planes, a lit sphere, a data texture, a
  `CanvasTexture` and a `TextureLoader`, an animation loop, a resize). Its renderer falls back to WebGL 2
  without saying so when something of WebGPU is missing: the `backend` stage checks which one it has.
  What it needed that the tests of nidium hadn't found: `img.width` without attribute is the width of
  the image.
- Tests: `tests/jsunittest/WebGPU.js` (frontend suite; what is drawn in textures is read back, and the
  canvases are read on the window). Its tests are async functions (`test()` there explains what the runner
  needs for that). `tests/dom/run.sh display` has the `<canvas>` and the elements as pictures. After a
  change, also run the suite with the two OpenGL builds (the IOSurface paths differ) and the debug engine
  with the collector under stress (`NIDIUM_V8_FLAGS`, see the V8 section). On Windows: with and without
  `NIDIUM_NO_DX_INTEROP=1` (the 25 tests pass both ways, and under `--gc-interval=300` and
  `--stress-compaction`), and `tests/dom/run.sh targets` for three.js (`three-scene` 9 of 9).

## WebGL

WebGL has two implementations, chosen when building (`NIDIUM_WEBGL_ANGLE`, on by default on macOS and only
there). Both must keep building and working: Linux only has the second one, so build and test it too after
changing what they share (`Canvas3DContext`, the canvases; the `build/gl` directory of the Skia section).

- On: WebGL 1 and WebGL 2. A context is a context of ANGLE with the validation of WebGL, drawing with Metal
  (`Graphics::ANGLEContext`): OpenGL ES 2.0 for `"webgl"`, OpenGL ES 3.0 for `"webgl2"`. Its framebuffer 0 is an IOSurface (with what the context attributes ask for) that Skia composes
  as an image (`Canvas3DContext::composeImage()`: a texture of Metal, or a rectangle texture of its OpenGL
  context). The functions are the `GL_Xxx()` entry points of ANGLE, called through `GL_CALL()`
  (`Binding/JSWebGLCall.h`), which makes the context current (`useANGLE()`): the current context of ANGLE has
  nothing to do with the one of OpenGL. Shaders are given as they are: ANGLE does what WebGL has and OpenGL
  doesn't. **Its binding is generated from the IDL** (below).
- Off: WebGL 1, and on this fork WebGL 2 (upstream's has none: `"webgl2"` is null there). A context of the
  OpenGL of the system, sharing its objects with the main one, drawn by `preComposeOn()`;
  shaders are translated by the translator of ANGLE (see OpenGL, in the Skia section). Its binding is the one
  of 2016, written by hand (`Binding/JSWebGLLegacy.{h,cpp}`): it's only fixed, what is new goes in the other.
  `Binding/JSWebGL2Legacy.cpp` is what this fork added to it, and what Windows builds: WebGL 2 (a context of
  version 2 of the same native class, whose prototype has the methods of both lists), the extensions, and
  what OpenGL ES 3 has and OpenGL doesn't (formats of textures, `texStorage*()` before OpenGL 4.2, the default
  framebuffer and vertex array). `tests/jsunittest/WebGL2.js` is its suite.
  A vertex array is one once it was bound (`JSWebGLVertexArrayObject::m_Used`), and the result of an occlusion
  query is a number, 0 or 1, as in the other binding (2026-12-21, written on macOS, run on Windows since).
  It has no `WEBGL_lose_context`: a context of the system is never lost, and nothing there makes one behave as
  if it were (until 2026-12-18 it listed the extension with methods that did nothing, and who lost a context
  waited for events that never came: `tests/dom/run.sh display` never ended on Windows).
  What is bound to a target is in a table of the context (`setBound()`, `getBound()`, traced by it: what is
  bound lives as long as it's bound), not in a JS object per type.
  What OpenGL would do instead of refusing is refused by the binding (`generateError()`: an error of its own,
  which `getError()` gives before the ones of OpenGL and `NIDIUM_WEBGL_DEBUG=1` writes on stderr with its
  reason). All of it was found by `tests/webgl` as crashes in the driver, in one of its threads (2026-12-18):
  - A vertex array keeps what it's given (`WebGLVertexArrayState`: the buffer of each attribute and the one of
    its indices, traced; the context has the state of the default one). A buffer that only an attribute used
    was collected and its name deleted, which unbinds it in OpenGL: the attribute was then a pointer of the
    application, null, read at the next draw. A draw with an attribute that is enabled and has no buffer, or
    with indices and no buffer for them, is an `INVALID_OPERATION` (`canDraw()`), and so is an offset given to
    `vertexAttribPointer()` while no buffer is bound (`attribPointer()`).
  - An object that is deleted is unbound where it's the one bound, and only there (`WebGLResource::unbind()`
    unbound whatever had its last target since). A deleted buffer leaves the attributes of the vertex array
    that is bound (`forgetBuffer()`) and isn't bound again; deleting the framebuffer that is bound binds the
    one of the canvas, not the 0 of OpenGL.
  - Pixels: an array too small for what `texImage*()`, `texSubImage*()` or `readPixels()` ask of it, with what
    `pixelStorei()` says of its rows (the context remembers it: `WebGLPixelStore`, `PixelDataSize()`), is an
    `INVALID_OPERATION`; a number as the pixels is a `TypeError` in WebGL 1, and an offset in the buffer of
    pixels that must be bound in WebGL 2. A picture (an `Image`, a canvas) gives no more than it has
    (`partColumns()`, `partRows()` in `texImage()`): the forms of WebGL 2 that have a size take the part that
    starts at `UNPACK_SKIP_PIXELS` and `UNPACK_SKIP_ROWS`, the images of a 3D texture one under the other, and
    the others the whole picture whatever these say. A canvas read by the CPU is flipped by
    `UNPACK_FLIP_Y_WEBGL` (it only was when the GPU copied it, so when premultiplied).
  - `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL` are about an array of pixels as they are about a
    picture (since 2026-12-21, `UnpackRows()` in `JSWebGLLegacy.cpp`: the rows that are taken, copied, flipped
    and multiplied by their alpha for the types `preparePixels()` of the other binding does it for; change
    both). Until then only pictures were, and an application that left one of them set had other textures
    here than with ANGLE. As WebGL 2 says they are an `INVALID_OPERATION` for the array of a volume and for the
    pixels of a buffer, and so is what is skipped and taken of a row when it isn't in the row
    (`unpackIsValid` in `texImage()`); the images that are skipped are about a volume, and aren't counted in
    what a 2D texture needs of its array. `WebGL2.js` has all of it ("an array is flipped and multiplied by
    its alpha when asked, as a picture is").
  - The contexts are made with robust buffer access (`SDL_GL_CONTEXT_ROBUST_ACCESS_FLAG`,
    `SDLUIInterface::createSharedContext()`; `NIDIUM_NO_ROBUST_GL=1` to compare): a draw that goes past the end
    of its buffers reads nothing out of them, where the driver of NVIDIA read an empty buffer at address 0.
    WebGL wants an error there, which this binding doesn't make: it doesn't know the indices.
  - A transform feedback that records knows the vertices its buffers can still take (`m_Feedbacks`, by the
    name of the object: `feedbackRoom()` when it begins, from the varyings of the program and from what is
    bound at each index; `feedbackTakes()` at each draw). A draw it has no room for is an `INVALID_OPERATION`
    and records nothing, and so is a draw with indices while it records, as OpenGL ES 3 says: OpenGL records
    what fits, and the driver crashed on a number of vertices that overflows 32 bits.
  - `copyTexImage2D()` from a level of the texture it writes goes through a texture of its own (the driver
    divided by zero).
  - A query (`JSWebGLQuery`, since 2026-12-19) keeps the target it was first used with and isn't one before
    (`isQuery()`); a call that is refused changes nothing (the query of a `beginQuery()` OpenGL refused had
    become the current one), a query of another context is refused (`deleteQuery()` deleted it), and one that
    is deleted while it runs is ended first (OpenGL keeps it running under a name that is nobody's, and the
    next one can't begin). As WebGL 2 says and the guide of the applications tells, the result of a query
    never comes in the turn of the loop it ended in, and a sync object isn't signaled in the one it was made
    in (`LoopTurn()`, a counter a timer of 0 ms moves: what `WebGL::Turn()` is for the binding of ANGLE);
    `clientWaitSync()` refuses a timeout over 0. A timestamp counter (`queryCounterEXT()`) is flushed when it's
    made: the clock of the driver of NVIDIA ticks every 1024 ns and the counters of one batch of commands get
    about the time of the batch, so two of them around a clear had the same time 4 times out of 10 (flushed:
    15 us apart at least), which is what made a page of `tests/webgl` pass 67 or 68 checks from a run to the
    next. Nothing else is flushed for the application (a fence, a result that is asked): it counts on what it
    draws in a frame being one batch. The timestamps given to JS start a second before the first one the
    process asked for (`TimestampForJS()`): the ones of the driver count from 1970, 1.8e18 ns, where a double
    only tells 256 ns apart.
  - What nidium does itself in the context of the application doesn't depend on what the application said
    of its pixels: the picture of the canvas is read (`Canvas3DContext::getPixels()`: `toDataURL()`, a canvas
    as a texture) with the pack parameters reset and no buffer to read in, and the texture of the drawing
    buffer is made (`createFBO()`, at each resize) with no buffer bound for the pixels. Otherwise the rows
    skipped were written past the end of the picture, and a resize ended the process ("fbo fatal error").
  - Nor on what it discards. While `RASTERIZER_DISCARD` is enabled (an application leaves it so around a
    transform feedback) OpenGL ignores a clear, and the driver of NVIDIA copies nothing with
    `glBlitFramebuffer()`, which OpenGL doesn't say: the samples of the canvas weren't resolved
    (`Canvas3DContext::flush()`), so the window, `readPixels()` and a copy of the canvas had the picture of
    before, and the `blitFramebuffer()` of the application did nothing, where WebGL 2 has it copy. The
    resolve, the clear of a new drawing buffer (`createFBO()`), the upload of a canvas
    (`copyImageToTexture()`) and the blit of the application (`BlitUndiscarded` in `JSWebGL2Legacy.cpp`)
    disable it for their time (since 2026-12-21; `WebGL2.js`, "a canvas is shown, read and copied while
    RASTERIZER_DISCARD is enabled"). `copyTexImage2D()` and `copyTexSubImage2D()` copy with it enabled.

The binding of the ANGLE implementation (`Binding/JSWebGL.{h,cpp}` and what is generated):

- `tools/webgl/generate.py` writes it when nidium is built, into `build/<preset>/src/gen/Binding`, from the IDL
  of Khronos (`tools/webgl/idl`: `webgl.idl`, `webgl2.idl`, and `extensions.idl`, the IDL of every extension of
  the registry in one file; `tools/webgl/update_idl.py` makes them from a checkout of the WebGL repository of
  Khronos, the one `tests/webgl/setup.sh` fetches) and from the headers of ANGLE (`entry_points_gles_*_autogen.h`:
  the functions it has, with their types). `tools/webidl/idl.py` parses the IDL, as for WebGPU.
  - For each method of the IDL a native (`WebGLContext::JS_<name>()`) that converts the arguments as Web IDL
    says (numbers wrap, a `GLfloat` list is a `Float32Array` or anything iterable, an object must be one of
    the right class: a `TypeError` otherwise), picks the overload (by the number of arguments, then by what one
    of them is), returns what the IDL says when the context is lost, checks the objects (`validate()`: of
    this context, not deleted), then calls OpenGL. When the method and a function of ANGLE have the same name,
    the same number of parameters and types that pair, the call is generated (`gl.clear()` is `GL_Clear()`);
    otherwise the native calls a method of `WebGLContext` written by hand in `JSWebGL.cpp`, which has the
    name of the one of the IDL and typed parameters (`void bindBuffer(v8::Isolate *, GLenum, JSWebGLBuffer *)`):
    `rules.BY_HAND` lists them, with the reason.
  - `tools/webgl/rules.py` has everything that isn't deduced, as for WebGPU: what is by hand, the functions
    whose name differs (`GL_FUNCTIONS`), what a lost context returns (`LOST_RESULTS`), the extensions
    (`EXTENSIONS`: the ones nidium has, each with the extensions of ANGLE it needs; `UNSUPPORTED_EXTENSIONS`:
    the others, with why). Something of the IDL without a pair and without a rule stops the generation with
    its name, and so does a rule nothing used.
  - Also generated: the constants for C++ (`WGL::ARRAY_BUFFER`, `JSWebGLConstants.h`: what `JSWebGL.cpp`
    uses, never a number), the tables of constants and methods of the interface and of each extension, and
    `JSWebGLEntryPoints.h`, which declares the functions of the extensions of ANGLE that are called
    (`<angle_entry_points.h>` only has OpenGL ES 2.0 and a few others; `rules.GL_BY_HAND` names the ones the
    code written by hand calls).
  - `JSWebGLRuntime.h` is what the generated code and the code written by hand share: the conversions
    (`WebGL::Convert()`, `List<T>`, `Bytes`), and the dispatcher of the natives (`WebGL::Native<>`).
- Objects (`WebGLBuffer`, `WebGLProgram`...): a `WebGLObject` is a name of OpenGL, deleted with its JS object
  (in its finalizer) or by `deleteXxx()`. The context knows its objects (a list, and maps from the names: what
  OpenGL gives back, `getParameter(gl.CURRENT_PROGRAM)`, becomes the object again with `objectOf()`), and tells
  them when it goes first. As in WebGL an object that is bound or attached stays alive without a reference from
  JS: the context traces what is bound (buffers, textures by unit, the framebuffer, the program, the vertex
  array), a program its shaders, a framebuffer what is attached, a vertex array its buffers. These are **read
  back from OpenGL after each call that changes them** (`boundObject()`), not deduced from the arguments: a
  call OpenGL refused changes nothing. A program or a shader that is deleted while OpenGL uses it stays valid
  until it isn't used (`m_Zombies`, `sweepDeleted()`).
- Errors: the ones the binding makes itself (`generateError()`: an object of another context, a list of the
  wrong length...) are kept and given by `getError()` before the ones of OpenGL. A method that returns null on
  an error runs its call with `GL_TRY()` (`attempt()`): the errors OpenGL had are taken first, so the one of
  this call can be told apart. `NIDIUM_WEBGL_DEBUG=1` writes each error on stderr when it's made, with the
  method and what ANGLE says about it (`WebGL: drawArrays: INVALID_OPERATION : ...`): the first thing to try
  when something doesn't draw. It asks OpenGL for its errors after each call, so it's slow.
- Extensions: the context of ANGLE is made with none enabled (`EGL_EXTENSIONS_ENABLED_ANGLE` is false; a
  `ShaderLayer` keeps them all), so what an application didn't ask for with `getExtension()` isn't there, as
  WebGL says. An extension is supported when ANGLE has, or can enable, every extension it needs, and
  `getExtension()` enables them (`GL_RequestExtensionANGLE()`). Its object (`JSWebGLExtension`, the same one
  each time) has the constants and the methods of the IDL of the extension, generated like the ones of the
  context (`JSExt_<extension>_<method>`). What an extension adds to `getParameter()` is written by hand
  there, behind `extensionEnabled()`. Every extension of the registry that ANGLE has on Metal is
  there (38 for WebGL 1, 37 for WebGL 2), but the timer queries (`rules.UNSUPPORTED_EXTENSIONS` says why for each
  one left out). The IDL of an extension says which versions have it (`update_idl.py` writes both unless the
  registry says it's in the core of WebGL 2, or removed there); `"versions"` in its rule says otherwise, and
  `"gl2"` what it needs of ANGLE in a context of OpenGL ES 3 when that differs (what is core there).
  `WEBGL_multi_draw` reads each of its lists from an offset (`drawList()`), ANGLE draws.
- `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL` apply to a typed array too, as WebGL says: a
  float table uploaded while one of them was left on is flipped or multiplied by its alpha. The binding of 2016
  only applied them to pictures until 2026-12-21 (its `UnpackRows()` now does what `preparePixels()` does
  here: change both): `demos/audio/spectral` left the second one on after its labels, and its transform on
  the GPU was wrong on a Mac and right on Windows.
- Pixels: `texImage2D()` and `texSubImage2D()` take a typed array, or a picture: an `Image`, a `Video` (its
  last frame, an exception before the first one, as the other binding), a canvas with a 2D
  or a WebGL context, pixels as an `ImageData` has them (and in a standard application an `<img>`, a `<canvas>`
  or a `<video>`, wrapped in `html.js`). A picture is read by the CPU as RGBA and converted to the format and
  the type asked. `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL` are done by the CPU on a copy,
  OpenGL doesn't have them. The sizes of the arrays are checked by ANGLE (its `Robust` functions, which take
  the size of the data).
- Context attributes (`getContext("webgl", { alpha, depth, stencil, antialias, premultipliedAlpha })`,
  `Canvas3DContext::Attributes`, read by `JSCanvas::JS_getContext()`): with the defaults of the web (no
  stencil buffer unless it's asked for), and `getContextAttributes()` gives what the buffer has. ANGLE
  has an EGL config for each combination of depth, stencil and samples (`ConfigFor()` in `ANGLEContext.cpp`).
  Without alpha the IOSurface is made with an RGB format: ANGLE then never writes its alpha, which stays one,
  but with antialiasing it forgets the alpha of the samples, so such a buffer is cleared once when it's made
  (`Canvas3DContext::createFBO()`). Without `premultipliedAlpha` the image given to Skia says its colors
  aren't multiplied (`IOSurfaceImage::get(..., straight)`), also when the canvas is the source of a texture
  or of WebGPU. The binding of 2016 ignores the attributes.
- `preserveDrawingBuffer` is true by default for a canvas of nidium (a buffer keeps what was drawn in it,
  as it always did) and false, the default of the web, for the `<canvas>` of the DOM (`html.js` gives it).
  False is two surfaces (`ANGLEContext::Attributes::preserve`): the one that is drawn in and the one that is
  shown. A frame that finds something was drawn (`Canvas3DContext::composeImage()`, `m_Drawn`) exchanges
  them (`ANGLEContext::present()`) and clears the one the application gets (`resetDrawingBuffer()`: color,
  depth and stencil, its state left as it is); one that finds nothing drawn only flushes, so that what was
  asked gets to the GPU (a sync object, a query). "Drawn" is what `rules.DRAWS` names (`clear()`, the draw
  calls, `blitFramebuffer()`) while the drawing buffer is the framebuffer (`WebGLContext::drew()`), not any
  call as for a buffer that is preserved: what only reads after a frame sees the empty buffer and the
  canvas keeps showing its picture, which the window can be drawn again from. Each surface has its depth,
  stencil and samples (ANGLE makes them per surface): twice the memory of a preserved buffer.
- The drawing buffer and the size of the canvas: another size is another buffer, empty, and nothing else
  of the context changes, the viewport included (it's set once, when the context is made), as WebGL says:
  the application calls `gl.viewport()`. The same size again changes nothing (`canvas.width = canvas.width`
  doesn't clear, unlike a 2D canvas). Only a canvas of nidium that follows its layout, which is resized by
  the layout and not by the application, gets its viewport set each time. A size the GPU can't have (more
  than 16384 on a side, or than 64 millions of pixels) gives a smaller buffer of the same proportions
  (`ClampDrawingBuffer()`; Metal aborts otherwise), and a canvas without size a buffer of 1 by 1:
  `drawingBufferWidth` and `drawingBufferHeight` tell.
- A vertex array keeps what was given to it (`WebGLVertexArrayState`): the buffer of each attribute, which
  stays its buffer once deleted while the array isn't bound (OpenGL keeps it too, under a name that is
  nobody's by then: `getVertexAttrib()` gives the object that is kept), its element buffer, and whether
  each attribute is normalized (ANGLE answers false for the types that can't be).
- Float textures: WebGL 1 only has formats without a size (`RGBA` with `FLOAT`), which ANGLE doesn't draw
  in. Once `OES_texture_float` is enabled, with the extensions of ANGLE for it, `texImage2D()` gives such a
  texture its sized format (`sizedFormat()`: `RGBA32F`, as Chrome does), so it can be attached to a
  framebuffer (`WEBGL_color_buffer_float`). An application can't give a sized format itself.
- Lost contexts (`WEBGL_lose_context`; nothing else loses one). `loseContext()` loses it at once: the
  objects become the ones of no context (`m_Context` is null: `validate()` refuses them, `isBuffer()` is
  false), nothing is bound, the objects of the other extensions are lost for good (`JSWebGLExtension::m_Lost`:
  `getExtension()` makes others once restored), and each native returns what the IDL says for a lost context
  (`rules.LOST_RESULTS`; `rules.WHEN_LOST` lists the methods that still run: `createXxx()` gives an object
  of no context). The context of OpenGL stays, and its picture. The canvas is told later, by messages of
  its handler (`WEBGLCONTEXTLOST_EVENT`, `JSCanvas::onMessage()`): `webglcontextlost`, whose
  `preventDefault()` makes the context restorable; `restoreContext()` then asks for
  `WEBGLCONTEXTRESTORED_EVENT`, where the context of ANGLE is replaced by a new one
  (`Canvas3DContext::recreateContext()`, `WebGLContext::setup()`: what a constructor does) before
  `webglcontextrestored` is fired. In a standard application the `<canvas>` gets them as
  `WebGLContextEvent` (`html.js` relays the ones of its surface).
- WebGL 2 is the same `WebGLContext` with `m_Version` 2, on a context of OpenGL ES 3.0. The generator makes
  two interfaces from the IDL, `WebGLRenderingContext` and `WebGL2RenderingContext` (the classes
  `JSWebGLRenderingContext` and `JSWebGL2RenderingContext`, `NIDIUM_WEBGL_CONTEXT_CLASS` in `JSWebGL.h`): a
  method of `WebGLRenderingContextBase` has one native for both (`JS_<name>`, `WebGL::Native`), the ones of
  the mixins of WebGL 2 have theirs (`JS2_<name>`, `WebGL::Native2`, which refuses a context of version 1). A
  method that WebGL 2 overloads again (`texImage2D`, `bufferData`, `readPixels`, `uniform1fv`...) has the
  overloads of its version, and what is written by hand is declared once per list of types. What is by hand
  for WebGL 2 is in `JSWebGL2.cpp` (buffers, framebuffers, the textures from a buffer or with an offset,
  uniforms, queries, samplers, sync objects, transform feedback, vertex arrays, `getParameter2()`,
  `getIndexedParameter()`); `JSWebGLInternal.h` is what the two files share.
  - What WebGL 2 says and OpenGL ES 3 doesn't is in the binding: a query result or the status of a sync object
    never changes in the turn of the loop that asked (`WebGL::Turn()`, a counter a timer of 0 ms moves: the
    result is read when a later turn asks); `MAX_CLIENT_WAIT_TIMEOUT_WEBGL` is 0, so `clientWaitSync()` never
    waits; a call that takes an array while a buffer is bound for the pixels (or the reverse) is an
    INVALID_OPERATION (`pixelBufferIs()`); `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL` are
    refused for the uploads from a buffer and for the arrays of a 3D texture; what is skipped and taken of a
    row must be in the row (`unpackIsValid()`, `packIsValid()`); `DEPTH_STENCIL` is still a format of a
    renderbuffer (`DEPTH24_STENCIL8` for OpenGL, `m_DepthStencilRenderbuffers` remembers which);
    `PRIMITIVE_RESTART_FIXED_INDEX` is always on and can't be asked for, texture swizzles don't exist;
    `getFramebufferAttachmentParameter()` and `getInternalformatParameter()` check what they are asked
    themselves (ANGLE answers for anything).
  - A picture as a texture (`texImage2D(…, source)`, `texImage3D()`, `texSubImage3D()`) can be a part of it:
    `sourcePixels()` takes the rows `UNPACK_ROW_LENGTH`, `UNPACK_SKIP_*` and `UNPACK_IMAGE_HEIGHT` say, converts
    them, and OpenGL gets them with these parameters reset (`resetUnpack()`, `restoreUnpack()`).
  - The objects a transform feedback or a vertex array keeps are tracked like the others (read back from
    OpenGL after each call, `syncIndexedBuffer()`), and `getIndexedParameter()` gives the tracked object: a
    buffer that was deleted has no name anymore.
- `blitFramebuffer()` into the canvas when it's antialiased is done by hand (`WebGLContext::blitToCanvas()` in
  `JSWebGL2.cpp`, since 2026-12-21), as the other binding does it: OpenGL ES 3 refuses any blit into a framebuffer
  that has samples, and so does a browser. The colors are copied to a texture, at the place they have in what is
  read (samples are only resolved there), and the texture is drawn in the canvas with the filter and the scissor
  of the application, whose state is put back (program, vertex array, the texture and the sampler of the first
  unit, viewport, color mask, blending, tests, culling, discard, a transform feedback that records). Names of
  OpenGL that are no objects of WebGL (`m_CanvasBlit`), forgotten when the context is replaced (`setup()`). A
  mask with the depth or the stencil is left to ANGLE, which refuses it; where the rectangle read is out of its
  framebuffer the canvas gets transparent pixels.
- A uniform set with a null location does nothing, whatever program is used: the generated natives return
  before the call (ANGLE refuses the location -1 without a program).
- A drawing buffer starts with a depth of one and a stencil of zero, as WebGL says, cleared when it's made
  (`Canvas3DContext::createFBO()`): the surface of ANGLE starts with zeros, and nothing passed the depth test
  until the application cleared.
- The drawing buffer of a canvas of nidium that follows its layout (and of an `autosize` `<canvas>`) has **one
  pixel per point**, whatever the display has, stretched to the canvas when the window is composed, and
  `gl.viewport()` counts in pixels of what it draws in, as `gl.scissor()` and the rest of WebGL do (both
  bindings, since 2026-12-21). What wants the pixels of the display asks for them:
  `canvas.getContext("webgl2", { pixelRatio: window.devicePixelRatio })` (0.125 to 8, anything else is 1;
  `JSCanvas::JS_getContext()`, `CanvasHandler::setSurfaceRatio()`), as the 3D of the UI kit, the video player,
  the default document and the intro of the launcher do. Until then the buffer had the pixels of the display
  and the viewport was in points, whatever it drew in (the binding of 2016): what was written with one pixel
  per point (a viewport of the size of the canvas, a framebuffer texture of that size, which is most of the
  demos) drew four times too big on a Mac, and twice too big in its own framebuffers. The cost is a 3D picture
  that is softer on such a display until its application asks. A WebGPU canvas isn't changed.
  **Decided with the user on 2026-12-22: the picture is the same on every platform, only sharper where the
  display has more pixels.** The default stays 1, and every WebGL demo asks for the ratio of the display and
  keeps in points what has a size the eye sees (points, lines, grain, blurs): the rules are in
  `docs/en/guide/graphics/webgl.md`, "The same picture on every display". A new demo does the same, and is
  compared with `NIDIUM_DEVICE_PIXEL_RATIO` 1 and 2 before it's committed: same picture, same brightness, and
  the pixels of before at 1. The `getContext()` of an element of the framework passes its attributes on since
  that day (`framework/elements/element.js`): a `<canvas>` of an NML never got what it asked for.
- `getContext("webgl")` and `"experimental-webgl"` give WebGL 1, `"webgl2"` WebGL 2 (of ANGLE, or of
  `JSWebGL2Legacy.cpp` with the OpenGL of the system; upstream's OpenGL binding gives null, where it gave a
  WebGL 1 context before, and what asks for it believes what it gets). A canvas has one context: asking
  for the other version then gives null. `docs/en/guide/graphics/webgl.md` is what an application has to know.
- Tests: `tests/webgl` (the conformance tests of Khronos, see Tests). After a change of the binding:
  `tests/webgl/run.sh` and `tests/webgl/run.sh --version 2`, which fail when a page passes less checks than
  `cts.expected` (`cts2.expected`) says; `--update` records what got better, and the file is committed with the
  change. 903 of the 940 WebGL 1 pages and 1932 of the 2072 WebGL 2 pages pass every check.
  See the [remaining WebGL cases](obsidian/Nidium/Roadmap/MasterRoadmap.md#webgl).
  `CTS_VERSION=2` runs a page alone on a WebGL 2 context. A page alone, with what it prints:
  `CTS_PAGE=conformance/... CTS_VERBOSE=1 nidium cts.nml`
  (with `NIDIUM_HIDDEN_WINDOW=1 NIDIUM_MUTE=1`). `CTS_TRACE=1` prints each check as it's made, and what the
  page says between them: the last lines tell where a page that crashes or hangs was.
  On Windows (the OpenGL binding, the driver of NVIDIA, 2026-12-21) 746 of the 940 WebGL 1 pages and 1567 of the
  2072 WebGL 2 pages pass every check, and none crashes (`cts.windows.expected`, `cts2.windows.expected`; 695
  and 1259 before the fixes of 2026-12-18, with 13 and 62 pages that crashed). A page that crashes there ends
  with the exit code of the crash handler: `cts-one.sh` tells it by the `[crash]` report.

## Writing apps with the framework (`src/Embed`)

Read from disk at run time (`embed://` is `src/Embed/`), no rebuild needed. On this fork an NML file gets the framework of
2016 (elements that are canvases, NSS, components, `Elements`) unless `<application dom="standard">`
asks for the DOM of the web (see the DOM section) or `<application dom="none">` for a bare native canvas
(`document.canvas`, filling the window, for what draws its canvases itself: `tests/bench`). Upstream removed the framework on
2026-12-11 and made the DOM the default; here the framework stays the default. Examples: `~/dev/nidium-demo/` (`kitchen/` and `hud/` are UIs
built with NML, NSS and custom elements (`hud/` also has shaders on canvases and a WebGL globe); `showcase/` uses WebGL, canvas shaders and the audio thread;
`dom-showcase`, `dom-form`, `onde`, `vue` and `vite-vue` are standard DOM applications).

- `style.backdropFilter` (NSS, inline styles, and the classes `backdrop-blur-*` of `lib/Tailwind.js`) is what an
  element has behind it: the filter functions of CSS as a text (`"blur(20px) saturate(140%)"`, `"none"`), or a
  `BackgroundEffect` given as it is. A text becomes one effect per text and radius (`BackdropOf()` in `element.js`,
  256 kept), set as `element.backgroundEffect`, with the `radius` of the element whoever paints it: it's made again
  when the radius changes (`_syncBackdrop()`, with the box). A text that isn't filters is reported on the console.
- An element that doesn't paint itself is painted by nidium (`Elements.nativePaint`, `element.js`): its background,
  border, radius and shadow are given to `Canvas.setBox()` once per script that changed them (a microtask), and it
  has no 2D context nor `paint` event (10 000 boxes: 4 to 5x faster frames and memory than the JS painting).
  Painting by hand is unchanged: a `paint()`, `onpaint()`, `paintBefore()` or `paintAfter()` of its class (or a
  `paint` assigned to it), `getContext()`/`this._ctx`, `nativePaint: false` in its style, or
  `Elements.nativePaint = false` (for the elements created after) take the JS path, where `paint()` draws on
  `this._ctx`. Such an element only gets its 2D context once it has something to paint: read `this._ctx` after
  `onload()` (call `super.onload()`), not before.
- An element has no surface (`ownSurface` is false, but for `<canvas>`): what `paint()` draws is recorded and drawn on
  the window at each frame, so draw everything in `paint()` and call `requestPaint()` when it changes. Drawing on
  `this._ctx` from elsewhere, frame after frame, works but ends up giving the element a surface.
- An element is a canvas. `<section>`/`<span>` have the defaults of Yoga (column, stretch). `<div>` and `<li>` force a centered
  row, whatever their class says. `<view>` fills its parent.
- `position: "relative"` takes the element out of the flow (placed by `left`/`top` in its parent), `"absolute"` is relative to the
  window. In the flow, `top`/`left` are offsets.
- Text nodes have no width of their own, they take the one given by their parent. `<button>` doesn't grow with its label.
- **The reactivity is JS** (`src/Embed/lib`: `Reactive.js` the signals, `Template.js`, `Store.js`), its sinks are
  native. That is measured, not a delay (2026-12-23): with a JIT a `ref` is read in 6 ns in JS and in 18 through a
  native accessor, so a graph in C++ would be slower for who reads it. What pays is to cross once for many things.
  The bindings of a component, and of the rows of a `n-for`, are compiled together (`Blocks.js`, `Expressions.js`: one
  function that compares the values and gives the ones that changed) when their expressions call nothing; the others are
  an effect each, and both must give the same (`tests/jsunittest/Blocks.js`). A store copies and compares its
  state only while someone is told of its changes.
- `nidium check` (`tools/nidium-ts`) checks the templates and the styles with the types of their script
  (`templates.js`), and so does the pre-commit hook. The compiler checks no type of a project while one file has a
  syntax it can't read: "0 errors" of a template written wrong was such a case, now told. Tests:
  `node --test tools/nidium-ts/test/templates.test.js`.
- The UI kit is read by parts: `framework/ui/index.js` has the table of its files (`FILES`: what each one adds
  to `UI` and to `Elements`), and a file is loaded when one of these is first asked for (`UI.loadAll()` reads
  them all, `UI.files()` lists them). A new `ui/*.js` file is added to the table: `UIKit.js` fails otherwise.
  What a file adds to `UI.Overlays` for the others is the third entry of its line (`dialog`: the backdrop a sheet
  uses).
  A file is read long after the scripts of the application ran: the loader keeps the `load()` it found when the
  framework was loaded (a classic script that declares a function named `load` in a block replaces the global
  one, as `demos/starters/sheet` does), and a file of the kit declares nothing in the global scope.
  `nunjucks` is read when a template is first compiled, and `dom/standard.js` only for `dom="standard"`
  (`preload.js` requires it from `__nidiumPreload()`).
- What a tag of the UI kit shows in an overlay (`<ui-sheet>`, `<ui-drawer>`, `<ui-dialog>`, `<ui-popover>`) is created in a
  detached column it owns (`UI.bodyOf()`), whose bindings go on when it's taken out of the overlay and end with the
  tag. A new overlay does the same in its `createTree()`: children moved out of their tag are disposed.
- A `<template>` in the markup of a template groups elements (`<template n-if>`; an `n-for` one has a single element):
  rapidxml gives its content as text and counts the ones inside (`patch/rapidxml_nested_template.patch`).
- Inline `style=` and `on:` attributes are compiled once per text (`framework/core/inline.js`). An inherited
  style (`color`, `fontSize`...) is read by walking up the parents (`ElementStyle.accessors()`;
  `canvas.inherit` is what the canvas sets itself), and setting one paints the text under it again, not the
  boxes nidium paints. The registries of a shadow root (tags, ids) hold their elements weakly: by the number
  of their canvas (`canvas.idx`), which `document.getCanvasByIdx()` gives the element of, and nothing once
  the collector found it dead (`ShadowRoot.key()`, `ShadowRoot.Of()`).
- What runs for each element that is created is measured (`demos/perf/README.md` has the numbers: 1.8 us
  for `Elements.Create("span")`, 2.3 with a class of four styles). Three things cost more than the rest
  of it together until 2026-12-19, and are what not to write there again: a `WeakRef` per element (1 us:
  the engine keeps each target until the end of the job), a property made by `Object.defineProperty()` in
  a constructor (0.8 us: `element.style` knows its element by a private field, `StyleBase` in
  `lib/ElementsStyles.js`), and a property read or written by a name that changes at each call in code
  every style shares (`element[this.name]`, `style[prop]`: 0.2 us each, ten times a name written in the
  code). The accessors of a style are therefore compiled for it (`ElementStyle.accessors()`, a
  `new Function` per style when the framework loads, half a millisecond in all), and `_mergeStyle()`
  stores each style of a class through a function compiled for its name.
- A custom element is a class extending `Elements.Element`, registered with `Elements.name = cls` then `ElementStyle.Inherit(cls)`
  (also needed for an intermediate base class). Define them in an `<assets>` script, it runs before the layout is created.
- Scripts share one global scope: `const` at the top level of two scripts collide.
- An application at rest draws nothing. A `requestAnimationFrame()` loop that never stops, or a timer, still runs
  its JS and the layout each time (the window is only drawn again if something visible changed): stop them when
  there is nothing to animate (an `Animate()` stops by itself). `paint()` is only called while the element is
  displayed: an animation that asks for its next step from `paint()` stops by itself when the element is hidden
  (see the `<spinner>` component).
- **`Animate(ms, ease, () => { element.left = 200; })`** (upstream's, here since 2026-12-29 in the place of `setAnimation()`
  and `Easing`, which are gone; `docs/en/guide/graphics/animation.md`): what the function sets is animated. The values of
  a canvas are native (`Graphics/Animation`): each setter that can be animated has an `AnimatedSetter` on its stack, its
  getter gives `Animation::End()`, and `Context::callFrame()` samples what runs before the `requestAnimationFrame()`
  callbacks. A native property added to that list needs the three (`NIDIUM_ANIMATED_LENGTHS`, `Read()`, `Write()`), and
  what writes such a property otherwise calls `Animation::Release()`. The styles an element has in JS (a color, a radius)
  are of this fork: their accessors tell `styles.changed()` (`additions/animate.js`: `COLORS`, `NUMBERS`), only while a
  function runs or one is animated. Not the styles of the DOM. Tests: `Animate.js`.
- Create the canvases added by scripts in the `ready` event of `window`: the `<layout>` is added at that time, above what exists.
- Nidium fires a `change` event on an element when a layout property changes: don't use this name for your own events.
- There is no hover event: `mousemove` on a parent gives the element under the mouse in `e.target`. Scroll events are named
  `scroll` and only sent to elements with `scrollableY`.
- **Default wheel direction in Nidium**. Rolling the wheel **down** must move page content **up** and the scrollbar
  thumb **down**. Convert SDL's negative Y once in `SDLUIInterface::handleEvent` to positive `relY`, increasing `scrollTop`.
  Wheel up does the reverse. Keep Canvas, DOM, UI.Scroller, Tree and Inspector on that engine default. Leave
  `invert` off by default. JS can set `window.scrollDirection = "reverse"` for this window or restore `"normal"`
  (the default). Simulated wheel deltas are already in pixels and keep their requested direction.
  Run `tests/jsunittest/Mouse.js` after input changes. Its `_systemEvent` test exercises both directions through SDL.
- Colors are the ones of CSS (`SkiaContext::ParseColor()`): `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` (the alpha is
  last: 8 digits were read as `#aarrggbb` before December 2026), `rgb()` and `hsl()` with commas or spaces and an
  alpha that is a number or a percentage, the names, `transparent`. Not `oklch()`, `color-mix()`... which only the
  styles of the DOM read (`dom/cssvalues.js`).
- Mouse clicks can't be simulated from outside (events posted to the process are ignored, the ones posted at the HID level
  only work when the window is frontmost and move the real cursor). From inside, `window.simulateMouse(type, x, y,
  button)` gives the application a mouse event as the system would (`"move"`, `"down"`, `"up"`, `"click"`,
  `"dblclick"`, `"wheel"` with `x, y, deltaX, deltaY` in pixels, a positive `deltaY` scrolls down; window coordinates): the canvas under it gets it at the next
  frame, with bubbling and drags (`tests/jsunittest/Mouse.js`); the mouse (wheel included) and the keyboard of the
  system are ignored until 1 s after the last simulated event (`UIInterface::RealInputIgnored()`; Windows gives the
  wheel to a window behind the others). `window._systemEvent()` gives an event as the system does, for the tests.
  `element.emit()` only fires the listeners.
- `canvas.pointerEvents = false`: the mouse goes through the canvas to what is under it, its children still get it
  (the full window layer of the UI kit, `UI.layer()`).
- `scale`, `scaleX`, `scaleY`, `rotate` (degrees), `translateX`, `translateY`, `originX`, `originY` (a fraction of
  the size, 0.5 by default) on any canvas or element (also `style.rotate`, NSS): a transformation applied when the
  window is composed, nothing is laid out again. The children follow their parent, the mouse hits the transformed
  shape and `layerX`/`layerY` are on the canvas (`CanvasHandler::m_Transform`, the matrix of each canvas is computed
  by `layerize()` and is part of its `Composition`). A rotated parent doesn't clip its children (a scaled or moved
  one does). The canvases with their own OpenGL program (WebGL, shaders of the OpenGL builds) get the matrix in
  their projection, and a shader of a 2D canvas the inverse in `n_Transform` (its `gl_FragCoord` stays relative to
  the canvas); the clip of a transformed one is the rectangle that contains it (scissor).
- Layout: the flexbox properties of Yoga, including `gap`/`rowGap`/`columnGap` (a number or `"10%"`),
  `justifyContent: "space-evenly"` and `alignContent` for wrapped lines. `padding` and `margin` take one to four
  values as in CSS (`padding: "8 16"`, or an array); inline styles are written with or without braces
  (`style="width: 10, height: 4"`).
  What scrolls (`scrollableX`, `scrollableY`) clips what it has with `overflow = false` and isn't a closed box for
  Yoga (`CanvasHandler::setOverflow()`, since 2026-12-22): a row in it (columns next to each other) had the height
  that is seen, not the one of its columns, and its bottom padding was lost under them.
- NSS has no media query: an application that is also for a phone follows `window.innerWidth` and
  `window.safeAreaInsets` in its styles (`demos/starters/weather`: one column under 900 points).
- Mouse events go from the canvas under the mouse up to its parents. `e.target` is that first canvas for all of them,
  `e.layerX`/`e.layerY` are relative to it.
- Under `dom="standard"` (`NML::onAssetsBlockReady()`): `preload.js` is a module (`NML::loadDefaultItems()`), which imports the DOM, then `__nidiumPreload()` (called with
  the attributes of `<application>`) installs the document. The scripts of `<assets>` run in their order:
  a classic one at once, before the layout exists; a module (`type="module"`) waits until the layout is in the
  document, as the deferred scripts of HTML (`_onready()` makes the layout, the modules run, then `_onloaded()`
  fires `DOMContentLoaded`, `ready` and `load`). With the framework of 2016 `_onready()` injects the layout
  in `document.canvas` and `_onloaded()` fires `ready`. A module that imports over HTTP or awaits at its top level
  ends later: nothing waits for it.
- An inline script can be a CDATA section (`<script type="module"><![CDATA[ ... ]]></script>`): what XML refuses
  (a `<` in the code) is allowed there. Otherwise the NML file doesn't parse.
- The ends of lines of an NML, and of any markup `NML.parse()` or `innerHTML` reads, are the ones of XML: "\n"
  for "\r\n" and for a "\r" alone (`NormalizeLineEnds()` in `NML.cpp`, before rapidxml, which doesn't do it).
  A file checked out on Windows has "\r\n": the value of a `<textarea>` had them, and its offsets were off by
  one per line.
- **Vite** builds applications for nidium: `tools/vite-plugin-nidium` (see its README) writes `dist/index.nml`
  from the `index.html` Vite built (`html.js`: the scripts are the `<assets>`, the stylesheets and the body the
  `<layout>`, as XML), next to the modules. TypeScript, the single file components of Vue, JSX, CSS imported by a
  module and CommonJS packages work as they do for a browser. It sets `base: "./"`, `build.target: "esnext"`,
  `build.modulePreload: false`, and `hoistStatic: false` for `@vitejs/plugin-vue` (the compiler writes the static
  parts of templates as HTML for `innerHTML`, which nidium reads as XML). `OS`, `DB` and `VM` stay imports
  (`resolveId`, external), typed by `vite-plugin-nidium/client` (`client.d.ts`). `run: true` starts nidium after each
  build, again after each one of `vite build --watch`. The dev server of Vite (HMR) doesn't work yet. Tested by
  `node --test "tools/vite-plugin-nidium/test/*.test.js"` (the files are named: Node 22 takes a directory for a
  module to run) and the `react-todo` and `vue-sfc` targets of `tests/dom`.
- **Scrolling** is what the system says, read as it is. On macOS `UICocoaInterface` listens to the scrolls of
  the window before SDL (a local monitor of `NSEvent`: SDL keeps a tenth of the distance and nothing of the
  gestures) and gives `UIInterface::scrollWheel()` the distance in points (`scrollingDeltaX/Y`: the
  acceleration and the momentum of the system are these numbers; for a wheel, the point delta of the
  `CGEvent`), the phase of the gesture and whether it's its momentum. That makes two events: `kScroll_type`
  (what scrolls) and `kMouseWheel_Type` (the `mousewheel` of the canvases, the `wheel` of the DOM;
  `JSWindow::mouseWheel()`, which nothing called from 2017 to December 2026). `CanvasHandler::handleScroll()`
  scrolls the closest canvas, from the one under the mouse up, that can move that way
  (`canScrollBy()`: one at its end lets the one around it scroll), along the axis that moves the most. A
  gesture keeps the canvas it started on (`InputHandler::m_CurrentScrollHandler`) until its momentum ends:
  its events are applied at the start of the frame (`Context::scrollLatched()`), without the canvas under
  the mouse (which is only known once the canvases are drawn, a frame later), so they also go on with the
  mouse out of the window. Distances and positions are doubles: `scrollTop` is kept on a pixel of the
  display, what is left is added to the next scroll (`m_ScrollRestX/Y`), from an end too: there only what
  would go further out is dropped (`BoundScroll()`; until 2026-12-18 all of it was, and with one pixel per
  point a slow gesture, less than a pixel at a time, never left the start). No bounce at the ends yet
  (see the roadmap). On Linux the distance is the notches of SDL (`getScrollWheelStep()`), without gestures.
  A canvas takes a scroll along the axis it scrolls only (`CanvasHandler::scrollsAlong()`, since 2026-12-21):
  what goes across a list is left to what scrolls that way around it, and to the application when nothing
  does, so a finger that goes sideways on a slider inside a scroll area drags the slider.
  A finger of a touch screen is given by its platform as it is (`UIInterface::finger()`, since 2026-12-21, upstream's
  `4a3b5ee0`: SDL makes no mouse of a touch anymore, `SDL_HINT_TOUCH_MOUSE_EVENTS`), and three things are made of
  it there. The application gets each finger: the `finger` event of the window (`JSWindow::finger()`: `phase`,
  `id` from 1, the smallest number that is free, `x`, `y` in the application), at once, and keeps it with
  `preventDefault()` (it then scrolls nothing, `TouchScroll::hold()`, and a start that is kept makes no mouse) or
  lets it scroll along one axis by setting `pan` on the event (`TouchScroll::pan()`). The first finger is also the
  mouse (`m_Primary`: a move, then a press, with `byFinger`; taps in a row within 500 ms and 20 points are clicks
  in a row; a finger the system takes back is `mouseCancelled()`), which is what an application made for the mouse
  sees of a touch. And it scrolls (`Interface/TouchScroll`):
  once the finger moved 10 points the gesture is started to ask the frame whether something scrolls that way under
  it (`InputHandler::getScrollGestures()` tells when it answered, an event being given to the canvases a frame or
  two after it's pushed). If nothing does it stays a drag. If something does, the press is let go without a click
  (`JSWindow::mouseClick(..., kMouse_Cancelled)`: a `mouseup` whose `cancelled` is set, `pointercancel` instead of
  `pointerup` and no `click` in the DOM), the mouse events of that finger stop, and the finger scrolls with the events
  of a gesture, then of its momentum (the speed of its last 100 ms, which fades by 0.998 a millisecond, until the
  end of what it scrolls). A finger that comes down on what still moves stops it and presses nothing.
  A finger isn't a pointer that stays where it was: its scrolls have no wheel event (`kMouseWheel_Type`, the
  `wheel` of the DOM: the web has none for a finger either, and each one hovers what is under it), and the
  presses and releases made of it say so (`kMouse_Touch`, `touch` on the event): after the release the DOM
  hovers nothing (`Display.leave()`, what the mouse leaving the window does), and neither does the UI kit (the
  `mouseup` of `ui/base.js`, where a mouse that clicked still hovers what it's on). Only the first
  finger scrolls; a trackpad isn't one (`SDL_TOUCH_DEVICE_DIRECT`). A platform that scrolls by itself once a finger
  left (iOS) says so (`TouchScroll::setSystemMomentum()`, `fingerMomentum()`, `fingerMomentumEnded()`,
  `fingerCaught()`, `stopSystemMomentum()`: none does here yet). `window.touch(phase, id, x, y)` gives a finger as
  the system does, for tests (`Mouse.js`, `tests/dom/interact`): what is made of it isn't the real input that
  simulated input makes ignored (`JSWindow::mouseClick()` lets what has `kMouse_Touch` through, and
  `mouseMove()` the move a finger makes: the press a finger
  made is let go at a tick, not while `touch()` runs), and a real finger that comes down meanwhile is ignored where
  it comes from (`SDLUIInterface`). A finger has no cursor either: the one of the
  mouse is hidden from the first event of a finger until a mouse moves (`UIInterface::pointedBy()`; a move that
  comes less than a second after a finger isn't one, the system moves its pointer where a finger is). The
  compositor has to give the touches: labwc turns them into a mouse when its `<touch mouseEmulation="yes">` says
  so, and nothing of this runs then.
  `window.scrollWheel(x, y, dx, dy, state, flags)` does what the system does, for tests
  (`tests/dom/display`), since a real wheel can't be driven.
- Typed text arrives in `window._ontextinput` (`e.val`), keys in the `keydown` event of `window` (`keyCode` 13, 8, 9, 27...).
  The `keyCode` is the one of the DOM, made from the key of SDL by `SDLKeycodeToDOMCode()`
  (`src/Interface/sdl/SDL_keycode_translate.h`), with `location` 1 and 2 for the left and right modifiers and 3 for
  the keypad. A key of SDL is either the character it types without a modifier or a key number with
  `SDLK_SCANCODE_MASK`: the two overlap once the mask is removed (Home is 'J', '9' is Caps Lock), so they aren't
  looked up together. ASCII punctuation that has no code of its own gives 0 ('$' is the code of Home, which an
  AZERTY keyboard types without shift), as do the keys that aren't listed.
  A text being composed (the accent of a dead key, an input method) comes in `window._ontextedit` (`e.val`, and
  `e.start`: its caret) until it's typed; an empty one ends it. `window.setTextInputArea(x, y, w, h)` tells the
  system where the caret is, for what it shows next to it.
  Where the keyboard is on the screen (`SDL_HasScreenKeyboardSupport()`: iOS, Android, Wayland without a
  keyboard, the one of Steam) text input isn't started with the window, where it would show the keyboard for
  good: `window.startTextInput({ type, enterKey, autocapitalize, autocorrect, multiline })` starts it when a
  field has the focus and `window.stopTextInput()` ends it (`UIInterface::startTextInput()`,
  `Interface::TextInputOptions`), which do nothing with a keyboard. `window.setTextInputState(text, start,
  end)` and `window.setTextInputLayout(canvas, paragraph, x, y[, caretColor])` are for a system that edits a
  copy of the field and shows its caret and its selection itself (iOS: no platform here does yet; the second
  returns true there, false otherwise), and `window._ontextselect({ start, end })` is called when the system
  selects in the field. What has fields calls them: `dom/editing.js` does, and the UI kit starts and stops text
  input (`UI.focus()` in `ui/base.js`, `askKeyboard()`: when what has the focus takes text, `acceptsText`, with
  what its `textInputOptions()` says: the type of an `<ui-input>`, digits for an `<ui-input-otp>`, nothing
  corrected in a password or in code), without the state nor the layout: its fields draw their caret themselves.
- The clipboard of the system: `document.setPasteBuffer(text)` and `document.getPasteBuffer()` (text only, SDL).
- What the system covers at the top of the window (the status bar of a phone, `safeAreaInsets.top`) is out of an
  application of the framework the same way as the title bar below, and by the same code: `window.keepSafeArea()`
  (`Frontend::Context::keepSafeArea()`, which `legacy()` of `preload.js` calls unless the NML says
  `<application safearea="manual">`) adds it to what `getContentTop()` gives, which is then the bar and it
  (`applyContentTop()`), so every binding that converts for the bar converts for it. `safeAreaInsets.top` and the
  `top` of `safeareachange` are then 0, and the window fires `resize` first when its top moved. Only the top: the
  other sides are left to the application, a standard one has `env()` and isn't asked, and nothing paints what is
  above (the color the window is cleared with shows). The roadmap has what is left to decide with a phone.
  `Mouse.js` has it, with `window._systemEvent("safearea", ...)`. `document.canvas` is in the flow of the root
  while something is kept free above it (`__nidiumFollowTop()` in `preload.js`), so it fills what is left.
- `<titlebar>nidium</titlebar>` in `<meta>` (the default of a window on Windows): the title bar of the framework, with an acrylic backdrop and corners of 10 unless the meta gives others; `window.titleBarStyle` tells `"system"`, `"custom"` or `"nidium"`. `preload.js` adds a translucent `<windowbar>` to the root canvas of the window, over the document, unless the `<layout>` has its own, before the scripts of the application run. The application is the window under the bar, as with a title bar of the system: `window.contentTop` is the height of the bar (`Frontend::Context::setContentTop()`, 0 without it, so always on macOS and Linux), the root canvas keeps it free (a padding of Yoga: the document is in its flow then) and the bindings give JS the window without it: `innerHeight`, the `resize` event, the mouse, scroll and touch events, `__top`, `getVisibleRect()`, `getDimensions().atop`, `simulateMouse()`, `setTextInputArea()`; a canvas with `position: "absolute"` starts under the bar. So a canvas a script adds at (0, 0) with the size of the window is under the bar, not behind it. Natively the canvases, the events and the frame stay in the coordinates of the window (`ContentTop()` in `JSWindow.cpp` and `JSCanvas.cpp` converts): a binding that gives JS a place in the window, or takes one, converts too. `document.getScreenData()` is the application too (the rows of the bar are left out). `window.setTitleBarArea()`, `window._systemEvent()` and `window.captureWindow()` are the whole window, and so is what the control channel and DevTools give and take (`lib/RemoteInput.js`, `lib/RemoteDebug.js`: the rectangles of the tree, the clicks and the box models are in the window as it's captured, they convert with `window.contentTop`). The bar is the second canvas of the root, after the document: `CanvasHandler::dispatchMouseEvents()` gives the moves and the releases that are out of every canvas to the first one only (the document: a drag that leaves the window), and the bar leaves the document the move and the release of a press that started in it; its events don't come up to `document.canvas`, so `windowbar.js` listens to both. A press or the wheel over the bar isn't given to the listeners of the window (`JSWindow::mouseClick()`).
- `<titlebar>custom</titlebar>` in `<meta>` (Windows only for now): the window has no frame nor title bar, the
  application draws its own, usually with the `<windowbar>` element (`framework/elements/windowbar.js`, styled by
  NSS: `height`, `backgroundColor`, `color`, `borderColor`, `buttons: "left"|"right"`, `buttonSize`, `textAlign`).
  `window.setTitleBarArea(height, [rects of its buttons])` tells which part drags the window; the edges resize it
  (6 px inside the window, `UIWindowsInterface::hitTest()`). Snap and double click are the ones of the system. The
  drag area gets no mouse events (the system has them); `window._onmouseleave` is called when the mouse goes there.
  `window.minimize()`, `maximize()`, `restore()`, `window.maximized`.
- `<backdrop>` in `<meta>`, also `window.backdrop` at any time (Windows): `acrylic`, `mica` (Windows 11, acrylic on
  10), `blur`, `transparent` or `none`. Any but `none` makes the window transparent where the application draws
  nothing or a translucent color (it's cleared transparent instead of white). `<radius>10</radius>`, also
  `window.cornerRadius`: rounded corners, by the system on Windows 11, by the clip of the frame on Windows 10
  (`needsSoftRoundedClip()`: smooth, no shadow). Example: `examples/titlebar`.
  On Windows 10 the blur is `Interface/windows/HostBackdrop` with Direct3D 12 (since 2026-12-29): a tree of
  Windows.UI.Composition under the swap chain, with the corners of the window (`acrylic`, `mica` and `blur` are the
  same one there). With OpenGL that tree would cover what is drawn (tried), so it's what
  `SetWindowCompositionAttribute()` gives, which is always a square: only for a window whose corners are square,
  and rounded ones have no blur. It lags behind the mouse while the window is moved (a bug of the system): it's a
  plain blur meanwhile (`WM_ENTERSIZEMOVE`). No test sees any of this: `getScreenData()` is what nidium draws. Look at
  the screen itself (`CopyFromScreen()` of a window of yours over another one of yours), never at `PrintWindow()`.
  A window with a region isn't framed by DWM anymore: `DefWindowProc()` paints the classic title bar over the
  application on `WM_NCACTIVATE`/`WM_NCPAINT`/`WM_SETTEXT`, which `WindowProc` (`WindowsUIInterface.cpp`) prevents.
  SDL limits the size of the window with the frame of its style (`WM_GETMINMAXINFO`): `removeFrameFromSizes()`.
- Don't change the text of an element from a `paint()`: post it (`setTimeout`), what it asks is lost otherwise.
- Sound: `require("Sound")` (`docs/en/guide/media/sound.md`) is a procedural engine, frontend only. Since 2026-12-22
  the engine is native: `src/AV/SoundEngine.cpp`, a node of the audio graph (`"sound-engine"`,
  `Binding/JSAudioNodeSoundEngine.cpp`) whose blocks never enter JS. The commands of `Sound.js` stay JS objects,
  converted once on the main thread (`Binding/JSSoundEngine.cpp`, which is also the `SoundEngine` class that renders
  without audio). It's the port of `SoundCore.js`, which stays the reference and the fallback (`Sound.native = false`,
  `NIDIUM_JS_SOUND=1`): **change both**, in the same order (the random numbers), and `AV/Sound.js` compares them
  sample by sample. No multiplication is fused with an addition there
  (a pragma, and `-ffp-contract=off`): a note then falls on another sample now and then.
  A game's sound is 1.3 % of a core of an M3 Max; in `SoundCore.js` 6 %, and 74 % without the JIT (iOS).
  `SoundCore.js` is one self-contained function sent as text to a custom source node: it runs on the audio thread and can use nothing
  outside itself. Its master ends 6 dB under the limiter (never over -7 dBFS). A demo gets its sound from one script
  next to it (`audio.js`, `score.js`) that listens to the events the demo exposes, never the other way round;
  `node tools/sound/check-demos.js` must report 0 problems after a change. Runs with `NIDIUM_BACKGROUND=1` are
  silent but the engine runs: tests read `Sound.meter`. `--volume=<0..1>` and `--mute` scale any application.
- An application only reads and writes the files of its directory (`File`, `DB`, `require()`...), the ones of
  the directories its `<meta>` lists with `<access>../apps</access>` (one tag each, relative to the NML or absolute;
  `Path::AllowDir()`, checked with `Path::InAllowedDir()` for the `file` scheme; a directory that doesn't exist
  yet is allowed as it's written, since 2026-12-21: the folder a demo downloads its assets in, which it asks
  about before they are there), and what the user chooses:
  a file given by `window.openFileDialog()`, that file only, not its directory (`Path::AllowFile()`, as the
  security-scoped access of macOS), and a directory given by `window.openDirDialog()`. `window.simulateFileDialog(paths)`
  makes the next dialog give `paths` without showing it (null: cancelled), for the tests (`OS.js`).
- `require("AssetNotice")` (`src/Embed/lib/AssetNotice.js`, `docs/en/guide/getting-started/installing.md`) tells
  who runs an application that the files its `install.bat` and `install.sh` download aren't there:
  `check({ name, files, required, detail })` is true when they all are, otherwise it writes what is missing on
  the console (`[assets] ...`) and shows the command to run over the application, a panel when `required`, a
  card at the bottom of the window that goes after 20 s or when clicked otherwise. Every demo that downloads
  something asks it before it reads its files: a new one does too. The command is the one of the platform
  (`command(options)`: `cd /d "..." && install.bat` on Windows, `cd "..." && sh install.sh` elsewhere; `OS.js`
  has it). `OS.platform` is `"windows"`, `"mac"`, `"linux"` or `"ios"` (`src/CMakeLists.txt`): the module
  compared it with `"win"` until 2026-12-21, and Windows got the command of a shell.
- `DB` objects of one path share one database in a process (`Core/DB.cpp`); a second process can't open it.
- `private://` is the directory of the application in the cache of the user (`IO::PrivateStream`): the one of its
  `<identifier>` (`com.example.app` → `com/example/app`), else `apps/<directory>-<hash of its path>`.
- `window.openApplication(path)` starts another nidium (its own process and window) on an NML, relative to the
  application (`SystemInterface::launchApplication()`, Windows only so far); `document.run(path)` replaces the
  current application in the same window, `path` being relative to the application that asks (since 2026-12-22:
  it was relative to the directory the process was started in, and nothing was found on iOS), and
  `document.back()` goes back to the one that ran it, which starts again (false when there is none,
  `document.canGoBack()`; `UIInterface::replaceApplication()`, `backToApplication()`). The control channel
  doesn't survive either. `require("BackButton").show()` (`src/Embed/lib/BackButton.js`) is a round button for
  it at the top left, out of the safe area, which isn't there when nothing ran the application.
- A link `nidium://...` opens the application on iOS (`CFBundleURLTypes`; not registered on the desktop yet):
  `window.openedURL` has it until it's set to `""`, also for an application run by `document.run()`, and the window
  fires `openurl` (`{ url }`). `<ui-qrcode value="...">` draws one for a camera, and `OS.addresses()` gives the IPv4
  addresses of the machine: `demos/mobile/messenger` links its devices with the three.
- What draws the window has one context of Skia for the process (`SkiaContext::GetGrContext()`,
  `NIDIUM_WINDOW_RENDERER`), whatever application is in the window: `tests/replace/run.sh` checks what a replaced
  one draws. Run it after a change of the window or of the records.
- What is open in the UI kit (sheet, drawer, dialog, palette, popover) follows the window (`onResize` of
  `O.open()`, called at its `resize` and `safeareachange`): an overlay that computes a size or a place gives one.
- `<resizable>true</resizable>` in `<meta>` lets the user resize the window (the default is a fixed size), down to
  320 by 240 points, or to what `<minsize>900x600</minsize>` says: what the layout of the application needs (under
  it flex items shrink below their content). `minWidth` and `minHeight` in the Vite plugin, which also has `orientation` and `statusBar` for a phone. `<titlebar>hidden</titlebar>` (macOS; `titleBar: "hidden"` in the
  plugin) makes a window without title bar: the content view fills it (`NSWindowStyleMaskFullSizeContentView`, a
  title bar that is transparent and says nothing), and the three buttons of the system stay over what is drawn, where
  `<windowbuttons>x,y</windowbuttons>` says (`UICocoaInterface::applyTitleBar()` makes the title bar as high as it
  takes and puts them again after each resize: AppKit moves them back, and SDL resets the style of the window).
  Such a window is moved from what the application says: `canvas.windowDrag` (true, false, or null for what the
  parent says), which `app-region: drag | no-drag` sets in a standard application (`Display.region()`; links and
  form controls are `no-drag` in the default stylesheet). Each frame lists the canvases that show with what they
  say (`Context::addDragRegion()`, only once a canvas said something), and the hit test of SDL
  (`SDL_SetWindowHitTest()` in `SDLUIInterface::onNMLLoaded()`) asks `Context::isWindowDragAt()` at each press: SDL
  then lets AppKit move the window, and the press isn't one for the application. `window.dragsWindowAt(x, y)` is
  the same question, for tests. The root canvas
  follows, the layout is computed again and a frame is drawn at each step of the resize (with Metal, AppKit sends
  it with the new size of the window: sent before, it was stretched for a moment and boxes wobbled). A
  canvas created by hand (WebGL) has to be resized by the app (`canvas.width = ...`, then `gl.viewport(0, 0, w, h)`).
  While an edge is dragged SDL says 60 times a second that the window can be drawn (an "exposed" event its
  watchers get): a frame runs then if one is needed (`UIInterface::liveResizeUpdate()`), so what moves goes on
  moving whether the size changes or not (until 2026-12-13 a frame only ran at each change of size).
  `window.resizeByUser([w, h, w, h...])` gives the window these sizes one after the other as a drag of its edge
  does, for tests: at the next tick, the system tells each size (`UIInterface::windowResized()`), a frame is
  drawn from there, and nothing else runs between two steps (while an edge is dragged AppKit keeps the loop:
  no timer, no frame of the display). `window.setSize()` goes another way: the root canvas is resized by the
  call and the next frame is an ordinary one.
- `getDimensions()` gives NaN after `bringToFront()` (or before the first layout), until the next frame: read it first.
- Some names are taken on elements: `text` (read-only), `id`, `shader()`, `show()`, `hide()`, `clear()`...
- `fontFamily` also accepts the fonts installed on the system ("Menlo", "Hiragino Sans").
- `fontWeight` (100 to 900, `"bold"`) and `fontStyle` (`"italic"`) of elements, and `ctx.font` (`"italic 300 24px Georgia, serif"`),
  `ctx.fontWeight`, `ctx.fontStyle`, pick the real face of the family (`SkiaContext::updateTypeface()`): bold and italic are
  only faked when the family has no such face.
- A canvas shader reads what was drawn on its canvas in `n_texture` and can output transparent pixels (premultiplied).
- A `new Canvas()` with a WebGL context can be added in an element. Its drawing buffer has one pixel per point
  unless its context asks for more (`{ pixelRatio }`, see the WebGL section): size the viewport and the
  framebuffers after `gl.drawingBufferWidth` and `gl.drawingBufferHeight`, which is right either way.

## DOM (work in progress, December 2026)

Goal: run unmodified React 19 and Vue 3 (`react-dom`, the DOM runtime of Vue) on a standard DOM, in place of the
elements of the framework of 2016 (where every node, text included, is a canvas). Plan: 1. tests and targets, 2. globals of
the window, 3. nodes, 4. events, 5. `querySelector` and markup, 6. styles (stylesheets, cascade, on the
flexbox of Yoga), 7. text and inline layout, 8. focus and text fields; then, not started and not to be started
without asking: geometry and observers, the other form controls (`<select>`, validation, submission). Steps 1 to
8 are done.
On this fork the framework of 2016 stays what an NML file gets by default; the DOM is asked for with
`<application dom="standard">`. Upstream removed the framework on 2026-12-11 and made the DOM the default.
The DOM and CSS are **what React and Vue need, not the ones of a browser**: simple and fast come first, nothing
is added for compatibility with the pages of the web, and the web-platform-tests only catch regressions (their
count isn't a goal). Ask before adding what no target application uses.

- Standard applications to try by hand, both with the look of macOS (only CSS: `system-ui`, borders, shadows):
  `~/dev/nidium-demo/dom-showcase` (pages in a sidebar: text fields and a rich text editor, form controls, a
  long document that scrolls and is zoomed, elements animated at each frame, thousands of elements, what a
  box paints, `<canvas>` with a chart, bitmaps of several resolutions, WebGL and a shader, three.js on WebGPU (`three.js`: the package is in its `node_modules`, `npm install` there), a `<video>` with
  controls made of elements, drawn by canvases, and an `<audio>`; `app.js` has what the pages share, a slider, a switch and a segmented control made of elements)
  and `~/dev/nidium-demo/dom-form` (one window: the rich text editor and a form).
- `tests/dom` measures it (see its README): a subset of web-platform-tests with its own harness (`run.sh wpt`,
  compared to `wpt.expected`: a file that passes fewer tests fails the run, `--update` records progress), a todo
  application driven through 8 stages, written three times (`react-todo`: React with JSX and TypeScript, built by
  Vite; `vue-sfc`: single file components of Vue in TypeScript, built by Vite; `vue-todo`: Vue from npm without a
  build), and a three.js scene drawn with WebGPU (`run.sh targets`: the types of the Vite ones are checked and
  they are built first), a benchmark with the numbers of Chrome (`run.sh bench`).
  `setup.sh` fetches the tests and the npm packages (not in the repository; Vite, TypeScript and vue-tsc too).
- The code is in `src/Embed/dom` (ES modules). `dom/standard.js` replaces `document` by a `Document` (`install()`,
  before the scripts of `<assets>`), fills its `<body>` with the `<layout>` (`ready()`), then fires its events
  once the module scripts ran (`loaded()`). The functions of the document of nidium (`loadFont()`,
  `getFrameStats()`...) are copied on it.
- `dom/tree.js` has the nodes (`Node`, `Text`, `Element`, attributes, lists, what changes the tree), `dom/html.js`
  the classes of the HTML elements (reflected attributes, state of the form controls, `<template>`),
  `dom/document.js` `Document` and `DOMImplementation`, `dom/style.js` `CSSStyleDeclaration` (`element.style`,
  kept in the `style` attribute). The state of a node is behind symbols exported by `tree.js` (`symbols`), and the
  functions the other files need are in its `internals`. Children are a linked list; `childNodes`, `children` and
  the `getElementsBy...` lists are proxies filled when they are read, again once a version counter changed.
  Attributes are plain records (`{ns, prefix, local, name, value, owner, node}`), their `Attr` node only exists
  once a script asks for it. A class reacts to its attributes and to the tree by overriding `s_AttrChanged`,
  `s_Inserted`, `s_Removed`, `s_ChildrenChanged`, `s_Cloned`; what displays the document registers an observer
  on it (`s_Observer`: `inserted`, `removed`, `text`, `attribute`, `control`).
  A node is only created by the DOM (`construct()`, `createText()`...): the constructors throw otherwise.
- `src/Embed/dom/events.js` has `Event`, `EventTarget` and the dispatch: the path of an event is built by calling
  the `s_GetParent` method of each target, that nodes override. Every class of the web is finished with
  `finishInterface()` (enumerable members, `Symbol.toStringTag`). `dom/uievents.js` has the other event classes
  (`MouseEvent`, `KeyboardEvent`...), which only hold what their constructor is given. What a click does (a
  checkbox, a submit button, a label) is the `s_Activation` method of the element, with `s_PreActivation` and
  `s_CanceledActivation` for what changes before the listeners run; only a `MouseEvent` does it.
  A class that has to know when it's listened to defines `s_ListenersChanged` (called with the type when a
  listener of it comes, goes or changes). `AbortSignal` does: a signal `any()` made is known by what it follows
  through a weak reference, and kept by it (`holdDependent()`) only while it has a listener or an algorithm,
  as the standard says. Until 2026-12-21 nothing kept it: its listeners refer to nothing but it, and a
  collection before it aborted took it with them.
- `dom/selectors.js` parses selectors (cached by their text) and matches them from right to left; it's what
  `querySelector()`, `matches()` and `closest()` use (`dom/markup.js`) and what the stylesheets will. The states it
  can't know (`:hover`, `:focus`, `:checked`...) are asked to its `hooks`.
- There is no HTML parser, on purpose. `innerHTML`, `outerHTML` and `insertAdjacentHTML()` (`dom/markup.js`)
  read markup with the XML parser of nidium (`NML.parse()`, rapidxml, also what reads the `<layout>` of an
  application): it must be well formed (`<br/>`, quoted attributes with a value, `&amp;` `&lt;` `&gt;` `&quot;`
  `&apos;` `&#...;` only), a `SyntaxError` is thrown otherwise, and text made of spaces only between two tags
  is dropped. React and Vue create their nodes one by one: markup is for `v-html` and `dangerouslySetInnerHTML`.
  The compiler of Vue writes the static parts of a template as HTML strings (`<br>`, `<input disabled>`) given
  to `innerHTML`: build Vue applications with `compilerOptions: { hoistStatic: false }`. What is written
  (`innerHTML` read) is XML too. The `dom-web-spec` branch has what was removed in December 2026: the HTML
  parser of the specification, an XML parser in JS, `DOMParser` and `XMLSerializer`.
- Styles: `dom/css.js` parses stylesheets (nested rules, `@media`, `@supports`, `@layer`, `@import` of local
  files, `@property`, `@keyframes` and `@font-face` kept for later) into the objects scripts see (`CSSStyleSheet`,
  `CSSStyleRule`..., `insertRule()`, `document.styleSheets`, `adoptedStyleSheets`), and evaluates media queries
  (`matchMedia()`) and `@supports` conditions. `dom/cssvalues.js` knows the properties (initial value, inherited
  or not, shorthands and logical names) and the values (colors up to `oklch()` and `color-mix()`, lengths,
  `calc()`), without the DOM. `dom/cascade.js` has one `StyleEngine` per document: the rules indexed by the id,
  class or tag of their subject, the cascade (origins, layers, specificity, `!important`), `var()`, inheritance,
  computed values, the default stylesheet of HTML, and `getComputedStyle()`. Computed styles are shared objects:
  elements that match the same rules with the same `style` attribute, under parents that let them inherit the
  same values (`style.inh`), get the same object, so a style that changed is one that isn't the same object.
  The engine is the observer of its document: for each change it finds what may be styled differently from
  what the selectors read (`Index.*Features`: the element, its subtree, its siblings, everything for `:has()`)
  and queues it (`pending`, each element once per level: every child added under a rule like `:first-child`
  asks for all of them, and what displays the document takes the queue with `take()`).
  The rules an element matches (`StyleEngine.match()`) are found one of two ways, which `NIDIUM_STYLE_MATCH`
  chooses: `js` (`matchScript()`: the index of the engine and `selectors.js`) or `native`
  (`matchNative()`: the style engine of nidium, `src/Style`, which knows nothing of this DOM). Without the
  variable it's `native` when the engine of JS has no JIT (`NIDIUM_NO_JIT`) and `js` otherwise: with
  the JIT, keeping the nodes takes back what the matching gives. `check` does both for each element and prints `[style] MISMATCH` with the element and the
  two lists when they differ: run the suites of `tests/dom` with it after changing either (0 today).
  Without a JIT `native` is what runs, so `NIDIUM_NO_JIT=1 tests/dom/run.sh` is its test: until 2026-12-21
  `run.sh styles` failed 43 checks of 71112 that way, the native selectors wanting a parent for a place among
  siblings (`:first-child`, `:nth-child()`...), which the root of a document hasn't (Selectors 4 doesn't ask
  for one, nor does `selectors.js`): `html:first-child > body` styled nothing.
  What native needs: the rules, given to a `StyleRules` when the index is made (`buildNative()`: the
  resolved text of each rule, its origin and layer as one number; `signature()` then gives a number for the
  set of rules, whose entries and cache key are made once, `native.sets`); a rule it would read another
  way (a namespace prefix, `:state()`) stays matched in JS and is merged (`native.fallback`); and a
  `StyleNode` for each element (`element[s_Node]`, its `data` is the element), which follows what the
  observer is told: made when an element is first put somewhere, with what it has (`nodesOf()`), moved
  and removed with it (`mirrorInserted()`, `mirrorRemoved()`), given its id, its classes and only the
  attributes the selectors read (`mirrorAttribute()`, `Index.selected`). When new rules read an attribute
  the nodes don't have, or `:empty`, every node is made again from the document (`engine.mirror` is
  another object: a node of the tree before isn't used). `:hover`, `:active`, `:focus` and `:focus-visible`
  are states set on the nodes, from what the engine is told (`state()`, applied before the next match,
  `settle()`); the other states of HTML (`:disabled`, `:checked`, `:link`, `:focus-within`, `:lang()`...)
  are asked to `selectors.state()` when a selector wants them (`defineState()`). Whatever makes an
  element focused, hovered or active without telling the engine is then a wrong style: `focus.js` tells
  when a focused element is found out of its document.
  A resized window makes every style computed again (`StyleEngine.resized()`) only when the result of a media
  query of the rules changed (`Index.queries`) or a style has a length in `vw`, `vh`... (`cssvalues.usage`):
  new styles are new text styles, and every paragraph is then made and shaped again (32 ms a frame for the
  long text of `dom-showcase`, 2 ms without).
  What the system says is in the same environment (`css.hooks.environment()`, set in `standard.js`: `dark`
  from `window.colorScheme` for `prefers-color-scheme`, `coarse` on a phone for `pointer` and `hover`,
  `safeArea` from `window.safeAreaInsets`), and `resized()` is also what is called when it changes
  (`windowing.hooks.media`, from the `colorschemechange` and `safeareachange` events of nidium, which
  `window.js` fires again as DOM events) and at the first layout. `env(safe-area-inset-*)` is the same for
  every element: it's replaced when declarations are read (`expandDeclarations()`, by `substitute()` with
  `"env("`; an unknown name takes its fallback, or drops the declaration), `cssvalues.usage.environment` tells
  one was read, and a change of the safe area then computes everything again and empties the cache of the
  `style` attributes (`inlineCache`). A `MediaQueryList` that has a `change` listener is kept alive (`listened`
  in `css.js`, through `s_ListenersChanged`): scripts keep the listener, not the list.
  An element whose `style` attribute alone changes (an animation: `el.style.left = ...` at each frame) isn't
  computed again: the engine remembers what the last style of each element came from (`s_Last`: the rules it
  matched, its parent context, its declarations), and `derive()` makes the next one from it when the same
  declarations have other values, for properties nothing else depends on (not inherited, no shorthand, no
  `var()`, no `!important` rule, not `display`, `position`, the borders: see `derivableProperty()`). Such a
  style is a copy with these values, says what it was made from (`style.delta`: the style before and the names
  that differ) and is kept in no cache. `engine.shape` changes with anything that can change what an element
  matches (the tree, an attribute that isn't `style`, a state): until then the rules of an element aren't
  matched again. The styles of elements with a `style` attribute are in a cache of their own
  (`context.inlined`), emptied when it has 2048 of them.
  A custom property that an element is given at each frame (`el.style.setProperty("--x", ...)`: a light that moves,
  a theme that slides) only costs the elements that read it (`StyleEngine.spread()`, since 2026-12-22). Such an
  element gets an inherited context of its own the first time (`owned`), where the values then change without the
  object being another one, so the styles under it stay the ones they are; a style knows the names it read
  (`style.reads`) and the declarations that did (`style.recipe`, null when something else is worked out of them:
  a font size, a color, another custom property; that element is then computed as a whole), and `recast()` makes the
  next one from these alone, with a `delta`. A context under an owned one is `live`: what is declared there is kept
  even when it's the value of the parent. The children of a box whose own values changed are left alone, unless one
  took a value that isn't inherited from it (`style.lent`). `box-shadow` is a template there (`dom/shadows.js`):
  `calc(var(--x) * 2px)` is parsed once, and is a multiplication after; such a value is an object in
  `style.values`, whose text is only made for `getComputedStyle()`. The second part of `tests/dom/styles` compares,
  after random changes, what was followed with the same document computed again: run it with a few `SEED`s and
  `ROUNDS=100` after a change there. 3,000 boxes that get other shadows at each frame, in a document of 14,000
  elements: 22 to 26 ms of JS a frame, about 110 before.
  Not there: pseudo-elements are only computed
  (`getComputedStyle(e, "::before")`), no `@scope`, `@container`, animations nor transitions, and a declaration
  is kept as written (`el.style.margin` isn't normalized).
- Display: `dom/display.js` gives a canvas to each element that has a box (none for `display: none`, nor for
  the inline boxes that are only text). `canvas.setLayout(style)` (native) gives Yoga the style of a box with the names and the
  meanings of CSS (static, relative and absolute positions, borders, `auto` margins, `box-sizing`), without the
  errata of the other canvases; given another canvas it copies its style, so boxes with the same computed style
  share one template canvas (`style.layouts`). A canvas only paints (a `paint` listener, so a context) when its
  box has a background, a border or text. Changes are applied once per frame, in `Display.flush()`, called by
  the `_onbeforelayout` hook of the window (`JSWindow::callBeforeLayout()`, after the `requestAnimationFrame()`
  callbacks, before the layout): the elements the style engine queued get their style again (a style that is
  the same object changes nothing; children are computed again only if their parent's changed), then the boxes
  whose children changed (`structure`) get their canvases in the order of the document (`Display.order()`: a node
  that is moved was taken out and put back, so it's still in the old list of its holder). A style derived from
  the one a box had (`style.delta`, see the styles) that only changes `left`, `top`, `right`, `bottom`, the
  sizes, `opacity` or what is painted isn't looked at as a whole (`Display.adjust()`): what was worked out of
  the style before is kept, each length is given alone to Yoga (`canvas.setLayoutLength(which, value)`,
  native) and the box is only painted again if what it paints changed. 1,000 elements moved at each frame
  cost 4 ms of JS (33 ms when each one got a new style, a template canvas and a `paint`). `align-content`
  (`center`, `end`) on a block moves what it has when it's higher than it, as in CSS: it's how a `<button>`
  has its label in its middle (default stylesheet). This is the flexbox of
  Yoga, not the layout of CSS: a flex container is one; a block is a column; grids, floats and tables aren't
  laid out, `position: fixed` is `absolute`, no `z-index`, transforms.
  `<select>` only shows its value. The mouse events the canvases get become the ones of the DOM
  (`pointer*`, `mouse*`, `click`, `dblclick`, `contextmenu`, `wheel`), with `:hover` and `:active`. Clicks
  in a row (`detail`: a word, a line) are presses at the same place, 4 pixels at most from the one before.
  A finger (`Display.finger()`, the `finger` event of the window, through `window.js`: `hooks.finger`) is a
  pointer of its own (`pointerType` "touch", `pointerId` its number plus one, sent to what it came down on) and
  the touch events (`touchstart`, `touchmove`, `touchend`, `touchcancel`), at once; the mouse the first finger
  makes comes a frame later and gives the mouse events only (`fire()` makes no pointer event of it), after the
  touches of a tap, as in a browser. What a finger comes down on is asked at once to
  `document.getCanvasAt(x, y)` (`CanvasHandler::canvasAt()`: what `dispatchMouseEvents()` answers during a
  frame, from the positions, the matrices and the clips the last frame left: change both together), where
  upstream asks its display tree; an event of the mouse still comes with its canvas. The finger is kept (see
  Scrolling) when its `touchstart` or `touchmove` is prevented or when `touch-action` says `none`
  (`touchActionOf()`: the values of the element and of its parents, intersected; `pan-x` or `pan-y` let it scroll
  along one axis, `computedOf()` reads them from the box, or from Stylo). A finger that scrolls gets
  `pointercancel` (`cancelPointer()`, from the `mouseup` that is `cancelled`), its touches go on; one that stays
  500 ms without moving fires `contextmenu` and its release clicks nothing (`longPress()`); the focus is given
  when a finger lifts from a tap, not when it comes down (`this.tapped`). `setPointerCapture()`,
  `releasePointerCapture()` and `hasPointerCapture()` are there (`this.captures`), for the mouse while a
  button is down and for fingers.
  The cursor is the `cursor` of the element under the mouse (`Display.updateCursor()`, after the styles of
  what is hovered): `canvas.cursor` of the canvas that is there, which takes the names of CSS (`default`,
  `pointer`, `text`, `grab`, `grabbing`, `crosshair`, `col-resize`, `row-resize`..., `none`). A canvas
  without cursor has the one of its parent, so only the canvas under the mouse has one. On macOS a cursor is
  one of SDL (`UICocoaInterface::setSystemCursor()`): its view has a cursor rectangle, what is given to
  AppKit directly doesn't last.
  `tests/dom/run.sh display` checks all this by reading pixels and the geometry of the canvases.
- Scrolling: a box with `overflow: auto` or `scroll` is scrolled by its canvas (`scrollableX/Y`: what is out
  of the box isn't drawn), and so is the window when the document is higher than it. The wheel and the trackpad
  are native (see "Scrolling" in Applications); the `mousewheel` event of the canvases is the `wheel` of the DOM. `display.js` keeps the position in its limits after each
  layout (`clampScroll()`), fires `scroll` once per frame (on the element; on the document for the window),
  and shows a bar while it's scrolled (a canvas over the right side of the box, `showBar()`). The bar is
  used with the mouse (`barMouse()`, before anything else in `Display.mouse()`): it comes when the mouse is
  over the side where it is (`laneAt()`, from the place of the boxes: a bar that isn't shown gets no event),
  wider and on a track as long as the mouse stays, its thumb is dragged, a press above or under it scrolls
  by nearly what is seen. The document gets none of these events (no focus, no click), only the hover. The
  window tells when the mouse leaves it (`_onmouseleave`, `Display.leave()`): nothing is hovered anymore. Elements have
  `scrollTop`, `scrollLeft`, `scrollHeight`, `scrollWidth`, `clientHeight`, `clientWidth`, `scrollTo()` and
  `scrollBy()`: the sizes are the ones of the last layout (nothing forces one), and a position that is set is
  clamped after the next, so `scrollTop = scrollHeight` goes to the end of what was just added. A box that
  scrolls isn't the canvas of its text (its text has its own), and what it scrolls ends after its padding
  (`CanvasHandler::m_ContentHasEdges`). The wheel stops where the native code says what is scrolled ends
  (`CanvasHandler::scroll()`: the children of the canvas), which has to be what `contentOf()` finds: a canvas
  added over a box that isn't a part of what it has (its bar) is `position: "fixed"` for `setLayout()`, which
  is neither scrolled nor counted. A box with `position: fixed` in CSS is given as `absolute`. It's also where the absolutely positioned boxes it has are placed
  (`relative` for Yoga, even when it's `static` in CSS): its canvas scrolls and clips them anyway, and its bar
  is one of them. `element.scrollIntoView()` (`Display.scrollIntoView()`, `bringIntoView()`: `block` and
  `inline` are `start`, `center`, `end` or `nearest`) is done at the next frame, from the last layout (tried
  again for three frames for what was just added), on the boxes that scroll around the element, then the
  window; `Display.boundsOf()` is where an element is (its canvas, or for a span the rectangles of its text in
  the paragraph of its run; the Stylo display asks its node). The text field that has the focus is shown the
  same way when the focus comes, its caret moves or the window gets another size (`revealFocus`,
  `showFocus()`: the keyboard of a phone makes the window shorter), and of a field that is larger than what is
  seen, the line of its caret. Not done: `window.scrollY` and `scrollTo()`,
  smooth scrolling, a bar for what is scrolled sideways, `position: sticky`, the horizontal scrolling of a text that
  doesn't wrap (its canvas is as wide as its box), and the clip follows the box, not its round corners.
- Text is laid out by paragraphs (see Text in the Skia section). What a box has of text and inline boxes between
  two blocks is a run: one `Paragraph`, drawn by one canvas that Yoga measures with it. `collect()` goes through
  the children and writes what the paragraph is made of in a list (`ops`: a `TextStyle` to push, `POP`, a string,
  the box of an atom); the paragraph is only built again when this list changed, so looking at a box again is
  cheap. White space is collapsed there, as `white-space` says, across the text nodes of the run.
  - A box that only has text is the canvas of its run (`box.own`): its paddings are added by Yoga. Otherwise a
    run has its own canvas, in the order of the document among the blocks.
  - An inline box without padding, border nor margin is a span: no canvas, a style pushed in the paragraph of
    the box it's in, through any number of spans (`TextStyle` objects are shared: `nativeStyle()`). Its
    `text-decoration` goes to the text of its children, its `background-color` is the one of its text. The mouse
    finds it from the place of its characters (`spanAt()`), so `:hover` and the events of a link work. An inline
    box that has a block inside is displayed as a block (`collect()` takes back what it added).
  - The other inline boxes (`inline-block`, `inline-flex`, the controls, a span with a padding) are atoms: a
    placeholder in the paragraph, and their canvas next to the one of the text in a canvas for both (the one
    Yoga measures can't have children), placed out of the flow. A placeholder needs the size of its atom, which
    the layout gives: after the layout, the `_onafterlayout` hook of the window (`Display.place()`) gives the
    paragraph the sizes that changed and puts the atoms where the lines have them; when something moved it
    returns true and the layout is computed again (`Frontend::Context`, 4 times at most per frame). An atom
    doesn't break in lines.
  - `system-ui`, `-apple-system`, `ui-sans-serif` are the font of macOS (San Francisco, `.AppleSystemUIFont`
    for CoreText: it has no family that is listed) and `ui-monospace` its monospaced one; `sans-serif` stays
    Helvetica Neue. The form controls use `system-ui` by default.
  - What the generic families of CSS are is a table per platform (`dom/fonts.js`: one for the text, one for
    the 2D context of a `<canvas>`, and the font of a text that names none). Windows has what the browsers
    have there (Arial, Times New Roman, Consolas, Comic Sans MS, Impact, Segoe UI for `system-ui` and the
    like), Linux leaves the generic names to fontconfig and only names the `ui-` ones. A name the system
    doesn't know gives its default font: until 2026-12-18 the table was the one of macOS everywhere, and
    `monospace` (Menlo) was Arial on Windows.
  - The text properties that are applied: `font-family` (the whole list), `font-size`, `font-weight`,
    `font-style`, `color`, `line-height`, `letter-spacing`, `word-spacing`, `text-align` (`justify` too),
    `direction`, `white-space`, `text-transform`, `text-decoration-*` (but the thickness), `text-shadow`,
    `vertical-align` (`sub`, `super` and lengths on spans; `middle`, `top`, `bottom` on atoms),
    `text-overflow: ellipsis` (with `white-space: nowrap` and a hidden overflow) and `line-clamp`.
    `<br>` is a line feed. Not done: `text-indent`, `word-break`, `hyphens`, tabs, floats, `::first-line`.
- Who paints: a box whose paint is a color, borders, shadows, an outline and a text is painted by nidium
  (`canvas.setBox()`, a `BoxStyle` made once per computed style: `boxStyleOf()`), and so is the canvas of a run.
  `Display.paint()` is for the others: the layers of `background-image`, the fields, the images, the controls. A
  box that was painted by it once stays so (its canvas has a 2D context). `Display.paints(box)` is what tells
  that the style or the text of a box changed, whoever paints it (`requestPaint()` alone paints what the box
  was given again). `NIDIUM_BOX_PAINT=js` paints everything in JS, to compare: the pixels have to be the same.
- Paint (`dom/paint.js`): what a box draws behind its content, parsed once per computed style (`paintOf()` in
  `display.js`) and drawn in this order: the shadows around it, its color, the layers of `background-image`
  (the last one first), the shadows inside it, its borders.
  - A layer is a tile (a `linear-gradient()`, a `radial-gradient()`, a `url()`) with its `background-size`
    (`cover`, `contain`, lengths, `auto`), `background-position`, `background-repeat` (repeated or not, on each
    axis), `background-origin` and `background-clip`, clipped to the round corners of the box
    (`ctx.roundRect()`, native). A gradient is made once per size of tile and kept on the layer; a radial one
    is a circle of radius 1 that is scaled when it's drawn, which gives the ellipses.
  - The background of the root element, or of the body, is the one of the window: its color and its layers
    are drawn by the viewport, at the size of the window (`Display.updateBackground()`).
  - `box-shadow`: any number of them, with spread, blur and `inset`. `ctx.boxShadow()` (native) draws one as
    CSS has it: around the box only (nothing under it, a transparent box stays so) or inside it only. The
    canvas of the box has a `coating` as wide as what its shadows and its outline need (`paint.reach`).
  - `backdrop-filter` (every function but `drop-shadow()` and `url()`): a `BackgroundEffect` per filter and
    radius (`effectOf()`), in the `BoxStyle` of a box nidium paints and on the canvas of the others
    (`Display.around()`); see Graphics, in Architecture. A `<canvas>` has `backgroundEffect` too (of nidium).
  - Borders that are the same on the four sides are one stroke. The others are drawn by `ctx.boxBorders()`
    (native): what is between the round shape of the box and the one of what is inside, each side with its
    color up to the diagonals of its corners (so borders of a box without size draw a triangle). Only
    `solid` : the other styles (`dashed`, `dotted`, `double`...) are drawn as it.
  - Images (`dom/images.js`): each URL is loaded once with the `Image` of nidium and shared by what uses it;
    a box that waits for one is painted again when it comes. `<img>` is a leaf box that has the size of its
    image, or the one its `width`/`height` attributes give (one of them alone, or one CSS size alone, keeps
    the proportions through `aspectRatio`), drawn where `object-fit` and `object-position` put it. It has
    `naturalWidth`, `naturalHeight`, `complete`, `currentSrc`, `decode()`, and fires `load` or `error`.
    `width` and `height` are the attributes, and the size of the image without them (not the one of its box).
    `new Image(width, height)` makes an `<img>`, as in HTML (`standard.js`): the `Image` class of nidium, which
    `images.js` loads the pictures with, isn't a global of a standard application.
  - Not done: `conic-gradient()`, gradients that repeat (drawn once), `background-attachment`, `border-image`,
    `srcset`/`<picture>`, `loading="lazy"`, one radius per corner, `filter`, `mask`, `clip-path`.
- `<canvas>` (`HTMLCanvasElement` in `dom/html.js`): `getContext("2d")`, `getContext("webgl")` and
  `getContext("webgpu")` (see the WebGPU section) give the
  contexts of nidium, of a canvas of nidium the element owns once one was asked (`s_Surface`): it's drawn
  whether the element is displayed or not, and `fitSurface()` in `display.js` puts it in the canvas of the
  box, inside its paddings and borders (the mouse there is on the element: `s_PartOf`, as for a bar).
  - As in HTML, `width` and `height` are the pixels of its bitmap (`canvas.setSurfaceSize()`, see Graphics),
    stretched to the box, whose size they are when CSS gives none (300 by 150 by default, the proportions are
    kept when CSS gives one size). A unit of the context is a pixel of the bitmap: for a sharp one on a
    display with a ratio of 2, the application makes it twice as big as its box and scales, as on the web.
    Setting `width` or `height` gives another bitmap, empty (the state of the context is kept, but the
    transform). With a WebGL context, only another size does, and the viewport stays what it was (see the
    WebGL section).
  - `autosize` (attribute, `autoSize` property: of nidium, read when the first context is asked) is what the
    canvases of the framework of 2016 did: the bitmap is the box, with the pixels of the display, a unit is a
    point, and it follows the size of the box: the element then gets a `resize` event, what was drawn has to
    be drawn again. With a WebGL context its drawing buffer has one pixel per point unless the context asks
    otherwise (`{ pixelRatio }`, see the WebGL section).
  - `ctx.canvas` is the element, a WebGL context has `drawingBufferWidth`/`Height`, and `drawImage()`,
    `createPattern()`, `texImage2D()` and `texSubImage2D()` take a `<canvas>` or an `<img>` (wrapped once on
    the prototypes of nidium, `wrapSources()`).
  - What the 2D context of nidium doesn't have of the one of HTML is added to its prototype
    (`completeContext2D()`): `resetTransform()` and `ellipse()`. The properties of the native classes can't
    be redefined (they are permanent): what the DOM changes has to have another name there. `setShader()`
    (`additions/Context.js`, loaded for standard applications too) puts a fragment shader over what a 2D
    context drew.
  - `font` is the one of HTML on the contexts a `<canvas>` gives: a font of CSS, whose generic families are
    the ones of `dom/fonts.js`, read back as it was written (nidium keeps the text with the state,
    `fontText`), and left as it was when it isn't a font. The 2D context of this fork has a native `font`
    (`"italic 300 24px Georgia, serif"`, which reads back as it was understood: `"700 20px Menlo"`), that
    its class keeps for the canvases of the framework: the one of HTML is a property of each context
    `getContext()` gives (`contextFont` in `html.js`), which gives the native one the weight as a number and
    the whole list of families. Without a native `font` (upstream) it's on the prototype and sets
    `fontSize`, `fontFamily` (the first family) and `fontStyle`.
  - The surface is the only child of the canvas of the box, in its flow: out of the flow Yoga would place it
    in the closest parent that is positioned, which isn't its box.
  - Mouse events have `offsetX`/`offsetY` (from the inside of the borders of the target, `Display.fire()`).
  - `toDataURL()` gives the bitmap as a PNG (`canvas.toDataURL()` of nidium, native: `JSCanvas::Snapshot()`
    makes an image of what a 2D or a WebGL context has, the latter read by the CPU ; any other type asked
    is a PNG too, as HTML allows), and an `<img>` loads a `data:` URL: `images.js` gives the bytes to the
    `Image` of nidium (`image.src = arrayBuffer`). `drawImage()` takes a canvas with a WebGL context
    (`Snapshot()` again): its drawing buffer, so nothing after a frame unless it's preserved.
  - Not done: `toBlob()`, a JPEG from `toDataURL()`,
    `object-fit`, and in the 2D context: `getTransform()`, `Path2D`, `isPointInStroke()`,
    `createConicGradient()`, `filter`, the metrics of `measureText()` but `width`, a list of fonts (the first
    family is the font).
- `<video>` and `<audio>` (`dom/media.js`, the classes are made there for `html.js`): the media elements of HTML
  over the player of nidium. A `<video>` has a `Video` of nidium that draws on a canvas the element owns, whose
  bitmap has the size of the video (`setSurfaceSize()`); an `<audio>` has a `source` node of the audio graph. Their
  sound goes to one `target` node through a `gain` node per element (`volume`, `muted`).
  - What is there: `src`, `load()`, `play()` (a promise), `pause()`, `currentTime`, `duration`, `paused`, `ended`,
    `seeking`, `readyState`, `networkState`, `error` (`MediaError`), `volume`, `muted`, `loop`, `autoplay`,
    `buffered`/`seekable`/`played` (`TimeRanges`), `canPlayType()`, `videoWidth`/`videoHeight`, `poster`,
    `getVideoPlaybackQuality()` (the pictures shown and dropped, `Video.shownFrames`/`droppedFrames` of nidium:
    how tests tell that a video plays well), and the
    events (`loadstart`, `durationchange`, `resize`, `loadedmetadata`, `loadeddata`, `canplay`, `canplaythrough`,
    `play`, `playing`, `waiting`, `pause`, `timeupdate` every 250 ms, `seeking`, `seeked`, `ended`, `volumechange`,
    `error`, `abort`, `emptied`), fired later in the order of HTML (`later()`: a microtask). `new Audio(url)` makes
    an `<audio>` (`standard.js`; `Audio.getContext()` of nidium stays on it).
  - The state of an element is one record (`s_Media`). The events of the player of nidium are only what moves it
    (`ready`, `frame`, `seek`, `end`, `error`); the ones of the element come from what the element was asked. Seeks
    are given to nidium one at a time (`seek()`, `sought()`): the last time asked replaces the ones that wait.
    While it's paused `currentTime` is the time it was paused at or sent to, not the clock of nidium.
  - `display.js` draws what `media.pictureOf()` gives, as an `<img>` (`paintImage()`: `object-fit`, `contain` by
    default, `object-position`, round corners): the poster until it's played or sought, then the canvas of the
    video, at each `frame` event (`observer.frame()`: a repaint, nothing else). Its size is the one of the video
    (of its poster before, 300 by 150 without), as an `<img>` has the one of its image. `drawImage()`,
    `createPattern()` and `texImage2D()` take a `<video>` (`media.sourceOf()`).
  - An element that plays is kept (`active` in `media.js`) whether a script refers to it or not; one that is
    removed from its document is paused; the others are collected with their player.
  - Files are opened by their path, and only the ones under the directory of the application (`Core::Path`).
  - Not done: `controls` (an `<audio>` is never displayed, a `<video>` has no bar), `playbackRate` (setting
    another speed throws), `<source>` and `<track>`, `preload` (everything is opened at once), `progress` and
    what tells about the network, and a `<video>` whose file has no video stream fails.
- Focus (`dom/focus.js`): `focus()`, `blur()` and `document.activeElement`, the events (`blur`, `focusout`,
  `focus`, `focusin`), `:focus`, `:focus-within` and `:focus-visible` (after a key, and always for a text field).
  What can have it: form controls that aren't disabled, links with a `href`, anything with a `tabindex`. A press
  of the mouse gives it to the closest such parent (to nothing otherwise), the Tab key to the next one in the
  document (positive `tabindex` first), a label to its control, `autofocus` when the layout is ready. Enter and
  the space bar click what has it (buttons, checkboxes, links). `outline` is drawn around the box: its canvas
  has a `coating` as wide (`Display.around()`), and an inline box with an outline isn't a span anymore.
- Text fields (`dom/editing.js`): `<input>` of the text types and `<textarea>` are edited. The value and the
  selection are on the element (`selectionStart`, `setSelectionRange()`, `setRangeText()`, `select()` in
  `html.js`); editing changes them as the user does, through `html.internals.setText()` and never through the
  `value` property, which React replaces on the element to know what it wrote itself. Each change fires
  `beforeinput` (cancelable) and `input` with its `inputType`; `change` comes when the field loses the focus
  or on Enter, which also submits the form of an `<input>`.
  - The caret stops between grapheme clusters (`Intl.Segmenter`, also for the words): an emoji is deleted at
    once. Keys are the ones of macOS there (alt: words, cmd: lines and commands, the ctrl keys of Cocoa) and the
    ones of the others elsewhere (ctrl). Copy, cut and paste use `document.setPasteBuffer()`/`getPasteBuffer()`
    and fire `copy`, `cut`, `paste` (`ClipboardEvent`, text only). Undo keeps the value and the selection before
    each group of edits (typing in a row, until a space).
  - Composition (`window._ontextedit`): the text being composed is in the value, underlined, between
    `compositionstart` and `compositionend`; SDL ends it (an empty text) before it sends what was typed.
  - `display.js` draws a field from a `Paragraph` of its value (`Display.fieldOf()`: the placeholder when it's
    empty, a bullet per code unit for a password, so that offsets are the ones of the value), scrolled to its
    caret, with the selection and a caret that blinks (one timer, only while a field has the focus). What
    depends on the lines (up, down, the ends of a line, the place of the mouse) is asked to this paragraph
    through `editing.hooks`. A click puts the caret, the second selects the word, the third the line.
  - `textFormats` (of nidium, not of the web) is what a rich text editor needs of a field: a list of
    `{start, end, bold, italic, underline, strike, color, background, size}` (offsets in the value, the later
    ones win over the ones before) that the paragraph of the field is built with, so the caret, the selection
    and the mouse follow. The field stays a plain one: editing doesn't know the formats, who sets them moves
    them when the value changes (in its `input` listener). `~/dev/nidium-demo/dom-form/rich.js` is such an
    editor (and `dom-showcase/text.js`): a number per code unit for its look, and what was replaced found from the caret.
  - Tests give keys as nidium does: `window.fireEvent("keydown", { keyCode, shiftKey, metaKey... })`,
    `window.fireEvent("keypress", { char })`, `window._ontextedit({ val, start })`. One that copies or pastes
    replaces `document.setPasteBuffer` and `getPasteBuffer` first: they are the clipboard of who runs it.
  - The keyboard of the system (see Typed text, in Applications): a field that gets the focus starts text input
    with what its attributes say (`textInputOptions()`: `type`, `inputmode`, `enterkeyhint`, `autocapitalize`,
    `autocorrect`), and it's stopped in a microtask once no field has it (not between two fields).
    `syncTextInput()` gives the system the value and the selection when they changed (from the paint of the
    field) and after each key, text or composition it gave (`window.js`: what the system did, the field may
    not have); `selectRange()` is the selection the system made (`_ontextselect`). `paintField()` tells where
    the text is (`setTextInputLayout()`), and when the system draws the caret and the selection
    (`field.system`) it draws neither, doesn't blink, and a press doesn't move the caret.
  - Not done: `<select>`, `contenteditable`, the selection of the text of the page, `type="number"` as more
    than text, scrollbars, drag and drop of text, spell checking.
- What Vite and the routers ask of the window and of `<link>`, found with a Vue application that uses Pinia and
  Vue Router (`~/dev/nidium-demo/onde-vue`): `history` only keeps a state (`dom/window.js`: no pages, which is
  enough for `createMemoryHistory()`); `link.relList.supports()` answers ("stylesheet" only) instead of throwing;
  `link.href` is resolved; and a stylesheet `<link>` fires `load` (or `error`) once it's read, which the code of
  Vite waits for before a dynamic `import()` of a part that has styles.
- In a standard application the global object becomes a `Window` (`dom/window.js`: its prototype is replaced, it's
  the last target of the events of the document) and the events of nidium's window are fired again as DOM events:
  `ready` (also named `load`), keys on `document.activeElement`. An exception nobody caught is first given to the `_onuncaught(error, promise)` function of the
  global object (`JSUtils::ReportUncaught()`), which fires `error` or `unhandledrejection` on the
  window: it's only written on the console if no listener cancels the event.
- Natives for every context (`JSGlobal.cpp`, `JSWeb.cpp`): `queueMicrotask`, `structuredClone`, `atob`/`btoa`,
  `performance`, `self`, `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder` (UTF-8 only). The classes of
  `JSWeb.cpp` are JS over a few natives (`JSWebScript.h`), also registered in the threads.
  `JSGlobal::ThrowDOMException()` throws a `DOMException` when the class exists (frontend), a `TypeError` otherwise.
- npm packages: `import` and `require()` read `package.json` (`exports`, `module`, `main`) and look in the
  `node_modules` of the parent directories. A CommonJS file of a package is imported as its default export (React
  from npm; see `src/Binding`, in Architecture), or goes through Vite. `process.env.NODE_ENV` is
  `"development"` unless set.
- `requestAnimationFrame()` callbacks run in the order they were registered and get a time on the clock of
  `performance.now()`, which never goes back (`Context::callFrame()`): the display tells when its frame will be
  shown, a frame that isn't one of the display is told now, and a tick that waited goes on with the time it
  had (an edge of the window dragged for ten seconds was a time ten seconds in the past, and what adds up the
  time between frames stopped for as long: found with the turntable of Onde, which is drawn 60 times a second
  at most).

## TLS

Clients (`HTTP`, `WebSocket`, `Socket.connect("ssl")`, images, ...) verify the certificate and the name of the server, see
`nl_ssl_setup_client()`. On Linux the authorities are the ones of the system (`ca_files` in `nl_ssl.c`), on Windows
its store of roots. On macOS and iOS the system checks the certificate itself (since 2026-12-21,
`nl_ssl_system_verify()`, the verify callback of the client context, upstream's libapenetwork `f1e22b9`): the chain
the server sent and the name asked for go to `SecTrust` with an SSL policy, so its trust store counts, with what the
user added (iOS has no file of authorities) and what it knows to be revoked; a refusal is the error of OpenSSL that
says it (expired, not yet valid, name, revoked, self-signed, not trusted). Its answer may need the network (an
intermediate authority the server didn't send), and the loop waits for it. `SSL_CERT_FILE` (or `SSL_CERT_DIR`), when
set, is used instead everywhere. The `rejectUnauthorized: false` option of a connection disables the verification.
The certificate of the tests server is self-signed, so its tests use this option: what the system answers was
checked by hand on macOS against public servers (valid ones, and the expired, wrong name, self-signed and unknown
root ones of badssl.com, which now and then closes a connection instead: "Disconnected").

A client keeps the sessions the servers give it and offers one at its next connection to the same name, which then
skips the certificates and their verification (what a handshake costs most: 10 ms and more of the main thread on a
small processor, for each picture of a page when each one has its connection). They're kept with the `SSL_CTX` of the
clients (`nl_ssl_sessions_t` in `nl_ssl.c`): 16 names, 8 sessions each, the name used the longest ago goes first.
Only a session of a connection that was verified is kept, and only such a connection is offered one: nothing is
resumed with `rejectUnauthorized: false`, nor to an address without a name. A session of TLS 1.3 is used once, but
the last one of a name, which stays until the server gives another (a burst of connections would find none
otherwise). The tests server can't check this (its certificate isn't verified); it was checked by hand against
public servers with `SSL_session_reused()`.

## Windows

Native (no WSL), x64, clang-cl and lld-link from the LLVM release, the headers and libraries of Visual Studio 2022
(Build Tools). The `server` and `release` presets build (the frontend draws with OpenGL; audio through WASAPI,
`src/AV/WasapiOutput`: event driven, the low latency periods of IAudioClient3 under 512 samples, PortAudio
as fallback or with `NIDIUM_AUDIO_PORTAUDIO=1`; video decoded by D3D11VA, see below). How to install the tools without administrator rights and to build: README, section Windows. Every command runs in a `cmd.exe` prepared by
`tools\windows\devenv.cmd`; `tools\windows\mozbash.cmd "<command>"` runs one in the bash of MozillaBuild.

- Results on V8 (2026-12-29): the 268 server tests, the C++ tests (197, and the 99 of `src/Loop`) and the 1064
  frontend tests in 67 suites all pass (25 of them are the ones of WebGPU). The checkout needs `git config core.symlinks true` (then delete
  `tests/jsunittest/Global/dummy_symlink.js` and check it out again), which works for an account that can make
  symbolic links: an administrator, or anyone with the developer mode of Windows on.
  `tests/dom/run.sh` (it runs there since 2026-12-18, see `tests/platform.sh`): `react-todo`, `vue-todo` and
  `vue-sfc` 8 of 8, `three-scene` (three.js on WebGPU) 9 of 9, `wpt` 21695 of 35617 in 1102 files (no file
  passes less than `wpt.expected` says), `styles` 186312 of 186312, `interact` 103 of 103, `display` 229 of 229 (its
  checks don't depend on the fonts nor on the keys of a platform: a height is asked to the paragraph, a
  shortcut is the one of `editing.js` for `OS.platform`). An NML of the DOM asks for
  it (`<application dom="standard">`): the framework is the default here.
  `tests/webgl/run.sh` (the WebGL of Windows is the OpenGL binding: its own files, `cts.windows.expected` and
  `cts2.windows.expected`): 746 of the 940 pages of WebGL 1 and 1567 of the 2072 of WebGL 2 pass every check, none
  crashes. `khr-parallel-shader-compile` hangs once the driver has the shaders of the page in its cache: it
  looks for a program that takes half a second to link, four times bigger at each try, and the next one
  (3 MB) takes 25 s. It's recorded as a page that hangs, and so is what a page that needs the network passes
  without it (`origin-clean-conformance-offscreencanvas.html` loads a picture from another host): `--update`
  writes what the run got of every page, so look at the difference of the two files before committing them.
  The socket suites use fixed ports (9027-9105) and `Store.js` one database: one run of the suites at a time, a
  second one fails to listen or to open it.
- FFmpeg's configure and make need GNU make: the `make.exe` of msys2 in MozillaBuild's `msys2\usr\bin` (`mozmake`
  doesn't work for it).
- The shell steps of `nidium_dependency()` run in the bash of MozillaBuild (`NIDIUM_SHELL`). Give it MSYS paths
  (`cygpath -u`) where a tool reads `C:` as a host (tar). Dependencies are built with `/MD` and produce `.lib` files
  (`lib_prefix`/`lib_suffix` in `cmake/Dependencies.cmake`).
- V8 (`tools/v8/build.sh`, in the bash of MozillaBuild) is built with clang-cl and lld-link, against the C++
  library of Visual Studio and the dynamic CRT (`/MD`), as nidium is; `v8_monolith.lib` wants `winmm` and `dbghelp`
  with it. What uses V8 is built like it, without RTTI (`/GR-`). No ctypes (`NIDIUM_NO_CTYPES`): it calls with the
  libffi of the system, and Windows has none.
- `src/Port/windows`: `Port.h` is force-included in every C++ file and must never include `<windows.h>`;
  `include/` has the POSIX headers (`pthread.h`, `unistd.h`, `dirent.h`, `sys/mman.h`, `getopt.h`...) implemented in
  `Port.cpp`. Extend them rather than adding `#ifdef _WIN32` to the code that uses POSIX. `<windows.h>` is
  included with `NOMINMAX WIN32_LEAN_AND_MEAN NOGDI`; a name it defines as a macro (`ERROR_TIMEOUT`, `DELETE`...) is
  `#undef`ined where nidium uses it.
  `tests/gunittest/port.cpp` (`Port.*`) checks what was added on 2026-12-19 as POSIX has it, on every platform:
  `rename()` replaces the file that has the new name (a macro to `nidium_rename()`, `MoveFileEx()`: the one of
  the CRT fails; every function named `rename()` is renamed with it, the ones of `<filesystem>` included),
  `pread()`, `futimens()` and `utimensat()` (with `AT_FDCWD` only), `truncate()`, `mkdtemp()`, `timegm()`,
  `O_CLOEXEC`, and a file mapped `MAP_PRIVATE` with `PROT_WRITE`: read in anonymous memory at once, so the file can
  be replaced or removed while it's "mapped". These and `mmap()` answer `EBADF` for what `open()` gives when it
  fails; any other number that isn't an open file ends the process with its stack, as `read()` does there.
- A C global used from C (`_nl_seed`, `nl_running`) is declared and defined `extern "C"`: the MSVC ABI decorates the
  names of C++ variables, which macOS and Linux don't.
- Windows paths may include a drive prefix (`getcwd()` gives `/`, `realpath()` of Port too); test with `Path::IsAbsolutePath()`, not
  `path[0] == '/'`. The process code page is UTF-8 (manifest), so the CRT takes UTF-8 paths.
- `realpath()` of Port follows links (symbolic links, junctions, a drive that stands for a directory) and gives
  the names as the disk has them, as on POSIX (`GetFinalPathNameByHandle()`; a path that isn't on a drive, a
  share, keeps the one it was given): `require()` knows a file by it. What an application is allowed
  (`Path::AllowDir()`, `AllowFile()`) is allowed as it was written and as `realpath()` gives it, on every
  platform: what it asks afterwards is compared as it's written (`Path.AllowedThroughALink` in
  `tests/gunittest/path.cpp`). `symlink()` is there too (`EPERM` for an account that can't make links).
- Users and groups (`getuid()`, `getpwuid()`, `getgrnam()`, `setuid()`... in Port, with `<pwd.h>` and `<grp.h>`): an
  id is the last number of the SID of an account (1001; 500 for the administrator of a machine, 513 for the group
  of its users), looked up in the domain of the user of the process only. A process can't become someone else:
  `setuid()` and `setgid()` accept who it is and fail with `EPERM` otherwise. So `process.getOwner()` gives these
  ids with the names of the accounts, and `process.setOwner()` throws for anyone else ("Operation not
  permitted"), as it does on POSIX for a user that isn't root.
- A file that is open can't be removed, nor a read-only one; `setvbuf(_IOLBF)` needs a size (no line buffering).
- stdout is unbuffered when it's a file or a pipe (`Frontend/app/windows/main.cpp`), and `fprintf()` of the CRT then
  writes each character with its own system call (4 ms for a line of 130, more when the disk is busy): format into a
  buffer and `fwrite()` it, as `console.log` and `NL_logf` do.
- The loop (`src/Loop`): wepoll is level-triggered only. `EPOLLOUT` is only asked while a write would block: code that sets
  `NL_SOCKET_WOULD_BLOCK` calls `nl_socket_would_block()`. Winsock errors are mapped to `errno` values by
  `SOCKERRNO`, socket options are `int`s.
- A crash prints its stack (`[crash]` on stderr, from the `.pdb`): there is no debugger on the machine. An access
  violation says what was read, written or run. A crash where no stack can be walked (in code without unwind
  information: a driver, compiled JS) lists the addresses of code found on the stack instead, and a crash of
  another thread (the ones of the OpenGL driver) also prints the stack of the main one, which is usually where
  the cause is. `NIDIUM_NO_CRASH_HANDLER=1` disables it.
- `tools\windows\link.ps1 [-Preset release] [-Target t]` builds while nidium runs: the executables of `bin\` in
  use are renamed to `<name>.old-<n>.exe` (Windows allows it, the processes keep running), the next runs delete them.
- The session of Claude Code sets `NoDefaultCurrentDirectoryInExePath=1`: in `cmd`, run `.\prog.exe`.
- Files are opened in binary mode, as on POSIX (`_set_fmode(_O_BINARY)` in `Port.cpp`): the text mode of the CRT stops
  reading at 0x1A. A file URL preserves the Windows drive prefix.
- A corrupted heap (`0xC0000374`, a double `delete`...) kills the process at once, without the crash handler.
- `<windows.h>` reaches almost every file through the loop (`winsock2.h`): `MOUSE_EVENT` is `#undef`ined by
  `CanvasHandler.h` and the files that use `CanvasHandler::MOUSE_EVENT`. With clang-cl a friend declaration declares
  a class that ordinary lookup finds: qualify it (`friend class Binding::JSCanvas`).

Frontend:

- Skia is built by `cmake/skia` as on macOS: fonts by DirectWrite (`SkFontMgr_New_DirectWrite()`), images decoded by
  WIC (`Graphics/ImageGenerator_win.cpp`, COM is initialized on each thread that decodes, see `Image.cpp`: the
  generator is nidium's since 2026-12-19, the one of Skia gives the decoders a stream that can't seek backwards from
  where it is, and no WebP image was decoded; it reads the formats WIC has a decoder for, so WebP where the "WebP
  Image Extension" of Microsoft is installed, which Windows 10 and 11 come with but LTSC and Server; `ImageFormats.js`
  has a picture of each format, read from files) and PNG encoded by WIC
  (`cmake/skia/SkPngEncoder_WIC.cpp`), Ganesh on the OpenGL of the driver (WGL through SDL3), and the boundaries
  and the bidi of its paragraphs from the `icu.dll` of Windows (`cmake/skia/SkUnicode_icu_win.cpp`).
  `patch/skia_windows.patch`: the SDK of the Build Tools (10.0.20348) has no `IDWriteFontSet4`.
- `opengl32.dll` only exports OpenGL 1.1. The functions that came after are pointers of the same name
  (`Graphics/GLFunctions_win.inc`), set by `LoadGLFunctions()` once the first context exists (`Graphics/GLHeader.h`):
  add the ones a change calls (the build fails with an undeclared identifier). `glActiveTexture`/`glBlendEquation` are
  declared by `SDL_opengl.h`, so they are renamed by a macro.
- `src/Interface/windows`: `UIWindowsInterface`, whose display link is a thread waiting for the vertical blank of the
  display of the window (`IDXGIOutput::WaitForVBlank()`), and `System` (`src/Embed` is found from the executable,
  the frontend binary). `nidium` is a Windows application (no console window, also when opened from the desktop): its logs go to the pipe or file it is given, else to the console of the terminal that started it (`AttachConsole()`, `Frontend/app/windows/main.cpp`), and `--console` or `NIDIUM_CONSOLE=1` opens one. An interactive `cmd` doesn't wait for it (bash and a pipe do): `start /wait`. `NIDIUM_BACKGROUND=1` is silent (the gain of the audio output is 0 unless `NIDIUM_AUDIO_SOUND=1`; `NIDIUM_AUDIO_VOLUME=<0..1>` sets it in any run) and its window is invisible to the user: never active, behind the other windows, fully transparent and click-through (a layered window with an alpha of 0, `WS_EX_TRANSPARENT`), and owned by a hidden window so it's neither in the taskbar nor in Alt+Tab (`UIWindowsInterface::onWindowCreated()`). Its alerts (`window.alert()`, a missing NML) are written to stderr as `[alert] ...`, never shown in a box. It's still drawn and composed by DWM: tests and tools drive it with `simulateMouse()` and capture it with `tools/windows/screenshot.ps1` (`PrintWindow`, which gives its content). Not out of the screens: DWM then doesn't keep the content, `PrintWindow` gives a white window. Never move the real mouse nor send keys at the system level: the user works on the machine. `window.exec()` runs `cmd.exe /c` without a console window.
- Startup: 190 ms from the process to the first picture of a UI kit application (250 before), and the window is never seen empty. `NIDIUM_STARTUP_TIMING=1` prints each step with the time since the process was created (`Core::Utils::StartupMark()`): read it before and after changing what runs at startup. The two long steps run at the same time: a thread started by the first line of `main()` loads the OpenGL driver (`WarmUpOpenGL()`, `Interface/windows/GLWarmUp.cpp`: 110 ms with the driver of NVIDIA, paid by whoever first asks for a pixel format, and kept for the process) while the main thread loads the framework (30 ms of JS since 2026-12-18, when the UI kit, nunjucks and the DOM of the web became read on demand; 70 before. The framework is now loaded 67 ms after the process starts, and the window, created at 157 ms, is what waits for the driver). So the window is only created once the framework is loaded (`UIInterface::createsWindowLate()`, `createWindow()`, `ensureWindow()`): until then the application has its JS objects and its root canvas (`Context::setUIObject(ui, false)`) but no window nor graphics context, `isContextReady()` is false and no frame runs; `Context::initGraphics()` then makes the GL state and the context of the root canvas. `Frontend::Context::getUI()` and `getGLState()` create the window first when it's to come: native code is never given a UI without its window, and what asks too soon only loses the time that was to be saved (the `window asked` line of the timing then comes before `framework loaded`: an `abort()` in `Context::createPendingWindow()` prints who, there is no debugger). What the preload reads at each startup uses `peekUI()` instead (`window.customTitleBar`, which is what the NML asks for until the window has it: `wantsCustomTitleBar()`; `window._inspectorSession()`). The scripts of the application always run with the window (`NML::onAssetsItemReady()`). The window is created hidden and shown by the first frame that is drawn after `ready` (`showsWindowWhenDrawn()`, `showPendingWindow()` in `tick()`, between the drawing and the swap; after 1 s anyway): shown when created, it was seen empty, with the frame and the title bar of the system, for the 100 ms the framework and the layout took. `NIDIUM_NO_GL_WARMUP=1`, `NIDIUM_NO_LATE_WINDOW=1` and `NIDIUM_SHOW_WINDOW_AT_ONCE=1` do as before, to compare. An application replaced in its window (`document.run()`, the dev mode) keeps the window: nothing is late there. macOS and Linux create and show their window as they did (the three functions are virtual and false there). The first run of an executable that was just linked spends about 200 ms more in `SDL_Init()` (seen after each build, not explained): measure the second one.
- Video: H.264/HEVC/VP9/AV1 are decoded by D3D11VA; the D3D11 video processor (`Graphics/VideoConverter_win.cpp`)
  converts each frame to RGBA in a texture shared with OpenGL, so it never leaves the GPU. Since 2026-12-22 the
  textures are memory both have (`GL_EXT_memory_object_win32`, `Graphics/VideoTextures_win.cpp`: a pool, a fence of
  D3D11 that OpenGL waits for on the GPU, `GL_EXT_semaphore_win32`): the main thread waits for nothing. Without these
  extensions, or with `NIDIUM_NO_GL_MEMORY_OBJECT=1`, `WGL_NV_DX_interop2` as before (`VideoFrameImage_win.cpp`, which
  locks and unlocks: milliseconds with 30 videos), and without it (`NIDIUM_NO_DX_INTEROP=1` too) the frames are copied
  to memory; the rest (10 bits H.264, Theora...) is decoded by the CPU.
  `video.decoder` tells the path (`"gpu"`, `"gpu-copy"`, `"cpu"`), `NIDIUM_NO_HW_DECODING=1` forces the CPU.
  After a change, run `AV/Video` with each of these variables, and `benchmarks/video-wall`.
- Many videos share the decoder of the GPU (one NVDEC here, some 2000 pictures of 720p a second) and the lock of the
  device of D3D11. What is given to it goes through one `AV::DecodeQueue` (`AV/DecodeQueue_win.cpp`): 6 pictures in
  flight at most, the video whose next picture is needed the soonest first (`Video::m_Urgency`), and whoever waits
  doesn't hold the lock, which the main thread needs. Three seeks at a time have the GPU (`enterSeek()`): the ones
  asked meanwhile are decoded by a second decoder of the video, on the CPU (`m_SeekCodecCtx`, `chooseDecoder()`:
  H.264, HEVC and VP9 up to 1080p), which goes on until the video plays and a picture comes that a decoder can start
  at (`Video_StartsAt()`: more than the keyframe flag of the packet), then gives back the hand (`switchDecoder()`).
- WebGPU (`NIDIUM_WEBGPU`, on by default): Dawn with its Direct3D 12 backend only, built by its own CMake files
  as `webgpu_dawn.lib` (3 minutes with 12 jobs). What its build needed there, all in `cmake/Dependencies.cmake`:
  - The SDK of the Build Tools (10.0.20348) is older than what the backend is written for
    (`D3D12_FEATURE_DATA_D3D12_OPTIONS13`, the shader models 6.8 and 6.9): the `directx-headers` dependency is
    given to Dawn before the headers of the SDK (`CMAKE_CXX_STANDARD_INCLUDE_DIRECTORIES`). Declarations
    only: what an older Windows doesn't know is asked at run time and refused there.
  - `DAWN_FORCE_SYSTEM_COMPONENT_LOAD`: `d3d12.dll`, `dxgi.dll` and the shader compiler
    (`d3dcompiler_47.dll`, FXC) are the ones of System32, which Windows Update keeps current (May 2025 on
    this machine; the one of the SDK is from 2021). Without it Dawn wants a `d3dcompiler_47.dll` next to the
    executable and a device fails with `DynamicLib.Open: d3dcompiler_47.dll Windows Error: 87`. Nothing is
    shipped with nidium this way. No DXC, so no `shader-f16`.
  - `DAWN_SUPPORTS_CXX_MODULES=OFF`: clang-cl compiles a C++ module, and CMake then refuses the target Dawn
    makes of one (it can't scan what clang-cl imports).
  - `fetch.sh` gives git its sparse checkout patterns as they are (`MSYS2_ARG_CONV_EXCL`), and the
    namespace of abseil is set with `sed` (the Perl of Windows doesn't edit in place without a backup).
    Linked with `onecore_apiset` (`CompareObjectHandles()`), `dxguid`, `dxgi` and `d3d11`.
  - The dependencies of the build directories are frozen (`NIDIUM_DEPS_FROZEN`, see Build): after a change of
    the description of Dawn, delete `build/deps/.stamp/dawn.build` and configure.
  How a canvas gets to the window is in the WebGPU section (`Graphics/GPUSwapChain_win.cpp`).
- What the driver of NVIDIA does and the one of Apple doesn't: new textures aren't zeroed (`CanvasSurface` clears the
  new surfaces), and its GLSL compiler removes what is multiplied by `0.0` (the uniform or the attribute becomes
  inactive: -1, `INVALID_VALUE` for `enableVertexAttribArray(-1)`). Skia uses sampler objects (OpenGL 3.3), which
  override the parameters of a texture: unbind the sampler of the unit before drawing with nidium's own (see
  `Canvas2DContext::drawTexture()`).

## arm64 macOS pitfalls

Already hit once, worth checking first when something behaves differently than on x86_64:

- `mach_absolute_time()` isn't in nanoseconds, use `clock_gettime_nsec_np(CLOCK_UPTIME_RAW)`
- `va_list` is a `char *`: never overload a variadic function with a `va_list` version (see `Context::vlogArgs`)
- variadic arguments are always on the stack: calling a variadic function through a non variadic prototype breaks

## What's next

Use the [Master Roadmap](obsidian/Nidium/Roadmap/MasterRoadmap.md) as the single planning document
for every platform. Record open work, pending decisions and deferred items there with their status,
code location and prerequisites. Keep implementation details here and update the
[current session note](obsidian/Nidium/Status/now.md) when priorities change.

Not there, because it describes what exists: Metal is the default on macOS since December 2026 (`NIDIUM_METAL`,
see the Skia section): Skia (Ganesh) for the window, ANGLE for WebGL and the shaders of the 2D canvases, and the
video frames as textures of Metal. `cmake/angle` builds libANGLE with its Metal backend as a static library
(`ANGLE_METAL`), with only the `EGL_Xxx()`/`GL_Xxx()` entry points (a static `glClear()` would replace the one of
the system for the whole executable). It's a choice made at build time: Linux stays a target, so the OpenGL path
must keep building and working.

See the [Obsidian vault index](obsidian/Nidium/Home.md) for design and architecture notes.
