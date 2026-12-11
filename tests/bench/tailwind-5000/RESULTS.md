# Benchmark: Google Chrome vs Nidium C++ Tailwind Engine (50 Tests x 5,000 Moving Elements)

- **Machine**: Windows 10 x64, Intel i7-13700KF (24 threads), NVIDIA RTX 4090
- **Viewport**: `1280x800`, **5,000 live rendered & moving Tailwind v4 elements** per test
- **Google Chrome**: `Chrome/158.0.0.0` (GPU accelerated, `--disable-gpu-vsync --disable-frame-rate-limit`, pre-compiled Tailwind v4 CSS stylesheet)
- **Nidium**: `bin/nidium.exe` (C++ `TailwindEngine` FNV-1a L1 cache + native `CanvasHandler::Box` + pure-translation & bordered `drawPlainBox` fast paths + OpenGL / Skia Ganesh)
- **Total suite wall time**: Chrome **11.13s** vs Nidium **4.4s**
- **Nidium C++ TailwindEngine cache**: 463631 L1 hits, 1372 misses, 1372 entries, 5679 tokens compiled

## Executive Summary

| Metric | Value |
|---|---|
| Tests won by Nidium (end-to-end frame ms) | **50 / 50** (Chrome: 0 / 50) |
| Geometric mean speedup (end-to-end frame ms) | **2.36x** |
| Median speedup (end-to-end frame ms) | **2.35x** |
| Peak speedup (single test) | **8.99x** (min: 1.05x) |
| Geometric mean speedup (JS + Style + Layout work ms) | **4.27x** |

## Category Summary (10 Categories x 5 Tests)

| Category | Tests | Chrome Avg | Nidium Avg | Frame Speedup (GeoMean) | CPU Work Speedup (GeoMean) |
|---|---:|---:|---:|---:|---:|
| Creation | 5 | 31.80 ms | 24.38 ms | **1.32x** | **0.61x** |
| Motion | 5 | 12.86 ms | 6.05 ms | **2.00x** | **8.62x** |
| Transforms | 5 | 14.29 ms | 6.05 ms | **2.36x** | **19.02x** |
| Tailwind Swap | 5 | 21.02 ms | 6.40 ms | **3.28x** | **2.50x** |
| Borders | 5 | 25.70 ms | 6.05 ms | **3.33x** | **7.65x** |
| Layout | 5 | 16.18 ms | 6.50 ms | **2.41x** | **3.81x** |
| Culling | 5 | 12.56 ms | 6.05 ms | **1.92x** | **7.02x** |
| Tree Churn | 5 | 18.71 ms | 9.19 ms | **2.22x** | **2.86x** |
| Style Stress | 5 | 30.82 ms | 8.57 ms | **3.55x** | **2.68x** |
| Sustained 30f | 5 | 21.71 ms | 9.22 ms | **2.19x** | **5.16x** |

## Full 50-Test Results Table (5,000 Moving Elements)

| # | Category | Test (5,000 Elements) | Chrome Frame (FPS) | Nidium Frame (FPS) | Chrome CPU Work | Nidium CPU Work | Speedup |
|---:|---|---|---:|---:|---:|---:|---:|
| 1 | Creation | Create + style 5,000 plain Tailwind boxes | 31.00 ms (32.3 FPS) | 21.10 ms (47.4 FPS) | 4.60 ms | 7.76 ms | **1.47x** |
| 2 | Creation | Create + style 5,000 bordered Tailwind cards | 33.60 ms (29.8 FPS) | 25.44 ms (39.3 FPS) | 4.80 ms | 8.35 ms | **1.32x** |
| 3 | Creation | Create + style 5,000 translucent Tailwind pills | 30.50 ms (32.8 FPS) | 21.91 ms (45.6 FPS) | 4.60 ms | 8.20 ms | **1.39x** |
| 4 | Creation | Create + style 5,000 heterogeneous badges (20 palettes) | 31.50 ms (31.7 FPS) | 22.72 ms (44 FPS) | 6.40 ms | 9.00 ms | **1.39x** |
| 5 | Creation | Create + style 5,000 shadowed chips | 32.40 ms (30.9 FPS) | 30.73 ms (32.5 FPS) | 4.50 ms | 7.54 ms | **1.05x** |
| 6 | Motion | 5,000 moving: linear horizontal drift | 11.08 ms (90.3 FPS) | 6.05 ms (165.4 FPS) | 1.57 ms | 0.16 ms | **1.83x** |
| 7 | Motion | 5,000 moving: circular orbital swarm | 23.12 ms (43.3 FPS) | 6.05 ms (165.3 FPS) | 1.93 ms | 0.24 ms | **3.82x** |
| 8 | Motion | 5,000 moving: 2D sine wave grid | 10.16 ms (98.4 FPS) | 6.05 ms (165.3 FPS) | 1.99 ms | 0.23 ms | **1.68x** |
| 9 | Motion | 5,000 moving: bouncing particle physics | 10.01 ms (99.9 FPS) | 6.05 ms (165.3 FPS) | 1.83 ms | 0.20 ms | **1.65x** |
| 10 | Motion | 5,000 moving: vortex spiral flock | 9.94 ms (100.6 FPS) | 6.05 ms (165.3 FPS) | 1.91 ms | 0.25 ms | **1.64x** |
| 11 | Transforms | 5,000 moving + continuous rotation | 15.06 ms (66.4 FPS) | 6.05 ms (165.4 FPS) | 5.27 ms | 0.24 ms | **2.49x** |
| 12 | Transforms | 5,000 moving + uniform scale pulse | 14.18 ms (70.5 FPS) | 6.05 ms (165.3 FPS) | 4.58 ms | 0.23 ms | **2.34x** |
| 13 | Transforms | 5,000 moving + non-uniform squash/stretch | 12.95 ms (77.2 FPS) | 6.05 ms (165.2 FPS) | 4.45 ms | 0.25 ms | **2.14x** |
| 14 | Transforms | 5,000 moving + full TRS (translate+rotate+scale) | 14.23 ms (70.3 FPS) | 6.05 ms (165.3 FPS) | 4.55 ms | 0.28 ms | **2.35x** |
| 15 | Transforms | 5,000 moving + animated opacity wave | 15.04 ms (66.5 FPS) | 6.05 ms (165.3 FPS) | 5.32 ms | 0.27 ms | **2.49x** |
| 16 | Tailwind Swap | 5,000 moving: swap bg color class per frame | 19.90 ms (50.3 FPS) | 6.05 ms (165.2 FPS) | 2.61 ms | 1.02 ms | **3.29x** |
| 17 | Tailwind Swap | 5,000 moving: 5-color heatmap class cycle | 20.48 ms (48.8 FPS) | 6.05 ms (165.2 FPS) | 3.03 ms | 1.25 ms | **3.39x** |
| 18 | Tailwind Swap | 5,000 moving: swap border + radius classes | 23.28 ms (43 FPS) | 8.08 ms (123.8 FPS) | 2.80 ms | 1.28 ms | **2.88x** |
| 19 | Tailwind Swap | 5,000 moving: swap opacity classes (40/100) | 16.36 ms (61.1 FPS) | 5.75 ms (173.9 FPS) | 3.07 ms | 1.17 ms | **2.85x** |
| 20 | Tailwind Swap | 5,000 moving: full 8-utility class swap | 25.10 ms (39.8 FPS) | 6.06 ms (165.1 FPS) | 3.76 ms | 1.38 ms | **4.14x** |
| 21 | Borders | 5,000 moving: 1px bordered sharp boxes | 11.43 ms (87.5 FPS) | 7.16 ms (139.6 FPS) | 1.82 ms | 0.24 ms | **1.60x** |
| 22 | Borders | 5,000 moving: 2px bordered rounded-md boxes | 11.38 ms (87.9 FPS) | 5.73 ms (174.5 FPS) | 1.79 ms | 0.25 ms | **1.99x** |
| 23 | Borders | 5,000 moving: bordered rounded-full circles | 11.34 ms (88.2 FPS) | 5.75 ms (173.9 FPS) | 1.76 ms | 0.25 ms | **1.97x** |
| 24 | Borders | 5,000 moving: translucent fill + translucent border | 41.85 ms (23.9 FPS) | 5.78 ms (173 FPS) | 1.83 ms | 0.22 ms | **7.24x** |
| 25 | Borders | 5,000 moving: mixed shapes + borders | 52.48 ms (19.1 FPS) | 5.84 ms (171.2 FPS) | 1.81 ms | 0.22 ms | **8.99x** |
| 26 | Layout | 5,000 flex-wrap items moving via translate | 9.74 ms (102.7 FPS) | 6.00 ms (166.5 FPS) | 1.69 ms | 0.23 ms | **1.62x** |
| 27 | Layout | 5,000 flex items: live w-3/w-4 size toggle | 23.12 ms (43.3 FPS) | 8.59 ms (116.5 FPS) | 1.03 ms | 0.77 ms | **2.69x** |
| 28 | Layout | 5,000 flex children: container gap-1 <-> gap-2 | 16.13 ms (62 FPS) | 5.93 ms (168.6 FPS) | 1.28 ms | 0.15 ms | **2.72x** |
| 29 | Layout | 5,000 flex items: live p-0 <-> p-1 padding relayout | 18.52 ms (54 FPS) | 5.92 ms (168.8 FPS) | 0.95 ms | 0.74 ms | **3.13x** |
| 30 | Layout | 5,000 moving: 1,000 layout left/top + 4,000 translate | 13.38 ms (74.8 FPS) | 6.06 ms (165.1 FPS) | 1.65 ms | 0.22 ms | **2.21x** |
| 31 | Culling | 5,000 moving: toggle hidden on 2,500 items/frame | 21.74 ms (46 FPS) | 6.05 ms (165.3 FPS) | 1.32 ms | 0.56 ms | **3.59x** |
| 32 | Culling | 5,000 moving: 50% offscreen viewport culling | 6.75 ms (148.1 FPS) | 6.05 ms (165.3 FPS) | 1.36 ms | 0.16 ms | **1.12x** |
| 33 | Culling | 5,000 moving: dense center overdraw (320x320) | 10.36 ms (96.5 FPS) | 6.05 ms (165.2 FPS) | 1.63 ms | 0.24 ms | **1.71x** |
| 34 | Culling | 5,000 moving: full-viewport scatter (1280x800) | 9.60 ms (104.2 FPS) | 6.05 ms (165.3 FPS) | 1.58 ms | 0.22 ms | **1.59x** |
| 35 | Culling | 5,000 moving: translucent overdraw ramp (0.1..1.0) | 14.35 ms (69.7 FPS) | 6.05 ms (165.3 FPS) | 4.70 ms | 0.27 ms | **2.37x** |
| 36 | Tree Churn | 5,000 moving: detach & re-append 500 items/frame | 14.28 ms (70.1 FPS) | 5.87 ms (170.3 FPS) | 1.66 ms | 0.68 ms | **2.43x** |
| 37 | Tree Churn | 5,000 moving: destroy & recreate 250 items/frame | 13.54 ms (73.9 FPS) | 5.84 ms (171.3 FPS) | 1.73 ms | 0.69 ms | **2.32x** |
| 38 | Tree Churn | 5,000 moving: reverse z-order of 500 items/frame | 17.94 ms (55.7 FPS) | 6.01 ms (166.3 FPS) | 5.16 ms | 0.60 ms | **2.99x** |
| 39 | Tree Churn | 5,000 moving: opacity-0 / opacity-100 sweep wave | 11.99 ms (83.4 FPS) | 6.05 ms (165.2 FPS) | 1.95 ms | 0.31 ms | **1.98x** |
| 40 | Tree Churn | Full teardown & remount of 5,000 Tailwind elements | 35.80 ms (27.9 FPS) | 22.20 ms (45 FPS) | 5.00 ms | 8.58 ms | **1.61x** |
| 41 | Style Stress | Cold-cache 5,000 unique arbitrary styles (w/h/bg) | 28.90 ms (34.6 FPS) | 11.35 ms (88.1 FPS) | 3.50 ms | 2.75 ms | **2.55x** |
| 42 | Style Stress | Warm-cache re-apply 10 Tailwind utilities x 5,000 | 51.10 ms (19.6 FPS) | 10.53 ms (95 FPS) | 2.40 ms | 1.36 ms | **4.85x** |
| 43 | Style Stress | 5,000 moving: rapid 4-theme flip every frame | 24.89 ms (40.2 FPS) | 5.98 ms (167.2 FPS) | 3.59 ms | 1.24 ms | **4.16x** |
| 44 | Style Stress | 5,000 moving: per-frame class + translate + opacity | 22.95 ms (43.6 FPS) | 6.37 ms (157 FPS) | 6.49 ms | 1.28 ms | **3.60x** |
| 45 | Style Stress | 5,000 moving: full TRS + color + radius mutation | 26.27 ms (38.1 FPS) | 8.61 ms (116.1 FPS) | 6.47 ms | 1.54 ms | **3.05x** |
| 46 | Sustained 30f | 5,000 moving: 30-frame smooth orbital swarm (avg) | 9.74 ms (102.7 FPS) | 6.05 ms (165.3 FPS) | 1.59 ms | 0.26 ms | **1.61x** |
| 47 | Sustained 30f | 5,000 moving: 30-frame physics swarm (P95 frame ms) | 12.10 ms (82.6 FPS) | 6.07 ms (164.7 FPS) | 1.69 ms | 0.28 ms | **1.99x** |
| 48 | Sustained 30f | 5,000 moving: 30-frame bordered+rounded swarm | 9.84 ms (101.7 FPS) | 5.97 ms (167.4 FPS) | 1.64 ms | 0.23 ms | **1.65x** |
| 49 | Sustained 30f | 5,000 moving: 30-frame live Tailwind class swap | 24.36 ms (41 FPS) | 6.18 ms (161.8 FPS) | 3.63 ms | 1.32 ms | **3.94x** |
| 50 | Sustained 30f | PEAK: 5,000 moving+rotating+pulsing+color-shifting | 52.49 ms (19.1 FPS) | 21.81 ms (45.8 FPS) | 7.15 ms | 1.41 ms | **2.41x** |
