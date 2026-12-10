# Now — status on 2026-12-10

See [[MasterRoadmap]] · [[Architecture]] · [[Audio2]]

## Where we are

- The macOS code builds as before (SpiderMonkey 153, Skia m159 on Metal, partial redraw). WebGL 2 exists only with OpenGL so far: the ANGLE build guards it out (`5ecfb8d`), and that build hasn't been run since.
- **Windows: `nidium-server.exe` and `nidium.exe` work end-to-end, audio and video included** (branch `windows`):
  - server tests: 117 / 121 (all but the 4 that need symlinks or `process.setOwner()`)
  - frontend tests (~470 with the AV, DSP, UIKit, NML 2, RichText, Debugger and WebGL 2 suites): all pass except those 4, `Canvas.fillRect`/`Canvas.left`, and the 2 `SourceNode open in*` (as on macOS)
  - `network-unittests` 67 / 67, `libnidiumcore-unittests` 108 / 108
- **Graphics, UI & platform** (December 2026):
  - WebGL 2 & extensions, partial redraw + frame skip on OpenGL (max 2 frames in flight), conditional incremental GC
  - `Path2D` (tessellate/extrude), SVG images, `TextLayout` + HarfBuzz 15.2 shaping + `<ui-rich-text>`, `ctx.font` bold/italic face selection
  - Native box painting (NSS/NML Phase 1 for boxes, 4–5× faster), element transforms (`scale`/`rotate`/`translate`) with `UI.windowRect()`
  - NML 2 (templates, `.nc` SFCs, stores, imports of `.nc`/`.nss`/`.json`, `--dev` hot reload), UI kit (`ui-chart3d`, `ui-globe`, etc.), `<titlebar>nidium|custom</titlebar>` + acrylic/blur backdrop
  - Video hardware decoding on Windows via D3D11VA zero-copy (`WGL_NV_DX_interop2`)
  - DevTools over CDP (`--inspect`, breakpoints, stepping, scopes, sampling profiler), `tools/inspector` (X-ray, memory, GPU, profiler), automation (`--control`, `tools/nidium-mcp`, virtual mouse/keyboard), `NIDIUM_BACKGROUND=1`
  - Scoped file access for `window.openFileDialog()` (`Path::AllowFile()`) and `window.simulateFileDialog()`; shared `performance.now()` across main thread, audio thread and `Thread`s
- **Audio & DSP** (December 2026):
  - Native WASAPI low-latency output (`IAudioClient3`, MMCSS, 16 ms at 128 samples; PortAudio fallback) + output device clock
  - 17 native C++ DSP nodes (`src/AV/dsp`): `eq`, `filter`/`svf`/`biquad`, `ladder`, `compressor`, `limiter` (true peak), `chorus`, `flanger`, `ensemble`, `phaser`, `fdn-reverb`, `convolver` (click-free swaps + 2-level head/tail non-uniform partitioning), `analyser` (true peak/loudness/spectrum), `stereo-delay`, `tape-delay`, `saturator` (8× oversampled), `bitcrusher`
  - MIDI input (`winmm` + `"virtual"`), feedback loops in the audio graph, `require("Sound")` procedural engine, `require("DSP")` audio-thread helpers
  - In progress (WIP): native `"input"` capture node (`AudioInput` WASAPI/loopback/virtual + sinc resampler & clock-drift loop)
- **Demos** (`demos/README.md`): NML 2 launcher (`demos/index.nml`), ~24 starters, photoreal PBR suite (6 scenes: showroom, scan, night-city, forest, atelier, cathedral), Neon Bay, Paper City, Imprint, Reel, Physics Lab (1945 crates, 1M GPU particles, Gravity UI 3D), Control Rooms / Situation Wall / Helios / Meridian / Kessler Watch / Orbital Foundry, Vector, Typeset, and the Audio suite (`plugin-kit`, `polysynth`, `analog-rack`, `studio`, `daw`, `spectral`, `tracker`, `piano`).
- Building while agents run nidium: `tools\windows\link.ps1` (compiles, then renames the executables in use and links).

## Development machine

- Windows 10 Pro 22H2 (19045), i7-13700KF (24 threads), 32 GB, RTX 4090 (driver 32.0.16.2101)
- VS Build Tools 2022 (MSVC 14.44, SDK 10.0.20348) and 2019, CMake 4.1, Ninja, Python 3.12, Git (Git Bash)
- Tools of the port: `C:\Users\Admin\nidium-tools\{llvm,mozilla-build,strawberry-perl,nasm,7zip}`, in the user PATH (except MozillaBuild and 7-Zip). Downloaded archives in `nidium-tools\.download` (~1.5 GB, can be deleted).
- Sessions run without admin rights: no installer that needs elevation, extract instead.
- Git `core.autocrlf=true`: `.gitattributes` keeps LF for `*.sh` and `*.patch` (MozillaBuild's bash runs them). `core.symlinks=false`: symbolic links are checked out as text files.
- Disk space: C: ~110 GB, D: 197 GB free (the dependencies take ~4 GB per build, SpiderMonkey on top).

## Gotchas found

- MozillaBuild's login profile (`bash -l`) starts an `ssh-agent`, loads `~/.ssh` keys and writes `~/.ssh/environment`, unless `EXTERNAL_TO_MOZILLABUILD_SSH_DIR` is set (`devenv.cmd` sets it).
- MozillaBuild's bash failed to `fork()` ("Loaded to different address", msys-iconv/msys-intl): its DLLs were rebased once (`rebase.exe -s -b 0x2000000000 -T list`, list of `usr/bin/*.dll` without `msys-2.0.dll`). To redo after reinstalling MozillaBuild.
- GNU tar of MSYS reads `C:/...` as a remote host: `fetch.sh` converts with `cygpath -u`.
- The Claude Code session sets `NoDefaultCurrentDirectoryInExePath=1`: in `cmd.exe`, run `.\prog.exe`, not `prog.exe`.
- vcvars64.bat runs `vswhere.exe` from the PATH (`devenv.cmd` adds the Installer directory).
- No debugger on the machine: `src/Port/windows/Port.cpp` prints the stack of a crash (`[crash]` on stderr). `0xC0000409` without it = an invalid argument given to the CRT (`close(-1)`, `setvbuf(_IOLBF, 0)`...).
- Windows-only behaviors hit: `SO_ERROR` must be read in an `int`, an open or read-only file can't be removed, C++ globals used from C need `extern "C"` (MSVC decorates them).
- Build commands used by Claude: a `.cmd` in the scratchpad that calls `devenv.cmd`, then `cmake --build --preset server -- -k 0 > build\build-server.log`.
- `nidium.exe` from PowerShell: `& .\nidium.exe app.nml` gives the exit code (`0xC0000374` = heap corruption, no stack printed). Its stdout is no longer buffered when redirected (December 2026).
- An NML can only read files of its own directory (plus `<access>` dirs and user-chosen `openFileDialog()` files): `img.src = "C:/elsewhere/x.png"` throws "Invalid path", and the rest of the script doesn't run (a test that then never calls `window.quit()` looks hung).
- The tests server is started by `tests\tests-server\.venv\Scripts\python.exe server.py --ssl` (venv not in git).

## Next up

- **Audio**: finish and fix `"input"` capture node (`AV/AudioInput.js`), then move into [[Audio2]] Phase 1 completion (plain kernel classes + `ParamSet`, native file decode & peak mipmaps for the DAW) and Phase 2 (lock-free real-time core in the device callback behind `NIDIUM_AUDIO_ENGINE=2`).
- **NSS/NML & Reactive platform**: [[NSS-NML-Engine]] Phases 2–6 (incremental frames, compiled shared styles, native text in Yoga, NSS 2, compiled templates) and [[Reactive-Platform]] native signals/stores/`nidium pack`.
- **Launcher**: expose nested `demos/showcase/photoreal/*` scenes in `demos/launcher/catalog.js`.
- **Upstream (`nidium/Nidium:master`)**: 42 commits ahead of the fork base (`3b8a56ee`) implementing a Web DOM, `SkParagraph` + HarfBuzz 13.1, `ada` URL parser, `TextEncoder`/`TextDecoder`, npm package loading, IME/focus, and scrollbars. Dry-run merge reports **20 conflicting files** (notably HarfBuzz/Skia CMake, `CanvasHandler`, `SkiaContext`, `Context.cpp`, `UIInterface.cpp`, `JSWindow`/`JSCanvas`/`JSGlobal`/`JSModules`).
- **Engine tickets**: `SkiaContext::updateMultisampling()` costs ~22 ms mid-animation (an application can't ask for it up front); WebGL 2 on ANGLE (macOS); `HTTPStream` commits its 1 GB of address space; native modules (`LoadLibrary`) untested; TLS without the Windows certificate store; HiDPI (`backingStorePixelRatio()` is 1); `Video` rooted forever; Linux build.

## Running nidium

- macOS (today): `./bin/nidium.app/Contents/MacOS/nidium app.nml`, `./bin/nidium-server script.js`
- Windows, from `cmd.exe` after `tools\windows\devenv.cmd`: `bin\nidium-server.exe script.js`, `bin\nidium-server.exe -i` (REPL). Build: `cmake --preset server` then `cmake --build --preset server` (README, section Windows). Frontend: `cmake --preset release`, `cmake --build --preset release` (or `tools\windows\link.ps1`), `bin\nidium.exe [app.nml]`.
