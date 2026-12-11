/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Entry script for the Nidium TypeScript + .nts boilerplate application.
 */

import type { AppStore, ThemeMode as ThemeModeType } from "./store.ts";
import type { RouterInstance, RouteLocation } from "Router";

interface StoreModuleExports {
    ThemeMode: { Dark: ThemeModeType; Slate: ThemeModeType; Contrast: ThemeModeType };
    useAppStore: () => AppStore;
}

interface RouterModuleExports {
    useAppRouter: () => RouterInstance;
}

function loadAppModule<T>(fromAppRoot: string, fromSrcDir: string): T {
    try {
        return require(fromAppRoot) as T;
    } catch (_e) {
        return require(fromSrcDir) as T;
    }
}

const storeMod = loadAppModule<StoreModuleExports>("./src/store.ts", "./store.ts");
const routerMod = loadAppModule<RouterModuleExports>("./src/router.ts", "./router.ts");

const store: AppStore = storeMod.useAppStore();
const router: RouterInstance = routerMod.useAppRouter();

router.afterEach((to: RouteLocation, from: RouteLocation) => {
    if (to && from && to.path !== from.path) {
        store.logActivity(`Navigated to ${to.title || to.path}`);
    }
});

if (typeof globalThis !== "undefined") {
    (globalThis as any).$boilerplate = {
        store,
        router,
        ThemeMode: storeMod.ThemeMode
    };
}

function collectText(node: any, out: string[] = []): string[] {
    if (!node) return out;
    if (typeof node.nodeValue === "string" && node.tagName !== "comment") {
        const t = node.nodeValue.trim();
        if (t) out.push(t);
    }
    const children = typeof node.getChildren === "function" ? node.getChildren() : [];
    for (const child of children) {
        collectText(child, out);
    }
    return out;
}

function hasArg(flag: string): boolean {
    const argv: string[] = (typeof process !== "undefined" && Array.isArray(process.argv)) ? process.argv : [];
    return argv.indexOf(flag) >= 0;
}

async function runSelfTest(): Promise<void> {
    const failures: string[] = [];
    const assert = (label: string, cond: boolean, detail?: string): void => {
        if (!cond) {
            failures.push(`${label}${detail ? " (" + detail + ")" : ""}`);
            console.error(`[boilerplate-test] FAIL: ${label}${detail ? " (" + detail + ")" : ""}`);
        } else {
            console.log(`[boilerplate-test] PASS: ${label}`);
        }
    };

    const waitRender = (): Promise<void> => {
        if (typeof (globalThis as any).nextRender === "function") {
            return (globalThis as any).nextRender();
        }
        return new Promise((resolve) => setTimeout(resolve, 60));
    };

    try {
        await waitRender();
        assert("initial route is /", router.path.value === "/", router.path.value);
        const homeText = collectText(document.canvas).join(" ");
        assert("overview renders welcome banner", homeText.indexOf("Welcome to") >= 0, homeText.slice(0, 120));

        router.push("/counter");
        await waitRender();
        assert("navigated to /counter", router.path.value === "/counter", router.path.value);
        assert("canGoBack is true", router.canGoBack.value === true, String(router.canGoBack.value));

        store.increment();
        store.increment();
        await waitRender();
        assert("counter incremented to 2", store.count === 2, String(store.count));
        assert("doubleCount computed is 4", store.doubleCount === 4, String(store.doubleCount));

        const counterText = collectText(document.canvas).join(" ");
        assert("counter page renders value", counterText.indexOf("Shared Application Counter") >= 0, counterText.slice(0, 120));

        router.push("/settings");
        await waitRender();
        assert("navigated to /settings", router.path.value === "/settings", router.path.value);
        store.setTheme(storeMod.ThemeMode.Slate);
        await waitRender();
        assert("theme updated to slate", store.theme === "slate", String(store.theme));

        const settingsText = collectText(document.canvas).join(" ");
        assert("settings page renders controls", settingsText.indexOf("Surface Theme") >= 0, settingsText.slice(0, 120));

        router.back();
        await waitRender();
        assert("router.back() returns to /counter", router.path.value === "/counter", router.path.value);

        router.push("/");
        await waitRender();
        assert("returned to /", router.path.value === "/", router.path.value);

        if (failures.length === 0) {
            console.log("[boilerplate-test] ALL OK");
        } else {
            console.error(`[boilerplate-test] FAILED (${failures.length} failures)`);
        }
    } catch (err: any) {
        console.error(`[boilerplate-test] ERROR: ${err && err.stack ? err.stack : err}`);
    } finally {
        setTimeout(() => {
            if (typeof window !== "undefined" && typeof window.quit === "function") {
                window.quit();
            }
        }, 50);
    }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("ready", () => {
        if (hasArg("--selftest")) {
            setTimeout(() => {
                runSelfTest();
            }, 150);
        }
    });
}
