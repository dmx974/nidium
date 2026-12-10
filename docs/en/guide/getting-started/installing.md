---
description: Get and install nidium
---

# Installing

nidium currently builds and runs natively on **macOS (Apple Silicon)** and **Windows 10 / 11 (x64)** — both the headless server (`nidium-server`) and the full graphical frontend (`nidium`) with 2D/WebGL 2 graphics, audio/DSP, and hardware-accelerated video.

> **Status**: Linux CMake rules are written but not yet fully tested since the SpiderMonkey 153 / Skia m159 / SDL3 update. Mobile targets (Android/iOS) are not currently supported.

## Getting nidium

Prebuilt binaries are not currently distributed: build nidium from source using CMake and Ninja.

See [Building from the sources](../misc/building.md) (or the root `README.md`) for full macOS, Windows, and Linux setup instructions.

`nidium.com` doesn't belong to the project anymore: don't download anything from it.
