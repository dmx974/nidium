export interface TsPreset {
    readonly id: string;
    readonly label: string;
    readonly summary: string;
    readonly code: string;
}

export interface TranspileReport {
    readonly ok: boolean;
    readonly js: string;
    readonly elapsedUs: number;
    readonly bytesIn: number;
    readonly bytesOut: number;
    readonly error: string;
}

export interface RunReport {
    readonly ok: boolean;
    readonly logs: string[];
    readonly elapsedUs: number;
    readonly error: string;
}

export const TS_PRESETS: readonly TsPreset[] = [
    {
        id: "generics",
        label: "Generics & Satisfies",
        summary: "Interfaces, readonly tuples, generics, satisfies & as const",
        code: [
            "interface Vec3 {",
            "    readonly x: number;",
            "    readonly y: number;",
            "    readonly z: number;",
            "}",
            "",
            "type Labelled<T> = T & { tag: string };",
            "",
            "function magnitude<T extends Vec3>(v: T): number {",
            "    return Math.hypot(v.x, v.y, v.z);",
            "}",
            "",
            "const origin = { x: 3, y: 4, z: 12, tag: 'camera' } satisfies Labelled<Vec3>;",
            "console.log('tag =', origin.tag, '| mag =', magnitude(origin));"
        ].join("\n")
    },
    {
        id: "enums",
        label: "Enums & Param Props",
        summary: "Runtime enum, inlined const enum & constructor parameter properties",
        code: [
            "enum RenderBackend {",
            "    WebGL2 = 'webgl2',",
            "    WebGPU = 'webgpu'",
            "}",
            "",
            "const enum Capabilities {",
            "    FloatTextures = 1 << 0,",
            "    MultiDraw = 1 << 1,",
            "    Instancing = 1 << 2",
            "}",
            "",
            "class Pipeline {",
            "    constructor(",
            "        public readonly name: string,",
            "        private readonly backend: RenderBackend,",
            "        public readonly mask: number = Capabilities.FloatTextures | Capabilities.MultiDraw",
            "    ) {}",
            "",
            "    describe(): string {",
            "        return `${this.name} [${this.backend}] flags=0x${this.mask.toString(16)}`;",
            "    }",
            "}",
            "",
            "const p = new Pipeline('DeferredPBR', RenderBackend.WebGL2);",
            "console.log(p.describe());"
        ].join("\n")
    },
    {
        id: "discriminated",
        label: "Discriminated Union",
        summary: "Exhaustive type narrowing, Record<K, V>, and nullish coalescing",
        code: [
            "type EventPacket =",
            "    | { kind: 'route'; path: string; ms: number }",
            "    | { kind: 'frame'; fps: number }",
            "    | { kind: 'audio'; voices: number; peak: number };",
            "",
            "function formatPacket(pkt: EventPacket): string {",
            "    switch (pkt.kind) {",
            "        case 'route': return `NAV -> ${pkt.path} (${pkt.ms}ms)`;",
            "        case 'frame': return `GPU -> ${pkt.fps} fps`;",
            "        case 'audio': return `DSP -> ${pkt.voices} voices @ ${pkt.peak.toFixed(2)}`;",
            "    }",
            "}",
            "",
            "const batch: EventPacket[] = [",
            "    { kind: 'route', path: '/webgl', ms: 1.2 },",
            "    { kind: 'frame', fps: 60 },",
            "    { kind: 'audio', voices: 4, peak: 0.42 }",
            "];",
            "for (const item of batch) console.log(formatPacket(item));"
        ].join("\n")
    },
    {
        id: "error",
        label: "Syntax Diagnostic",
        summary: "Triggers oxc parser error reporting cleanly without crashing",
        code: [
            "interface Broken {",
            "    value: number;",
            "}",
            "",
            "const bad: Broken = { value: };"
        ].join("\n")
    }
];

function nowUs(): number {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
        return performance.now() * 1000;
    }
    return Date.now() * 1000;
}

export function transpileLive(source: string, filename: string = "playground.ts"): TranspileReport {
    const start = nowUs();
    try {
        const js = Nidium.stripTypes(source, filename);
        const elapsedUs = Math.max(1, Math.round(nowUs() - start));
        return {
            ok: true,
            js,
            elapsedUs,
            bytesIn: source.length,
            bytesOut: js.length,
            error: ""
        };
    } catch (err) {
        const elapsedUs = Math.max(1, Math.round(nowUs() - start));
        return {
            ok: false,
            js: "",
            elapsedUs,
            bytesIn: source.length,
            bytesOut: 0,
            error: String(err instanceof Error ? err.message : err)
        };
    }
}

export function runTranspiled(js: string): RunReport {
    const logs: string[] = [];
    const sandboxConsole = {
        log: (...args: unknown[]): void => {
            logs.push(args.map((a) => (typeof a === "object" && a !== null ? JSON.stringify(a) : String(a))).join(" "));
        },
        warn: (...args: unknown[]): void => {
            logs.push("[warn] " + args.map(String).join(" "));
        },
        error: (...args: unknown[]): void => {
            logs.push("[err] " + args.map(String).join(" "));
        }
    };

    const start = nowUs();
    try {
        const fn = new Function("console", js);
        fn(sandboxConsole);
        const elapsedUs = Math.max(1, Math.round(nowUs() - start));
        return { ok: true, logs, elapsedUs, error: "" };
    } catch (err) {
        const elapsedUs = Math.max(1, Math.round(nowUs() - start));
        return {
            ok: false,
            logs,
            elapsedUs,
            error: String(err instanceof Error ? err.message : err)
        };
    }
}

export interface BenchmarkSummary {
    readonly iterations: number;
    readonly totalMs: number;
    readonly avgUs: number;
    readonly throughputMBs: number;
    readonly sourceBytes: number;
}

export function benchmarkOxc(iterations: number = 100): BenchmarkSummary {
    const sample = TS_PRESETS.slice(0, 3)
        .map((p, idx) => `// block ${idx}\nnamespace B${idx} {\n${p.code}\n}`)
        .join("\n\n");
    // Warm up allocator / cache
    Nidium.stripTypes(sample, "warmup.ts");

    const t0 = nowUs();
    for (let i = 0; i < iterations; i++) {
        Nidium.stripTypes(sample, "bench.ts");
    }
    const elapsedUs = Math.max(1, nowUs() - t0);
    const totalMs = +(elapsedUs / 1000).toFixed(2);
    const avgUs = +(elapsedUs / iterations).toFixed(1);
    const totalBytes = sample.length * iterations;
    const throughputMBs = +((totalBytes / (1024 * 1024)) / (elapsedUs / 1_000_000)).toFixed(1);

    return {
        iterations,
        totalMs,
        avgUs,
        throughputMBs,
        sourceBytes: sample.length
    };
}
