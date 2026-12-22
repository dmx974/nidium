import { SurfaceTheme, useShowcaseStore } from "./store.ts";
import { NAV_ITEMS, useShowcaseRouter } from "./router.ts";
import { benchmarkOxc, transpileLive, runTranspiled, TS_PRESETS } from "./oxc-bench.ts";

const store = useShowcaseStore();
// The layout was made before this module ran, with the router its pages follow: the same one here
const router = useShowcaseRouter();

router.afterEach((to) => {
    store.recordNavigation(to.fullPath);
});

// Keyboard shortcuts 1..5 switch labs when not typing in a text field
if (typeof window !== "undefined" && typeof window.on === "function") {
    window.on("keydown", (ev: { key?: string; ctrlKey?: boolean; altKey?: boolean; target?: { tagName?: string } }) => {
        if (!ev || ev.ctrlKey || ev.altKey) return;
        const tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toLowerCase() : "";
        if (tag === "ui-input" || tag === "ui-textarea" || tag === "input") return;
        const match = NAV_ITEMS.find((item) => item.key === ev.key);
        if (match && router.path.value !== match.path) {
            router.push(match.path);
        }
    });
}

// Optional --selftest runner for automated CI / CLI verification
const argv: string[] =
    typeof process !== "undefined" && Array.isArray(process.argv) ? process.argv : [];

if (argv.indexOf("--selftest") >= 0) {
    let failed = 0;

    function check(cond: boolean, label: string): void {
        if (cond) {
            console.log(`[ts-showcase-test] PASS: ${label}`);
        } else {
            failed++;
            console.error(`[ts-showcase-test] FAIL: ${label}`);
        }
    }

    function collectText(root: unknown): string {
        const out: string[] = [];
        const walk = (n: Record<string, unknown> | null | undefined): void => {
            if (!n) return;
            if (typeof n.nodeValue === "string" && n.nodeValue.trim()) {
                out.push(n.nodeValue.trim());
            }
            const getChildren = n.getChildren as (() => Record<string, unknown>[]) | undefined;
            if (typeof getChildren === "function") {
                for (const c of getChildren.call(n)) {
                    walk(c);
                }
            }
        };
        walk(root as Record<string, unknown>);
        return out.join(" | ");
    }

    function quitApp(code: number): void {
        if (typeof window !== "undefined" && typeof window.quit === "function") {
            window.quit();
        } else if (typeof process !== "undefined" && typeof process.exit === "function") {
            process.exit(code);
        }
    }

    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

    // Waits for what a page does in its own time (shaders to compile, a sound output to open), 4 s at most
    const until = async (done: () => boolean): Promise<boolean> => {
        const end = performance.now() + 4000;
        while (!done() && performance.now() < end) await wait(20);
        return done();
    };

    const runSelfTest = async (): Promise<void> => {
        try {
            await wait(160);
            const canvas = typeof document !== "undefined" ? document.canvas : null;

            // 1. Overview & <import> footer & oxc bench
            check(router.path.value === "/", "initial route is /");
            const tHome = collectText(canvas);
            check(tHome.indexOf("Nidium Full-Stack Showcase") >= 0, "overview renders hero title");
            check(tHome.indexOf("Partial: <import> tag") >= 0, "<import> footer partial rendered");

            const bench = benchmarkOxc(25);
            store.recordBench(bench);
            check(bench.avgUs > 0 && bench.throughputMBs > 0, `oxc bench succeeded (${bench.avgUs} us, ${bench.throughputMBs} MB/s)`);

            // 2. TS Playground route & live stripTypes + sandbox execution
            router.push("/playground");
            await wait(100);
            check(router.name.value === "playground", "navigated to /playground");
            const stripped = transpileLive(TS_PRESETS[1].code, "selftest.ts");
            check(stripped.ok && stripped.js.indexOf("DeferredPBR") >= 0, "oxc stripped enums & parameter properties");
            const executed = runTranspiled(stripped.js);
            check(executed.ok && executed.logs.some((l) => l.indexOf("DeferredPBR") >= 0), "sandbox executed transpiled JS");

            // 3. WebGL 2 route & toDataURL() PNG capture
            router.push("/webgl");
            const captured = await until(() => store.snapshots.length >= 1);
            check(router.name.value === "webgl", "navigated to /webgl");
            check(captured, `WebGL 2 toDataURL() captured PNG (${store.snapshots[0]?.bytes || 0} B)`);

            // 4. Audio DSP route
            router.push("/audio");
            const spectrum = await until(() => collectText(canvas).indexOf("16-BAND LIVE SPECTRUM") >= 0);
            check(router.name.value === "audio", "navigated to /audio");
            check(spectrum, "audio DSP spectrum panel rendered");

            // 5. UIKit & Tailwind v4 route + store mutations
            router.push("/ui");
            await wait(100);
            check(router.name.value === "ui", "navigated to /ui");
            const added = store.addTask("Verify full-featured showcase", "Selftest");
            check(added !== null && store.tasks.some((t) => t.title === "Verify full-featured showcase"), "task added to typed store");
            store.setTheme(SurfaceTheme.Slate);
            check(store.theme === SurfaceTheme.Slate, "surface theme updated to Slate");

            // 6. Dynamic route /feature/:slug + history back()
            router.push("/feature/webgl2-todataurl");
            await wait(100);
            check(router.name.value === "feature" && router.params.value.slug === "webgl2-todataurl", "dynamic /feature/:slug matched");
            check(collectText(canvas).indexOf("8e3f9b04") >= 0, "dynamic commit inspector rendered commit hash");

            router.back();
            await wait(80);
            check(router.path.value === "/ui", "router.back() returned to /ui");

            if (failed === 0) {
                console.log("[ts-showcase-test] ALL OK");
            } else {
                console.error(`[ts-showcase-test] FAILED (${failed} checks)`);
            }
        } catch (err) {
            failed++;
            console.error("[ts-showcase-test] ERROR:", err);
        }
        quitApp(failed === 0 ? 0 : 1);
    };

    setTimeout(() => {
        runSelfTest();
    }, 60);
}

export {};
