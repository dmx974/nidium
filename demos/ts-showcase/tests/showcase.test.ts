import {
    COMMIT_FEATURES,
    SurfaceTheme,
    findFeatureBySlug,
    useShowcaseStore
} from "../src/store.ts";
import { createShowcaseRouter } from "../src/router.ts";
import { TS_PRESETS, benchmarkOxc, runTranspiled, transpileLive } from "../src/oxc-bench.ts";

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string): void {
    if (!cond) throw new Error(msg);
}

function test(name: string, fn: () => void): void {
    try {
        fn();
        passed++;
        console.log(`[PASS] ${name}`);
    } catch (err) {
        failed++;
        console.error(`[FAIL] ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
}

test("oxc transpileLive + runTranspiled execute all valid TS presets", () => {
    for (const preset of TS_PRESETS.slice(0, 3)) {
        const stripped = transpileLive(preset.code, `${preset.id}.ts`);
        assert(stripped.ok, `preset ${preset.id} should transpile cleanly: ${stripped.error}`);
        assert(stripped.js.length > 0, `preset ${preset.id} produced empty JS`);
        const ran = runTranspiled(stripped.js);
        assert(ran.ok, `preset ${preset.id} should execute: ${ran.error}`);
        assert(ran.logs.length > 0, `preset ${preset.id} should emit console logs`);
    }

    const broken = transpileLive(TS_PRESETS[3].code, "broken.ts");
    assert(!broken.ok && broken.error.length > 0, "broken preset should report oxc syntax error");
});

test("benchmarkOxc measures real native Rust throughput", () => {
    const summary = benchmarkOxc(20);
    assert(summary.iterations === 20, "expected 20 iterations");
    assert(summary.avgUs > 0, "avgUs should be positive");
    assert(summary.throughputMBs > 0, "throughputMBs should be positive");
});

test("Typed showcase store manages tasks, snapshots, themes & getters", () => {
    const store = useShowcaseStore();
    const initialCount = store.tasks.length;
    const added = store.addTask("Ship TS Showcase", "Release");
    assert(added !== null, "addTask should return created item");
    assert(store.tasks.length === initialCount + 1, "tasks length should increment");

    store.toggleTask(added!.id);
    assert(store.tasks.find((t) => t.id === added!.id)?.done === true, "task should toggle to done");

    store.setTheme(SurfaceTheme.Slate);
    assert(store.palette.name === "Deep Slate", "palette getter should match Slate theme");

    store.removeTask(added!.id);
    assert(store.tasks.length === initialCount, "removeTask should restore count");
});

test("Router resolves static routes, dynamic /feature/:slug, and history back/forward", () => {
    const router = createShowcaseRouter("/");
    assert(router.path.value === "/", "initial route should be /");

    assert(router.push("/playground"), "push /playground");
    assert(router.name.value === "playground", "name should be playground");

    assert(router.push("/feature/oxc-typescript"), "push /feature/oxc-typescript");
    assert(router.name.value === "feature", "name should be feature");
    assert(router.params.value.slug === "oxc-typescript", "slug param should be oxc-typescript");
    assert(findFeatureBySlug(router.params.value.slug)?.commit === "b28dcb6f", "feature lookup matches commit");
    assert(COMMIT_FEATURES.length === 4, "4 commit highlights registered");

    assert(router.back(), "back should return to /playground");
    assert(router.path.value === "/playground", "path after back should be /playground");
    assert(router.forward(), "forward should return to /feature/oxc-typescript");
    assert(router.path.value === "/feature/oxc-typescript", "path after forward should match");
});

console.log(`[showcase.test.ts] ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
