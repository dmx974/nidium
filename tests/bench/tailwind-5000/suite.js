/*
 * 50-Test Real-World Benchmark Suite: 5,000 Live Moving Tailwind v4 Elements
 * Shared verbatim between Google Chrome (Blink/Skia) and Nidium (C++ TailwindEngine/Yoga/Skia).
 */
(function (root) {
    "use strict";

    const COUNT = 5000;
    const VIEW_W = 1280;
    const VIEW_H = 800;

    // Deterministic PRNG (Mulberry32) so both engines run identical trajectories
    function makeRng(seed) {
        let a = seed >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const PALETTE_20 = [
        "bg-emerald-500", "bg-cyan-500", "bg-sky-500", "bg-blue-500", "bg-indigo-500",
        "bg-violet-500", "bg-purple-500", "bg-fuchsia-500", "bg-pink-500", "bg-rose-500",
        "bg-amber-500", "bg-orange-500", "bg-yellow-500", "bg-lime-500", "bg-green-500",
        "bg-teal-500", "bg-slate-600", "bg-zinc-600", "bg-neutral-600", "bg-stone-600"
    ];

    const HEAT_5 = [
        "bg-emerald-500", "bg-cyan-400", "bg-amber-400", "bg-orange-500", "bg-rose-500"
    ];

    const SHAPES_4 = [
        "rounded-none", "rounded-xs", "rounded-md", "rounded-full"
    ];

    const THEMES_4 = [
        "bg-zinc-800 border border-zinc-600 rounded",
        "bg-slate-800 border border-sky-500 rounded-md",
        "bg-emerald-900 border border-emerald-400 rounded-sm",
        "bg-amber-900 border border-amber-400 rounded-lg"
    ];

    function percentile(arr, p) {
        if (!arr.length) return 0;
        const s = arr.slice().sort((a, b) => a - b);
        const idx = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
        return s[idx];
    }

    function mean(arr) {
        if (!arr.length) return 0;
        let sum = 0;
        for (let i = 0; i < arr.length; i++) sum += arr[i];
        return sum / arr.length;
    }

    // Precompute deterministic 5,000-element initial positions & velocities
    function makeParticles(seed) {
        const rng = makeRng(seed);
        const x = new Float32Array(COUNT);
        const y = new Float32Array(COUNT);
        const vx = new Float32Array(COUNT);
        const vy = new Float32Array(COUNT);
        const phase = new Float32Array(COUNT);
        const radius = new Float32Array(COUNT);
        for (let i = 0; i < COUNT; i++) {
            x[i] = rng() * (VIEW_W - 24);
            y[i] = rng() * (VIEW_H - 24);
            vx[i] = (rng() - 0.5) * 8.0;
            vy[i] = (rng() - 0.5) * 8.0;
            phase[i] = rng() * Math.PI * 2;
            radius[i] = 40 + rng() * 320;
        }
        return { x, y, vx, vy, phase, radius };
    }

    async function runAll50(adapter, onProgress) {
        const results = [];
        const P = makeParticles(1337);
        let stage = adapter.stage;
        let pool = [];

        function resetPool(classOrFn, layoutMode) {
            adapter.clear(stage);
            adapter.setStageMode(stage, layoutMode || "absolute");
            pool = new Array(COUNT);
            for (let i = 0; i < COUNT; i++) {
                const cls = typeof classOrFn === "function" ? classOrFn(i) : classOrFn;
                const el = adapter.createEl(cls);
                if (!layoutMode || layoutMode === "absolute") {
                    adapter.setTranslate(el, P.x[i], P.y[i]);
                }
                adapter.append(stage, el);
                pool[i] = el;
            }
        }

        // Measure a one-shot action + actual rendered frame commit
        async function benchOneShot(id, category, name, fn) {
            await adapter.nextFrame();
            const t0 = performance.now();
            fn();
            const workMs = performance.now() - t0;
            await adapter.nextFrame();
            const totalMs = performance.now() - t0;
            const rms = typeof adapter.getLastRenderMs === "function" ? adapter.getLastRenderMs() : null;
            const entry = {
                id, category, name,
                unit: "ms",
                ms: +totalMs.toFixed(2),
                workMs: +workMs.toFixed(2),
                renderMs: (typeof rms === "number" && rms > 0) ? +rms.toFixed(2) : null,
                fps: +(1000 / Math.max(0.01, totalMs)).toFixed(1)
            };
            results.push(entry);
            if (onProgress) onProgress(entry);
            return entry;
        }

        // Measure N animated frames of 5,000 moving elements (avg frame ms + FPS + P95)
        async function benchFrames(id, category, name, frames, stepFn, reportP95) {
            // 2 warmup frames (not measured)
            stepFn(0);
            await adapter.nextFrame();
            stepFn(1);
            await adapter.nextFrame();

            const frameTimes = [];
            const workTimes = [];
            const renderTimes = [];
            let prev = performance.now();
            for (let f = 2; f < frames + 2; f++) {
                const w0 = performance.now();
                stepFn(f);
                workTimes.push(performance.now() - w0);
                await adapter.nextFrame();
                const now = performance.now();
                frameTimes.push(now - prev);
                prev = now;
                if (typeof adapter.getLastRenderMs === "function") {
                    const rms = adapter.getLastRenderMs();
                    if (typeof rms === "number" && rms > 0) renderTimes.push(rms);
                }
            }

            const avgFrame = mean(frameTimes);
            const p95Frame = percentile(frameTimes, 95);
            const avgWork = mean(workTimes);
            const avgRender = renderTimes.length ? mean(renderTimes) : null;
            const metricMs = reportP95 ? p95Frame : avgFrame;
            const entry = {
                id, category, name,
                unit: reportP95 ? "p95 ms" : "ms/f",
                ms: +metricMs.toFixed(2),
                workMs: +avgWork.toFixed(2),
                renderMs: avgRender !== null ? +avgRender.toFixed(2) : null,
                p95Ms: +p95Frame.toFixed(2),
                fps: +(1000 / Math.max(0.01, metricMs)).toFixed(1)
            };
            results.push(entry);
            if (onProgress) onProgress(entry);
            return entry;
        }

        // =====================================================================
        // CATEGORY 1 (Tests 1-5): Creation & Tailwind Styling (5,000 elements)
        // =====================================================================
        await benchOneShot(1, "Creation", "Create + style 5,000 plain Tailwind boxes", () => {
            resetPool("absolute w-3 h-3 bg-emerald-500 rounded-xs");
        });

        await benchOneShot(2, "Creation", "Create + style 5,000 bordered Tailwind cards", () => {
            resetPool("absolute w-4 h-4 bg-zinc-900 border border-zinc-700 rounded");
        });

        await benchOneShot(3, "Creation", "Create + style 5,000 translucent Tailwind pills", () => {
            resetPool("absolute w-4 h-3 bg-cyan-500/80 rounded-full opacity-80");
        });

        await benchOneShot(4, "Creation", "Create + style 5,000 heterogeneous badges (20 palettes)", () => {
            resetPool((i) => `absolute w-3.5 h-3.5 ${PALETTE_20[i % 20]} ${SHAPES_4[i & 3]}`);
        });

        await benchOneShot(5, "Creation", "Create + style 5,000 shadowed chips", () => {
            resetPool("absolute w-4 h-4 bg-indigo-600 rounded-md shadow-sm");
        });

        // =====================================================================
        // CATEGORY 2 (Tests 6-10): Pure Translation Motion (5,000 moving)
        // =====================================================================
        resetPool((i) => `absolute w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`);
        await adapter.nextFrame();

        await benchFrames(6, "Motion", "5,000 moving: linear horizontal drift", 12, (f) => {
            const dx = (f * 6) % VIEW_W;
            for (let i = 0; i < COUNT; i++) {
                let nx = P.x[i] + dx;
                if (nx >= VIEW_W) nx -= VIEW_W;
                adapter.setTranslate(pool[i], nx, P.y[i]);
            }
        });

        await benchFrames(7, "Motion", "5,000 moving: circular orbital swarm", 12, (f) => {
            const t = f * 0.08;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                const r = P.radius[i];
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * r, 400 + Math.sin(a) * r * 0.6);
            }
        });

        await benchFrames(8, "Motion", "5,000 moving: 2D sine wave grid", 12, (f) => {
            const t = f * 0.14;
            for (let i = 0; i < COUNT; i++) {
                const gx = (i % 100) * 12.4 + 16;
                const gy = Math.floor(i / 100) * 15.0 + 20;
                adapter.setTranslate(pool[i], gx + Math.sin(t + gy * 0.03) * 10, gy + Math.cos(t + gx * 0.02) * 10);
            }
        });

        const bx = new Float32Array(P.x), by = new Float32Array(P.y);
        const bvx = new Float32Array(P.vx), bvy = new Float32Array(P.vy);
        await benchFrames(9, "Motion", "5,000 moving: bouncing particle physics", 12, () => {
            for (let i = 0; i < COUNT; i++) {
                let nx = bx[i] + bvx[i];
                let ny = by[i] + bvy[i];
                if (nx < 0 || nx > VIEW_W - 12) { bvx[i] = -bvx[i]; nx = Math.max(0, Math.min(VIEW_W - 12, nx)); }
                if (ny < 0 || ny > VIEW_H - 12) { bvy[i] = -bvy[i]; ny = Math.max(0, Math.min(VIEW_H - 12, ny)); }
                bx[i] = nx; by[i] = ny;
                adapter.setTranslate(pool[i], nx, ny);
            }
        });

        await benchFrames(10, "Motion", "5,000 moving: vortex spiral flock", 12, (f) => {
            const t = f * 0.06;
            for (let i = 0; i < COUNT; i++) {
                const r = 20 + ((P.radius[i] + f * 3) % 360);
                const a = P.phase[i] + t + r * 0.012;
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * r, 400 + Math.sin(a) * r * 0.62);
            }
        });

        // =====================================================================
        // CATEGORY 3 (Tests 11-15): 2D Transforms + Motion (5,000 elements)
        // =====================================================================
        await benchFrames(11, "Transforms", "5,000 moving + continuous rotation", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                adapter.setTransform(pool[i], P.x[i] + Math.cos(a) * 14, P.y[i] + Math.sin(a) * 14, 1, 1, (f * 12 + i) % 360, 1);
            }
        });

        await benchFrames(12, "Transforms", "5,000 moving + uniform scale pulse", 10, (f) => {
            const t = f * 0.15;
            for (let i = 0; i < COUNT; i++) {
                const s = 0.6 + 0.6 * (0.5 + 0.5 * Math.sin(t + P.phase[i]));
                adapter.setTransform(pool[i], P.x[i] + Math.sin(t + i) * 8, P.y[i], s, s, 0, 1);
            }
        });

        await benchFrames(13, "Transforms", "5,000 moving + non-uniform squash/stretch", 10, (f) => {
            const t = f * 0.18;
            for (let i = 0; i < COUNT; i++) {
                const w = Math.sin(t + P.phase[i]);
                adapter.setTransform(pool[i], P.x[i], P.y[i] + w * 12, 1 + w * 0.35, 1 - w * 0.3, 0, 1);
            }
        });

        await benchFrames(14, "Transforms", "5,000 moving + full TRS (translate+rotate+scale)", 10, (f) => {
            const t = f * 0.12;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                const s = 0.75 + 0.45 * Math.sin(a);
                adapter.setTransform(pool[i], 640 + Math.cos(a) * P.radius[i], 400 + Math.sin(a) * P.radius[i] * 0.6, s, s, (a * 57.3) % 360, 1);
            }
        });

        await benchFrames(15, "Transforms", "5,000 moving + animated opacity wave", 10, (f) => {
            const t = f * 0.15;
            for (let i = 0; i < COUNT; i++) {
                const op = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t + P.phase[i]));
                adapter.setTransform(pool[i], P.x[i] + Math.sin(t + P.phase[i]) * 10, P.y[i], 1, 1, 0, op);
            }
        });

        // Reset transforms to identity before class-swap tests
        for (let i = 0; i < COUNT; i++) adapter.setTransform(pool[i], P.x[i], P.y[i], 1, 1, 0, 1);
        await adapter.nextFrame();

        // =====================================================================
        // CATEGORY 4 (Tests 16-20): Live Tailwind Class Swapping While Moving
        // =====================================================================
        await benchFrames(16, "Tailwind Swap", "5,000 moving: swap bg color class per frame", 10, (f) => {
            const cls = (f & 1) ? "absolute w-3 h-3 bg-emerald-500 rounded-xs" : "absolute w-3 h-3 bg-cyan-500 rounded-xs";
            const dx = (f * 4) % 40;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], cls);
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        await benchFrames(17, "Tailwind Swap", "5,000 moving: 5-color heatmap class cycle", 10, (f) => {
            const dx = (f * 3) % 30;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], `absolute w-3 h-3 ${HEAT_5[(i + f) % 5]} rounded-xs`);
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        await benchFrames(18, "Tailwind Swap", "5,000 moving: swap border + radius classes", 10, (f) => {
            const cls = (f & 1)
                ? "absolute w-3.5 h-3.5 bg-zinc-900 border border-zinc-600 rounded-none"
                : "absolute w-3.5 h-3.5 bg-zinc-900 border border-amber-400 rounded-full";
            const dy = Math.sin(f * 0.4) * 12;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], cls);
                adapter.setTranslate(pool[i], P.x[i], P.y[i] + dy);
            }
        });

        await benchFrames(19, "Tailwind Swap", "5,000 moving: swap opacity classes (40/100)", 10, (f) => {
            const dx = Math.cos(f * 0.4) * 12;
            for (let i = 0; i < COUNT; i++) {
                const op = ((i + f) & 1) ? "opacity-40" : "opacity-100";
                adapter.setClasses(pool[i], `absolute w-3 h-3 bg-sky-500 rounded-xs ${op}`);
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        await benchFrames(20, "Tailwind Swap", "5,000 moving: full 8-utility class swap", 10, (f) => {
            const dx = (f * 5) % 50;
            for (let i = 0; i < COUNT; i++) {
                const theme = THEMES_4[(i + f) & 3];
                adapter.setClasses(pool[i], `absolute flex w-3.5 h-3.5 ${theme} opacity-90`);
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        // =====================================================================
        // CATEGORY 5 (Tests 21-25): Bordered & Rounded Moving Elements
        // =====================================================================
        resetPool("absolute w-4 h-4 bg-zinc-900 border border-zinc-600");
        await benchFrames(21, "Borders", "5,000 moving: 1px bordered sharp boxes", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + Math.cos(t + P.phase[i]) * 18, P.y[i] + Math.sin(t + P.phase[i]) * 18);
            }
        });

        resetPool("absolute w-4 h-4 bg-zinc-900 border-2 border-emerald-400 rounded-md");
        await benchFrames(22, "Borders", "5,000 moving: 2px bordered rounded-md boxes", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + Math.cos(t + P.phase[i]) * 18, P.y[i] + Math.sin(t + P.phase[i]) * 18);
            }
        });

        resetPool("absolute w-4 h-4 bg-slate-800 border border-cyan-400 rounded-full");
        await benchFrames(23, "Borders", "5,000 moving: bordered rounded-full circles", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + Math.sin(t + P.phase[i]) * 22, P.y[i] + Math.cos(t + P.phase[i]) * 14);
            }
        });

        resetPool("absolute w-4 h-4 bg-slate-800/75 border border-sky-400/60 rounded");
        await benchFrames(24, "Borders", "5,000 moving: translucent fill + translucent border", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + Math.cos(t + P.phase[i]) * 16, P.y[i]);
            }
        });

        resetPool((i) => `absolute w-4 h-4 ${PALETTE_20[i % 20]} border border-zinc-900 ${SHAPES_4[i & 3]}`);
        await benchFrames(25, "Borders", "5,000 moving: mixed shapes + borders", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + Math.sin(t + P.phase[i]) * 16, P.y[i] + Math.cos(t + P.phase[i]) * 16);
            }
        });

        // =====================================================================
        // CATEGORY 6 (Tests 26-30): Flexbox & Layout Thrash (5,000 elements)
        // =====================================================================
        resetPool((i) => `w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`, "flex-wrap");
        await adapter.nextFrame();

        await benchFrames(26, "Layout", "5,000 flex-wrap items moving via translate", 10, (f) => {
            const t = f * 0.15;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], Math.sin(t + P.phase[i]) * 6, Math.cos(t + P.phase[i]) * 6);
            }
        });

        await benchFrames(27, "Layout", "5,000 flex items: live w-3/w-4 size toggle", 6, (f) => {
            const cls = (f & 1) ? "w-3 h-3 bg-emerald-500 rounded-xs" : "w-4 h-4 bg-emerald-500 rounded-xs";
            for (let i = 0; i < COUNT; i++) adapter.setClasses(pool[i], cls);
        });

        await benchFrames(28, "Layout", "5,000 flex children: container gap-1 <-> gap-2", 6, (f) => {
            adapter.setStageGap(stage, (f & 1) ? "gap-1" : "gap-2");
            for (let i = 0; i < COUNT; i++) adapter.setTranslate(pool[i], (f & 1) ? 2 : -2, 0);
        });

        await benchFrames(29, "Layout", "5,000 flex items: live p-0 <-> p-1 padding relayout", 6, (f) => {
            const cls = (f & 1) ? "w-3 h-3 p-0 bg-cyan-500 rounded-xs" : "w-3 h-3 p-1 bg-cyan-500 rounded-xs";
            for (let i = 0; i < COUNT; i++) adapter.setClasses(pool[i], cls);
        });

        resetPool((i) => `absolute w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`);
        await adapter.nextFrame();
        await benchFrames(30, "Layout", "5,000 moving: 1,000 layout left/top + 4,000 translate", 8, (f) => {
            const dx = Math.sin(f * 0.25) * 20;
            for (let i = 0; i < 1000; i++) {
                adapter.setPos(pool[i], P.x[i] + dx, P.y[i]);
            }
            for (let i = 1000; i < COUNT; i++) {
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        // =====================================================================
        // CATEGORY 7 (Tests 31-35): Visibility, Culling & Overdraw (5,000)
        // =====================================================================
        resetPool((i) => `absolute w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`);
        await adapter.nextFrame();

        await benchFrames(31, "Culling", "5,000 moving: toggle hidden on 2,500 items/frame", 8, (f) => {
            const parity = f & 1;
            const dx = f * 3;
            for (let i = 0; i < COUNT; i++) {
                const hide = (i & 1) === parity;
                adapter.setHidden(pool[i], hide);
                if (!hide) adapter.setTranslate(pool[i], (P.x[i] + dx) % VIEW_W, P.y[i]);
            }
        });
        for (let i = 0; i < COUNT; i++) adapter.setHidden(pool[i], false);

        await benchFrames(32, "Culling", "5,000 moving: 50% offscreen viewport culling", 10, (f) => {
            const dx = Math.sin(f * 0.2) * 20;
            for (let i = 0; i < COUNT; i++) {
                const x = i < 2500 ? (P.x[i] + dx) : (VIEW_W + 200 + (i % 400));
                adapter.setTranslate(pool[i], x, P.y[i]);
            }
        });

        await benchFrames(33, "Culling", "5,000 moving: dense center overdraw (320x320)", 10, (f) => {
            const t = f * 0.12;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                const r = (i % 150) + 10;
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * r, 400 + Math.sin(a) * r);
            }
        });

        await benchFrames(34, "Culling", "5,000 moving: full-viewport scatter (1280x800)", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                adapter.setTranslate(pool[i], (P.x[i] + f * 7) % VIEW_W, (P.y[i] + Math.sin(t + i) * 15 + VIEW_H) % VIEW_H);
            }
        });

        await benchFrames(35, "Culling", "5,000 moving: translucent overdraw ramp (0.1..1.0)", 10, (f) => {
            const t = f * 0.1;
            for (let i = 0; i < COUNT; i++) {
                const op = 0.1 + 0.9 * ((i % 10) / 9);
                adapter.setTransform(pool[i], 640 + Math.cos(P.phase[i] + t) * 220, 400 + Math.sin(P.phase[i] + t) * 180, 1, 1, 0, op);
            }
        });

        // =====================================================================
        // CATEGORY 8 (Tests 36-40): Dynamic Tree Churn While Moving (5,000)
        // =====================================================================
        resetPool((i) => `absolute w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`);
        await adapter.nextFrame();

        await benchFrames(36, "Tree Churn", "5,000 moving: detach & re-append 500 items/frame", 8, (f) => {
            const base = (f * 500) % COUNT;
            for (let k = 0; k < 500; k++) {
                const el = pool[(base + k) % COUNT];
                adapter.remove(el);
                adapter.append(stage, el);
            }
            const dx = (f * 4) % 40;
            for (let i = 0; i < COUNT; i++) adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
        });

        await benchFrames(37, "Tree Churn", "5,000 moving: destroy & recreate 250 items/frame", 8, (f) => {
            const base = (f * 250) % COUNT;
            for (let k = 0; k < 250; k++) {
                const idx = (base + k) % COUNT;
                adapter.remove(pool[idx]);
                const fresh = adapter.createEl(`absolute w-3 h-3 ${PALETTE_20[(idx + f) % 20]} rounded-xs`);
                adapter.append(stage, fresh);
                pool[idx] = fresh;
            }
            const dx = (f * 4) % 40;
            for (let i = 0; i < COUNT; i++) adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
        });

        await benchFrames(38, "Tree Churn", "5,000 moving: reverse z-order of 500 items/frame", 8, (f) => {
            for (let k = 499; k >= 0; k--) {
                const el = pool[(f * 100 + k) % COUNT];
                adapter.remove(el);
                adapter.append(stage, el);
            }
            const dy = Math.sin(f * 0.3) * 14;
            for (let i = 0; i < COUNT; i++) adapter.setTranslate(pool[i], P.x[i], P.y[i] + dy);
        });

        await benchFrames(39, "Tree Churn", "5,000 moving: opacity-0 / opacity-100 sweep wave", 10, (f) => {
            const band = (f * 500) % COUNT;
            for (let i = 0; i < COUNT; i++) {
                const off = i >= band && i < band + 1000;
                adapter.setOpacity(pool[i], off ? 0.0 : 1.0);
                adapter.setTranslate(pool[i], P.x[i] + (f * 3) % 30, P.y[i]);
            }
        });
        for (let i = 0; i < COUNT; i++) adapter.setOpacity(pool[i], 1.0);

        await benchOneShot(40, "Tree Churn", "Full teardown & remount of 5,000 Tailwind elements", () => {
            resetPool((i) => `absolute w-3.5 h-3.5 ${PALETTE_20[i % 20]} border border-zinc-800 rounded`);
        });

        // =====================================================================
        // CATEGORY 9 (Tests 41-45): High-Frequency Style & Stress (5,000)
        // =====================================================================
        await benchOneShot(41, "Style Stress", "Cold-cache 5,000 unique arbitrary styles (w/h/bg)", () => {
            adapter.clearStyleCache();
            for (let i = 0; i < COUNT; i++) {
                const r = (i * 37) & 255;
                const g = (i * 73) & 255;
                const b = (i * 151) & 255;
                const hex = "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
                const sz = 8 + (i % 10);
                adapter.setArbitraryBox(pool[i], sz, hex);
                adapter.setTranslate(pool[i], P.x[i], P.y[i]);
            }
        });

        await benchOneShot(42, "Style Stress", "Warm-cache re-apply 10 Tailwind utilities x 5,000", () => {
            const cls = "absolute flex w-4 h-4 bg-emerald-600 border border-emerald-300 rounded-md opacity-90";
            for (let i = 0; i < COUNT; i++) adapter.setClasses(pool[i], cls);
        });

        await benchFrames(43, "Style Stress", "5,000 moving: rapid 4-theme flip every frame", 10, (f) => {
            const cls = `absolute w-3.5 h-3.5 ${THEMES_4[f & 3]}`;
            const dx = Math.sin(f * 0.4) * 16;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], cls);
                adapter.setTranslate(pool[i], P.x[i] + dx, P.y[i]);
            }
        });

        await benchFrames(44, "Style Stress", "5,000 moving: per-frame class + translate + opacity", 10, (f) => {
            const t = f * 0.14;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], `absolute w-3 h-3 ${HEAT_5[(i + f) % 5]} rounded-xs`);
                adapter.setTransform(pool[i], P.x[i] + Math.sin(t + P.phase[i]) * 14, P.y[i], 1, 1, 0, 0.4 + 0.6 * ((i + f) % 5) / 4);
            }
        });

        await benchFrames(45, "Style Stress", "5,000 moving: full TRS + color + radius mutation", 8, (f) => {
            const t = f * 0.12;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], `absolute w-3.5 h-3.5 ${HEAT_5[(i + f) % 5]} ${SHAPES_4[(i + f) & 3]}`);
                const a = P.phase[i] + t;
                const s = 0.75 + 0.4 * Math.sin(a);
                adapter.setTransform(pool[i], P.x[i] + Math.cos(a) * 16, P.y[i] + Math.sin(a) * 16, s, s, (f * 15 + i) % 360, 1);
            }
        });

        // =====================================================================
        // CATEGORY 10 (Tests 46-50): Sustained 30-Frame Stability & Peak Stress
        // =====================================================================
        resetPool((i) => `absolute w-3 h-3 ${PALETTE_20[i % 20]} rounded-xs`);
        await adapter.nextFrame();

        let sustained46 = await benchFrames(46, "Sustained 30f", "5,000 moving: 30-frame smooth orbital swarm (avg)", 30, (f) => {
            const t = f * 0.06;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                const r = P.radius[i];
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * r, 400 + Math.sin(a) * r * 0.6);
            }
        });

        // Test 47: P95 tail latency of a 30-frame bouncing physics swarm
        await benchFrames(47, "Sustained 30f", "5,000 moving: 30-frame physics swarm (P95 frame ms)", 30, (f) => {
            const t = f * 0.08;
            for (let i = 0; i < COUNT; i++) {
                const nx = (P.x[i] + f * 5 + Math.sin(t + P.phase[i]) * 20) % VIEW_W;
                const ny = (P.y[i] + Math.cos(t + P.phase[i]) * 20 + VIEW_H) % VIEW_H;
                adapter.setTranslate(pool[i], nx, ny);
            }
        }, true);

        resetPool((i) => `absolute w-4 h-4 ${PALETTE_20[i % 20]} border border-zinc-900 rounded-md`);
        await adapter.nextFrame();
        await benchFrames(48, "Sustained 30f", "5,000 moving: 30-frame bordered+rounded swarm", 30, (f) => {
            const t = f * 0.07;
            for (let i = 0; i < COUNT; i++) {
                const a = P.phase[i] + t;
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * P.radius[i], 400 + Math.sin(a) * P.radius[i] * 0.6);
            }
        });

        await benchFrames(49, "Sustained 30f", "5,000 moving: 30-frame live Tailwind class swap", 30, (f) => {
            const t = f * 0.08;
            const cls = `absolute w-3.5 h-3.5 ${THEMES_4[f & 3]}`;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], cls);
                const a = P.phase[i] + t;
                adapter.setTranslate(pool[i], 640 + Math.cos(a) * P.radius[i], 400 + Math.sin(a) * P.radius[i] * 0.6);
            }
        });

        resetPool((i) => `absolute w-4 h-4 ${PALETTE_20[i % 20]} border border-zinc-200 rounded-md`);
        await adapter.nextFrame();
        await benchFrames(50, "Sustained 30f", "PEAK: 5,000 moving+rotating+pulsing+color-shifting", 20, (f) => {
            const t = f * 0.1;
            const cls = `absolute w-4 h-4 ${THEMES_4[f & 3]}`;
            for (let i = 0; i < COUNT; i++) {
                adapter.setClasses(pool[i], cls);
                const a = P.phase[i] + t;
                const s = 0.7 + 0.5 * Math.sin(a);
                adapter.setTransform(pool[i], 640 + Math.cos(a) * P.radius[i], 400 + Math.sin(a) * P.radius[i] * 0.6, s, s, (a * 57.3) % 360, 0.85);
            }
        });

        void sustained46;
        return results;
    }

    root.Tailwind5000Bench = {
        COUNT,
        VIEW_W,
        VIEW_H,
        runAll50
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
