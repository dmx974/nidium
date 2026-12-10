# Now — status on 2026-12-10 (end of the day)

See [[MasterRoadmap]] · [[Architecture]]

## Where we are

- The macOS code is unchanged by the port (SpiderMonkey 153, Skia m159 on Metal, partial redraw).
- **Windows: `nidium-server.exe` works** (branch `windows`, 2026-12-10). Phases 0 to 3 of [[MasterRoadmap]] are done:
  - 117 / 121 JS server tests (the 4 others can't pass on Windows: 2 symlinks, 2 `process.setOwner()`)
  - `network-unittests` 67 / 67, `libnidiumcore-unittests` 108 / 108
  - REPL (`-i`) works
- Commits on `windows`: `5dbc59a` (dependencies + SpiderMonkey), `d9b0fff` (server), `29572df` (C++ tests), docs after.
- Submodule `src/libapenetwork`: branch `windows` (commits `76cf84d`, `959b440`) on top of `946f275`. **Not pushed**: the
  outer repo points to commits that only exist locally until someone pushes them to `nidium/libapenetwork`.
- Not done yet: the frontend (Phase 4).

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

## Next session (Claude)

- Phase 4, the frontend: configure the `release` preset on Windows and add the Windows recipes of its dependencies
  (Yoga, SDL3, libzip, rapidxml, Skia through `cmake/skia`, ANGLE translator, PortAudio, FFmpeg), then
  `src/Interface/windows` and `src/Frontend/app/windows/main.cpp`. Start with Skia (the biggest): fonts by
  DirectWrite, images by WIC, Ganesh on OpenGL (WGL through SDL3).
- Small things left on the server: `HTTPStream` commits its 1 GB of address space (`VirtualAlloc(MEM_COMMIT)`):
  reserve, then commit as data arrives. Native modules (`dlopen` → `LoadLibrary`) are untested.

## Running nidium

- macOS (today): `./bin/nidium.app/Contents/MacOS/nidium app.nml`, `./bin/nidium-server script.js`
- Windows, from `cmd.exe` after `tools\windows\devenv.cmd`: `bin\nidium-server.exe script.js`, `bin\nidium-server.exe -i` (REPL).
  Build: `cmake --preset server` then `cmake --build --preset server` (README, section Windows). Frontend: not yet.
