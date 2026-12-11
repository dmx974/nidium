/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Unit tests for the Nidium boilerplate typed store and reactive router.
 * Run directly with: bin/nidium-server.exe demos/boilerplate/tests/app.test.ts
 */

import { ThemeMode, useAppStore, resetStores } from "../src/store.ts";
import { NAV_ITEMS, createAppRouter } from "../src/router.ts";

function loadRouterModule(): typeof import("Router") {
    try {
        return require("Router");
    } catch (_e) {
        return require("../../../src/Embed/lib/Router.js") as typeof import("Router");
    }
}

const { createRouter, useRouter, matchRoute } = loadRouterModule();

interface TestCase {
    name: string;
    fn: () => void;
}

const cases: TestCase[] = [];

function test(name: string, fn: () => void): void {
    cases.push({ name, fn });
}

function assertEqual<T>(actual: T, expected: T, label?: string): void {
    if (actual !== expected) {
        throw new Error(
            `${label ? label + ": " : ""}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
        );
    }
}

function assertOk(condition: unknown, label: string): void {
    if (!condition) {
        throw new Error(`Assertion failed: ${label}`);
    }
}

test("Store: initial typed state, getters, and actions", () => {
    resetStores();
    const store = useAppStore();

    assertEqual(store.appName, "Nidium Studio", "initial appName");
    assertEqual(store.count, 0, "initial count");
    assertEqual(store.step, 1, "initial step");
    assertEqual(store.doubleCount, 0, "initial doubleCount");
    assertEqual(store.theme, ThemeMode.Dark, "initial theme");

    store.increment();
    assertEqual(store.count, 1, "count after increment");
    assertEqual(store.doubleCount, 2, "doubleCount after increment");

    store.setStep(5);
    store.increment();
    assertEqual(store.count, 6, "count after +5");
    assertEqual(store.doubleCount, 12, "doubleCount after +5");

    store.decrement();
    assertEqual(store.count, 1, "count after -5");

    store.setTheme(ThemeMode.Slate);
    assertEqual(store.theme, ThemeMode.Slate, "theme switched to Slate");
    assertEqual(store.themePalette.label, "Slate Night", "palette label");

    store.toggleCompact();
    assertEqual(store.compactMode, true, "compactMode toggled");

    store.resetCounter();
    assertEqual(store.count, 0, "count after reset");
    assertEqual(store.step, 1, "step after reset");
    resetStores();
});

test("Router: matchRoute handles static, dynamic params, and wildcards", () => {
    const home = matchRoute("/", "/");
    assertOk(home !== null, "static root matches");

    const item = matchRoute("/items/:id", "/items/42");
    assertOk(item !== null, "dynamic route matches");
    if (item) {
        assertEqual(item.params.id, "42", "extracted :id param");
    }

    const miss = matchRoute("/items/:id", "/settings");
    assertEqual(miss, null, "non-matching route returns null");

    const wild = matchRoute("*", "/unknown/deep/path");
    assertOk(wild !== null, "wildcard matches any path");
});

test("Router: app navigation, history, back/forward, and guards", () => {
    assertEqual(NAV_ITEMS.length, 3, "3 navigation items");
    const router = createAppRouter("/");

    assertEqual(useRouter(), router, "useRouter returns active instance");
    assertEqual(router.path.value, "/", "initial path");
    assertEqual(router.canGoBack.value, false, "cannot go back initially");

    assertOk(router.push("/counter"), "push /counter");
    assertEqual(router.path.value, "/counter", "current path is /counter");
    assertEqual(router.canGoBack.value, true, "canGoBack is true");
    assertEqual(router.history.length, 2, "history length is 2");

    assertOk(router.push("/settings?tab=theme"), "push /settings with query");
    assertEqual(router.path.value, "/settings", "current path is /settings");
    assertEqual(router.current.value.query.tab, "theme", "parsed query param");

    router.back();
    assertEqual(router.path.value, "/counter", "back returned to /counter");

    router.forward();
    assertEqual(router.path.value, "/settings", "forward returned to /settings");

    let guardHits = 0;
    const stopBefore = router.beforeEach((to) => {
        guardHits++;
        if (to.path === "/counter") {
            return false;
        }
        return true;
    });
    const blocked: unknown = router.push("/counter");
    assertEqual(blocked, false, "blocked by beforeEach guard");
    assertEqual(router.path.value, "/settings", "remained on /settings");
    assertEqual(guardHits, 1, "guard called once");
    stopBefore();

    assertOk(router.replace("/"), "replace to /");
    assertEqual(router.path.value, "/", "replaced path is /");
});

test("Router: dynamic route params and redirects", () => {
    const router = createRouter({
        initial: "/",
        routes: [
            { path: "/", name: "root" },
            { path: "/items/:id", name: "item", meta: { section: "catalog" } },
            { path: "/old", name: "old", beforeEnter: () => "/items/7" },
            { path: "*", name: "fallback" }
        ]
    });

    router.push("/items/108");
    assertEqual(router.params.value.id, "108", "reactive params.id");
    assertEqual(router.current.value.meta.section, "catalog", "route meta");

    router.push("/old");
    assertEqual(router.path.value, "/items/7", "beforeEnter redirect");
    assertEqual(router.params.value.id, "7", "redirected param");

    router.push("/does/not/exist");
    assertEqual(router.current.value.name, "fallback", "wildcard fallback matched");
});

let passed = 0;
let failed = 0;

for (const tc of cases) {
    try {
        tc.fn();
        passed++;
        console.log(`[PASS] ${tc.name}`);
    } catch (err: any) {
        failed++;
        console.error(`[FAIL] ${tc.name}: ${err && err.message ? err.message : err}`);
    }
}

console.log(`[app.test.ts] ${passed} passed, ${failed} failed`);
if (typeof process !== "undefined" && typeof process.exit === "function") {
    process.exit(failed > 0 ? 1 : 0);
}
if (failed > 0) {
    throw new Error(`${failed} test(s) failed`);
}
