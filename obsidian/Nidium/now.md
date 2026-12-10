# Now — status on 2026-12-10 (end of the day)

See [[MasterRoadmap]] · [[Architecture]]

## Where we are

- The macOS code is unchanged by the port (SpiderMonkey 153, Skia m159 on Metal, partial redraw).
- **Windows: `nidium-server.exe` and `nidium.exe` work** (branch `windows`). Phases 0 to 4 of [[MasterRoadmap]],
  without audio:
  - 117 / 121 JS server tests (the 4 others can't pass on Windows: 2 symlinks, 2 `process.setOwner()`)
  - 183 / 189 frontend tests without the AV suites (the same 4, `Canvas.fillRect`/`Canvas.left` as on macOS)
  - `network-unittests` 67 / 67, `libnidiumcore-unittests` 108 / 108
- The frontend draws with Skia on the OpenGL of the NVIDIA driver, fonts by DirectWrite, images by WIC.
- Submodule `src/libapenetwork`: branch `windows` (commits `76cf84d`, `959b440`), pushed to `nidium/libapenetwork` as
  the branch **`windows-native`** (the remote branch `windows` is an old one of 2015, left untouched).
- Custom title bar on Windows (Phase 4b): done, `examples/titlebar` (`bin\nidium.exe ..\examples\titlebar\index.nml`).
- The user wants next: WebGPU through Dawn (Phases 5-6); audio is still to port.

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
- `nidium.exe` from PowerShell: `& .\nidium.exe app.nml` gives the exit code (`0xC0000374` = heap corruption, no stack
  printed). Its stdout is buffered when redirected: a process killed by a timeout prints nothing.
- An NML can only read files of its own directory: `img.src = "C:/elsewhere/x.png"` throws "Invalid path", and the
  rest of the script doesn't run (a test that then never calls `window.quit()` looks hung).
- The tests server is started by `tests\tests-server\.venv\Scripts\python.exe server.py --ssl` (venv not in git).

## Next session (Claude)

- Ask the user: audio (PortAudio WASAPI, FFmpeg with clang-cl) or Phase 5 (Dawn). The title bar on macOS needs a Mac.
- Small things: `HTTPStream` commits its 1 GB of address space; native modules (`LoadLibrary`) untested; TLS without
  the certificate store of Windows; `backingStorePixelRatio()` is 1.

## Running nidium

- macOS (today): `./bin/nidium.app/Contents/MacOS/nidium app.nml`, `./bin/nidium-server script.js`
- Windows, from `cmd.exe` after `tools\windows\devenv.cmd`: `bin\nidium-server.exe script.js`, `bin\nidium-server.exe -i` (REPL).
  Build: `cmake --preset server` then `cmake --build --preset server` (README, section Windows).
  Frontend: `cmake --preset release -DNIDIUM_AUDIO=OFF`, `cmake --build --preset release`, `bin\nidium.exe [app.nml]`.
