/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Reactive client-side router for Nidium applications, built on Reactive.js.

        const { createRouter, useRouter, matchRoute } = require("Router");

        const router = createRouter({
            initial: "/",
            routes: [
                { path: "/", name: "home", component: "page-home", title: "Home" },
                { path: "/items/:id", name: "item", component: "page-item", meta: { auth: true } },
                { path: "*", name: "not-found", component: "page-404" }
            ]
        });

        router.push("/items/42?tab=details");
        router.path.value;      // "/items/42"
        router.params.value;    // { id: "42" }
        router.canGoBack.value; // true
*/

let Reactive;
try {
    Reactive = require("Reactive");
} catch (_e) {
    Reactive = require("./Reactive.js");
}
const { ref, computed, reactive, effect } = Reactive;

let s_ActiveRouter = null;

/* {{{ Path & Query Utilities */

function normalizePath(raw) {
    if (!raw || typeof raw !== "string") {
        return "/";
    }
    let p = raw.trim();
    const qIdx = p.indexOf("?");
    if (qIdx >= 0) p = p.slice(0, qIdx);
    const hIdx = p.indexOf("#");
    if (hIdx >= 0) p = p.slice(0, hIdx);

    if (p === "*") {
        return "*";
    }
    if (!p.startsWith("/")) {
        p = "/" + p;
    }
    p = p.replace(/\/+/g, "/");
    if (p.length > 1 && p.endsWith("/")) {
        p = p.slice(0, -1);
    }
    return p || "/";
}

function parseQuery(search) {
    const query = {};
    if (!search) {
        return query;
    }
    const clean = search.startsWith("?") ? search.slice(1) : search;
    if (!clean) {
        return query;
    }
    for (const part of clean.split("&")) {
        if (!part) continue;
        const eq = part.indexOf("=");
        const rawKey = eq >= 0 ? part.slice(0, eq) : part;
        const rawVal = eq >= 0 ? part.slice(eq + 1) : "";
        let key, val;
        try {
            key = decodeURIComponent(rawKey.replace(/\+/g, " "));
        } catch (e) {
            key = rawKey;
        }
        try {
            val = decodeURIComponent(rawVal.replace(/\+/g, " "));
        } catch (e) {
            val = rawVal;
        }
        if (key) {
            query[key] = val;
        }
    }
    return query;
}

function stringifyQuery(query) {
    if (!query || typeof query !== "object") {
        return "";
    }
    const pairs = [];
    for (const key of Object.keys(query)) {
        const val = query[key];
        if (val === undefined || val === null) continue;
        pairs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(val)));
    }
    return pairs.length ? "?" + pairs.join("&") : "";
}

function parseLocation(input) {
    const raw = typeof input === "string" ? input.trim() : "/";
    let work = raw || "/";
    let hash = "";
    const hIdx = work.indexOf("#");
    if (hIdx >= 0) {
        hash = work.slice(hIdx);
        work = work.slice(0, hIdx);
    }
    let search = "";
    const qIdx = work.indexOf("?");
    if (qIdx >= 0) {
        search = work.slice(qIdx);
        work = work.slice(0, qIdx);
    }
    const path = normalizePath(work);
    const query = parseQuery(search);
    const qs = stringifyQuery(query);
    const fullPath = path + qs + hash;
    return { path, query, hash, fullPath };
}

function splitSegments(path) {
    if (!path || path === "/") {
        return [];
    }
    return path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
}

/* }}} */
/* {{{ Route Matching */

function matchSinglePattern(pattern, targetPath) {
    const cleanTarget = normalizePath(targetPath);
    const cleanPattern = pattern === "*" || pattern === "/*" ? "*" : normalizePath(pattern);

    if (cleanPattern === "*") {
        const rest = cleanTarget.startsWith("/") ? cleanTarget.slice(1) : cleanTarget;
        return {
            path: cleanTarget,
            pattern: pattern,
            params: rest ? { wildcard: rest } : {}
        };
    }

    const patSegs = splitSegments(cleanPattern);
    const valSegs = splitSegments(cleanTarget);
    const params = {};

    for (let i = 0; i < patSegs.length; i++) {
        const pat = patSegs[i];
        if (pat === "*" || pat === "(.*)") {
            params.wildcard = valSegs.slice(i).join("/");
            return { path: cleanTarget, pattern: pattern, params };
        }
        if (i >= valSegs.length) {
            return null;
        }
        const val = valSegs[i];
        if (pat.startsWith(":")) {
            const key = pat.slice(1).replace(/\?$/, "");
            try {
                params[key] = decodeURIComponent(val);
            } catch (e) {
                params[key] = val;
            }
        } else if (pat !== val) {
            return null;
        }
    }

    if (patSegs.length !== valSegs.length) {
        return null;
    }

    return { path: cleanTarget, pattern: pattern, params };
}

function isWildcardPattern(pattern) {
    return pattern === "*" || pattern === "/*" || (typeof pattern === "string" && pattern.endsWith("/*"));
}

/*
    matchRoute(pattern, path)
      - When |pattern| is a string: returns { path, pattern, params } or null.
      - When |pattern| is an array of route definitions: returns the resolved match object or null.
*/
function matchRoute(patternOrRoutes, rawPath) {
    if (Array.isArray(patternOrRoutes)) {
        const loc = parseLocation(rawPath);
        let wildcardFallback = null;

        for (const route of patternOrRoutes) {
            if (!route || typeof route.path !== "string") continue;
            if (isWildcardPattern(route.path)) {
                if (!wildcardFallback) {
                    const wm = matchSinglePattern(route.path, loc.path);
                    if (wm) {
                        wildcardFallback = { route, match: wm };
                    }
                }
                continue;
            }
            const m = matchSinglePattern(route.path, loc.path);
            if (m) {
                return buildResolved(loc, route, m.params);
            }
        }

        if (wildcardFallback) {
            return buildResolved(loc, wildcardFallback.route, wildcardFallback.match.params);
        }
        return null;
    }

    if (typeof patternOrRoutes !== "string") {
        return null;
    }
    return matchSinglePattern(patternOrRoutes, rawPath);
}

function buildResolved(loc, route, params) {
    return {
        path: loc.path,
        fullPath: loc.fullPath,
        name: route && route.name !== undefined ? route.name : undefined,
        params: Object.assign({}, params || {}),
        query: Object.assign({}, loc.query || {}),
        hash: loc.hash || "",
        meta: Object.assign({}, (route && route.meta) || {}),
        component: route && route.component !== undefined ? route.component : null,
        title: route && route.title !== undefined ? route.title : null,
        matched: route ? [route] : [],
        route: route || null
    };
}

function buildPathFromRoute(route, params, query, hash) {
    const segs = splitSegments(normalizePath(route.path));
    const built = segs.map((seg) => {
        if (seg.startsWith(":")) {
            const key = seg.slice(1).replace(/\?$/, "");
            const val = params && params[key] !== undefined ? params[key] : "";
            return encodeURIComponent(String(val));
        }
        return seg;
    });
    const pathname = "/" + built.join("/");
    const qs = stringifyQuery(query);
    const h = hash ? (hash.startsWith("#") ? hash : "#" + hash) : "";
    return pathname + qs + h;
}

/* }}} */
/* {{{ createRouter & useRouter */

function createRouter(options = {}) {
    const routes = Array.isArray(options.routes) ? options.routes.slice() : [];
    const rawInitial = options.initial || options.initialPath;
    const initialPath = typeof rawInitial === "string" && rawInitial ? rawInitial : "/";

    const beforeGuards = new Set();
    const afterHooks = new Set();

    function resolve(target) {
        let rawPath = "/";
        if (typeof target === "string") {
            rawPath = target;
        } else if (target && typeof target === "object") {
            if (target.path) {
                const qs = stringifyQuery(target.query);
                const h = target.hash ? (target.hash.startsWith("#") ? target.hash : "#" + target.hash) : "";
                rawPath = target.path + (target.path.indexOf("?") >= 0 ? "" : qs) + h;
            } else if (target.name) {
                const named = routes.find((r) => r && r.name === target.name);
                if (named) {
                    rawPath = buildPathFromRoute(named, target.params, target.query, target.hash);
                } else {
                    rawPath = "/";
                }
            }
        }

        const matched = matchRoute(routes, rawPath);
        if (matched) {
            return matched;
        }
        const loc = parseLocation(rawPath);
        return buildResolved(loc, null, {});
    }

    const initialResolved = resolve(initialPath);
    const current = ref(initialResolved);
    const currentRoute = computed(() => current.value);
    const history = reactive([initialResolved.fullPath]);
    const historyIndex = ref(0);

    const path = computed(() => current.value.path);
    const fullPath = computed(() => current.value.fullPath);
    const params = computed(() => current.value.params);
    const query = computed(() => current.value.query);
    const name = computed(() => current.value.name);
    const meta = computed(() => current.value.meta);
    const canGoBack = computed(() => historyIndex.value > 0);
    const canGoForward = computed(() => historyIndex.value < history.length - 1);

    function runGuards(to, from) {
        for (const guard of Array.from(beforeGuards)) {
            const res = guard(to, from);
            if (res === false || typeof res === "string" || (res && typeof res === "object")) {
                return res;
            }
        }
        if (to.route && typeof to.route.beforeEnter === "function") {
            const res = to.route.beforeEnter(to, from);
            if (res === false || typeof res === "string" || (res && typeof res === "object")) {
                return res;
            }
        }
        return true;
    }

    function runAfterHooks(to, from) {
        for (const hook of Array.from(afterHooks)) {
            try {
                hook(to, from);
            } catch (e) {
                console.error(`Router : afterEach hook error : ${e}`);
            }
        }
    }

    function navigate(target, mode, targetIndex, depth = 0) {
        if (depth > 10) {
            console.error("Router : maximum redirect depth exceeded");
            return false;
        }

        const from = current.peek();
        const to = resolve(target);

        const guardResult = runGuards(to, from);
        if (guardResult === false) {
            return false;
        }
        if (typeof guardResult === "string" || (guardResult && typeof guardResult === "object")) {
            return navigate(guardResult, mode === "history" ? "replace" : mode, targetIndex, depth + 1);
        }

        if (mode === "push") {
            if (to.fullPath === from.fullPath) {
                return true;
            }
            if (historyIndex.value < history.length - 1) {
                history.splice(historyIndex.value + 1);
            }
            history.push(to.fullPath);
            historyIndex.value = history.length - 1;
        } else if (mode === "replace") {
            history[historyIndex.value] = to.fullPath;
        } else if (mode === "history") {
            historyIndex.value = targetIndex;
        }

        current.value = to;
        runAfterHooks(to, from);
        return true;
    }

    function push(target) {
        return navigate(target, "push", -1, 0);
    }

    function replace(target) {
        return navigate(target, "replace", -1, 0);
    }

    function go(delta) {
        const nextIndex = historyIndex.value + delta;
        if (nextIndex < 0 || nextIndex >= history.length) {
            return false;
        }
        return navigate(history[nextIndex], "history", nextIndex, 0);
    }

    function back() {
        return go(-1);
    }

    function forward() {
        return go(1);
    }

    function beforeEach(guard) {
        if (typeof guard !== "function") {
            throw new Error("Router.beforeEach(guard) expects a function");
        }
        beforeGuards.add(guard);
        return () => beforeGuards.delete(guard);
    }

    function afterEach(hook) {
        if (typeof hook !== "function") {
            throw new Error("Router.afterEach(hook) expects a function");
        }
        afterHooks.add(hook);
        return () => afterHooks.delete(hook);
    }

    function isActive(pathOrName) {
        const cur = current.value;
        if (!cur) return false;
        if (typeof pathOrName === "string" && pathOrName.startsWith("/")) {
            return cur.path === normalizePath(pathOrName);
        }
        return cur.name === pathOrName || cur.path === normalizePath(pathOrName);
    }

    function onChange(fn) {
        return effect(() => {
            fn(current.value);
        });
    }

    function addRoute(route) {
        if (!route || typeof route.path !== "string") {
            throw new Error("Router.addRoute(route) requires a route with a path");
        }
        routes.push(route);
        return () => {
            const idx = routes.indexOf(route);
            if (idx >= 0) routes.splice(idx, 1);
        };
    }

    function hasRoute(routeName) {
        return routes.some((r) => r && r.name === routeName);
    }

    const router = {
        routes,
        current,
        currentRoute,
        path,
        fullPath,
        params,
        query,
        name,
        meta,
        history,
        historyIndex,
        canGoBack,
        canGoForward,
        push,
        replace,
        back,
        forward,
        go,
        beforeEach,
        afterEach,
        resolve,
        isActive,
        onChange,
        addRoute,
        hasRoute
    };

    s_ActiveRouter = router;
    if (typeof globalThis !== "undefined") {
        globalThis.$router = router;
    }

    return router;
}

function useRouter() {
    return s_ActiveRouter;
}

function useRoute() {
    return computed(() => (s_ActiveRouter ? s_ActiveRouter.current.value : null));
}

/* }}} */

module.exports = {
    createRouter,
    useRouter,
    useRoute,
    matchRoute
};
