# Nidium Studio — Full-Featured TypeScript Showcase

A complete, zero-build Nidium desktop application written in native **TypeScript (`.ts`)**, **Vue-3 style `.nts` SFCs**, **NML 2**, and **Tailwind v4**, showcasing all recent engine commits live:

- **Native TypeScript via Rust `oxc` (`b28dcb6f`)** — zero-build `.ts`, `.mts`, `.nts`, `require(esm)`, live `Nidium.stripTypes()` playground, sandbox runner & 100x microsecond benchmark.
- **WebGL 2 IDL, `preserveDrawingBuffer`, `toDataURL()` & `drawImage()` (`8e3f9b04`, `397ed016`)** — real-time GLSL 300 es topographic contour shader, live PNG export via `canvas.toDataURL("image/png")`, PNG byte decoding into `Image`, and 2D preview blitting.
- **Real-Time Audio Thread & Procedural DSP (`a6d9815e`)** — custom FM/VA patches via `require("Sound")`, polyphonic note trigger, physical impact materials, reverb FX & live 16-band spectral metering.
- **NML 2, Tailwind v4, `<import>` & UIKit Fixes (`b0a701df`)** — native Tailwind v4 utility classes, `<import file="src/partials/status-strip.nml" />`, reactive keyed `n-for` task list, `<ui-input>` editing (Delete/Home/End/Shift+Arrows/Ctrl+A), and `UI.Scroller.invert`.
- **Reactive Router (`Router.js`)** — static labs (`/`, `/playground`, `/webgl`, `/audio`, `/ui`), dynamic `/feature/:slug` commit inspector, history `back`/`forward`, and keyboard shortcuts `1`–`5`.

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## Developer commands

```sh
# Dev server with incremental tsgo type-checking:
nidium-cli run dev --port 3650 .

# Ultra-fast tsgo type-check:
nidium-cli check .

# Unit tests + live frontend --selftest:
nidium-cli test . --selftest
```
