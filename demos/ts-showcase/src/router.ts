import type { RouteDefinition, Router } from "Router";

export interface NavItem {
    readonly path: string;
    readonly key: string;
    readonly label: string;
    readonly caption: string;
    readonly badge: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
    { path: "/", key: "1", label: "Overview", caption: "Runtime & oxc bench", badge: "TS" },
    { path: "/playground", key: "2", label: "TS Playground", caption: "Live oxc strip & run", badge: "OXC" },
    { path: "/webgl", key: "3", label: "WebGL 2 Lab", caption: "Shader & toDataURL()", badge: "GL2" },
    { path: "/audio", key: "4", label: "Audio DSP", caption: "FM synth & 16-band FFT", badge: "DSP" },
    { path: "/ui", key: "5", label: "UIKit & NML 2", caption: "Tailwind v4 & inputs", badge: "UI" }
];

export const SHOWCASE_ROUTES: RouteDefinition[] = [
    {
        path: "/",
        name: "overview",
        title: "Runtime Overview",
        meta: { description: "Native TypeScript (oxc), .nts SFCs, Router & recent engine commits" }
    },
    {
        path: "/playground",
        name: "playground",
        title: "TypeScript oxc Playground",
        meta: { description: "Live TypeScript transpilation via Nidium.stripTypes() and sandbox execution" }
    },
    {
        path: "/webgl",
        name: "webgl",
        title: "WebGL 2 & Snapshot Lab",
        meta: { description: "Real-time GLSL 300 es shader, preserveDrawingBuffer, toDataURL() & 2D blit" }
    },
    {
        path: "/audio",
        name: "audio",
        title: "Procedural Audio DSP Lab",
        meta: { description: "Dedicated audio thread synthesis, custom patches & live 16-band spectrum" }
    },
    {
        path: "/ui",
        name: "ui",
        title: "UIKit, NML 2 & Tailwind v4",
        meta: { description: "Reactive forms, keyed lists, <ui-input> editing & <import> partials" }
    },
    {
        path: "/feature/:slug",
        name: "feature",
        title: "Commit Feature Inspector",
        meta: { description: "Dynamic route parameter (/feature/:slug) with history navigation" }
    }
];

function loadRouterModule(): typeof import("Router") {
    try {
        return require("Router") as typeof import("Router");
    } catch (_err) {
        return require("../../../src/Embed/lib/Router.js") as typeof import("Router");
    }
}

let sharedRouter: Router | null = null;

export function createShowcaseRouter(initial: string = "/"): Router {
    const RouterMod = loadRouterModule();
    sharedRouter = RouterMod.createRouter({
        routes: SHOWCASE_ROUTES,
        initial
    });
    return sharedRouter;
}

export function useShowcaseRouter(): Router {
    if (!sharedRouter) {
        return createShowcaseRouter("/");
    }
    return sharedRouter;
}
