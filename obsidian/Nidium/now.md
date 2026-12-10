# Now — status on 2026-12-10

See [[MasterRoadmap]] · [[Architecture]]

## Where we are

- The code (arm64 macOS) is up to date: SpiderMonkey 153, Skia m159 on Metal, partial redraw of the frames (last commit `3b8a56e`).
- **Windows: not supported yet.** No Windows code at all. Decision: **native** port (no WSL). 5-phase plan in [[MasterRoadmap]].
- **Phase 0 (toolchain) is done**, without admin rights: LLVM 23.1.7 (clang-cl), MozillaBuild 4.2.1, Strawberry Perl, NASM, Rust 1.100.1, cbindgen, all in `C:\Users\Admin\nidium-tools`. Details in [[MasterRoadmap]].
- `tools/windows/devenv.cmd` (new, not committed): the build environment in `cmd.exe`.
- Submodule `src/libapenetwork`: checked out with `git submodule update --init` (commit `946f275`, kqueue/epoll backends only).
- README: "Windows" section (status, toolchain, plan), `NIDIUM_SANITIZE` option fixed. Nothing committed yet.

## Development machine

- Windows 10 Pro 22H2 (19045), i7-13700KF (24 threads), 32 GB, RTX 4090 (driver 32.0.16.2101)
- VS Build Tools 2022 (MSVC 14.44, SDK 10.0.20348) and 2019, CMake 4.1, Ninja, Python 3.12, Git (Git Bash)
- Tools of the port: `C:\Users\Admin\nidium-tools\{llvm,mozilla-build,strawberry-perl,nasm,7zip}`, in the user PATH (except MozillaBuild and 7-Zip). Downloaded archives in `nidium-tools\.download` (~1.5 GB, can be deleted).
- Sessions run without admin rights: no installer that needs elevation, extract instead.
- Git `core.autocrlf=true`: beware of `.sh` scripts checked out with CRLF when MozillaBuild's bash runs them (add `*.sh text eol=lf` to `.gitattributes`).
- Disk space: C: ~110 GB, D: 197 GB free (the dependencies take ~4 GB per build, SpiderMonkey on top).

## Gotchas found

- MozillaBuild's login profile (`bash -l`) starts an `ssh-agent`, loads `~/.ssh` keys and writes `~/.ssh/environment`, unless `EXTERNAL_TO_MOZILLABUILD_SSH_DIR` is set (`devenv.cmd` sets it).
- The Claude Code session sets `NoDefaultCurrentDirectoryInExePath=1`: in `cmd.exe`, run `.\prog.exe`, not `prog.exe`.
- vcvars64.bat runs `vswhere.exe` from the PATH (`devenv.cmd` adds the Installer directory).

## Next session (Claude)

- Phase 1: `windows` CMake preset (clang-cl, Ninja, from `devenv.cmd`), Windows variant of `nidium_dependency` (`.lib`, no `sh`/`make`)
- Build SpiderMonkey 153 first (the riskiest part): `tools/mozjs/build.sh` through MozillaBuild's bash, clang-cl, check that Rust 1.100 is accepted by Firefox 153
- Then OpenSSL (`perl Configure VC-WIN64A`, nmake), c-ares, zlib, lz4 → Phase 2 (wepoll backend of libapenetwork)

## Running nidium

- macOS (today): `./bin/nidium.app/Contents/MacOS/nidium app.nml`, `./bin/nidium-server script.js`
- Windows (target, after phases 3-4): `bin\nidium-server.exe script.js`, `bin\nidium.exe app.nml`
