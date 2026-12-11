/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Typed client-side router configuration for the Nidium boilerplate app.
 */

import type { RouteRecord, RouterInstance } from "Router";

function loadRouterModule(): typeof import("Router") {
    try {
        return require("Router");
    } catch (_e) {
        return require("../../../src/Embed/lib/Router.js") as typeof import("Router");
    }
}

const RouterLib = loadRouterModule();

export interface AppRouteMeta {
    section: string;
    description: string;
}

export interface AppRouteRecord extends RouteRecord {
    path: string;
    name: string;
    component: string;
    title: string;
    meta: AppRouteMeta;
}

export interface NavItem {
    path: string;
    name: string;
    label: string;
    caption: string;
}

export const NAV_ITEMS: NavItem[] = [
    {
        path: "/",
        name: "home",
        label: "Overview",
        caption: "Workspace & telemetry"
    },
    {
        path: "/counter",
        name: "counter",
        label: "Counter",
        caption: "Reactive store actions"
    },
    {
        path: "/settings",
        name: "settings",
        label: "Settings",
        caption: "Theme & preferences"
    }
];

export const APP_ROUTES: AppRouteRecord[] = [
    {
        path: "/",
        name: "home",
        component: "home",
        title: "Overview",
        meta: {
            section: "workspace",
            description: "Application summary, live store telemetry, and recent activity."
        }
    },
    {
        path: "/counter",
        name: "counter",
        component: "counter",
        title: "Reactive Counter",
        meta: {
            section: "state",
            description: "Typed Pinia-style reactive store with computed values and step actions."
        }
    },
    {
        path: "/settings",
        name: "settings",
        component: "settings",
        title: "Settings",
        meta: {
            section: "preferences",
            description: "Configure surface theme, workspace title, and layout density."
        }
    },
    {
        path: "*",
        name: "home",
        component: "home",
        title: "Overview",
        meta: {
            section: "workspace",
            description: "Fallback overview route."
        }
    }
];

export function createAppRouter(initial: string = "/"): RouterInstance {
    return RouterLib.createRouter({
        initial,
        routes: APP_ROUTES
    });
}

export function useAppRouter(): RouterInstance {
    const existing = RouterLib.useRouter();
    if (existing) {
        return existing;
    }
    return createAppRouter("/");
}
