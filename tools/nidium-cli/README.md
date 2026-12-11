# Nidium CLI (`nidium-cli`)

Zero-dependency Node.js CLI for scaffolding, developing, type-checking, testing, and packaging Nidium TypeScript + `.nts` applications.

## Invocation

From the repository root (via `bin/nidium-cli.cmd` on Windows) or directly with Node:

```bash
bin\nidium-cli.cmd --help
node tools/nidium-cli/nidium.js --help
```

## Commands

| Command | Description |
| --- | --- |
| `nidium init <dir> [--force]` | Scaffold a new project from `demos/boilerplate/` with `nidium.json`, `tsconfig.json`, `index.nml`, `src/main.ts`, and `.nts` pages. |
| `nidium install [pkgs...] [-D]` | Install npm packages into `node_modules` and update `nidium.json`. |
| `nidium remove <pkgs...>` | Remove packages from `nidium.json` and `node_modules`. |
| `nidium run dev [dir] [--port 3650] [--no-launch]` | Start HTTP dev server (`/__nidium/status`, `/__nidium/events` SSE), watch `.ts`/`.nts`/`.nml`/`.nss`/`.js` files with incremental type-checking on save, and launch `bin/nidium.exe --dev`. |
| `nidium check [dir]` | Run `tools/nidium-ts/check.js` on the project. |
| `nidium test [dir] [--selftest]` | Run `tests/*.test.{ts,js}` via `bin/nidium-server.exe` and optional `index.nml --selftest` via `bin/nidium.exe`. |
| `nidium build [dir] [--targets win64,macos,linux,ios,android] [--no-check]` | Package runnable Windows builds and cross-platform skeletons into `<dir>/build/targets/<target>/`. |

## Multi-Platform Build Output

`nidium build` packages each target into `<dir>/build/targets/<target>/`:

- **`win64`**: Copies `bin/nidium.exe`, `src/Embed/`, `app/`, and generates `<appname>.cmd` (`executable`).
- **`macos`**: Generates `<AppName>.app/Contents/{Info.plist,MacOS/,Resources/app/}` (`staged-bundle` or `executable`).
- **`linux`**: Generates `<AppName>.AppDir/{AppRun,<appname>.desktop,usr/share/app/}` (`staged-bundle` or `executable`).
- **`ios`**: Generates `<AppName>.ipa-stage/Payload/<AppName>.app/{Info.plist,app/}` (`staged-bundle`).
- **`android`**: Generates `android-stage/{AndroidManifest.xml,assets/app/}` (`staged-bundle`).
