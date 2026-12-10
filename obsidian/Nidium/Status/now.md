# Now — status on 2026-12-10

See [[MasterRoadmap]] · [[Architecture]]

## Where we are

- The macOS code builds as before (SpiderMonkey 153, Skia m159 on Metal, partial redraw). WebGL 2 exists only with OpenGL so far: it is being guarded out of the ANGLE build (opus-webgl2), which is untested since.
- **Windows: `nidium-server.exe` and `nidium.exe` work, audio and video included** (branch `windows`, nothing pushed since `dc13b2b`):
  - server tests: all but the 4 that need symlinks or `process.setOwner()`
  - frontend tests (about 470 with the AV suites): all but those 4, `Canvas.fillRect`/`Canvas.left` and the 2 `SourceNode open in*` (as on macOS)
  - `network-unittests` 67 / 67, `libnidiumcore-unittests` 108 / 108
- Added in December 2026 by a team of agents (lead: Claude Opus 5.5): WebGL extensions and WebGL 2, SVG images, Path2D, `TextLayout` and `<ui-rich-text>` (text around moving shapes, selection, editing), PortAudio (WASAPI) + FFmpeg 9.1, DevTools over CDP (`--inspect`, a secret URL), the nidium inspector (`tools/inspector`), automation (`--control`, `tools/nidium-mcp`, virtual mouse and keyboard), `document.getFrameRecords()`, a disk cache of Skia programs, `performance.now()`, NML 2 (stores, templates, imports of `.nc`/`.nss`), `<titlebar>nidium</titlebar>`, `NIDIUM_BACKGROUND=1`.
- Demos (`demos/README.md`): control rooms with 3D (mission control, air traffic, grid, SENTINEL), Helios Command (3D command center), the physics lab (cloth, soft bodies, GPU fluid, destruction, a 3D tower), Reel (a 78 s animated piece), the photoreal showroom (glTF PBR with IBL), Neon Bay (a city at night with a driveable car), the vector editor, The Shape of Text.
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
- An NML can only read files of its own directory: `img.src = "C:/elsewhere/x.png"` throws "Invalid path", and the rest of the script doesn't run (a test that then never calls `window.quit()` looks hung).
- The tests server is started by `tests\tests-server\.venv\Scripts\python.exe server.py --ssl` (venv not in git).

## Next session (Claude)

- In progress with agents: the photoreal demos (scan, atelier, night city, forest), the procedural sound engine (`require("Sound")`) wired into the demos, breakpoints in the DevTools, D3D11VA video decoding, the webgl2 benchmark.
- Engine tickets: the switch of a 2D canvas to multisampling (`SkiaContext::updateMultisampling()`) costs a frame of about 22 ms in the middle of an animation (an application can't ask for it up front); setting `canvas.width` then drawing in the same tick loses the drawing; `ctx.font` ignores italic and weights (`SkiaContext::setFontType()`); WebGL 2 on ANGLE (macOS).
- Small things: `HTTPStream` commits its 1 GB of address space; native modules (`LoadLibrary`) untested; TLS without the certificate store of Windows; `backingStorePixelRatio()` is 1.

## Running nidium

- macOS (today): `./bin/nidium.app/Contents/MacOS/nidium app.nml`, `./bin/nidium-server script.js`
- Windows, from `cmd.exe` after `tools\windows\devenv.cmd`: `bin\nidium-server.exe script.js`, `bin\nidium-server.exe -i` (REPL). Build: `cmake --preset server` then `cmake --build --preset server` (README, section Windows). Frontend: `cmake --preset release`, `cmake --build --preset release` (or `tools\windows\link.ps1`), `bin\nidium.exe [app.nml]`.
