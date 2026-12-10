/*
 * Runs a real nidium application (an .nml file: <assets> scripts, <nss>, <layout>, <script>) inside a window
 * of the shell, without any change to the engine:
 *   - the file is read with File and parsed with NML.parse();
 *   - its tree is created in the body of the window, under a ShadowRoot of its own: its NSS classes and its
 *     ids don't meet the ones of the shell nor of the other apps;
 *   - all its scripts become the body of one function, whose parameters shadow the globals that must point
 *     to the window: `window`, `document`, the timers. Top level declarations stay inside the app (two
 *     apps can both have a `const store`), the scripts of one app share them as they would share the global.
 *     What an app puts on `window` is in its own object, which is also the scope of its code (VM.run): a
 *     bare `ForgeExt` finds the `window.ForgeExt` of its app, as it would find a global.
 *     The <assets> scripts run first, then the layout is created, then the inline scripts, then "ready";
 *   - `document.canvas` is the body of the window, `window.innerWidth/innerHeight` its size, the "resize"
 *     of the window is the one of the body, and the keys only go to the app of the front window;
 *   - closing the window unloads the app: its timers, intervals, frame callbacks and the listeners it put
 *     on the real window are removed.
 */
"use strict";

const AppHost = (() => {
    const VM = require("VM");
    // The starters are read where they are: <access>../../starters</access> in the meta of index.nml lets the
    // shell use this folder (File is otherwise confined to the folder of the shell)
    const STARTERS = "../../starters/";
    const PARAMS = ["window", "document", "setTimeout", "setInterval", "clearTimeout", "clearInterval",
        "requestAnimationFrame", "cancelAnimationFrame", "__nidiumOSBuild"];

    function read(path) {
        return new File(path, { encoding: "utf8" }).readSync();
    }

    // The elements of an NML tree, scripts taken out (in document order)
    function strip(nodes, scripts) {
        const out = [];
        for (const n of nodes || []) {
            if (n.type == "script") { scripts.push(n); continue; }
            // The nodes of NML.parse() are read-only: copies
            const c = { type: n.type };
            if (n.attributes) c.attributes = n.attributes;
            if (n.text !== undefined) c.text = n.text;
            if (n.children) c.children = n.type != "nss" && n.type != "template" ? strip(n.children, scripts) : n.children;
            out.push(c);
        }
        return out;
    }
    const textOf = (n) => (n.children && n.children[0] && n.children[0].text) || "";

    function findById(el, id) {
        if (el.id == id) return el;
        for (const c of el.getChildren()) { const r = findById(c, id); if (r) return r; }
        return null;
    }

    /*
     * Loads |dir|/index.nml in |body| (an element of the window |win|). Returns { unload(), title, error }.
     */
    function launch(dir, body, win) {
        const host = Elements.Create("section", {});
        Object.assign(host.style, { flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: "column", overflow: false });
        host.overflow = false;
        body.add(host);
        const shadow = host.attachShadow({ scope: {}, name: "app-" + dir });

        const state = { alive: true, timeouts: new Set(), intervals: new Set(), frames: new Set(), listeners: [], ready: [], own: Object.create(null) };
        const size = () => {
            const d = host.getDimensions();
            return d && d.width > 0 ? { width: d.width, height: d.height } : { width: win.style.width, height: win.style.height - 38 };
        };
        const isFront = () => Shell.windows[Shell.windows.length - 1] === win && !win.minimized;

        /* ---------------------------------------------------------------- window and document of the app */
        const KEYS = { keydown: 1, keyup: 1, textinput: 1 };
        const listen = (type, fn) => {
            if (type == "ready" || type == "load") { state.ready.push(fn); return; }
            if (type == "resize") { host.on("resize", () => { if (state.alive) fn(size()); }); return; }
            const f = KEYS[type] ? (e) => { if (state.alive && isFront()) return fn(e); } : (e) => { if (state.alive) return fn(e); };
            state.listeners.push([type, f, fn]);
            window.addEventListener(type, f);
        };
        const unlisten = (type, fn) => {
            const i = state.listeners.findIndex((l) => l[0] == type && l[2] === fn);
            if (i >= 0) { window.removeEventListener(type, state.listeners[i][1]); state.listeners.splice(i, 1); }
        };
        // The targets are empty objects: a proxy of |document| itself must report its non-configurable
        // properties (document.canvas) as they are
        const appWindow = new Proxy({}, {
            get(_, key) {
                const target = window;
                switch (key) {
                    case "on": case "addEventListener": return listen;
                    case "removeEventListener": case "off": return unlisten;
                    case "innerWidth": return size().width;
                    case "innerHeight": return size().height;
                    case "document": return appDocument;
                    case "window": case "self": return appWindow;
                    case "setTimeout": return appSetTimeout;
                    case "setInterval": return appSetInterval;
                    case "requestAnimationFrame": return appRAF;
                    // An app that quits (Huddle's Leave) closes its window, not the shell
                    case "quit": case "close": return () => setTimeout(() => closeWindow(win), 0);
                }
                if (key in state.own) return state.own[key];
                const v = target[key];
                return typeof v == "function" && !/^[A-Z]/.test(String(key)) ? v.bind(target) : v;
            },
            set(_, key, value) {
                // The globals an app gives itself stay in the app; its text input goes through the window
                if (key == "_ontextinput") { listen("textinput", (e) => value(e)); return true; }
                state.own[key] = value;
                return true;
            },
            has(_, key) { return key in state.own || key in window; }
        });
        const appDocument = new Proxy({}, {
            get(_, key) {
                const target = document;
                switch (key) {
                    case "canvas": case "body": case "documentElement": return host;
                    case "getElementById": return (id) => shadow.getElementById(id) || findById(host, id);
                    case "getElementsByTagName": return (tag) => shadow.findNodesByTag(tag);
                }
                const v = target[key];
                return typeof v == "function" ? v.bind(target) : v;
            },
            set(_, key, value) { document[key] = value; return true; },
            has(_, key) { return key in document; }
        });

        /* ---------------------------------------------------------------- timers, all known to be removed */
        function appSetTimeout(fn, ms, ...args) {
            const id = setTimeout(() => { state.timeouts.delete(id); if (state.alive) fn(...args); }, ms);
            state.timeouts.add(id);
            return id;
        }
        function appClearTimeout(id) { state.timeouts.delete(id); state.intervals.delete(id); clearTimeout(id); clearInterval(id); }
        function appSetInterval(fn, ms, ...args) {
            const id = setInterval(() => { if (state.alive) fn(...args); }, ms);
            state.intervals.add(id);
            return id;
        }
        function appRAF(fn) {
            const id = requestAnimationFrame((t) => { state.frames.delete(id); if (state.alive) fn(t); });
            state.frames.add(id);
            return id;
        }
        function appCancelRAF(id) { state.frames.delete(id); cancelAnimationFrame(id); }

        /* ---------------------------------------------------------------- the application */
        const app = { title: dir, unload, host, state, byId: (id) => shadow.getElementById(id) || findById(host, id) };
        let code = "";
        try {
            const src = read(STARTERS + dir + "/index.nml");
            const top = NML.parse(src);
            const root = (top || []).find((n) => n.type == "application");
            if (!root) throw new Error("no <application> in " + dir);
            const part = (type) => root.children.filter((n) => n.type == type);
            const meta = part("meta")[0];
            const title = meta && meta.children.find((n) => n.type == "title");
            if (title) app.title = textOf(title);

            for (const a of part("assets")) {
                for (const s of a.children || []) {
                    if (s.type != "script") continue;
                    const file = s.attributes && s.attributes.src;
                    code += "\n/* " + (file || "inline") + " */\n" + (file ? read(STARTERS + dir + "/" + file) : textOf(s)) + "\n;";
                }
            }
            const inline = [];
            const nss = part("nss").map((n) => {
                const file = n.attributes && n.attributes.src;
                return { type: "nss", attributes: {}, children: [{ type: "textNode", text: file ? read(STARTERS + dir + "/" + file) : textOf(n) }] };
            });
            const layout = strip(part("layout").reduce((all, l) => all.concat(l.children || []), []), inline);
            for (const s of part("script").concat(inline)) code += "\n/* inline script */\n" + textOf(s) + "\n;";

            const build = () => {
                // NSS first: the classes of the layout read it when they are created
                NML.CreateTree(nss.concat(layout), host, shadow);
                // A <view> fills the window (absolute): here it fills the body of its window
                for (const c of host.getChildren()) {
                    if (c.tagName == "view") Object.assign(c.style, { position: "relative", left: 0, top: 0, right: undefined, bottom: undefined, width: "100%", height: "100%" });
                }
            };
            // Split the code: assets, then the layout, then the inline scripts
            const marker = "\n/* inline script */\n";
            const at = code.indexOf(marker);
            const body = at < 0 ? code + "\n;__nidiumOSBuild();" : code.slice(0, at) + "\n;__nidiumOSBuild();\n" + code.slice(at);
            const fn = VM.run("(function(" + PARAMS.join(", ") + ") {" + body + "\n})", { filename: "nidiumOS:" + dir, scope: state.own });
            fn(appWindow, appDocument, appSetTimeout, appSetInterval, appClearTimeout, appClearTimeout, appRAF, appCancelRAF, build);
            for (const f of state.ready) f({});
        } catch (e) {
            app.error = e;
            console.log("[nidiumOS] " + dir + ": " + e + "\n" + (e.stack || ""));
            const msg = UI.create("text", { variant: "muted" }, "This app failed to start: " + e.message);
            Object.assign(msg.style, { margin: 20, width: 400 });
            host.add(msg);
        }

        function unload() {
            state.alive = false;
            for (const id of state.timeouts) clearTimeout(id);
            for (const id of state.intervals) clearInterval(id);
            for (const id of state.frames) cancelAnimationFrame(id);
            for (const [type, f] of state.listeners) window.removeEventListener(type, f);
            const n = state.timeouts.size + state.intervals.size + state.frames.size + state.listeners.length;
            state.timeouts.clear(); state.intervals.clear(); state.frames.clear(); state.listeners = [];
            return n;
        }
        return app;
    }

    return { launch };
})();

/* The starters as apps of the shell (demos/starters/<dir>) */
for (const [id, dir, name, icon, colors, w, h] of [
    ["relay", "mail", "Relay", "ion-email", ["#60a5fa", "#1d4ed8"], 1000, 620],
    ["tempo", "music", "Tempo", "ion-music-note", ["#f472b6", "#9d174d"], 1000, 620],
    ["inkwell", "notes", "Inkwell", "ion-edit", ["#a78bfa", "#5b21b6"], 980, 620],
    ["skyline", "weather", "Skyline", "ion-ios-partlysunny", ["#7dd3fc", "#0369a1"], 960, 640],
    ["forge", "ide", "Forge", "ion-code-working", ["#4ade80", "#166534"], 980, 620],
    ["pulse", "dashboard", "Pulse", "ion-stats-bars", ["#fb923c", "#9a3412"], 1000, 640],
    ["atlas", "maps", "Atlas", "ion-map", ["#34d399", "#047857"], 1100, 680],
    ["huddle", "meet", "Huddle", "ion-videocamera", ["#38bdf8", "#1e40af"], 1100, 680],
    ["vault", "wallet", "Vault", "ion-card", ["#fbbf24", "#92400e"], 400, 700],
    ["stride", "fitness", "Stride", "ion-heart", ["#fb7185", "#9f1239"], 1040, 680],
    ["beam", "stream", "Beam", "ion-radio-waves", ["#c084fc", "#6b21a8"], 1200, 700],
    ["ledger", "sheet", "Ledger", "ion-calculator", ["#2dd4bf", "#115e59"], 1200, 700],
    ["darkroom", "photos", "Darkroom", "ion-camera", ["#94a3b8", "#1e293b"], 1180, 700],
    ["muse", "assistant", "Muse", "ion-chatbubbles", ["#f0abfc", "#86198f"], 1100, 680]
]) {
    Shell.apps[id] = {
        id, name, icon, colors, width: w, height: h, keywords: "app starter " + dir,
        create(body, win) { win.hosted = AppHost.launch(dir, body, win); }
    };
}
