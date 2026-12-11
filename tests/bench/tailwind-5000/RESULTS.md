# Benchmark: Google Chrome vs Nidium C++ Tailwind Engine (50 Tests x 5,000 Moving Elements)

- **Machine**: Windows 10 x64, Intel i7-13700KF (24 threads), NVIDIA RTX 4090
- **Viewport**: `1280x800`, **5,000 live rendered & moving Tailwind v4 elements** per test
- **Google Chrome**: `Chrome/158.0.0.0` (GPU accelerated, `--disable-gpu-vsync --disable-frame-rate-limit`, pre-compiled Tailwind v4 CSS stylesheet)
- **Nidium**: `bin/nidium.exe` (C++ `TailwindEngine` FNV-1a L1 cache + native `CanvasHandler::Box` + pure-translation & bordered `drawPlainBox` fast paths + OpenGL / Skia Ganesh)
- **Total suite wall time**: Chrome **10.96s** vs Nidium **4.35s**
- **Nidium C++ TailwindEngine cache**: 463631 L1 hits, 1372 misses, 1372 entries, 5679 tokens compiled

## Executive Summary

| Metric | Value |
|---|---|
| Tests won by Nidium (end-to-end frame ms) | **50 / 50** (Chrome: 0 / 50) |
| Geometric mean speedup (end-to-end frame ms, Nidium @ 165Hz VSync) | **2.34x** |
| Geometric mean speedup (active render loop, un-VSync'd) | **3.49x** |
| Nidium avg active render loop (animated tests, excluding VSync) | **4.38 ms** (~228 FPS potential) |
| Median speedup (end-to-end frame ms) | **2.30x** |
| Peak speedup (single test) | **9.07x** (min: 1.06x) |
| Geometric mean speedup (JS + Style + Layout work ms) | **4.49x** |

## Category Summary (10 Categories x 5 Tests)

| Category | Tests | Chrome Avg | Nidium Avg | Frame Speedup (GeoMean) | CPU Work Speedup (GeoMean) |
|---|---:|---:|---:|---:|---:|
| Creation | 5 | 31.28 ms | 23.83 ms | **1.33x** | **0.58x** |
| Motion | 5 | 13.55 ms | 6.05 ms | **2.03x** | **9.06x** |
| Transforms | 5 | 14.29 ms | 6.05 ms | **2.36x** | **19.59x** |
| Tailwind Swap | 5 | 21.02 ms | 6.31 ms | **3.31x** | **2.74x** |
| Borders | 5 | 24.47 ms | 6.09 ms | **3.15x** | **8.31x** |
| Layout | 5 | 15.96 ms | 6.52 ms | **2.37x** | **4.12x** |
| Culling | 5 | 12.19 ms | 6.05 ms | **1.87x** | **6.97x** |
| Tree Churn | 5 | 18.16 ms | 9.12 ms | **2.15x** | **3.06x** |
| Style Stress | 5 | 30.98 ms | 8.18 ms | **3.72x** | **2.94x** |
| Sustained 30f | 5 | 20.58 ms | 8.96 ms | **2.06x** | **5.48x** |

## Full 50-Test Results Table (5,000 Moving Elements)

| # | Category | Test (5,000 Elements) | Chrome Frame (no VSync) | Nidium Frame (165Hz VSync) | Nidium Render Loop (un-VSync'd) | Speedup (Frame) |
|---:|---|---|---:|---:|---:|---:|
| 1 | Creation | Create + style 5,000 plain Tailwind boxes | 30.40 ms (32.9 FPS) | 20.83 ms (48 FPS) | 20.37 ms (49 FPS) | **1.46x** |
| 2 | Creation | Create + style 5,000 bordered Tailwind cards | 33.10 ms (30.2 FPS) | 24.26 ms (41.2 FPS) | 23.91 ms (42 FPS) | **1.36x** |
| 3 | Creation | Create + style 5,000 translucent Tailwind pills | 30.40 ms (32.9 FPS) | 21.35 ms (46.8 FPS) | 20.88 ms (48 FPS) | **1.42x** |
| 4 | Creation | Create + style 5,000 heterogeneous badges (20 palettes) | 29.80 ms (33.6 FPS) | 21.88 ms (45.7 FPS) | 21.57 ms (46 FPS) | **1.36x** |
| 5 | Creation | Create + style 5,000 shadowed chips | 32.70 ms (30.6 FPS) | 30.84 ms (32.4 FPS) | 30.45 ms (33 FPS) | **1.06x** |
| 6 | Motion | 5,000 moving: linear horizontal drift | 11.31 ms (88.4 FPS) | 6.03 ms (165.9 FPS) | 3.25 ms (308 FPS) | **1.88x** |
| 7 | Motion | 5,000 moving: circular orbital swarm | 27.61 ms (36.2 FPS) | 6.05 ms (165.2 FPS) | 2.99 ms (334 FPS) | **4.56x** |
| 8 | Motion | 5,000 moving: 2D sine wave grid | 9.61 ms (104.1 FPS) | 6.05 ms (165.3 FPS) | 2.93 ms (341 FPS) | **1.59x** |
| 9 | Motion | 5,000 moving: bouncing particle physics | 9.49 ms (105.4 FPS) | 6.05 ms (165.3 FPS) | 2.79 ms (358 FPS) | **1.57x** |
| 10 | Motion | 5,000 moving: vortex spiral flock | 9.71 ms (103 FPS) | 6.05 ms (165.3 FPS) | 2.91 ms (344 FPS) | **1.60x** |
| 11 | Transforms | 5,000 moving + continuous rotation | 16.04 ms (62.3 FPS) | 6.05 ms (165.4 FPS) | 2.67 ms (375 FPS) | **2.65x** |
| 12 | Transforms | 5,000 moving + uniform scale pulse | 13.72 ms (72.9 FPS) | 6.05 ms (165.2 FPS) | 3.21 ms (312 FPS) | **2.27x** |
| 13 | Transforms | 5,000 moving + non-uniform squash/stretch | 13.15 ms (76 FPS) | 6.05 ms (165.3 FPS) | 2.51 ms (398 FPS) | **2.17x** |
| 14 | Transforms | 5,000 moving + full TRS (translate+rotate+scale) | 13.90 ms (71.9 FPS) | 6.05 ms (165.3 FPS) | 2.68 ms (373 FPS) | **2.30x** |
| 15 | Transforms | 5,000 moving + animated opacity wave | 14.64 ms (68.3 FPS) | 6.05 ms (165.3 FPS) | 2.96 ms (338 FPS) | **2.42x** |
| 16 | Tailwind Swap | 5,000 moving: swap bg color class per frame | 20.37 ms (49.1 FPS) | 6.05 ms (165.3 FPS) | 3.37 ms (297 FPS) | **3.37x** |
| 17 | Tailwind Swap | 5,000 moving: 5-color heatmap class cycle | 20.81 ms (48.1 FPS) | 6.05 ms (165.3 FPS) | 3.63 ms (275 FPS) | **3.44x** |
| 18 | Tailwind Swap | 5,000 moving: swap border + radius classes | 23.30 ms (42.9 FPS) | 7.60 ms (131.6 FPS) | 7.08 ms (141 FPS) | **3.07x** |
| 19 | Tailwind Swap | 5,000 moving: swap opacity classes (40/100) | 16.03 ms (62.4 FPS) | 5.94 ms (168.2 FPS) | 3.60 ms (278 FPS) | **2.70x** |
| 20 | Tailwind Swap | 5,000 moving: full 8-utility class swap | 24.57 ms (40.7 FPS) | 5.92 ms (168.8 FPS) | 5.59 ms (179 FPS) | **4.15x** |
| 21 | Borders | 5,000 moving: 1px bordered sharp boxes | 10.80 ms (92.6 FPS) | 7.27 ms (137.6 FPS) | 6.89 ms (145 FPS) | **1.49x** |
| 22 | Borders | 5,000 moving: 2px bordered rounded-md boxes | 11.24 ms (89 FPS) | 5.64 ms (177.2 FPS) | 4.53 ms (221 FPS) | **1.99x** |
| 23 | Borders | 5,000 moving: bordered rounded-full circles | 10.84 ms (92.3 FPS) | 5.88 ms (170 FPS) | 4.32 ms (231 FPS) | **1.84x** |
| 24 | Borders | 5,000 moving: translucent fill + translucent border | 37.36 ms (26.8 FPS) | 5.92 ms (168.9 FPS) | 4.57 ms (219 FPS) | **6.31x** |
| 25 | Borders | 5,000 moving: mixed shapes + borders | 52.13 ms (19.2 FPS) | 5.75 ms (174.1 FPS) | 5.51 ms (181 FPS) | **9.07x** |
| 26 | Layout | 5,000 flex-wrap items moving via translate | 9.77 ms (102.4 FPS) | 6.06 ms (165 FPS) | 2.96 ms (338 FPS) | **1.61x** |
| 27 | Layout | 5,000 flex items: live w-3/w-4 size toggle | 22.03 ms (45.4 FPS) | 8.42 ms (118.7 FPS) | 8.16 ms (123 FPS) | **2.62x** |
| 28 | Layout | 5,000 flex children: container gap-1 <-> gap-2 | 15.00 ms (66.7 FPS) | 6.05 ms (165.2 FPS) | 3.97 ms (252 FPS) | **2.48x** |
| 29 | Layout | 5,000 flex items: live p-0 <-> p-1 padding relayout | 19.70 ms (50.8 FPS) | 6.04 ms (165.5 FPS) | 3.31 ms (302 FPS) | **3.26x** |
| 30 | Layout | 5,000 moving: 1,000 layout left/top + 4,000 translate | 13.32 ms (75 FPS) | 6.04 ms (165.5 FPS) | 4.35 ms (230 FPS) | **2.21x** |
| 31 | Culling | 5,000 moving: toggle hidden on 2,500 items/frame | 20.53 ms (48.7 FPS) | 6.05 ms (165.3 FPS) | 3.25 ms (308 FPS) | **3.39x** |
| 32 | Culling | 5,000 moving: 50% offscreen viewport culling | 6.57 ms (152.2 FPS) | 6.05 ms (165.2 FPS) | 2.11 ms (474 FPS) | **1.09x** |
| 33 | Culling | 5,000 moving: dense center overdraw (320x320) | 10.22 ms (97.8 FPS) | 6.05 ms (165.2 FPS) | 3.61 ms (277 FPS) | **1.69x** |
| 34 | Culling | 5,000 moving: full-viewport scatter (1280x800) | 9.32 ms (107.3 FPS) | 6.05 ms (165.3 FPS) | 2.94 ms (340 FPS) | **1.54x** |
| 35 | Culling | 5,000 moving: translucent overdraw ramp (0.1..1.0) | 14.29 ms (70 FPS) | 6.05 ms (165.3 FPS) | 2.93 ms (341 FPS) | **2.36x** |
| 36 | Tree Churn | 5,000 moving: detach & re-append 500 items/frame | 14.14 ms (70.7 FPS) | 5.98 ms (167.1 FPS) | 4.84 ms (207 FPS) | **2.36x** |
| 37 | Tree Churn | 5,000 moving: destroy & recreate 250 items/frame | 13.54 ms (73.9 FPS) | 6.11 ms (163.6 FPS) | 5.28 ms (189 FPS) | **2.22x** |
| 38 | Tree Churn | 5,000 moving: reverse z-order of 500 items/frame | 17.38 ms (57.6 FPS) | 6.05 ms (165.3 FPS) | 4.63 ms (216 FPS) | **2.87x** |
| 39 | Tree Churn | 5,000 moving: opacity-0 / opacity-100 sweep wave | 11.53 ms (86.7 FPS) | 6.05 ms (165.3 FPS) | 2.70 ms (370 FPS) | **1.91x** |
| 40 | Tree Churn | Full teardown & remount of 5,000 Tailwind elements | 34.20 ms (29.2 FPS) | 21.42 ms (46.7 FPS) | 21.14 ms (47 FPS) | **1.60x** |
| 41 | Style Stress | Cold-cache 5,000 unique arbitrary styles (w/h/bg) | 28.80 ms (34.7 FPS) | 10.72 ms (93.3 FPS) | 10.48 ms (95 FPS) | **2.69x** |
| 42 | Style Stress | Warm-cache re-apply 10 Tailwind utilities x 5,000 | 52.00 ms (19.2 FPS) | 10.04 ms (99.6 FPS) | 9.76 ms (102 FPS) | **5.18x** |
| 43 | Style Stress | 5,000 moving: rapid 4-theme flip every frame | 24.70 ms (40.5 FPS) | 5.81 ms (172.1 FPS) | 5.53 ms (181 FPS) | **4.25x** |
| 44 | Style Stress | 5,000 moving: per-frame class + translate + opacity | 22.85 ms (43.8 FPS) | 6.01 ms (166.4 FPS) | 3.72 ms (269 FPS) | **3.80x** |
| 45 | Style Stress | 5,000 moving: full TRS + color + radius mutation | 26.57 ms (37.6 FPS) | 8.34 ms (119.8 FPS) | 5.65 ms (177 FPS) | **3.19x** |
| 46 | Sustained 30f | 5,000 moving: 30-frame smooth orbital swarm (avg) | 9.47 ms (105.6 FPS) | 6.05 ms (165.3 FPS) | 2.86 ms (350 FPS) | **1.57x** |
| 47 | Sustained 30f | 5,000 moving: 30-frame physics swarm (P95 frame ms) | 9.30 ms (107.5 FPS) | 6.07 ms (164.8 FPS) | 2.93 ms (341 FPS) | **1.53x** |
| 48 | Sustained 30f | 5,000 moving: 30-frame bordered+rounded swarm | 9.27 ms (107.8 FPS) | 5.96 ms (167.7 FPS) | 4.57 ms (219 FPS) | **1.56x** |
| 49 | Sustained 30f | 5,000 moving: 30-frame live Tailwind class swap | 24.09 ms (41.5 FPS) | 5.92 ms (169 FPS) | 5.43 ms (184 FPS) | **4.07x** |
| 50 | Sustained 30f | PEAK: 5,000 moving+rotating+pulsing+color-shifting | 50.75 ms (19.7 FPS) | 20.80 ms (48.1 FPS) | 20.44 ms (49 FPS) | **2.44x** |
