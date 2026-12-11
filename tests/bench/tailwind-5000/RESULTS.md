# Benchmark: Google Chrome vs Nidium C++ Tailwind Engine (50 Tests x 5,000 Moving Elements)

- **Machine**: Windows 10 x64, Intel i7-13700KF (24 threads), NVIDIA RTX 4090
- **Viewport**: `1280x800`, **5,000 live rendered & moving Tailwind v4 elements** per test
- **Google Chrome**: `Chrome/158.0.0.0` (GPU accelerated, `--disable-gpu-vsync --disable-frame-rate-limit`, pre-compiled Tailwind v4 CSS stylesheet)
- **Nidium**: `bin/nidium.exe` (C++ `TailwindEngine` FNV-1a L1 cache + native `CanvasHandler::Box` + pure-translation & bordered `drawPlainBox` fast paths + OpenGL / Skia Ganesh)
- **Total suite wall time**: Chrome **11.21s** vs Nidium **4.62s**
- **Nidium C++ TailwindEngine cache**: 463631 L1 hits, 1372 misses, 1372 entries, 5679 tokens compiled

## Executive Summary

| Metric | Value |
|---|---|
| Tests won by Nidium (end-to-end frame ms) | **49 / 50** (Chrome: 1 / 50) |
| Geometric mean speedup (end-to-end frame ms) | **2.23x** |
| Median speedup (end-to-end frame ms) | **2.29x** |
| Peak speedup (single test) | **8.29x** (min: 0.27x) |
| Geometric mean speedup (JS + Style + Layout work ms) | **3.95x** |

## Category Summary (10 Categories x 5 Tests)

| Category | Tests | Chrome Avg | Nidium Avg | Frame Speedup (GeoMean) | CPU Work Speedup (GeoMean) |
|---|---:|---:|---:|---:|---:|
| Creation | 5 | 31.64 ms | 44.27 ms | **0.92x** | **0.46x** |
| Motion | 5 | 13.00 ms | 6.05 ms | **2.01x** | **7.46x** |
| Transforms | 5 | 14.03 ms | 6.05 ms | **2.32x** | **19.12x** |
| Tailwind Swap | 5 | 21.15 ms | 6.37 ms | **3.30x** | **2.54x** |
| Borders | 5 | 25.86 ms | 6.20 ms | **3.23x** | **7.13x** |
| Layout | 5 | 16.13 ms | 6.91 ms | **2.34x** | **3.08x** |
| Culling | 5 | 12.68 ms | 6.07 ms | **1.93x** | **6.80x** |
| Tree Churn | 5 | 18.40 ms | 10.40 ms | **2.09x** | **2.88x** |
| Style Stress | 5 | 31.00 ms | 9.94 ms | **3.32x** | **2.54x** |
| Sustained 30f | 5 | 21.73 ms | 9.39 ms | **2.16x** | **5.04x** |

## Full 50-Test Results Table (5,000 Moving Elements)

| # | Category | Test (5,000 Elements) | Chrome Frame (FPS) | Nidium Frame (FPS) | Chrome CPU Work | Nidium CPU Work | Speedup |
|---:|---|---|---:|---:|---:|---:|---:|
| 1 | Creation | Create + style 5,000 plain Tailwind boxes | 30.80 ms (32.5 FPS) | 23.11 ms (43.3 FPS) | 4.30 ms | 9.66 ms | **1.33x** |
| 2 | Creation | Create + style 5,000 bordered Tailwind cards | 33.30 ms (30 FPS) | 27.67 ms (36.1 FPS) | 4.60 ms | 10.63 ms | **1.20x** |
| 3 | Creation | Create + style 5,000 translucent Tailwind pills | 30.70 ms (32.6 FPS) | 24.03 ms (41.6 FPS) | 4.60 ms | 9.88 ms | **1.28x** |
| 4 | Creation | Create + style 5,000 heterogeneous badges (20 palettes) | 30.90 ms (32.4 FPS) | 26.79 ms (37.3 FPS) | 5.50 ms | 11.69 ms | **1.15x** |
| 5 | Creation | Create + style 5,000 shadowed chips | 32.50 ms (30.8 FPS) | 119.75 ms (8.4 FPS) | 4.60 ms | 9.54 ms | 0.27x |
| 6 | Motion | 5,000 moving: linear horizontal drift | 11.48 ms (87.1 FPS) | 6.06 ms (165.1 FPS) | 1.73 ms | 0.18 ms | **1.89x** |
| 7 | Motion | 5,000 moving: circular orbital swarm | 23.71 ms (42.2 FPS) | 6.05 ms (165.2 FPS) | 1.87 ms | 0.32 ms | **3.92x** |
| 8 | Motion | 5,000 moving: 2D sine wave grid | 9.73 ms (102.7 FPS) | 6.05 ms (165.4 FPS) | 1.92 ms | 0.30 ms | **1.61x** |
| 9 | Motion | 5,000 moving: bouncing particle physics | 10.13 ms (98.7 FPS) | 6.05 ms (165.4 FPS) | 1.97 ms | 0.22 ms | **1.67x** |
| 10 | Motion | 5,000 moving: vortex spiral flock | 9.97 ms (100.3 FPS) | 6.05 ms (165.3 FPS) | 1.94 ms | 0.27 ms | **1.65x** |
| 11 | Transforms | 5,000 moving + continuous rotation | 14.34 ms (69.7 FPS) | 6.04 ms (165.5 FPS) | 5.16 ms | 0.23 ms | **2.37x** |
| 12 | Transforms | 5,000 moving + uniform scale pulse | 14.05 ms (71.2 FPS) | 6.06 ms (165 FPS) | 4.64 ms | 0.25 ms | **2.32x** |
| 13 | Transforms | 5,000 moving + non-uniform squash/stretch | 13.09 ms (76.4 FPS) | 6.05 ms (165.3 FPS) | 4.64 ms | 0.23 ms | **2.16x** |
| 14 | Transforms | 5,000 moving + full TRS (translate+rotate+scale) | 13.87 ms (72.1 FPS) | 6.05 ms (165.2 FPS) | 4.70 ms | 0.28 ms | **2.29x** |
| 15 | Transforms | 5,000 moving + animated opacity wave | 14.80 ms (67.6 FPS) | 6.06 ms (165.1 FPS) | 5.25 ms | 0.29 ms | **2.44x** |
| 16 | Tailwind Swap | 5,000 moving: swap bg color class per frame | 20.60 ms (48.5 FPS) | 6.05 ms (165.3 FPS) | 2.69 ms | 1.03 ms | **3.40x** |
| 17 | Tailwind Swap | 5,000 moving: 5-color heatmap class cycle | 20.77 ms (48.1 FPS) | 6.05 ms (165.2 FPS) | 3.05 ms | 1.22 ms | **3.43x** |
| 18 | Tailwind Swap | 5,000 moving: swap border + radius classes | 23.06 ms (43.4 FPS) | 7.65 ms (130.7 FPS) | 2.89 ms | 1.26 ms | **3.01x** |
| 19 | Tailwind Swap | 5,000 moving: swap opacity classes (40/100) | 16.32 ms (61.3 FPS) | 6.00 ms (166.8 FPS) | 3.16 ms | 1.17 ms | **2.72x** |
| 20 | Tailwind Swap | 5,000 moving: full 8-utility class swap | 25.00 ms (40 FPS) | 6.08 ms (164.5 FPS) | 3.69 ms | 1.41 ms | **4.11x** |
| 21 | Borders | 5,000 moving: 1px bordered sharp boxes | 11.37 ms (88 FPS) | 7.25 ms (137.9 FPS) | 1.76 ms | 0.25 ms | **1.57x** |
| 22 | Borders | 5,000 moving: 2px bordered rounded-md boxes | 10.96 ms (91.2 FPS) | 5.97 ms (167.6 FPS) | 1.73 ms | 0.26 ms | **1.84x** |
| 23 | Borders | 5,000 moving: bordered rounded-full circles | 11.07 ms (90.3 FPS) | 5.93 ms (168.6 FPS) | 1.66 ms | 0.28 ms | **1.87x** |
| 24 | Borders | 5,000 moving: translucent fill + translucent border | 43.94 ms (22.8 FPS) | 5.59 ms (179 FPS) | 1.90 ms | 0.22 ms | **7.86x** |
| 25 | Borders | 5,000 moving: mixed shapes + borders | 51.98 ms (19.2 FPS) | 6.27 ms (159.4 FPS) | 1.92 ms | 0.25 ms | **8.29x** |
| 26 | Layout | 5,000 flex-wrap items moving via translate | 9.71 ms (103 FPS) | 6.00 ms (166.7 FPS) | 1.61 ms | 0.24 ms | **1.62x** |
| 27 | Layout | 5,000 flex items: live w-3/w-4 size toggle | 22.53 ms (44.4 FPS) | 11.45 ms (87.3 FPS) | 1.03 ms | 0.84 ms | **1.97x** |
| 28 | Layout | 5,000 flex children: container gap-1 <-> gap-2 | 14.65 ms (68.3 FPS) | 5.44 ms (184 FPS) | 1.15 ms | 0.18 ms | **2.69x** |
| 29 | Layout | 5,000 flex items: live p-0 <-> p-1 padding relayout | 19.80 ms (50.5 FPS) | 5.88 ms (170 FPS) | 0.95 ms | 0.96 ms | **3.37x** |
| 30 | Layout | 5,000 moving: 1,000 layout left/top + 4,000 translate | 13.95 ms (71.7 FPS) | 5.78 ms (172.9 FPS) | 1.61 ms | 0.30 ms | **2.41x** |
| 31 | Culling | 5,000 moving: toggle hidden on 2,500 items/frame | 21.66 ms (46.2 FPS) | 6.13 ms (163 FPS) | 1.30 ms | 0.56 ms | **3.53x** |
| 32 | Culling | 5,000 moving: 50% offscreen viewport culling | 6.91 ms (144.7 FPS) | 6.07 ms (164.7 FPS) | 1.37 ms | 0.17 ms | **1.14x** |
| 33 | Culling | 5,000 moving: dense center overdraw (320x320) | 9.99 ms (100.1 FPS) | 6.05 ms (165.3 FPS) | 1.53 ms | 0.24 ms | **1.65x** |
| 34 | Culling | 5,000 moving: full-viewport scatter (1280x800) | 10.12 ms (98.8 FPS) | 6.05 ms (165.2 FPS) | 1.69 ms | 0.25 ms | **1.67x** |
| 35 | Culling | 5,000 moving: translucent overdraw ramp (0.1..1.0) | 14.71 ms (68 FPS) | 6.05 ms (165.2 FPS) | 5.04 ms | 0.28 ms | **2.43x** |
| 36 | Tree Churn | 5,000 moving: detach & re-append 500 items/frame | 14.11 ms (70.9 FPS) | 5.75 ms (173.9 FPS) | 1.73 ms | 0.68 ms | **2.45x** |
| 37 | Tree Churn | 5,000 moving: destroy & recreate 250 items/frame | 13.27 ms (75.3 FPS) | 6.21 ms (161.1 FPS) | 1.68 ms | 0.78 ms | **2.14x** |
| 38 | Tree Churn | 5,000 moving: reverse z-order of 500 items/frame | 18.49 ms (54.1 FPS) | 5.86 ms (170.7 FPS) | 5.41 ms | 0.72 ms | **3.16x** |
| 39 | Tree Churn | 5,000 moving: opacity-0 / opacity-100 sweep wave | 12.22 ms (81.8 FPS) | 6.05 ms (165.2 FPS) | 2.04 ms | 0.30 ms | **2.02x** |
| 40 | Tree Churn | Full teardown & remount of 5,000 Tailwind elements | 33.90 ms (29.5 FPS) | 28.13 ms (35.5 FPS) | 7.80 ms | 10.99 ms | **1.21x** |
| 41 | Style Stress | Cold-cache 5,000 unique arbitrary styles (w/h/bg) | 29.30 ms (34.1 FPS) | 15.26 ms (65.5 FPS) | 3.50 ms | 3.08 ms | **1.92x** |
| 42 | Style Stress | Warm-cache re-apply 10 Tailwind utilities x 5,000 | 50.60 ms (19.8 FPS) | 15.80 ms (63.3 FPS) | 2.30 ms | 1.81 ms | **3.20x** |
| 43 | Style Stress | 5,000 moving: rapid 4-theme flip every frame | 24.82 ms (40.3 FPS) | 6.26 ms (159.7 FPS) | 3.74 ms | 1.29 ms | **3.96x** |
| 44 | Style Stress | 5,000 moving: per-frame class + translate + opacity | 23.37 ms (42.8 FPS) | 6.04 ms (165.7 FPS) | 6.81 ms | 1.25 ms | **3.87x** |
| 45 | Style Stress | 5,000 moving: full TRS + color + radius mutation | 26.90 ms (37.2 FPS) | 6.32 ms (158.2 FPS) | 6.56 ms | 1.41 ms | **4.26x** |
| 46 | Sustained 30f | 5,000 moving: 30-frame smooth orbital swarm (avg) | 10.06 ms (99.4 FPS) | 6.03 ms (165.9 FPS) | 1.67 ms | 0.27 ms | **1.67x** |
| 47 | Sustained 30f | 5,000 moving: 30-frame physics swarm (P95 frame ms) | 11.80 ms (84.7 FPS) | 6.21 ms (161.1 FPS) | 1.76 ms | 0.32 ms | **1.90x** |
| 48 | Sustained 30f | 5,000 moving: 30-frame bordered+rounded swarm | 9.82 ms (101.8 FPS) | 5.90 ms (169.5 FPS) | 1.57 ms | 0.25 ms | **1.66x** |
| 49 | Sustained 30f | 5,000 moving: 30-frame live Tailwind class swap | 25.08 ms (39.9 FPS) | 6.55 ms (152.8 FPS) | 3.71 ms | 1.25 ms | **3.83x** |
| 50 | Sustained 30f | PEAK: 5,000 moving+rotating+pulsing+color-shifting | 51.88 ms (19.3 FPS) | 22.25 ms (44.9 FPS) | 7.12 ms | 1.39 ms | **2.33x** |
