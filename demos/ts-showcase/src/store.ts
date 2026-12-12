import type { BenchmarkSummary } from "./oxc-bench.ts";

export enum SurfaceTheme {
    Obsidian = "obsidian",
    Slate = "slate",
    Graphite = "graphite"
}

export interface ThemePalette {
    readonly name: string;
    readonly surfaceClass: string;
    readonly sidebarClass: string;
    readonly cardClass: string;
}

export interface CommitFeature {
    readonly slug: string;
    readonly commit: string;
    readonly title: string;
    readonly category: "Runtime" | "Graphics" | "Audio" | "UI & NML 2";
    readonly summary: string;
    readonly details: string;
    readonly labPath: string;
    readonly snippet: string;
}

export interface TaskItem {
    readonly id: number;
    title: string;
    tag: string;
    done: boolean;
}

export interface SnapshotInfo {
    readonly id: number;
    readonly capturedAt: string;
    readonly width: number;
    readonly height: number;
    readonly bytes: number;
    readonly dataUrlPrefix: string;
}

export interface ShowcaseState {
    theme: SurfaceTheme;
    compactDensity: boolean;
    invertScroll: boolean;
    lastBench: BenchmarkSummary | null;
    gpuRenderer: string;
    gpuVersion: string;
    snapshots: SnapshotInfo[];
    tasks: TaskItem[];
    nextTaskId: number;
    routeCount: number;
    lastEvent: string;
}

export interface ShowcaseStore extends ShowcaseState {
    readonly palette: ThemePalette;
    readonly completedTaskCount: number;
    readonly completionPercent: number;
    setTheme(theme: SurfaceTheme): void;
    toggleCompact(): void;
    toggleInvertScroll(): void;
    recordBench(b: BenchmarkSummary): void;
    setGpuInfo(renderer: string, version: string): void;
    addSnapshot(snap: Omit<SnapshotInfo, "id">): SnapshotInfo;
    addTask(title: string, tag?: string): TaskItem | null;
    toggleTask(id: number): void;
    removeTask(id: number): void;
    recordNavigation(path: string): void;
    setLastEvent(msg: string): void;
}

export const THEME_PALETTES: Record<SurfaceTheme, ThemePalette> = {
    [SurfaceTheme.Obsidian]: {
        name: "Obsidian Zinc",
        surfaceClass: "bg-zinc-950",
        sidebarClass: "bg-zinc-950 border-zinc-800",
        cardClass: "bg-zinc-900 border-zinc-800"
    },
    [SurfaceTheme.Slate]: {
        name: "Deep Slate",
        surfaceClass: "bg-slate-950",
        sidebarClass: "bg-slate-950 border-slate-800",
        cardClass: "bg-slate-900 border-slate-800"
    },
    [SurfaceTheme.Graphite]: {
        name: "Graphite Neutral",
        surfaceClass: "bg-neutral-950",
        sidebarClass: "bg-neutral-950 border-neutral-800",
        cardClass: "bg-neutral-900 border-neutral-800"
    }
};

export const COMMIT_FEATURES: readonly CommitFeature[] = [
    {
        slug: "oxc-typescript",
        commit: "b28dcb6f",
        title: "Native TypeScript via Rust oxc",
        category: "Runtime",
        summary: "Zero-build .ts, .mts, .nts & require(esm) executed directly inside SpiderMonkey (~208 us).",
        details: "Nidium links oxc_transformer as a native Rust static library inside both the desktop runtime and the server. Static imports, dynamic import(), require(esm), <script lang=\"ts\">, and Vue-3 style .nts SFCs run directly with zero bundler overhead.",
        labPath: "/playground",
        snippet: [
            "import { useShowcaseStore } from './src/store.ts';",
            "const js = Nidium.stripTypes('const n: number = 42;', 'live.ts');",
            "// Type-checked in ~33ms via tsgo (tools/nidium-ts/check.js)"
        ].join("\n")
    },
    {
        slug: "webgl2-todataurl",
        commit: "8e3f9b04",
        title: "WebGL 2 IDL, toDataURL() & drawImage()",
        category: "Graphics",
        summary: "Full WebGL 1+2 IDL bindings, preserveDrawingBuffer, PNG snapshots, and GL-to-2D blitting.",
        details: "WebGL 2 contexts now support preserveDrawingBuffer, float textures, multi-draw extensions, context loss/restore, direct canvas.toDataURL('image/png') export, and drawing a WebGL canvas onto a 2D canvas or loading an Image from raw PNG bytes.",
        labPath: "/webgl",
        snippet: [
            "const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });",
            "const pngUrl = canvas.toDataURL('image/png'); // data:image/png;base64,...",
            "ctx2d.drawImage(canvas, 0, 0, width, height);"
        ].join("\n")
    },
    {
        slug: "audio-dsp-thread",
        commit: "a6d9815e",
        title: "Real-Time Audio Thread & Procedural DSP",
        category: "Audio",
        summary: "Low-latency WASAPI/cubeb backend with lock-free ring buffers, custom patches & 16-band metering.",
        details: "Audio synthesis runs entirely on a dedicated audio thread via SoundCore. Custom FM and VA patches, physical impact materials, reverb FX, and 16-band real-time spectral metering stream cleanly to the UI thread without audio dropouts.",
        labPath: "/audio",
        snippet: [
            "const Sound = require('Sound');",
            "Sound.patch('glass-fm', { kind: 'fm', ratio1: 2.0, index1: 3.5, r: 0.9, rev: 0.35 });",
            "Sound.note('glass-fm', 60, { vel: 0.8, dur: 0.45 });"
        ].join("\n")
    },
    {
        slug: "nml2-tailwind-import",
        commit: "b0a701df",
        title: "NML 2, Tailwind v4, <import> & UIKit Fixes",
        category: "UI & NML 2",
        summary: "Native Tailwind v4 class resolver, <import file=\"...\" /> partial inclusion, and full text input editing.",
        details: "NML 2 resolves Tailwind v4 utility classes directly into NSS styles, composes layouts via <import file=\"...\" /> and .nts SFCs, supports inverted wheel scrolling, and fixes Delete/Home/End/Shift+Arrow/Ctrl+A selection in <ui-input>.",
        labPath: "/ui",
        snippet: [
            "<import file=\"src/partials/status-strip.nml\" />",
            "<ui-input :value=\"draft\" placeholder=\"Test Delete, Home, End, Ctrl+A\" />",
            "<section class=\"flex flex-row gap-3 p-4 bg-zinc-900 border border-zinc-800\" />"
        ].join("\n")
    }
];

export function findFeatureBySlug(slug: string): CommitFeature | undefined {
    return COMMIT_FEATURES.find((f) => f.slug === slug);
}

function initialState(): ShowcaseState {
    return {
        theme: SurfaceTheme.Obsidian,
        compactDensity: false,
        invertScroll: false,
        lastBench: null,
        gpuRenderer: "Detecting GPU...",
        gpuVersion: "WebGL 2.0",
        snapshots: [],
        tasks: [
            { id: 1, title: "Transpile .ts & .nts natively via Rust oxc", tag: "Runtime", done: true },
            { id: 2, title: "Verify WebGL 2 toDataURL() & 2D drawImage()", tag: "Graphics", done: true },
            { id: 3, title: "Play procedural FM synth on audio thread", tag: "Audio", done: false },
            { id: 4, title: "Test Delete, Home, End & Ctrl+A in <ui-input>", tag: "UIKit", done: false }
        ],
        nextTaskId: 5,
        routeCount: 1,
        lastEvent: "Runtime ready"
    };
}

let useStoreImpl: (() => ShowcaseStore) | null = null;
let fallbackStore: ShowcaseStore | null = null;

function createFallbackStore(): ShowcaseStore {
    const state = initialState();
    const store: ShowcaseStore = {
        get theme() { return state.theme; },
        set theme(v: SurfaceTheme) { state.theme = v; },
        get compactDensity() { return state.compactDensity; },
        set compactDensity(v: boolean) { state.compactDensity = v; },
        get invertScroll() { return state.invertScroll; },
        set invertScroll(v: boolean) { state.invertScroll = v; },
        get lastBench() { return state.lastBench; },
        set lastBench(v: BenchmarkSummary | null) { state.lastBench = v; },
        get gpuRenderer() { return state.gpuRenderer; },
        set gpuRenderer(v: string) { state.gpuRenderer = v; },
        get gpuVersion() { return state.gpuVersion; },
        set gpuVersion(v: string) { state.gpuVersion = v; },
        get snapshots() { return state.snapshots; },
        set snapshots(v: SnapshotInfo[]) { state.snapshots = v; },
        get tasks() { return state.tasks; },
        set tasks(v: TaskItem[]) { state.tasks = v; },
        get nextTaskId() { return state.nextTaskId; },
        set nextTaskId(v: number) { state.nextTaskId = v; },
        get routeCount() { return state.routeCount; },
        set routeCount(v: number) { state.routeCount = v; },
        get lastEvent() { return state.lastEvent; },
        set lastEvent(v: string) { state.lastEvent = v; },
        get palette(): ThemePalette {
            return THEME_PALETTES[state.theme] || THEME_PALETTES[SurfaceTheme.Obsidian];
        },
        get completedTaskCount(): number {
            return state.tasks.filter((t) => t.done).length;
        },
        get completionPercent(): number {
            if (!state.tasks.length) return 0;
            return Math.round((state.tasks.filter((t) => t.done).length / state.tasks.length) * 100);
        },
        setTheme(theme: SurfaceTheme): void {
            state.theme = theme;
            state.lastEvent = `Theme -> ${THEME_PALETTES[theme].name}`;
        },
        toggleCompact(): void {
            state.compactDensity = !state.compactDensity;
            state.lastEvent = state.compactDensity ? "Compact density ON" : "Standard density ON";
        },
        toggleInvertScroll(): void {
            state.invertScroll = !state.invertScroll;
            state.lastEvent = state.invertScroll ? "Inverted wheel scroll ON" : "Natural wheel scroll ON";
        },
        recordBench(b: BenchmarkSummary): void {
            state.lastBench = b;
            state.lastEvent = `oxc bench: ${b.avgUs} us/run (${b.throughputMBs} MB/s)`;
        },
        setGpuInfo(renderer: string, version: string): void {
            state.gpuRenderer = renderer;
            state.gpuVersion = version;
        },
        addSnapshot(snap: Omit<SnapshotInfo, "id">): SnapshotInfo {
            const entry: SnapshotInfo = { id: state.snapshots.length + 1, ...snap };
            state.snapshots = [entry, ...state.snapshots].slice(0, 6);
            state.lastEvent = `PNG capture #${entry.id} (${(entry.bytes / 1024).toFixed(1)} KB)`;
            return entry;
        },
        addTask(title: string, tag: string = "Custom"): TaskItem | null {
            const clean = title.trim();
            if (!clean) return null;
            const item: TaskItem = { id: state.nextTaskId++, title: clean, tag, done: false };
            state.tasks = [item, ...state.tasks];
            state.lastEvent = `Added task: ${clean}`;
            return item;
        },
        toggleTask(id: number): void {
            state.tasks = state.tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
            state.lastEvent = `Toggled task #${id}`;
        },
        removeTask(id: number): void {
            state.tasks = state.tasks.filter((t) => t.id !== id);
            state.lastEvent = `Removed task #${id}`;
        },
        recordNavigation(path: string): void {
            state.routeCount += 1;
            state.lastEvent = `Route -> ${path}`;
        },
        setLastEvent(msg: string): void {
            state.lastEvent = msg;
        }
    };
    return store;
}

export function useShowcaseStore(): ShowcaseStore {
    if (useStoreImpl) {
        return useStoreImpl();
    }

    try {
        const StoreMod = require("Store");
        if (StoreMod && typeof StoreMod.defineStore === "function") {
            const defined = StoreMod.defineStore("ts-showcase", {
                state: initialState,
                getters: {
                    palette(this: ShowcaseState): ThemePalette {
                        return THEME_PALETTES[this.theme] || THEME_PALETTES[SurfaceTheme.Obsidian];
                    },
                    completedTaskCount(this: ShowcaseState): number {
                        return this.tasks.filter((t) => t.done).length;
                    },
                    completionPercent(this: ShowcaseState): number {
                        if (!this.tasks.length) return 0;
                        return Math.round((this.tasks.filter((t) => t.done).length / this.tasks.length) * 100);
                    }
                },
                actions: {
                    setTheme(this: ShowcaseState, theme: SurfaceTheme): void {
                        this.theme = theme;
                        this.lastEvent = `Theme -> ${THEME_PALETTES[theme].name}`;
                    },
                    toggleCompact(this: ShowcaseState): void {
                        this.compactDensity = !this.compactDensity;
                        this.lastEvent = this.compactDensity ? "Compact density ON" : "Standard density ON";
                    },
                    toggleInvertScroll(this: ShowcaseState): void {
                        this.invertScroll = !this.invertScroll;
                        this.lastEvent = this.invertScroll ? "Inverted wheel scroll ON" : "Natural wheel scroll ON";
                    },
                    recordBench(this: ShowcaseState, b: BenchmarkSummary): void {
                        this.lastBench = b;
                        this.lastEvent = `oxc bench: ${b.avgUs} us/run (${b.throughputMBs} MB/s)`;
                    },
                    setGpuInfo(this: ShowcaseState, renderer: string, version: string): void {
                        this.gpuRenderer = renderer;
                        this.gpuVersion = version;
                    },
                    addSnapshot(this: ShowcaseState, snap: Omit<SnapshotInfo, "id">): SnapshotInfo {
                        const entry: SnapshotInfo = { id: this.snapshots.length + 1, ...snap };
                        this.snapshots = [entry, ...this.snapshots].slice(0, 6);
                        this.lastEvent = `PNG capture #${entry.id} (${(entry.bytes / 1024).toFixed(1)} KB)`;
                        return entry;
                    },
                    addTask(this: ShowcaseState, title: string, tag: string = "Custom"): TaskItem | null {
                        const clean = title.trim();
                        if (!clean) return null;
                        const item: TaskItem = { id: this.nextTaskId++, title: clean, tag, done: false };
                        this.tasks = [item, ...this.tasks];
                        this.lastEvent = `Added task: ${clean}`;
                        return item;
                    },
                    toggleTask(this: ShowcaseState, id: number): void {
                        this.tasks = this.tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
                        this.lastEvent = `Toggled task #${id}`;
                    },
                    removeTask(this: ShowcaseState, id: number): void {
                        this.tasks = this.tasks.filter((t) => t.id !== id);
                        this.lastEvent = `Removed task #${id}`;
                    },
                    recordNavigation(this: ShowcaseState, path: string): void {
                        this.routeCount += 1;
                        this.lastEvent = `Route -> ${path}`;
                    },
                    setLastEvent(this: ShowcaseState, msg: string): void {
                        this.lastEvent = msg;
                    }
                }
            }) as unknown as () => ShowcaseStore;
            useStoreImpl = defined;
            return useStoreImpl();
        }
    } catch (_err) {
        // Headless fallback in nidium-server
    }

    if (!fallbackStore) {
        fallbackStore = createFallbackStore();
    }
    return fallbackStore;
}
