/*
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    RemoteDebug : the Chrome DevTools Protocol for a nidium application.

    Started by <application debug="true"> or by `nidium app.nml --inspect[=port]`.
    A WebSocketServer (127.0.0.1:9223 by default) speaks the protocol of the
    DevTools of Chrome and Edge :

    - Console : console.*() (Runtime.consoleAPICalled), uncaught exceptions,
      evaluation, objects that expand, the command line API ($0, $_, copy()...)
    - Elements : the tree of the canvases, the highlight of a node on the
      window, the picker, the styles (NSS classes, inline styles that can be
      edited live), computed values and box model
    - Sources : the scripts the application loaded (read only, no breakpoints :
      pausing would need a nested event loop)

    Nothing here runs unless the debugger is enabled : an application that
    doesn't use it doesn't load this file.
*/

/*
    The debugger (pauses, breakpoints, scopes) and the profiler domain are written over the Debugger API
    of SpiderMonkey (DebuggerCompartment, Binding/JSDebugger.cpp). Without it (V8), the rest is served
    as it is : Console, Elements, Sources (read only), Runtime evaluation. See installDebugger().
*/

const DEFAULT_PORT      = 9223;
const DEFAULT_HOST      = "127.0.0.1";
/* The browser that shows DevTools serves its frontend there (see openFrontend()) */
const FRONTEND_PORT     = 9322;
const FRAME_ID          = "nidium-main";
const LOADER_ID         = "nidium-loader";
const CONTEXT_ID        = 1;
const DOCUMENT_NODE_ID  = 1;
const NODE_ID_OFFSET    = 100;
const MAX_MESSAGES      = 1000;
const PREVIEW_PROPS     = 5;
const PREVIEW_INDEXES   = 100;

/* Evaluation at the global scope (indirect eval) */
const globalEval = eval;

/* The console as it was, for what this file prints itself */
const nativeConsole = {};
for (const name of ["log", "info", "warn", "error", "debug"]) {
    if (typeof console[name] == "function") {
        nativeConsole[name] = console[name].bind(console);
    }
}
nativeConsole.log = nativeConsole.log || function() {};

/* Base64 of the UTF-16LE bytes of |str| (powershell -EncodedCommand) */
function utf16Base64(str) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        bytes.push(c & 0xff, c >> 8);
    }
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
        out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] +
               (i + 1 < bytes.length ? chars[(n >> 6) & 63] : "=") +
               (i + 2 < bytes.length ? chars[n & 63] : "=");
    }
    return out;
}

function camelCase(input) {
    return input.trim().toLowerCase().replace(/-(.)/g, (m, c) => c.toUpperCase());
}

function hyphen(input) {
    return input.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/* "C:/dir/file.js" -> "file:///C:/dir/file.js", "/dir/f.js" -> "file:///dir/f.js" */
/* The directory of the application, as a URL ("file:///C:/app/") : set by start() */
let appBase = "";

function toURL(path) {
    if (!path) return "";
    path = String(path).replace(/\\/g, "/");
    if (/^[a-zA-Z]:\//.test(path)) return "file:///" + path;
    if (path[0] == "/") return "file://" + path;
    /* <script src="js/app.js"> : relative to the application ("inline", "VM.run()" aren't paths) */
    if (appBase && !/^[a-z][a-z0-9+.-]*:/i.test(path) && /^[\w.-]+(\/[\w.-]+)*(#[\w-]+)?$/.test(path) &&
        /[\/.]/.test(path)) {
        return appBase + path.replace(/^\.\//, "");
    }
    return path;
}

function fromURL(url) {
    if (url.startsWith("file:///")) {
        const p = url.substr(8);
        return /^[a-zA-Z]:\//.test(p) ? p : "/" + p;
    }
    return url;
}

/*
    The lines of error.stack -> call frames (0-based lines). The ones of V8 :

        at fn (url:line:col)        at url:line:col        at async fn (url:line:col)
        at new Class (url:line:col)                        at Class.fn [as name] (url:line:col)
        at eval (eval at fn (url:line:col), <anonymous>:line:col)

    and the "fn@url:line:col" of SpiderMonkey, which this was written for : until 2026-12-18 nothing
    was read of a stack of V8, so a message of the console had no place and an error no stack.
    A frame without a place ("at Array.map (<anonymous>)", native code) is left out.
*/
function parseStack(stack, skip = 0) {
    const frames = [];
    if (typeof stack != "string") return frames;

    for (const text of stack.split("\n")) {
        const line = text.trim();
        let name, url, m;

        if (line.startsWith("at ")) {
            const body = line.slice(3);

            if ((m = /^(.*?)\s*\((.*):(\d+):(\d+)\)$/.exec(body))) {
                name = m[1].replace(/^(async|new) /, "").replace(/ \[as [^\]]*\]$/, "");
                /* Code made by eval() has no file */
                url = /^eval at /.test(m[2]) ? "" : m[2];
            } else if ((m = /^(.*):(\d+):(\d+)$/.exec(body))) {
                name = "";
                url = m[1].replace(/^async /, "");
            } else {
                continue;
            }
        } else if ((m = /^(.*)@(.*):(\d+):(\d+)$/.exec(line))) {
            name = m[1].replace(/[<\/*]+$/, "");
            url = m[2];
        } else {
            continue;
        }

        frames.push({
            functionName: name == "<anonymous>" ? "" : name,
            url: toURL(url),
            lineNumber: Math.max(0, parseInt(m[m.length - 2]) - 1),
            columnNumber: Math.max(0, parseInt(m[m.length - 1]) - 1)
        });
    }

    return frames.slice(skip);
}

/* The stack of an error in the format of V8, so that DevTools makes links of it */
function v8Stack(error) {
    let head;
    try {
        head = String(error);
    } catch (e) {
        head = "Error";
    }
    const frames = parseStack(error && error.stack);
    if (!frames.length) return head;

    return head + "\n" + frames.map(f =>
        `    at ${f.functionName || "<anonymous>"} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`
    ).join("\n");
}

function isElement(value) {
    return typeof Canvas == "function" && value instanceof Canvas;
}

function className(value) {
    try {
        const proto = Object.getPrototypeOf(value);
        if (proto && proto.constructor && proto.constructor.name) {
            return proto.constructor.name;
        }
    } catch (e) {}
    return "Object";
}

/* What can't be in JSON : NaN, Infinity, -0, bigints */
function unserializable(value) {
    if (typeof value == "bigint") return value + "n";
    if (typeof value != "number") return null;
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (value === 0 && 1 / value < 0) return "-0";
    return null;
}

function parseUnserializable(str) {
    switch (str) {
        case "NaN": return NaN;
        case "Infinity": return Infinity;
        case "-Infinity": return -Infinity;
        case "-0": return -0;
    }
    if (/^-?\d+n$/.test(str)) return BigInt(str.slice(0, -1));
    return undefined;
}

/* A plain copy of |value| (returnByValue) */
function cloneValue(value) {
    if (value === undefined || typeof value == "function" || typeof value == "symbol") {
        return undefined;
    }
    try {
        return JSON.parse(JSON.stringify(value, (k, v) => typeof v == "bigint" ? v.toString() : v));
    } catch (e) {
        return undefined;
    }
}

/* Expressions DevTools evaluates while typing (throwOnSideEffect) : only paths, no calls */
function looksSideEffectFree(expr) {
    if (!/^[\w$\s.\[\]'"!?:,+\-*\/%<>&|]*$/.test(expr)) return false;
    if (/\+\+|--/.test(expr)) return false;
    if (/(^|[^=!<>])=($|[^=])/.test(expr)) return false;
    return true;
}

/* "a: 1; b: url(x;y); /* c: 2; *\/" -> [["a", "1"], ["b", "url(x;y)"]] */
function parseDeclarations(text) {
    const out = [];
    text = String(text).replace(/\/\*[\s\S]*?\*\//g, "");
    let cur = "", depth = 0, quote = null;

    const flush = () => {
        const i = cur.indexOf(":");
        if (i > 0) {
            const name = cur.substr(0, i).trim();
            const value = cur.substr(i + 1).trim().replace(/\s*!important$/, "");
            if (name) out.push([name, value]);
        }
        cur = "";
    };

    for (const ch of text) {
        if (quote) {
            if (ch == quote) quote = null;
        } else if (ch == '"' || ch == "'") {
            quote = ch;
        } else if (ch == "(") {
            depth++;
        } else if (ch == ")") {
            depth--;
        } else if (ch == ";" && depth <= 0) {
            flush();
            continue;
        }
        cur += ch;
    }
    flush();

    return out;
}

/* A CSS value -> the value of a style of nidium (sizes are numbers of pixels) */
function styleValue(value) {
    value = String(value).trim();
    if (/^-?[\d.]+(px)?$/.test(value) && !isNaN(parseFloat(value))) return parseFloat(value);
    if (value == "true") return true;
    if (value == "false") return false;
    const m = /^(["'])(.*)\1$/.exec(value);
    if (m) return m[2];
    return value;
}

function formatStyleValue(value) {
    if (value === undefined || value === null) return "";
    if (Array.isArray(value) && value.every(v => typeof v != "object")) {
        /* padding: [4, 8, 4, 8] -> "4 8 4 8", as written in NSS */
        return value.every(v => v === value[0]) ? String(value[0]) : value.join(" ");
    }
    if (typeof value == "object") {
        try {
            return JSON.stringify(value);
        } catch (e) {
            return String(value);
        }
    }
    return String(value);
}

// {{{ ObjectRegistry
/* The objects DevTools refers to (objectId), by group */
class ObjectRegistry {
    constructor() {
        this.byId = new Map();
        this.ids = new WeakMap();
        this.groupOf = new Map();
        this.next = 1;
    }

    id(obj, group = "default") {
        let id = (typeof obj == "object" || typeof obj == "function") ? this.ids.get(obj) : undefined;
        if (id && this.byId.has(id)) {
            return id;
        }

        id = "nidium-obj:" + this.next++;
        this.byId.set(id, obj);
        this.groupOf.set(id, group);
        if (typeof obj == "object" || typeof obj == "function") {
            this.ids.set(obj, id);
        }

        return id;
    }

    get(id) {
        if (!this.byId.has(id)) {
            throw new Error("Could not find object with given id");
        }
        return this.byId.get(id);
    }

    release(id) {
        this.byId.delete(id);
        this.groupOf.delete(id);
    }

    releaseGroup(group) {
        for (const [id, g] of this.groupOf) {
            if (g == group) this.release(id);
        }
    }

    clear() {
        this.byId.clear();
        this.groupOf.clear();
        this.ids = new WeakMap();
    }
}
// }}}

class RemoteDebug {
    constructor() {
        this.methods = new Map();
        this.clients = new Set();
        this.nextSessionId = 1;
        this.sessionClosedListeners = [];
        this.server = null;
        this.objects = new ObjectRegistry();
        /* Console messages and exceptions, given again to each client (Runtime.enable) */
        this.messages = [];
        this.exceptionId = 1;
        /* Scripts : scriptId -> {source, url} (Debugger.Source of the debugger compartment) */
        this.scripts = new Map();
        /* Breakpoints : id -> what the client asked */
        this.breakpoints = new Map();
        this.nextBreakpointId = 1;
        /* {frames, action} while the application is paused */
        this.paused = null;
        this.dispatching = false;
        this.continueBreakpoint = null;
        /* [client, message] received after a step : see dispatch() */
        this.deferred = [];
        this.scriptIdBySource = new Map();
        this.scriptIdByURL = new Map();
        this.nextScriptId = 1;
        this.debuggerApi = null;
        this.inspectedNodes = [];
        this.lastResult = undefined;
        this.overlay = null;
        this.inspectMode = false;
        this.inlineStyles = new Map();
        this.searches = new Map();
        this.nextSearchId = 1;
        this.dirtyParents = new Set();
        this.flushTimer = null;
        this.mutationsInstalled = false;
        this.watchedTextNodes = new WeakSet();
        this.timers = new Map();
        this.counters = new Map();
        this.port = DEFAULT_PORT;
        this.host = DEFAULT_HOST;
    }

    // {{{ Server
    /*
        options : {port, host, open, frontendPort}. Throws if the port is taken.

        The WebSocket is ws://host:port/devtools/page/<token>, a random UUID of this
        run (as Node does) : a web page can't guess it, and /json/list only answers
        requests made to a local address. The handshake is also refused to the
        origins of the web (http, https), but for the frontend served by the browser
        of the DevTools window.
    */
    start(options = {}) {
        if (this.server) return this;

        this.port = parseInt(options.port) || DEFAULT_PORT;
        this.host = options.host || DEFAULT_HOST;
        this.frontendPort = parseInt(options.frontendPort) || FRONTEND_PORT;
        this.token = typeof WebSocketServer.randomUUID == "function"
            ? WebSocketServer.randomUUID()
            : FRAME_ID;

        this.server = new WebSocketServer(`ws://${this.host}:${this.port}/`);

        this.server.onupgrade = (request) => this.acceptConnection(request);
        this.server.onrequest = (request) => this.answerHTTP(request);

        this.server.onopen = (client) => {
            /* |id| : one per connection, for the handlers of other files (RemoteInput.js) */
            this.clients.add({ id: "session-" + this.nextSessionId++, conn: client, enabled: new Set(), known: new Map() });
        };

        this.server.onclose = (client) => {
            for (const c of this.clients) {
                if (c.conn !== client) continue;
                this.clients.delete(c);
                if (c.inspector && !this.hasInspector()) {
                    this._lastInspectorLaunch = 0;
                    if (typeof window !== "undefined") window._inspectorSession?.("remember", 0);
                    // Closing a native inspector must also release its pick
                    // overlay and data breakpoint when other CDP clients stay.
                    try { globalThis.__nidiumAgent?.dispose?.(); } catch (e) {}
                }
                for (const fn of this.sessionClosedListeners) {
                    try {
                        fn(c);
                    } catch (e) {
                        nativeConsole.log("[DevTools] " + e);
                    }
                }
            }
            if (this.clients.size == 0) this.onLastClientGone();
        };

        /*
            Nothing pauses while a message is handled (the hook would read this socket again,
            from its own callback) : neither the handler, nor what it calls
        */
        this.server.onmessage = (client, message) => {
            const c = this.clientFor(client);
            if (!c) return;
            const dispatching = this.dispatching;
            this.dispatching = true;
            try {
                this.dispatch(c, message.data);
            } finally {
                this.dispatching = dispatching;
            }
        };

        appBase = this.appURL().replace(/[^\/]*$/, "");

        this.installConsole();
        this.installDebugger();
        this.installRemoteInput();

        nativeConsole.log(`[DevTools] listening on ${this.webSocketURL()} : open ${this.frontendURL()}`);

        /*
            |open| : "edge" (or true) opens DevTools in Edge, or reconnects the window of an earlier
            run (Page.reload, document.run()); "nidium" the inspector of nidium (tools/inspector),
            Edge when this nidium can't; false only reconnects an Edge window that exists
        */
        let open = options.open === true ? "edge" : (options.open || false);
        if (open == "nidium") {
            if (typeof window != "undefined" && typeof window.openInspector == "function") {
                try {
                    this.openInspector();
                } catch (e) {
                    nativeConsole.log("[DevTools] can't open the inspector : " + e.message);
                    open = "edge";
                }
            } else {
                open = "edge";
            }
        }
        if (open != "nidium") this.openFrontend(this.frontendPort, null, open == "edge");

        return this;
    }

    hasInspector() {
        return this.clients && [...this.clients].some(c => c.inspector);
    }

    /* Start DevTools on the first free port (if not running) and open tools/inspector (Ctrl+D / F12) */
    openInspector() {
        // The shortcut belongs to the target, never to the inspector window.
        if (globalThis.process?.argv?.some(a => /^--target=ws:/.test(a))
            || (typeof window !== "undefined" && window.Inspector?.panels?.stage)) return this;
        if (!this.server) {
            let started = false;
            let lastErr = null;
            for (let port = DEFAULT_PORT; port < DEFAULT_PORT + 20; port++) {
                try {
                    this.start({ port, open: false });
                    started = true;
                    break;
                } catch (e) {
                    lastErr = e;
                    this.server = null;
                }
            }
            if (!started) throw lastErr || new Error("No free DevTools port");
        }

        // Windows can focus a bound HWND even during a new VM's handshake.
        // Other platforms address the attached client directly. It does not
        // subscribe to a "Nidium" domain.
        if (typeof window !== "undefined" && window._inspectorSession?.("focus", this.port)) return this;
        for (const client of this.clients) {
            if (!client.inspector) continue;
            this.emitTo(client, "Nidium.focusInspector", {});
            return this;
        }
        // Cover the short interval before the child has created its HWND.
        const now = Date.now();
        if (now - this._lastInspectorLaunch < 3000) return this;

        if (typeof window != "undefined" && typeof window.openInspector == "function") {
            try {
                if (window.openInspector(this.webSocketURL())) {
                    this._lastInspectorLaunch = now;
                    window._inspectorSession?.("remember", this.port);
                    return this;
                }
            } catch (e) {
                nativeConsole.log("[DevTools] can't open the inspector : " + e.message);
            }
        }
        this.openFrontend(this.frontendPort, null, true);
        return this;
    }

    webSocketURL() {
        return `ws://${this.wsTarget()}`;
    }

    /* The Host header names this machine : not a name of the web that resolves to it (DNS rebinding) */
    isLocalHost(host) {
        if (!/^(127\.0\.0\.1|localhost)$/.test(this.host)) return true;
        const name = String(host || "").replace(/:\d+$/, "").toLowerCase();
        return name == "127.0.0.1" || name == "localhost" || name == "[::1]";
    }

    /* Which pages may open the WebSocket : no Origin (a program), a file, DevTools */
    isAllowedOrigin(origin) {
        if (!origin || origin == "null") return true;
        if (/^file:/i.test(origin) || /^devtools:\/\/devtools$/i.test(origin)) return true;
        /* The frontend served by the browser of the DevTools window (--remote-debugging-port) */
        return origin == `http://127.0.0.1:${this.frontendPort}` || origin == `http://localhost:${this.frontendPort}`;
    }

    /* onupgrade of the server : false refuses the handshake (403) */
    acceptConnection(request) {
        const path = String(request.url || "").split("?")[0];
        const origin = request.headers.origin;

        if (path != `/devtools/page/${this.token}` && path != `/${this.token}`) {
            nativeConsole.log(`[DevTools] refused a connection to ${path} : the URL is in /json/list`);
            return false;
        }
        if (!this.isLocalHost(request.headers.host)) {
            nativeConsole.log(`[DevTools] refused a connection for the host ${request.headers.host}`);
            return false;
        }
        if (!this.isAllowedOrigin(origin)) {
            nativeConsole.log(`[DevTools] refused a connection from ${origin}`);
            return false;
        }
        return true;
    }

    /* onrequest of the server : the HTTP endpoints of the protocol (edge://inspect, chrome://inspect) */
    answerHTTP(request) {
        const path = String(request.url || "").split("?")[0].replace(/\/+$/, "");
        if (request.method != "GET" || !this.isLocalHost(request.headers.host)) {
            return { status: 403, body: "" };
        }
        const json = (data) => ({
            status: 200,
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify(data, null, 2)
        });

        switch (path) {
            case "/json/version":
                return json({
                    "Browser": "nidium",
                    "Protocol-Version": "1.3",
                    "User-Agent": "nidium",
                    "webSocketDebuggerUrl": this.webSocketURL()
                });
            case "/json":
            case "/json/list":
                return json([{
                    description: "nidium application",
                    devtoolsFrontendUrl: this.frontendURL(),
                    devtoolsFrontendUrlCompat: this.frontendURL().replace("devtools_app.html", "inspector.html"),
                    id: this.token,
                    title: this.appTitle(),
                    type: "page",
                    url: this.appURL(),
                    webSocketDebuggerUrl: this.webSocketURL()
                }]);
            default:
                return null;
        }
    }

    appTitle() {
        try {
            return (typeof window != "undefined" && window.title) || document.title || "nidium";
        } catch (e) {
            return "nidium";
        }
    }

    /* The API of 2017 : run(port, ip) */
    run(port, host) {
        return this.start({ port, host });
    }

    clientFor(conn) {
        for (const c of this.clients) {
            if (c.conn === conn) return c;
        }
        return null;
    }

    wsTarget() {
        return `${this.host}:${this.port}/devtools/page/${this.token}`;
    }

    /* What to paste in the address bar of Chrome or Edge */
    frontendURL() {
        return `devtools://devtools/bundled/devtools_app.html?ws=${this.wsTarget()}`;
    }

    /*
        Opens the DevTools of Edge or Chrome in a window of their own (app mode).

        A browser doesn't open devtools:// given on its command line. With
        --remote-debugging-port, it serves the same frontend over HTTP, which
        --app opens : that browser runs on a profile of its own
        (nidium/devtools), so the one of the user is never touched, and the
        port only exists while that window is open.
    */
    openFrontend(frontendPort = FRONTEND_PORT, profileDir = null, launch = true) {
        /* The window of an earlier run of the application (it lost its connection) is
           replaced, so that they don't pile up */
        const base = `http://127.0.0.1:${frontendPort}/json`;
        /* Not HTTP.get() : additions/HTTP.js isn't loaded yet when preload.js starts this */
        const get = (url) => new Promise(resolve => {
            try {
                const h = new HTTP(url);
                h.on("error", () => resolve(null));
                h.on("response", (ev) => resolve(ev));
                h.request({ method: "GET" });
            } catch (e) {
                resolve(null);
            }
        });

        const page = this.frontendPage(frontendPort);

        return get(`${base}/list`).then(ev => {
            const list = ev && Array.isArray(ev.data) ? ev.data : [];
            /* The token changes at each run : the window of this port, whatever its token */
            const mine = `ws=${this.host}:${this.port}/devtools/page/`;
            const old = list.filter(t => t.type == "page" && String(t.url).indexOf(mine) != -1);

            /* The window of an earlier run (a reload, the application started again) loads
               the frontend again : it connects to this run, where it was */
            const reuse = old.length ? this.navigateFrontend(old[0], page) : Promise.resolve(false);

            return reuse.then(reused => {
                if (reused) {
                    old.slice(1).forEach(t => get(`${base}/close/${t.id}`));
                    return true;
                }
                if (!launch) return false;

                const opened = this.launchFrontend(frontendPort, profileDir);
                /* After the new window exists : the browser quits with its last window */
                if (opened && old.length) {
                    setTimeout(() => old.forEach(t => get(`${base}/close/${t.id}`)), 2000);
                }
                return opened;
            });
        });
    }

    frontendPage(frontendPort) {
        return `http://127.0.0.1:${frontendPort}/devtools/devtools_app.html?ws=${this.wsTarget()}`;
    }

    /* Page.navigate on the window of DevTools |target| (a target of the browser) */
    navigateFrontend(target, page) {
        return new Promise(resolve => {
            let ws = null;
            let done = false;
            const finish = (ok) => {
                if (done) return;
                done = true;
                resolve(ok);
                try {
                    ws.close();
                } catch (e) {}
            };

            try {
                ws = new WebSocket(target.webSocketDebuggerUrl);
            } catch (e) {
                resolve(false);
                return;
            }

            ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Page.navigate", params: { url: page } }));
            ws.onmessage = (ev) => {
                try {
                    const m = JSON.parse(ev.data);
                    if (m.id == 1) finish(!m.error);
                } catch (e) {}
            };
            ws.onerror = () => finish(false);
            ws.onclose = () => finish(false);
            setTimeout(() => finish(false), 3000);
        });
    }

    launchFrontend(frontendPort, profileDir) {
        const page = this.frontendPage(frontendPort);
        /* --remote-allow-origins : nidium's WebSocket says "Origin: file://" (navigateFrontend()) */
        const args = ["--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${frontendPort}`,
                      "--remote-allow-origins=file://", "--window-size=1200,800", `--app=${page}`];
        let platform = "";
        try {
            platform = require("OS").platform;
        } catch (e) {}

        let opened = false;
        try {
            if (platform == "windows") {
                opened = this.openOnWindows(args, profileDir);
            } else {
                const quoted = args.map(a => `'${a}'`).join(" ");
                const profile = profileDir ? `"${profileDir}"` : platform == "mac" ? `"$HOME/Library/Application Support/nidium/devtools"`
                                                  : `"\${XDG_CONFIG_HOME:-$HOME/.config}/nidium/devtools"`;
                const browsers = platform == "mac"
                    ? [`open -na "Microsoft Edge" --args --user-data-dir=${profile} ${quoted}`,
                       `open -na "Google Chrome" --args --user-data-dir=${profile} ${quoted}`]
                    : ["microsoft-edge", "google-chrome", "chromium", "chromium-browser"].map(b =>
                       `command -v ${b} >/dev/null && (${b} --user-data-dir=${profile} ${quoted} >/dev/null 2>&1 &)`);

                for (const cmd of browsers) {
                    const out = window.exec(`${cmd} && echo nidium-ok`);
                    if (out && out.indexOf("nidium-ok") != -1) {
                        opened = true;
                        break;
                    }
                }
            }
        } catch (e) {
            nativeConsole.log("[DevTools] can't open a browser : " + e.message);
        }

        if (!opened) {
            nativeConsole.log(`[DevTools] no Edge nor Chrome found : open ${this.frontendURL()} in one of them`);
        }
        return opened;
    }

    /*
        window.exec() waits until nothing holds the output of the command : a
        browser started by "start" would inherit it, and block the application.
        PowerShell's Start-Process doesn't give it (ShellExecute).
    */
    openOnWindows(args, profileDir) {
        const ps = (s) => "'" + String(s).replace(/'/g, "''") + "'";
        const script = [
            "$ErrorActionPreference = 'SilentlyContinue'",
            "$exe = $null",
            "foreach ($name in 'msedge.exe', 'chrome.exe') {",
            "  foreach ($root in 'HKCU:', 'HKLM:') {",
            "    if (-not $exe) { $exe = (Get-ItemProperty \"$root\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$name\").'(default)' }",
            "  }",
            "}",
            "if (-not $exe) { 'nidium-none'; exit }",
            profileDir ? `$dir = ${ps(profileDir)}` : "$dir = Join-Path $env:LOCALAPPDATA 'nidium\\devtools'",
            `$list = @('--user-data-dir=\"' + $dir + '\"', ${args.map(ps).join(", ")})`,
            "Start-Process -FilePath $exe -ArgumentList $list",
            "'nidium-ok'"
        ].join("\n");

        const out = window.exec(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${utf16Base64(script)} 2>NUL`);
        return !!out && out.indexOf("nidium-ok") != -1;
    }

    /*
        The API for other files (RemoteInput.js...) :
        handle("Domain.method", function(params, session) {...}) : |this| is the
        RemoteDebug, |session| {id, enabled (Set of domains), conn}. Returns the
        result, a Promise of it, or throws (an error reply). A later handle() of
        the same method replaces the earlier one.
        this.emit(method, params) / this.emitTo(session, method, params) send events.
    */
    handle(method, callback) {
        if (!Array.isArray(method)) method = [method];
        for (const m of method) this.methods.set(m, callback);
    }

    /*
        The automation of lib/RemoteInput.js (Input.*, Page.captureScreenshot, Nidium.*) on the
        same port : one server for DevTools and the agents. What this file already answers
        (Runtime.evaluate) stays its own.
    */
    installRemoteInput() {
        let input;
        try {
            input = require("RemoteInput");
        } catch (e) {
            /* nidium-server has no RemoteInput */
            return;
        }
        if (!input || typeof input.register != "function") return;
        input.register((method, fn) => {
            if (!this.methods.has(method)) this.handle(method, fn);
        });
        /* The virtual cursor of a client goes with it */
        if (typeof input.dropPointer == "function") {
            this.onSessionClosed(session => input.dropPointer("client-" + session.id));
        }
    }

    /* fn(session) when a connection closes */
    onSessionClosed(fn) {
        this.sessionClosedListeners.push(fn);
    }

    dispatch(client, data) {
        let msg;
        try {
            msg = JSON.parse(data);
        } catch (e) {
            return;
        }

        if (this.v8) {
            /* After resume or a step, in the same read of the socket : for the pause that comes, or after it */
            if (this.v8.stepping) {
                this.v8.deferred.push([client, data]);
                return;
            }
            if (this.forwardsToV8(msg)) {
                this.v8.forward(client, msg);
                return;
            }
            if (this.v8.paused && this.refusedWhilePaused(msg.method)) {
                this.replyError(client, msg.id, new Error("nidium is paused in the debugger"));
                return;
            }
        }

        const params = msg.params || {};
        const handler = this.methods.get(msg.method);
        const domain = String(msg.method).split(".")[0];

        /* After the handler of X.enable : it sends what happened before itself */
        if (/\.enable$/.test(msg.method)) Promise.resolve().then(() => client.enabled.add(domain));
        if (/\.disable$/.test(msg.method)) client.enabled.delete(domain);

        if (!handler) {
            /* Unknown : an empty result, DevTools goes on */
            this.reply(client, msg.id, {});
            return;
        }

        /* After resume or a step, in the same read of the socket : for the pause that comes, or after it */
        if (this.paused && this.paused.action) {
            this.deferred.push([client, data]);
            return;
        }

        if (this.paused && this.refusedWhilePaused(msg.method)) {
            this.replyError(client, msg.id, new Error("nidium is paused in the debugger"));
            return;
        }

        /* What the handler runs doesn't pause : the hook would handle this socket again */
        let result;
        const dispatching = this.dispatching;
        this.dispatching = true;
        try {
            result = handler.call(this, params, client);
        } catch (e) {
            this.replyError(client, msg.id, e);
            return;
        } finally {
            this.dispatching = dispatching;
        }

        if (result && typeof result.then == "function") {
            result.then(r => this.reply(client, msg.id, r || {}), e => this.replyError(client, msg.id, e));
        } else if (result !== RemoteDebug.NO_REPLY) {
            this.reply(client, msg.id, result || {});
        }
    }

    send(client, obj) {
        try {
            client.conn.send(JSON.stringify(obj));
        } catch (e) {
            nativeConsole.log("[DevTools] can't send " + (obj.method || obj.id) + " : " + e);
        }
    }

    reply(client, id, result) {
        this.send(client, { id, result });
    }

    replyError(client, id, e) {
        this.send(client, { id, error: { code: -32000, message: e && e.message ? e.message : String(e) } });
    }

    /* An event to the clients that enabled its domain */
    emit(method, params, domain = method.split(".")[0]) {
        for (const c of this.clients) {
            if (c.enabled.has(domain)) this.send(c, { method, params });
        }
    }

    emitTo(client, method, params) {
        this.send(client, { method, params });
    }

    onLastClientGone() {
        if (this.debuggerApi && this.debuggerApi.setActive) this.debuggerApi.setActive(false);
        this.breakpoints.clear();
        this.setInspectMode(false);
        this.hideHighlight();
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }

    /* While a client is connected : what the hooks of the debugger queued */
    startPolling() {
        if (!this.pollTimer) this.pollTimer = setInterval(() => this.drainDebugger(), 250);
    }

    drainDebugger() {
        if (!this.debuggerApi) return;

        const { sources, exceptions, resolved } = this.debuggerApi.drain();
        for (const source of sources) this.onNewSource(source);

        /* Breakpoints set before their script was loaded */
        for (const r of resolved) {
            const [location] = this.breakpointLocations([r]);
            if (location) this.emit("Debugger.breakpointResolved", { breakpointId: r.id, location });
        }

        for (const e of exceptions) {
            const entry = { kind: "exception", error: e.error, url: e.url, line: e.line, column: e.column,
                            timestamp: e.timestamp };
            /* In the order of time, among the console messages */
            let i = this.messages.length;
            while (i > 0 && this.messages[i - 1].timestamp > entry.timestamp) i--;
            if (i == this.messages.length) {
                this.addMessage(entry);
            } else {
                this.messages.splice(i, 0, entry);
            }
        }
    }
    // }}}

    // {{{ Remote objects
    /* A RemoteObject. |group| null : only a description (previews), no objectId */
    remote(value, group = "default", preview = false) {
        const type = typeof value;
        const objectId = () => group === null ? undefined : this.objects.id(value, group);
        const unser = unserializable(value);

        if (value === null) return { type: "object", subtype: "null", value: null };
        if (type == "undefined") return { type: "undefined" };
        if (unser !== null) return { type, unserializableValue: unser, description: unser };
        if (type == "number" || type == "boolean" || type == "string") {
            return { type, value, description: type == "string" ? undefined : String(value) };
        }
        if (type == "symbol") {
            return { type, description: value.toString(), objectId: objectId() };
        }

        const ret = { type, objectId: objectId() };

        if (type == "function") {
            ret.className = "Function";
            try {
                ret.description = Function.prototype.toString.call(value);
            } catch (e) {
                ret.description = "function " + (value.name || "") + "() { [native code] }";
            }
            return ret;
        }

        ret.className = className(value);
        ret.description = ret.className;

        try {
            if (Array.isArray(value)) {
                ret.subtype = "array";
                ret.description = `Array(${value.length})`;
            } else if (value instanceof Error) {
                ret.subtype = "error";
                ret.description = v8Stack(value);
            } else if (isElement(value)) {
                ret.subtype = "node";
                ret.description = this.nodeLabel(value);
            } else if (value instanceof Date) {
                ret.subtype = "date";
                ret.description = value.toString();
            } else if (value instanceof RegExp) {
                ret.subtype = "regexp";
                ret.description = value.toString();
            } else if (value instanceof Map || value instanceof WeakMap) {
                ret.subtype = value instanceof Map ? "map" : "weakmap";
                ret.description = value instanceof Map ? `Map(${value.size})` : "WeakMap";
            } else if (value instanceof Set || value instanceof WeakSet) {
                ret.subtype = value instanceof Set ? "set" : "weakset";
                ret.description = value instanceof Set ? `Set(${value.size})` : "WeakSet";
            } else if (value instanceof Promise) {
                ret.subtype = "promise";
                ret.description = "Promise";
            } else if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
                ret.subtype = "typedarray";
                ret.description = `${ret.className}(${value.length})`;
            } else if (value instanceof ArrayBuffer) {
                ret.subtype = "arraybuffer";
                ret.description = `ArrayBuffer(${value.byteLength})`;
            } else if (value instanceof DataView) {
                ret.subtype = "dataview";
            }
        } catch (e) {}

        if (preview) {
            ret.preview = this.preview(value, ret);
        }

        return ret;
    }

    /* The short form of a value, inside a preview */
    previewValue(name, value) {
        const type = typeof value;
        const p = { name: String(name), type };

        if (value === null) {
            p.type = "object";
            p.subtype = "null";
            p.value = "null";
        } else if (type == "object") {
            const r = this.remote(value, null);
            if (r.subtype) p.subtype = r.subtype;
            p.value = r.subtype == "error" ? r.className : r.description;
        } else if (type == "function") {
            p.value = "";
        } else if (type == "symbol") {
            p.value = value.toString();
        } else if (type == "undefined") {
            p.value = "undefined";
        } else {
            const s = String(value);
            p.value = s.length > 100 ? s.substr(0, 100) + "…" : s;
            if (type == "bigint") p.value += "n";
        }

        return p;
    }

    preview(value, remote) {
        const preview = {
            type: "object",
            subtype: remote.subtype,
            description: remote.description,
            overflow: false,
            properties: []
        };

        if (remote.subtype == "node") return preview;

        try {
            if (value instanceof Map || value instanceof Set) {
                preview.entries = [];
                let n = 0;
                for (const entry of value.entries()) {
                    if (n++ >= PREVIEW_PROPS) {
                        preview.overflow = true;
                        break;
                    }
                    const e = { value: this.entryPreview(value instanceof Map ? entry[1] : entry[0]) };
                    if (value instanceof Map) e.key = this.entryPreview(entry[0]);
                    preview.entries.push(e);
                }
                return preview;
            }

            const isArray = Array.isArray(value) || remote.subtype == "typedarray";
            const max = isArray ? PREVIEW_INDEXES : PREVIEW_PROPS;
            const keys = isArray ? Object.keys(value) : Object.getOwnPropertyNames(value);

            for (const key of keys) {
                const desc = Object.getOwnPropertyDescriptor(value, key);
                if (!desc || (!isArray && !desc.enumerable)) continue;
                if (preview.properties.length >= max) {
                    preview.overflow = true;
                    break;
                }
                if (desc.get || desc.set) {
                    preview.properties.push({ name: key, type: "accessor" });
                } else {
                    preview.properties.push(this.previewValue(key, desc.value));
                }
            }
        } catch (e) {}

        return preview;
    }

    entryPreview(value) {
        if (value === null || (typeof value != "object" && typeof value != "function")) {
            const p = this.previewValue("", value);
            return { type: p.type, subtype: p.subtype, description: p.value, overflow: false, properties: [] };
        }
        const r = this.remote(value, null, true);
        return r.preview || { type: r.type, description: r.description, overflow: false, properties: [] };
    }

    byValue(value) {
        const unser = unserializable(value);
        if (unser !== null) return { type: typeof value, unserializableValue: unser, description: unser };
        if (value === null) return { type: "object", subtype: "null", value: null };
        return { type: typeof value, value: cloneValue(value) };
    }

    exceptionDetails(error, group, text = "Uncaught") {
        const frames = error && typeof error == "object" ? parseStack(error.stack) : [];
        const top = frames[0] || {};
        const details = {
            exceptionId: this.exceptionId++,
            text,
            lineNumber: top.lineNumber || 0,
            columnNumber: top.columnNumber || 0,
            exception: this.remote(error, group, true),
            executionContextId: CONTEXT_ID
        };
        if (top.url) {
            details.url = top.url;
            details.scriptId = this.scriptIdByURL.get(top.url);
        }
        if (frames.length) details.stackTrace = { callFrames: this.callFrames(frames) };

        return details;
    }

    callFrames(frames) {
        return frames.map(f => ({
            functionName: f.functionName,
            scriptId: this.scriptIdByURL.get(f.url) || "0",
            url: f.url,
            lineNumber: f.lineNumber,
            columnNumber: f.columnNumber
        }));
    }

    /* The descriptors of the properties of |obj|, for Runtime.getProperties */
    properties(obj, params) {
        const group = params.objectGroup || "default";
        const preview = !!params.generatePreview;
        const result = [];
        const internal = [];

        const describe = (holder, key, isOwn) => {
            let desc;
            try {
                desc = Object.getOwnPropertyDescriptor(holder, key);
            } catch (e) {
                return null;
            }
            if (!desc) return null;

            const name = typeof key == "symbol" ? key.toString() : String(key);
            const ret = {
                name,
                configurable: !!desc.configurable,
                enumerable: !!desc.enumerable,
                isOwn
            };
            if (typeof key == "symbol") ret.symbol = this.remote(key, group);

            if (desc.get || desc.set) {
                ret.get = desc.get ? this.remote(desc.get, group) : { type: "undefined" };
                ret.set = desc.set ? this.remote(desc.set, group) : { type: "undefined" };
            } else {
                ret.value = this.remote(desc.value, group, preview);
                ret.writable = !!desc.writable;
            }
            return ret;
        };

        const ownKeys = (o) => {
            try {
                return Reflect.ownKeys(o);
            } catch (e) {
                return [];
            }
        };

        if (params.accessorPropertiesOnly) {
            /* The getters of the prototypes : DevTools shows them as "(...)" on the object */
            const seen = new Set(ownKeys(obj));
            let proto = Object.getPrototypeOf(obj);
            while (proto && proto !== Object.prototype && proto !== Function.prototype) {
                for (const key of ownKeys(proto)) {
                    if (seen.has(key) || key == "constructor" || key == "__proto__") continue;
                    const d = Object.getOwnPropertyDescriptor(proto, key);
                    if (d && d.get) {
                        seen.add(key);
                        const r = describe(proto, key, false);
                        if (r) result.push(r);
                    }
                }
                proto = Object.getPrototypeOf(proto);
            }
            return { result };
        }

        for (const key of ownKeys(obj)) {
            if (params.nonIndexedPropertiesOnly && typeof key == "string" && /^\d+$/.test(key)) continue;
            const r = describe(obj, key, true);
            if (r) result.push(r);
        }

        if (!params.ownProperties) {
            let proto = Object.getPrototypeOf(obj);
            const seen = new Set(ownKeys(obj));
            while (proto) {
                for (const key of ownKeys(proto)) {
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const r = describe(proto, key, false);
                    if (r) result.push(r);
                }
                proto = Object.getPrototypeOf(proto);
            }
        }

        try {
            if (obj instanceof Map || obj instanceof Set) {
                const entries = [];
                for (const [k, v] of obj.entries()) {
                    entries.push(obj instanceof Map ? { key: k, value: v } : { value: v });
                }
                internal.push({ name: "[[Entries]]", value: this.remote(entries, group) });
            }
            if (obj instanceof Promise) {
                internal.push({ name: "[[PromiseState]]", value: this.remote("unknown", group) });
            }
            if (typeof obj == "function") {
                const loc = this.functionLocation(obj);
                if (loc) internal.push({ name: "[[FunctionLocation]]", value: loc });
            }
            if (isElement(obj)) {
                internal.push({ name: "[[Dimensions]]", value: this.remote(obj.getDimensions(), group, true) });
            }
        } catch (e) {}

        const proto = Object.getPrototypeOf(obj);
        if (proto !== undefined) {
            internal.push({ name: "[[Prototype]]", value: this.remote(proto, group) });
        }

        return { result, internalProperties: internal };
    }

    functionLocation(fn) {
        if (!this.debuggerApi) return null;
        const loc = this.debuggerApi.functionLocation(fn);
        if (!loc || !loc.url) return null;
        const url = toURL(loc.url);
        const scriptId = this.scriptIdByURL.get(url);
        if (!scriptId) return null;
        return {
            type: "object",
            subtype: "internal#location",
            description: "Object",
            value: { scriptId, lineNumber: loc.line - 1, columnNumber: Math.max(0, loc.column - 1) }
        };
    }
    // }}}

    // {{{ Console
    installConsole() {
        const types = {
            log: "log", info: "info", warn: "warning", error: "error", debug: "debug",
            dir: "dir", dirxml: "dirxml", table: "table", trace: "trace", clear: "clear"
        };

        for (const name of Object.keys(types)) {
            const original = console[name];
            const type = types[name];

            console[name] = (...args) => {
                this.consoleCalled(type, args.length || type == "clear" ? args : [""]);
                if (typeof original == "function") return original.apply(console, args);
                if (type != "clear") nativeConsole.log(...args);
            };
        }

        const originalAssert = console.assert;
        console.assert = (cond, ...args) => {
            if (cond) return;
            this.consoleCalled("assert", ["Assertion failed:", ...args]);
            if (typeof originalAssert == "function") originalAssert.call(console, cond, ...args);
            else nativeConsole.log("Assertion failed:", ...args);
        };

        for (const [name, type] of [["group", "startGroup"], ["groupCollapsed", "startGroupCollapsed"], ["groupEnd", "endGroup"]]) {
            console[name] = (...args) => {
                this.consoleCalled(type, type == "endGroup" ? [] : (args.length ? args : ["console.group"]));
            };
        }

        console.count = (label = "default") => {
            const n = (this.counters.get(label) || 0) + 1;
            this.counters.set(label, n);
            this.consoleCalled("count", [`${label}: ${n}`]);
            nativeConsole.log(`${label}: ${n}`);
        };
        console.countReset = (label = "default") => this.counters.delete(label);

        const now = () => typeof performance == "object" && performance.now ? performance.now() : Date.now();
        console.time = (label = "default") => this.timers.set(label, now());
        const timeLog = (end) => (label = "default", ...rest) => {
            if (!this.timers.has(label)) return;
            const text = `${label}: ${(now() - this.timers.get(label)).toFixed(3)} ms`;
            if (end) this.timers.delete(label);
            this.consoleCalled("timeEnd", [text, ...rest]);
            nativeConsole.log(text, ...rest);
        };
        console.timeLog = timeLog(false);
        console.timeEnd = timeLog(true);
    }

    consoleCalled(type, args) {
        let stack;
        try {
            stack = parseStack(new Error().stack, 2);
        } catch (e) {
            stack = [];
        }

        this.addMessage({ kind: "console", type, args, timestamp: Date.now(), stack });
    }

    addMessage(entry) {
        this.messages.push(entry);
        if (this.messages.length > MAX_MESSAGES) this.messages.shift();

        for (const c of this.clients) {
            if (c.enabled.has("Runtime")) this.sendMessage(c, entry);
        }
    }

    sendMessage(client, entry) {
        if (entry.kind == "console") {
            if (!entry.remoteArgs) {
                entry.remoteArgs = entry.args.map(a => this.remote(a, "console", true));
                entry.args = null;
            }
            const params = {
                type: entry.type,
                args: entry.remoteArgs,
                executionContextId: CONTEXT_ID,
                timestamp: entry.timestamp
            };
            if (entry.stack.length) params.stackTrace = { callFrames: this.callFrames(entry.stack) };
            this.emitTo(client, "Runtime.consoleAPICalled", params);
        } else if (entry.kind == "exception") {
            if (!entry.details) {
                entry.details = this.exceptionDetails(entry.error, "console");
                if (entry.url && !entry.details.url) {
                    entry.details.url = toURL(entry.url);
                    entry.details.lineNumber = Math.max(0, entry.line - 1);
                    entry.details.columnNumber = Math.max(0, entry.column - 1);
                }
                entry.error = null;
            }
            this.emitTo(client, "Runtime.exceptionThrown", { timestamp: entry.timestamp, exceptionDetails: entry.details });
        } else if (entry.kind == "log") {
            this.emitTo(client, "Log.entryAdded", { entry: entry.entry });
        }
    }

    /* An exception nobody caught (from the debugger compartment, or the native side) */
    reportException(error, url, line, column) {
        this.addMessage({ kind: "exception", error, url, line, column, timestamp: Date.now() });
    }

    /* A line of the native log (warnings, errors of nidium) */
    reportLog(text, level = "info") {
        this.addMessage({
            kind: "log",
            timestamp: Date.now(),
            entry: { source: "other", level, text: String(text), timestamp: Date.now() }
        });
    }
    // }}}

    // {{{ The inspector of V8
    /*
        V8 has no Debugger API for JS, but its own inspector (Binding/JSInspector.cpp, require("Inspector")),
        which speaks the protocol itself. The domains of the engine go there : Debugger and HeapProfiler,
        and Runtime when it's about an object of V8 (the scopes and the values of a pause : their ids
        aren't "nidium-obj:"). The rest stays in JS : Runtime.evaluate and the console, DOM, CSS, Page,
        Overlay, and Profiler (require("Profiler")). One session of V8 for every client : the ids of the
        clients are mapped to ids of their own.
    */
    forwardsToV8(msg) {
        const method = String(msg.method);
        const domain = method.split(".")[0];
        if (domain == "Debugger" || domain == "HeapProfiler") return true;
        if (domain != "Runtime") return false;
        const id = msg.params && msg.params.objectId;
        return typeof id == "string" && !id.startsWith("nidium-obj:");
    }

    installV8Inspector() {
        let inspector;
        try {
            inspector = require("Inspector");
        } catch (e) {
            return;
        }
        if (!inspector || typeof inspector.connect != "function") return;

        const calls = new Map();
        let nextId = 1;
        const v8 = this.v8 = {
            /*
                The scripts of V8 are named by their path ("C:/app/main.js", "js/app.js") and the clients
                are told URLs, as for everything else (toURL()) : DevTools shows the files of a URL in
                their directories, and a path as one name without a domain. The URL told -> the name of V8.
            */
            names: new Map(),
            paused: null,
            /* A resume or a step was sent : what comes after waits (see dispatch()) */
            stepping: false,
            deferred: [],
            forward: (client, msg) => {
                const id = nextId++;
                const params = msg.params || {};
                calls.set(id, { client, id: msg.id });
                const domain = String(msg.method).split(".")[0];
                if (/\.enable$/.test(msg.method)) client.enabled.add(domain);
                if (/\.disable$/.test(msg.method)) client.enabled.delete(domain);
                /* "nidium-frame:N" : the frame N of the pause, as the Debugger API of SpiderMonkey named them */
                const frame = /^nidium-frame:(\d+)$/.exec(params.callFrameId || "");
                if (frame && v8.paused && v8.paused.callFrames[+frame[1]]) {
                    params.callFrameId = v8.paused.callFrames[+frame[1]].callFrameId;
                }
                if (v8.paused && /^Debugger\.(resume|stepOver|stepInto|stepOut|continueToLocation)$/.test(msg.method)) {
                    v8.stepping = true;
                }
                /* V8 then tells every script it has, each with the stack of now : the one of this file */
                v8.enabling = msg.method == "Debugger.enable";
                if (msg.method == "Debugger.setBreakpointByUrl" && typeof params.url == "string") {
                    const name = v8.names.get(params.url);

                    if (name !== undefined) {
                        params.url = name;
                    } else if (params.url.startsWith("file:///")) {
                        /* A script V8 didn't tell yet (a breakpoint of an earlier session) : its path, or what toURL() made a URL of */
                        const names = [fromURL(params.url)];
                        if (appBase && params.url.startsWith(appBase)) {
                            const relative = params.url.slice(appBase.length);
                            names.push(relative, "./" + relative);
                        }
                        params.urlRegex = "^(" + names.map(n => n.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ")$";
                        delete params.url;
                    }
                }
                inspector.dispatch(JSON.stringify({ id, method: msg.method, params }));
                v8.enabling = false;
            },
            /* V8 answers what it's asked during dispatch() : a call of our own, without a client */
            call: (method, params = {}) => {
                const id = nextId++;
                let reply = null;
                calls.set(id, { sync: (m) => { reply = m; } });
                inspector.dispatch(JSON.stringify({ id, method, params }));
                calls.delete(id);
                return reply;
            },
            flush: () => {
                if (v8.paused === null) v8.stepping = false;
                while (!v8.stepping && v8.deferred.length) {
                    const [client, data] = v8.deferred.shift();
                    if (this.clients.has(client)) this.dispatch(client, data);
                }
            }
        };

        /*
            For the Profiler domain (cpuProfile()) : the function that contains a place (from 1) of |url|,
            {name, line, column} of its start (from 1), found in the source V8 has. The innermost
            unmatched "{" before the place that opens a function (strings and comments aren't told apart).
        */
        const sources = new Map();
        this.v8Functions = {
            functionAt: (url, line, column) => {
                const scriptId = this.scriptIdByURL.get(toURL(url));
                if (!scriptId) return null;
                let text = sources.get(scriptId);
                if (text === undefined) {
                    const r = v8.call("Debugger.getScriptSource", { scriptId });
                    text = r && r.result ? r.result.scriptSource : null;
                    sources.set(scriptId, text);
                }
                if (!text) return null;
                const lines = text.split("\n");
                if (line < 1 || line > lines.length) return null;
                let offset = 0;
                for (let i = 0; i < line - 1; i++) offset += lines[i].length + 1;
                offset += Math.max(0, column - 1);
                const head = /(?:\bfunction\b\s*\*?\s*([\w$]*)\s*\([^()]*\)|([\w$]+)\s*\([^()]*\)|(?:\([^()]*\)|[\w$]+)\s*=>)\s*$/;
                let depth = 0;
                for (let i = offset - 1; i >= 0; i--) {
                    const ch = text[i];
                    if (ch == "}") depth++;
                    else if (ch == "{") {
                        if (depth > 0) {
                            depth--;
                            continue;
                        }
                        const before = text.slice(Math.max(0, i - 300), i);
                        const m = head.exec(before);
                        if (!m || (m[2] && /^(if|for|while|switch|catch|with)$/.test(m[2]))) continue;
                        const at = i - before.length + m.index;
                        const prior = text.slice(0, at).split("\n");
                        return { name: m[1] || m[2] || "", line: prior.length, column: prior[prior.length - 1].length + 1 };
                    }
                }
                return null;
            }
        };

        inspector.connect((text) => {
            let m;
            try {
                m = JSON.parse(text);
            } catch (e) {
                return;
            }
            if (m.id !== undefined) {
                const call = calls.get(m.id);
                if (!call) return;
                calls.delete(m.id);
                if (call.sync) {
                    call.sync(m);
                    return;
                }
                m.id = call.id;
                if (this.clients.has(call.client)) this.send(call.client, m);
                return;
            }
            /* The console and the contexts are told by the JS side */
            const domain = String(m.method).split(".")[0];
            if (domain == "Runtime") return;
            if ((m.method == "Debugger.scriptParsed" || m.method == "Debugger.scriptFailedToParse") && m.params.url) {
                const url = toURL(m.params.url);
                if (url != m.params.url) v8.names.set(url, m.params.url);
                m.params.url = url;
                /* Not where the script comes from (DevTools would say "From RemoteDebug.js") */
                if (v8.enabling) delete m.params.stackTrace;
                /* For the frames of the Profiler domain (require("Profiler") gives urls) and of the console */
                if (m.method == "Debugger.scriptParsed" && !this.scriptIdByURL.has(url)) {
                    this.scriptIdByURL.set(url, m.params.scriptId);
                }
            }
            if (m.method == "Debugger.paused") {
                for (const frame of m.params.callFrames || []) {
                    if (frame.url) frame.url = toURL(frame.url);
                }
                v8.paused = m.params;
                v8.stepping = false;
            } else if (m.method == "Debugger.resumed") {
                v8.paused = null;
                /* Not paused again by then : handled by the loop */
                setTimeout(() => v8.flush(), 0);
            }
            this.emit(m.method, m.params || {}, domain);
        });

        /*
            A pause of V8 runs this until the client resumes : only the sockets of the DevTools server,
            nothing else of the loop (timers, frames, other sockets). False : nobody can resume it.
        */
        inspector.setPump(() => {
            if (!this.clients.size || ![...this.clients].some(c => c.enabled.has("Debugger"))) return false;
            /* What the client sent after its last step, before this pause */
            if (v8.deferred.length) {
                v8.flush();
                return true;
            }
            this.server.pump(100);
            if (typeof window != "undefined" && typeof window.keepResponsive == "function") {
                window.keepResponsive();
            }
            return true;
        });

        this.onSessionClosed(() => {
            if (this.clients.size) return;
            /* Nobody left : the breakpoints go, the application isn't paused anymore */
            inspector.dispatch(JSON.stringify({ id: nextId++, method: "Debugger.disable", params: {} }));
        });
    }
    // }}}

    // {{{ Debugger compartment
    /*
        The Debugger API of SpiderMonkey lives in a compartment of its own : the
        function given to run() is compiled again there, it can only use its
        arguments.
    */
    installDebugger() {
        if (typeof DebuggerCompartment != "function") {
            this.installV8Inspector();
            return;
        }

        try {
            const dbgctx = new DebuggerCompartment();
            this.debuggerCompartment = dbgctx;

            /*
                The hooks run in that compartment, the protocol in the one of the application.
                A hook can't call the application directly (SpiderMonkey warns that the debuggee
                "would run") : it queues what it saw, and drain() is called by the main side.
                Pausing is the exception : the hook calls pauseLoop() of the main side through
                Debugger.Object.prototype.call(), which is allowed to run the debuggee, and
                doesn't return before the client resumes.
            */
            dbgctx.run(function(dbg, remote) {
                var newSources = [];
                var exceptions = [];
                var resolved = [];

                /* The pause : the main side sets them */
                var pump = null;
                var active = false;
                var breakpointsActive = true;
                var skipAll = false;
                var pauseOnExceptions = "none";
                /* In pauseLoop() : what runs meanwhile (the protocol, an evaluation) never pauses */
                var pausing = false;
                var pausedFrames = null;
                /* The frames given an onStep/onPop by the last step */
                var steppedFrames = [];
                /* Paused by a step at this place : its breakpoint, hit right after, is the same pause */
                var steppedAt = null;
                var lastException = undefined;
                var breakpoints = {};
                /* The directory of the application : toURL() of the main side */
                var appBase = "";

                function resolveURL(path) {
                    if (!path) return "";
                    path = String(path).replace(/\\/g, "/");
                    if (/^[a-zA-Z]:\//.test(path)) return "file:///" + path;
                    if (path[0] == "/") return "file://" + path;
                    if (appBase && !/^[a-z][a-z0-9+.-]*:/i.test(path) && /^[\w.-]+(\/[\w.-]+)*(#[\w-]+)?$/.test(path) &&
                        /[\/.]/.test(path)) {
                        return appBase + path.replace(/^\.\//, "");
                    }
                    return path;
                }

                dbg.uncaughtExceptionHook = function(e) {
                    return undefined;
                };

                function deref(v) {
                    return v !== null && typeof v == "object" && typeof v.unsafeDereference == "function"
                        ? v.unsafeDereference() : v;
                }

                /* The code of the debugger itself (and of the agents) never pauses */
                function isOwnScript(script) {
                    return !script || /\/lib\/Remote(Debug|Input)\.js$/.test(script.url || "");
                }

                function clearSteps() {
                    for (var i = 0; i < steppedFrames.length; i++) {
                        try {
                            if (steppedFrames[i].onStack) {
                                steppedFrames[i].onStep = undefined;
                                steppedFrames[i].onPop = undefined;
                            }
                        } catch (e) {}
                    }
                    steppedFrames = [];
                    dbg.onEnterFrame = undefined;
                }

                function stepStart(frame) {
                    try {
                        return frame.script.getOffsetMetadata(frame.offset).isStepStart;
                    } catch (e) {
                        return true;
                    }
                }

                /*
                    Doesn't return before the client resumes : |action| tells what to do then
                    ("resume", "stepOver", "stepInto", "stepOut")
                */
                function pause(frame, reason, hits, data, hasData) {
                    if (pausing || !pump || !active || skipAll || isOwnScript(frame.script)) return undefined;
                    /* A breakpoint hit while the protocol is handled would pump its own socket again */
                    if (remote.dispatching) return undefined;

                    clearSteps();
                    pausedFrames = [];
                    for (var f = frame; f; f = f.older) {
                        if (f.script) pausedFrames.push(f);
                    }

                    var action = "resume";
                    pausing = true;
                    try {
                        var c = pump.call(undefined, reason, hits || "", hasData ? data : undefined, !!hasData);
                        if (c && "return" in c && typeof c.return == "string") action = c.return;
                    } finally {
                        pausing = false;
                        pausedFrames = null;
                    }

                    try {
                        if (!frame.onStack) return undefined;
                    } catch (e) {
                        return undefined;
                    }

                    if (action == "stepOver" || action == "stepInto") {
                        stepFrom(frame, action == "stepInto");
                    } else if (action == "stepOut") {
                        stepOut(frame);
                    }
                    return undefined;
                }

                function pauseOnStep(frame) {
                    steppedAt = { frame: frame, offset: frame.offset };
                    return pause(frame, "other");
                }

                /* The caller of a frame that returns : the next statement after the call */
                function stepInCaller(frame) {
                    var older = frame.older;
                    while (older && isOwnScript(older.script)) older = older.older;
                    if (!older) return;
                    older.onStep = function() {
                        if (!stepStart(this)) return undefined;
                        return pauseOnStep(this);
                    };
                    steppedFrames.push(older);
                }

                function stepFrom(frame, into) {
                    var line = frame.script.getOffsetLocation(frame.offset).lineNumber;

                    frame.onStep = function() {
                        if (!stepStart(this)) return undefined;
                        if (this.script.getOffsetLocation(this.offset).lineNumber == line) return undefined;
                        return pauseOnStep(this);
                    };
                    frame.onPop = function() {
                        stepInCaller(this);
                        return undefined;
                    };
                    steppedFrames.push(frame);

                    if (into) {
                        dbg.onEnterFrame = function(entered) {
                            if (pausing || isOwnScript(entered.script)) return undefined;
                            dbg.onEnterFrame = undefined;
                            entered.onStep = function() {
                                if (!stepStart(this)) return undefined;
                                return pauseOnStep(this);
                            };
                            entered.onPop = function() {
                                stepInCaller(this);
                                return undefined;
                            };
                            steppedFrames.push(entered);
                            return undefined;
                        };
                    }
                }

                function stepOut(frame) {
                    frame.onPop = function() {
                        stepInCaller(this);
                        return undefined;
                    };
                    steppedFrames.push(frame);
                }

                // {{{ Breakpoints
                function truthy(v) {
                    return v !== null && typeof v == "object" ? true : !!v;
                }

                /* |url| : the one of a script, as the engine knows it */
                function matches(bp, url) {
                    if (!url) return false;
                    var full = resolveURL(url);
                    if (bp.url != null) return url == bp.url || full == bp.url;
                    try {
                        return new RegExp(bp.urlRegex).test(full);
                    } catch (e) {
                        return false;
                    }
                }

                /* The first place to stop at, from the line of |bp| (or the lines below), in |scripts| */
                function locate(bp, scripts) {
                    for (var line = bp.line; line < bp.line + 100; line++) {
                        var candidates = [];
                        for (var i = 0; i < scripts.length; i++) {
                            var s = scripts[i];
                            if (line < s.startLine || line > s.startLine + s.lineCount) continue;
                            var places = s.getPossibleBreakpoints({ line: line });
                            for (var j = 0; j < places.length; j++) {
                                candidates.push({ script: s, offset: places[j].offset, line: line,
                                                  column: places[j].columnNumber });
                            }
                        }
                        if (!candidates.length) continue;
                        candidates.sort(function(a, b) { return a.column - b.column; });
                        if (bp.column != null && line == bp.line) {
                            for (var k = 0; k < candidates.length; k++) {
                                if (candidates[k].column >= bp.column) return candidates[k];
                            }
                        }
                        return candidates[0];
                    }
                    return null;
                }

                /* |scripts| : the ones of one source */
                function applyBreakpoint(bp, scripts) {
                    var place = locate(bp, scripts);
                    if (!place) return null;
                    for (var i = 0; i < bp.places.length; i++) {
                        if (bp.places[i].script === place.script && bp.places[i].offset == place.offset) return null;
                    }
                    place.script.setBreakpoint(place.offset, bp.handler);
                    bp.places.push(place);
                    return { source: place.script.source, line: place.line, column: place.column };
                }

                function scriptsBySource(scripts) {
                    var sources = [];
                    var lists = [];
                    for (var i = 0; i < scripts.length; i++) {
                        var k = sources.indexOf(scripts[i].source);
                        if (k == -1) {
                            sources.push(scripts[i].source);
                            lists.push([scripts[i]]);
                        } else {
                            lists[k].push(scripts[i]);
                        }
                    }
                    return lists;
                }

                function makeHandler(bp) {
                    return {
                        hit: function(frame) {
                            if (steppedAt && steppedAt.frame === frame && steppedAt.offset == frame.offset) {
                                steppedAt = null;
                                return undefined;
                            }
                            if (pausing || !breakpointsActive) return undefined;
                            if (bp.condition) {
                                var c = frame.eval(bp.condition);
                                if (!c || !("return" in c) || !truthy(c.return)) return undefined;
                            }
                            return pause(frame, "other", bp.id);
                        }
                    };
                }
                // }}}

                dbg.onNewScript = function(script) {
                    if (script.source) newSources.push(script.source);

                    var ids = Object.keys(breakpoints);
                    if (!ids.length || !script.url) return;
                    var scripts = null;
                    for (var i = 0; i < ids.length; i++) {
                        var bp = breakpoints[ids[i]];
                        if (bp.source ? bp.source !== script.source : !matches(bp, script.url)) continue;
                        if (!scripts) scripts = dbg.findScripts({ source: script.source });
                        var place = applyBreakpoint(bp, scripts);
                        if (place) resolved.push({ id: bp.id, source: place.source, line: place.line, column: place.column });
                    }
                };

                dbg.onDebuggerStatement = function(frame) {
                    if (!breakpointsActive) return undefined;
                    return pause(frame, "other");
                };

                dbg.onExceptionUnwind = function(frame, value) {
                    if (!frame.script) return undefined;

                    /* Only when the exception leaves the outermost frame : nobody caught it.
                       Async functions and generators turn it into a rejection. */
                    var uncaught = frame.older === null && !frame.script.isAsyncFunction &&
                                   !frame.script.isGeneratorFunction;

                    if (uncaught && !pausing) {
                        if (exceptions.length >= 100) exceptions.shift();
                        var loc = frame.script.getOffsetLocation(frame.offset);
                        exceptions.push({
                            value: value,
                            url: frame.script.url,
                            line: loc.lineNumber,
                            column: loc.columnNumber,
                            timestamp: Date.now()
                        });
                    }

                    /* "all" : where it's thrown, not again in each frame it leaves */
                    if (pauseOnExceptions == "all" && value !== lastException) {
                        lastException = value;
                        return pause(frame, "exception", "", value, true);
                    }
                    if (pauseOnExceptions == "uncaught" && uncaught) {
                        return pause(frame, "exception", "", value, true);
                    }
                    return undefined;
                };

                // {{{ Scopes of a paused frame
                function variables(env, rec) {
                    var names = [];
                    try {
                        names = env.names();
                    } catch (e) {}
                    for (var i = 0; i < names.length; i++) {
                        /* An inner scope shadows the outer ones. DevTools doesn't show |arguments|. */
                        if (rec.names.indexOf(names[i]) != -1 || (names[i] == "arguments" && env.calleeScript)) continue;
                        var v;
                        try {
                            v = env.getVariable(names[i]);
                        } catch (e) {
                            v = undefined;
                        }
                        /* {optimizedOut}, {uninitialized}, {missingArguments} : no value */
                        if (v !== null && typeof v == "object" && typeof v.unsafeDereference != "function") {
                            v = undefined;
                        }
                        rec.names.push(names[i]);
                        rec.values.push(deref(v));
                    }
                }

                /*
                    The scopes as DevTools shows them : the lexical scope of a function body and
                    the one of its vars are part of its "Local" scope, its own name isn't shown
                */
                function scopesOf(frame) {
                    var out = [];
                    var env;
                    try {
                        env = frame.environment;
                    } catch (e) {
                        return out;
                    }
                    var sawFunction = false;
                    var carry = null;
                    for (; env; env = env.parent) {
                        var kind = "";
                        try {
                            kind = env.scopeKind || "";
                        } catch (e) {}

                        if (kind == "named lambda" || kind == "strict named lambda") continue;

                        var rec = carry || { type: "block", name: "", names: [], values: [], object: undefined };
                        carry = null;

                        if (env.type == "object" || env.type == "with") {
                            if (rec.names.length) out.push(rec);
                            out.push({ type: env.parent === null ? "global" : "with", name: "", names: [], values: [],
                                       object: deref(env.object) });
                            continue;
                        }

                        variables(env, rec);

                        if (kind == "function lexical" || kind == "function body var") {
                            /* With the function scope that follows */
                            carry = rec;
                            continue;
                        }
                        if (env.calleeScript) {
                            rec.type = sawFunction ? "closure" : "local";
                            rec.name = env.calleeScript.displayName || "";
                            sawFunction = true;
                        } else if (kind == "catch") {
                            rec.type = "catch";
                        } else if (kind == "module") {
                            rec.type = "module";
                        } else if (kind == "eval" || kind == "strict eval") {
                            rec.type = "eval";
                        } else if (env.parent && env.parent.parent === null && env.parent.type == "object") {
                            rec.type = "script";
                        } else if (sawFunction) {
                            rec.type = "closure";
                        }
                        out.push(rec);
                    }
                    if (carry && carry.names.length) out.push(carry);
                    return out;
                }
                // }}}

                var api = {
                    /* What the hooks queued : {sources, exceptions, resolved} */
                    drain: function() {
                        var ret = { sources: newSources, exceptions: [], resolved: resolved };
                        for (var i = 0; i < exceptions.length; i++) {
                            var e = exceptions[i];
                            ret.exceptions.push({
                                error: deref(e.value),
                                url: e.url, line: e.line, column: e.column, timestamp: e.timestamp
                            });
                        }
                        newSources = [];
                        exceptions = [];
                        resolved = [];
                        return ret;
                    },
                    allSources: function() {
                        if (typeof dbg.findSources == "function") return dbg.findSources();
                        var all = [];
                        var scripts = dbg.findScripts();
                        for (var i = 0; i < scripts.length; i++) {
                            if (all.indexOf(scripts[i].source) == -1) all.push(scripts[i].source);
                        }
                        return all;
                    },
                    text: function(source) {
                        return source.text;
                    },
                    url: function(source) {
                        return source.url || "";
                    },
                    introductionType: function(source) {
                        return source.introductionType || "";
                    },
                    /*
                        The function that contains a place (from 1) of |url| : the innermost
                        script that starts before it. {name, line, column} of its start.
                    */
                    functionAt: function(url, line, column) {
                        var scripts;
                        try {
                            scripts = dbg.findScripts({ url: url, line: line });
                        } catch (e) {
                            return null;
                        }
                        var best = null;
                        for (var i = 0; i < scripts.length; i++) {
                            var s = scripts[i];
                            if (s.startLine > line || (s.startLine == line && s.startColumn > column)) continue;
                            if (!best || s.startLine > best.startLine ||
                                (s.startLine == best.startLine && s.startColumn > best.startColumn)) {
                                best = s;
                            }
                        }
                        if (!best) return null;
                        return { name: best.displayName || "", line: best.startLine, column: best.startColumn };
                    },
                    functionLocation: function(fn) {
                        try {
                            var g = dbg.getDebuggees()[0];
                            var s = g.makeDebuggeeValue(fn).script;
                            if (!s) return null;
                            return { url: s.url, line: s.startLine, column: s.startColumn || 0 };
                        } catch (e) {
                            return null;
                        }
                    },

                    // {{{ Pause
                    /* fn(reason, hitBreakpoints, data, hasData) -> action : the loop of a pause */
                    setPump: function(fn, base) {
                        pump = dbg.getDebuggees()[0].makeDebuggeeValue(fn);
                        appBase = base || "";
                    },
                    setActive: function(on) {
                        active = !!on;
                        if (!active) {
                            for (var id in breakpoints) api.removeBreakpoint(id);
                            pauseOnExceptions = "none";
                            breakpointsActive = true;
                            skipAll = false;
                            clearSteps();
                        }
                    },
                    setBreakpointsActive: function(on) {
                        breakpointsActive = !!on;
                    },
                    setSkipAllPauses: function(on) {
                        skipAll = !!on;
                    },
                    setPauseOnExceptions: function(state) {
                        pauseOnExceptions = state;
                        lastException = undefined;
                    },
                    /* At the next JS that runs */
                    requestPause: function() {
                        dbg.onEnterFrame = function(frame) {
                            if (pausing || remote.dispatching || isOwnScript(frame.script)) return undefined;
                            dbg.onEnterFrame = undefined;
                            return pause(frame, "other");
                        };
                    },
                    cancelPauseRequest: function() {
                        if (!pausing) dbg.onEnterFrame = undefined;
                    },
                    /* The frames of the pause, the youngest first */
                    frames: function() {
                        var out = [];
                        if (!pausedFrames) return out;
                        for (var i = 0; i < pausedFrames.length; i++) {
                            var f = pausedFrames[i];
                            var loc = f.script.getOffsetLocation(f.offset);
                            var callee = null;
                            try {
                                callee = f.callee;
                            } catch (e) {}
                            var thisValue;
                            try {
                                thisValue = deref(f.this);
                            } catch (e) {}
                            out.push({
                                name: callee ? (callee.displayName || callee.name || "") : "",
                                source: f.script.source,
                                url: f.script.url || "",
                                line: loc.lineNumber,
                                column: loc.columnNumber,
                                startLine: f.script.startLine,
                                startColumn: f.script.startColumn,
                                thisValue: thisValue,
                                scopes: scopesOf(f)
                            });
                        }
                        return out;
                    },
                    /* {value} or {exception} : |bindings| (the command line API) are visible to it */
                    evalInFrame: function(index, expression, bindings) {
                        var f = pausedFrames && pausedFrames[index];
                        if (!f || !f.onStack) return { exception: new Error("The frame isn't paused anymore") };
                        var c;
                        if (bindings) {
                            var g = dbg.getDebuggees()[0];
                            var b = {};
                            var keys = Object.keys(bindings);
                            for (var i = 0; i < keys.length; i++) b[keys[i]] = g.makeDebuggeeValue(bindings[keys[i]]);
                            c = f.evalWithBindings(expression, b);
                        } else {
                            c = f.eval(expression);
                        }
                        if (!c) return { exception: new Error("Terminated") };
                        if ("throw" in c) return { exception: deref(c.throw), threw: true };
                        return { value: deref(c.return) };
                    },
                    // }}}

                    // {{{ Breakpoints
                    /* {id, url | urlRegex, line, column, condition} (lines and columns from 1) -> [places] */
                    setBreakpoint: function(spec) {
                        var bp = {
                            source: spec.source,
                            id: spec.id, url: spec.url != null ? String(spec.url) : null,
                            urlRegex: spec.urlRegex != null ? String(spec.urlRegex) : null,
                            line: spec.line, column: spec.column != null ? spec.column : null,
                            condition: spec.condition ? String(spec.condition) : "",
                            places: []
                        };
                        bp.handler = makeHandler(bp);
                        breakpoints[bp.id] = bp;

                        var scripts = [];
                        var all = dbg.findScripts();
                        for (var i = 0; i < all.length; i++) {
                            if (bp.source ? all[i].source === bp.source : matches(bp, all[i].url)) scripts.push(all[i]);
                        }
                        var places = [];
                        var lists = scriptsBySource(scripts);
                        for (var j = 0; j < lists.length; j++) {
                            var place = applyBreakpoint(bp, lists[j]);
                            if (place) places.push(place);
                        }
                        return places;
                    },
                    removeBreakpoint: function(id) {
                        var bp = breakpoints[id];
                        if (!bp) return;
                        for (var i = 0; i < bp.places.length; i++) {
                            try {
                                bp.places[i].script.clearBreakpoint(bp.handler, bp.places[i].offset);
                            } catch (e) {}
                        }
                        delete breakpoints[id];
                    },
                    /* [{line, column}] of |source| between two lines (from 1) */
                    possibleBreakpoints: function(source, startLine, endLine) {
                        var out = [];
                        var scripts = dbg.findScripts({ source: source });
                        for (var i = 0; i < scripts.length; i++) {
                            var s = scripts[i];
                            if (s.startLine + s.lineCount < startLine || s.startLine > endLine) continue;
                            var places = s.getPossibleBreakpoints({ minLine: startLine, maxLine: endLine + 1 });
                            for (var j = 0; j < places.length; j++) {
                                if (places[j].lineNumber > endLine) continue;
                                out.push({ line: places[j].lineNumber, column: places[j].columnNumber });
                            }
                        }
                        return out;
                    }
                    // }}}
                };

                remote.setDebuggerApi(api);
            }, this);
        } catch (e) {
            nativeConsole.log("[DevTools] the Debugger API isn't available : " + e);
        }
    }

    setDebuggerApi(api) {
        this.debuggerApi = api;
        /* Pausing needs to handle the protocol without the loop (WebSocketServer.pump()) */
        if (this.server && typeof this.server.pump == "function") {
            api.setPump((reason, hits, data, hasData) => this.pauseLoop(reason, hits, data, hasData), appBase);
        }
    }

    // {{{ Pause
    /*
        Called by a hook of the debugger (breakpoint, step, debugger statement,
        exception) : the application stays where it is, in the middle of its JS,
        and only the sockets of the clients are handled until one of them
        resumes. Returns what to do then : "resume", "stepOver", "stepInto" or
        "stepOut".
    */
    pauseLoop(reason, hits, data, hasData) {
        if (this.paused || !this.clients.size) return "resume";

        const debuggers = [...this.clients].filter(c => c.enabled.has("Debugger"));
        if (!debuggers.length) return "resume";

        /* continueToLocation : reached, or not */
        if (this.continueBreakpoint) {
            this.debuggerApi.removeBreakpoint(this.continueBreakpoint);
            this.continueBreakpoint = null;
        }

        /* The script of the frame may be new */
        this.drainDebugger();

        const frames = this.debuggerApi.frames();
        const paused = { frames, action: null };
        this.paused = paused;

        const params = {
            callFrames: frames.map((f, i) => this.pausedFrame(f, i)).filter(f => f),
            reason: reason || "other",
            hitBreakpoints: hits ? [hits] : []
        };
        if (hasData) {
            params.data = this.remote(data, "backtrace", true);
            params.reason = "exception";
        }
        this.emit("Debugger.paused", params, "Debugger");

        /* What the client sent after its last step, before this pause */
        this.flushDeferred();

        if (typeof document != "undefined" && document.inFrame) {
            this.reportLog("Paused during a frame of nidium (a requestAnimationFrame callback, the layout or a paint) : " +
                           "the window isn't drawn until it resumes, and adding or removing canvases from here may break the frame",
                           "warning");
        }

        const title = this.setPausedTitle(true);
        try {
            /* A client that goes resumes the application, as with Chrome */
            while (!paused.action && this.clients.size &&
                   [...this.clients].some(c => c.enabled.has("Debugger"))) {
                this.server.pump(100);
                if (typeof window != "undefined" && typeof window.keepResponsive == "function") {
                    window.keepResponsive();
                }
            }
        } finally {
            this.setPausedTitle(false, title);
            this.paused = null;
            this.objects.releaseGroup("backtrace");
            this.emit("Debugger.resumed", {}, "Debugger");
            /* Not paused again by then : handled by the loop */
            if (this.deferred.length) setTimeout(() => this.flushDeferred(), 0);
        }

        return paused.action || "resume";
    }

    flushDeferred() {
        while (this.deferred.length && !(this.paused && this.paused.action)) {
            const [client, data] = this.deferred.shift();
            if (this.clients.has(client)) this.dispatch(client, data);
        }
    }

    /* The title of the window tells the application is paused (the window isn't drawn meanwhile) */
    setPausedTitle(paused, previous) {
        if (typeof window == "undefined" || typeof window.keepResponsive != "function") return undefined;
        try {
            if (paused) {
                const title = window.title;
                window.title = (title ? title + " " : "") + "(paused in the debugger)";
                return title;
            }
            window.title = previous || "";
        } catch (e) {
            /* No window */
        }
        return undefined;
    }

    /* A CallFrame of the protocol, from what the debugger gives */
    pausedFrame(f, index) {
        if (f.source) this.onNewSource(f.source);
        const scriptId = f.source ? this.scriptIdBySource.get(f.source) : undefined;
        if (!scriptId) return null;

        const location = { scriptId, lineNumber: f.line - 1, columnNumber: Math.max(0, f.column - 1) };
        const scopeChain = f.scopes.map(scope => {
            let object = scope.object;
            if (scope.type != "global" && scope.type != "with") {
                object = Object.create(null);
                scope.names.forEach((name, i) => { object[name] = scope.values[i]; });
            }
            const ret = { type: scope.type, object: this.remote(object, "backtrace") };
            if (scope.name) ret.name = scope.name;
            /* Only the description : "Global", "Local"... are shown by DevTools */
            if (scope.type != "global") ret.object.description = "Object";
            return ret;
        });

        return {
            callFrameId: "nidium-frame:" + index,
            functionName: f.name || "",
            functionLocation: { scriptId, lineNumber: f.startLine - 1, columnNumber: Math.max(0, f.startColumn - 1) },
            location,
            url: this.scripts.get(scriptId).url,
            scopeChain,
            this: this.remote(f.thisValue, "backtrace"),
            canBeRestarted: false
        };
    }

    frameIndex(callFrameId) {
        const m = /^nidium-frame:(\d+)$/.exec(String(callFrameId));
        if (!this.paused || !m || +m[1] >= this.paused.frames.length) throw new Error("Invalid call frame id");
        return +m[1];
    }

    /* Ends the pause with |action| (resume, stepOver...) */
    resumeWith(action) {
        if (!this.paused) throw new Error("Can only perform operation while paused.");
        this.paused.action = action;
        return {};
    }

    /* [{id, ...}] -> the locations of the protocol */
    breakpointLocations(places) {
        const locations = [];
        for (const place of places) {
            this.onNewSource(place.source);
            const scriptId = this.scriptIdBySource.get(place.source);
            if (!scriptId) continue;
            locations.push({ scriptId, lineNumber: place.line - 1, columnNumber: Math.max(0, place.column - 1) });
        }
        return locations;
    }

    /* While paused, the tree of the canvases may be in the middle of a frame : only reading it is safe */
    refusedWhilePaused(method) {
        return /^(Overlay|Input|Emulation)\./.test(method) ||
               /^DOM\.(set|remove|move|copy|undo|redo|focus)/.test(method) ||
               /^CSS\.(set|add|create)/.test(method) ||
               /^Page\.(reload|navigate)/.test(method) ||
               /^Nidium\./.test(method);
    }
    // }}}

    onNewSource(source) {
        if (this.scriptIdBySource.has(source)) return;

        const rawURL = this.debuggerApi ? this.debuggerApi.url(source) : "";
        const intro = this.debuggerApi ? this.debuggerApi.introductionType(source) : "";
        /* Code given to eval() and VM.run() : not a file */
        if (!rawURL || intro == "eval" || intro == "debugger eval" || rawURL == "debugger eval code" ||
            / > eval$/.test(rawURL) || rawURL == "VM.run()" ||
            rawURL.startsWith("Debugger.run")) {
            return;
        }

        const url = toURL(rawURL);
        const scriptId = String(this.nextScriptId++);

        this.scriptIdBySource.set(source, scriptId);
        this.scripts.set(scriptId, { source, url });
        if (!this.scriptIdByURL.has(url)) this.scriptIdByURL.set(url, scriptId);

        for (const c of this.clients) {
            if (c.enabled.has("Debugger")) this.sendScriptParsed(c, scriptId);
        }
    }

    sendScriptParsed(client, scriptId) {
        const script = this.scripts.get(scriptId);
        if (!script.text) {
            script.text = String(this.debuggerApi.text(script.source) || "");
            const lines = script.text.split("\n");
            script.endLine = lines.length - 1;
            script.endColumn = lines[lines.length - 1].length;
            const sfc = /^\/\/# sourceURL=(nidium-sfc:\/\/\/[^\s]+)$/m.exec(script.text);
            if (sfc) script.componentURL = sfc[1];
        }

        this.emitTo(client, "Debugger.scriptParsed", {
            scriptId,
            url: script.url,
            nidiumComponent: script.componentURL,
            startLine: 0,
            startColumn: 0,
            endLine: script.endLine,
            endColumn: script.endColumn,
            executionContextId: CONTEXT_ID,
            hash: "",
            executionContextAuxData: { isDefault: true, type: "default", frameId: FRAME_ID },
            isLiveEdit: false,
            sourceMapURL: "",
            hasSourceURL: false,
            isModule: /\.mjs$/.test(script.url),
            length: script.text.length,
            scriptLanguage: "JavaScript",
            embedderName: script.url
        });
    }
    // }}}

    // {{{ Command line API
    /* $0, $_, $(), copy()... : defined on the global for the time of an evaluation */
    withCommandLineAPI(fn) {
        const api = {
            $0: this.inspectedNodes[0],
            $1: this.inspectedNodes[1],
            $2: this.inspectedNodes[2],
            $3: this.inspectedNodes[3],
            $4: this.inspectedNodes[4],
            $_: this.lastResult,
            $: (id) => document.getElementById(String(id).replace(/^#/, "")),
            $$: (tag) => Array.from(document.getElementsByTagName(String(tag)) || []),
            copy: (value) => document.setPasteBuffer(typeof value == "string" ? value : JSON.stringify(value, null, 2)),
            inspect: (value) => this.inspect(value),
            keys: (o) => Object.keys(o),
            values: (o) => Object.values(o),
            clear: () => console.clear(),
            dir: (...a) => console.dir(...a),
            table: (...a) => console.table(...a)
        };

        const installed = [];
        for (const name of Object.keys(api)) {
            if (name in globalThis) continue;
            try {
                Object.defineProperty(globalThis, name, { value: api[name], configurable: true, writable: true });
                installed.push(name);
            } catch (e) {}
        }

        try {
            return fn();
        } finally {
            for (const name of installed) delete globalThis[name];
        }
    }

    inspect(value) {
        if (isElement(value)) {
            const id = this.nodeId(value);
            this.emit("Overlay.inspectNodeRequested", { backendNodeId: id });
            return;
        }
        this.emit("Runtime.inspectRequested", { object: this.remote(value, "console", true), hints: {} });
    }
    // }}}

    // {{{ Evaluation
    evaluate(params) {
        const group = params.objectGroup || "default";
        const expression = String(params.expression || "");

        if (params.throwOnSideEffect && !looksSideEffectFree(expression)) {
            const e = new EvalError("Possible side-effect in debug-evaluate");
            return { result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group) };
        }

        let value;
        let awaitPromise = !!params.awaitPromise;
        try {
            const run = () => {
                try {
                    return globalEval(expression);
                } catch (e) {
                    /* Top level await */
                    if (e instanceof SyntaxError && /\bawait\b/.test(expression)) {
                        awaitPromise = true;
                        return globalEval(`(async () => (${expression}))()`);
                    }
                    throw e;
                }
            };
            value = params.includeCommandLineAPI ? this.withCommandLineAPI(run) : run();
        } catch (e) {
            return { result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group) };
        }

        return this.result(value, params, group, awaitPromise);
    }

    result(value, params, group, awaitPromise) {
        const wrap = (v) => {
            if (group == "console" && !params.silent) this.lastResult = v;
            return { result: params.returnByValue ? this.byValue(v) : this.remote(v, group, !!params.generatePreview) };
        };

        if (awaitPromise && value && typeof value.then == "function") {
            return Promise.resolve(value).then(wrap,
                e => ({ result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group, "Uncaught (in promise)") }));
        }

        return wrap(value);
    }

    callFunctionOn(params) {
        const group = params.objectGroup || "default";
        const target = params.objectId ? this.objects.get(params.objectId) : globalThis;
        const args = (params.arguments || []).map(a => {
            if ("objectId" in a) return this.objects.get(a.objectId);
            if ("unserializableValue" in a) return parseUnserializable(a.unserializableValue);
            return a.value;
        });

        let value;
        try {
            const fn = globalEval("(" + params.functionDeclaration + ")");
            value = fn.apply(target, args);
        } catch (e) {
            return { result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group) };
        }

        return this.result(value, params, group, !!params.awaitPromise);
    }
    // }}}

    // {{{ DOM
    nodeId(canvas) {
        return canvas.idx + NODE_ID_OFFSET;
    }

    canvasFor(params) {
        if (params.objectId) {
            const obj = this.objects.get(params.objectId);
            if (!isElement(obj)) throw new Error("Not a node");
            return obj;
        }
        const id = params.nodeId || params.backendNodeId;
        if (id == DOCUMENT_NODE_ID) return document.canvas;
        const canvas = document.getCanvasByIdx(id - NODE_ID_OFFSET);
        if (!canvas) throw new Error("No node with given id found");
        return canvas;
    }

    children(canvas) {
        let list;
        try {
            list = canvas.getChildren() || [];
        } catch (e) {
            return [];
        }
        return list.filter(c => !c.__devtoolsOverlay);
    }

    nodeType(canvas) {
        const t = canvas.nodeType;
        return typeof t == "number" ? t : 1;
    }

    nodeName(canvas) {
        if (canvas === document.canvas) return "application";
        let name = canvas.tagName;
        if (typeof name != "string" || !name) name = "canvas";
        return name.toLowerCase();
    }

    nodeLabel(canvas) {
        const type = this.nodeType(canvas);
        if (type == 3) return "#text";
        let label = this.nodeName(canvas);
        const id = canvas.id;
        if (id && typeof id == "string") label += "#" + id;
        const cls = canvas.attributes && canvas.attributes.class;
        if (cls && typeof cls == "string") label += "." + cls.trim().split(/\s+/).join(".");
        return label;
    }

    attributesOf(canvas) {
        const out = [];
        const seen = new Set();
        const attrs = canvas.attributes;

        if (attrs && typeof attrs == "object") {
            for (const name of Object.keys(attrs)) {
                const v = attrs[name];
                if (v === undefined || v === null || typeof v == "function") continue;
                seen.add(name);
                out.push(name, typeof v == "object" ? formatStyleValue(v) : String(v));
            }
        }

        if (!seen.has("id") && canvas.id && typeof canvas.id == "string") {
            out.push("id", canvas.id);
        }

        return out;
    }

    describeNode(client, canvas, depth) {
        const nodeId = this.nodeId(canvas);
        const type = this.nodeType(canvas);
        const kids = type == 1 ? this.children(canvas) : [];
        const name = this.nodeName(canvas);

        const node = {
            nodeId,
            backendNodeId: nodeId,
            nodeType: type,
            nodeName: type == 3 ? "#text" : type == 8 ? "#comment" : name.toUpperCase(),
            localName: type == 1 ? name : "",
            nodeValue: type == 3 || type == 8 ? String(canvas.nodeValue || "") : "",
            childNodeCount: kids.length
        };

        if (type == 1) node.attributes = this.attributesOf(canvas);

        if (type == 3) this.watchTextNode(canvas);

        if (client && !client.known.has(nodeId)) client.known.set(nodeId, null);

        if (type == 1 && (depth == -1 || depth > 0 || (kids.length == 1 && this.nodeType(kids[0]) == 3))) {
            node.children = kids.map(k => this.describeNode(client, k, depth == -1 ? -1 : Math.max(0, depth - 1)));
            if (client) client.known.set(nodeId, kids.map(k => this.nodeId(k)));
        }

        return node;
    }

    getDocument(client, depth) {
        client.known = new Map();
        client.known.set(DOCUMENT_NODE_ID, [this.nodeId(document.canvas)]);
        this.installMutations();

        return {
            nodeId: DOCUMENT_NODE_ID,
            backendNodeId: DOCUMENT_NODE_ID,
            nodeType: 9,
            nodeName: "#document",
            localName: "",
            nodeValue: "",
            childNodeCount: 1,
            children: [this.describeNode(client, document.canvas, depth == -1 ? -1 : Math.max(0, depth - 1))],
            documentURL: this.appURL(),
            baseURL: this.appURL(),
            xmlVersion: "",
            compatibilityMode: "NoQuirksMode",
            frameId: FRAME_ID
        };
    }

    /* Sends the children of |canvas| to |client| (DOM.setChildNodes) */
    pushChildren(client, canvas, depth = 1) {
        const nodeId = this.nodeId(canvas);
        const kids = this.children(canvas);
        const nodes = kids.map(k => this.describeNode(client, k, depth == -1 ? -1 : Math.max(0, depth - 1)));
        client.known.set(nodeId, kids.map(k => this.nodeId(k)));
        this.emitTo(client, "DOM.setChildNodes", { parentId: nodeId, nodes });
    }

    /* Makes |canvas| known to |client| : the children of each of its ancestors */
    pushPath(client, canvas) {
        if (!client.known.has(DOCUMENT_NODE_ID)) return 0;

        const path = [];
        for (let c = canvas; c; c = c.getParent()) {
            path.unshift(c);
            if (c === document.canvas) break;
        }
        if (path[0] !== document.canvas) return 0;

        for (let i = 0; i < path.length - 1; i++) {
            if (!client.known.get(this.nodeId(path[i]))) this.pushChildren(client, path[i]);
        }

        return this.nodeId(canvas);
    }

    watchTextNode(canvas) {
        if (this.watchedTextNodes.has(canvas) || typeof canvas.on != "function") return;
        this.watchedTextNodes.add(canvas);

        canvas.on("nodeValueChanged", () => {
            const nodeId = this.nodeId(canvas);
            for (const c of this.clients) {
                if (c.known.has(nodeId)) {
                    this.emitTo(c, "DOM.characterDataModified", { nodeId, characterData: String(canvas.nodeValue || "") });
                }
            }
        });
    }

    /* Canvases added and removed : DevTools updates its tree */
    installMutations() {
        if (this.mutationsInstalled) return;
        this.mutationsInstalled = true;

        const self = this;
        const proto = Canvas.prototype;

        for (const name of ["add", "insertBefore", "insertAfter", "removeFromParent"]) {
            const original = proto[name];
            if (typeof original != "function") continue;

            proto[name] = function(child, ...rest) {
                if (self.clients.size) {
                    if (name == "removeFromParent") {
                        self.markDirty(this.getParent());
                    } else {
                        self.markDirty(name == "add" ? this : this.getParent());
                        if (child && typeof child.getParent == "function") self.markDirty(child.getParent());
                    }
                }
                return original.call(this, child, ...rest);
            };
        }
    }

    markDirty(canvas) {
        if (!canvas || canvas.__devtoolsOverlay) return;
        this.dirtyParents.add(canvas);
        if (!this.flushTimer) {
            this.flushTimer = setTimeout(() => this.flushMutations(), 30);
        }
    }

    flushMutations() {
        this.flushTimer = null;
        const parents = Array.from(this.dirtyParents);
        this.dirtyParents.clear();

        for (const client of this.clients) {
            for (const parent of parents) {
                const parentId = this.nodeId(parent);
                if (!client.known.has(parentId)) continue;

                const old = client.known.get(parentId);
                const kids = this.children(parent);

                if (!old) {
                    this.emitTo(client, "DOM.childNodeCountUpdated", { nodeId: parentId, childNodeCount: kids.length });
                    continue;
                }

                const cur = kids.map(k => this.nodeId(k));
                const curSet = new Set(cur);
                const oldSet = new Set(old);

                for (const id of old) {
                    if (!curSet.has(id)) {
                        this.emitTo(client, "DOM.childNodeRemoved", { parentNodeId: parentId, nodeId: id });
                        client.known.delete(id);
                    }
                }

                cur.forEach((id, i) => {
                    if (oldSet.has(id)) return;
                    this.emitTo(client, "DOM.childNodeInserted", {
                        parentNodeId: parentId,
                        previousNodeId: i > 0 ? cur[i - 1] : 0,
                        node: this.describeNode(client, kids[i], 0)
                    });
                });

                client.known.set(parentId, cur);
            }
        }
    }

    boxModel(canvas) {
        const d = canvas.getDimensions();
        if (!d || isNaN(d.width)) throw new Error("Could not compute box model.");

        const n = (v) => Number(v) || 0;
        const x = d.aleft, y = d.atop, w = d.width, h = d.height;
        const pad = [n(canvas.paddingTop), n(canvas.paddingRight), n(canvas.paddingBottom), n(canvas.paddingLeft)];
        const mar = [n(canvas.marginTop), n(canvas.marginRight), n(canvas.marginBottom), n(canvas.marginLeft)];
        const quad = (l, t, r, b) => [l, t, r, t, r, b, l, b];

        return {
            x, y, w, h, pad, mar,
            model: {
                content: quad(x + pad[3], y + pad[0], x + w - pad[1], y + h - pad[2]),
                padding: quad(x, y, x + w, y + h),
                border: quad(x, y, x + w, y + h),
                margin: quad(x - mar[3], y - mar[0], x + w + mar[1], y + h + mar[2]),
                width: w,
                height: h
            }
        };
    }

    /* The deepest canvas under (x, y), in window coordinates */
    nodeAt(x, y) {
        const hit = (canvas) => {
            if (canvas.__devtoolsOverlay || canvas.visible === false) return null;
            let d;
            try {
                d = canvas.getDimensions();
            } catch (e) {
                return null;
            }
            if (!d || isNaN(d.width)) return null;

            const kids = this.children(canvas);
            for (let i = kids.length - 1; i >= 0; i--) {
                const r = hit(kids[i]);
                if (r) return r;
            }

            const inside = x >= d.aleft && y >= d.atop && x < d.aleft + d.width && y < d.atop + d.height;
            return inside && this.nodeType(canvas) == 1 ? canvas : null;
        };

        return hit(document.canvas) || document.canvas;
    }

    search(query) {
        query = String(query || "").trim().toLowerCase();
        const results = [];
        if (!query) return results;

        const walk = (canvas) => {
            const type = this.nodeType(canvas);
            let text = type == 3 ? String(canvas.nodeValue || "") : "<" + this.nodeName(canvas) + " " + this.attributesOf(canvas).join(" ");
            if (text.toLowerCase().indexOf(query.replace(/^[<#.]/, "")) != -1) results.push(canvas);
            for (const k of this.children(canvas)) walk(k);
        };
        walk(document.canvas);

        return results;
    }

    setAttribute(canvas, name, value) {
        if (!canvas.attributes || typeof canvas.attributes != "object") canvas.attributes = {};

        if (name == "style" && typeof canvas.processInlineStyle == "function") {
            canvas.processInlineStyle(value);
            this.inlineStyles.delete(this.nodeId(canvas));
        } else if (name == "class" && typeof canvas.processClasses == "function") {
            canvas.processClasses(value);
        } else if (name == "id") {
            canvas.id = value;
        } else if (typeof canvas.setAttribute == "function") {
            canvas.setAttribute(name, value);
        } else {
            canvas[name] = value;
        }

        canvas.attributes[name] = value;
        this.emit("DOM.attributeModified", { nodeId: this.nodeId(canvas), name, value: String(value) }, "DOM");
    }

    outerNML(canvas, depth = 0) {
        const type = this.nodeType(canvas);
        if (type == 3) return String(canvas.nodeValue || "");
        if (type == 8) return `<!--${canvas.nodeValue || ""}-->`;

        const name = this.nodeName(canvas);
        const attrs = this.attributesOf(canvas);
        let s = "<" + name;
        for (let i = 0; i < attrs.length; i += 2) s += ` ${attrs[i]}="${attrs[i + 1].replace(/"/g, "&quot;")}"`;
        const kids = this.children(canvas);
        if (!kids.length) return s + "></" + name + ">";

        return s + ">" + kids.map(k => this.outerNML(k, depth + 1)).join("") + "</" + name + ">";
    }

    appURL() {
        let path = "";
        try {
            /* The first argument that isn't an option (--inspect can come before it). The
               server gives the script first, the frontend the executable. */
            const args = process.argv || [];
            path = (typeof window == "undefined" ? args : args.slice(1)).find(a => a && a[0] != "-");
        } catch (e) {}
        if (!path) return "embed://default.nml";
        if (/^[a-z]+:\/\//.test(path)) return path;
        if (!/^([a-zA-Z]:)?[\/\\]/.test(path)) {
            try {
                path = process.cwd().replace(/\/?$/, "/") + path;
            } catch (e) {}
        }
        return toURL(path);
    }
    // }}}

    // {{{ Overlay
    overlayCanvas() {
        const root = document.canvas;
        const d = root.getDimensions(true);
        const w = Math.max(1, Math.round(d.width || root.width || 1));
        const h = Math.max(1, Math.round(d.height || root.height || 1));

        if (!this.overlay) {
            const ov = new Canvas(w, h);
            ov.__devtoolsOverlay = true;
            ov.position = "absolute";
            ov.left = 0;
            ov.top = 0;
            ov.pointerEvents = false;
            ov.onmousemove = (e) => {
                if (!this.inspectMode) return;
                const node = this.nodeAt(e.x, e.y);
                this.drawHighlight(node, this.inspectConfig);
                this.emit("Overlay.nodeHighlightRequested", { nodeId: this.nodeId(node) }, "Overlay");
            };
            ov.onmousedown = (e) => {
                if (!this.inspectMode) return;
                const node = this.nodeAt(e.x, e.y);
                this.emit("Overlay.inspectNodeRequested", { backendNodeId: this.nodeId(node) }, "Overlay");
                this.setInspectMode(false);
            };
            root.add(ov);
            this.overlay = ov;
        } else if (this.overlay.width != w || this.overlay.height != h) {
            this.overlay.width = w;
            this.overlay.height = h;
        }

        this.overlay.bringToFront();
        return this.overlay;
    }

    hideHighlight() {
        if (!this.overlay) return;
        this.overlay.getContext("2d").clearRect(0, 0, this.overlay.width, this.overlay.height);
        if (!this.inspectMode) this.overlay.hide();
    }

    drawHighlight(canvas, config = {}) {
        const ov = this.overlayCanvas();
        const ctx = ov.getContext("2d");
        ctx.clearRect(0, 0, ov.width, ov.height);
        ov.show();

        if (!canvas || canvas === document.canvas && this.inspectMode && false) return;

        let box;
        try {
            box = this.boxModel(canvas);
        } catch (e) {
            return;
        }

        const color = (c, def) => c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a === undefined ? 1 : c.a})` : def;
        const { x, y, w, h, pad, mar } = box;

        /* Margin, padding, then content (the colors of Chrome) */
        ctx.fillStyle = color(config.marginColor, "rgba(246, 178, 107, 0.66)");
        ctx.fillRect(x - mar[3], y - mar[0], w + mar[3] + mar[1], mar[0]);
        ctx.fillRect(x - mar[3], y + h, w + mar[3] + mar[1], mar[2]);
        ctx.fillRect(x - mar[3], y, mar[3], h);
        ctx.fillRect(x + w, y, mar[1], h);

        ctx.fillStyle = color(config.paddingColor, "rgba(147, 196, 125, 0.55)");
        ctx.fillRect(x, y, w, pad[0]);
        ctx.fillRect(x, y + h - pad[2], w, pad[2]);
        ctx.fillRect(x, y + pad[0], pad[3], h - pad[0] - pad[2]);
        ctx.fillRect(x + w - pad[1], y + pad[0], pad[1], h - pad[0] - pad[2]);

        ctx.fillStyle = color(config.contentColor, "rgba(111, 168, 220, 0.66)");
        ctx.fillRect(x + pad[3], y + pad[0], Math.max(0, w - pad[3] - pad[1]), Math.max(0, h - pad[0] - pad[2]));

        if (config.showInfo === false) return;

        /* The label : tag#id.class  width × height */
        const label = this.nodeLabel(canvas);
        const size = `${Math.round(w * 100) / 100} × ${Math.round(h * 100) / 100}`;
        ctx.fontSize = 12;
        const lw = ctx.measureText(label).width;
        const sw = ctx.measureText(size).width;
        const bw = lw + sw + 22, bh = 22;
        let bx = Math.max(2, Math.min(x, ov.width - bw - 2));
        let by = y + h + mar[2] + 6;
        if (by + bh > ov.height) by = Math.max(2, y - mar[0] - bh - 6);

        ctx.fillStyle = "rgba(255, 255, 255, 0.97)";
        ctx.strokeStyle = "rgba(0, 0, 0, 0.25)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#881280";
        ctx.fillText(label, bx + 8, by + bh / 2);
        ctx.fillStyle = "#555555";
        ctx.fillText(size, bx + 14 + lw, by + bh / 2);
    }

    setInspectMode(on, config) {
        this.inspectMode = !!on;
        this.inspectConfig = config || {};
        if (!this.overlay && !on) return;

        const ov = this.overlayCanvas();
        /* The overlay takes the mouse : the application doesn't get the clicks of the picker */
        ov.pointerEvents = this.inspectMode;
        if (this.inspectMode) {
            ov.show();
        } else {
            this.hideHighlight();
        }
    }
    // }}}

    // {{{ CSS
    styleNames(canvas) {
        const names = [];
        if (canvas.style && typeof canvas.style == "object") {
            for (const k in canvas.style) names.push(k);
        }
        return names.sort();
    }

    /* The names of the inline style of a node : style="..." and what DevTools set */
    inlineNames(canvas) {
        const nodeId = this.nodeId(canvas);
        if (!this.inlineStyles.has(nodeId)) {
            const names = [];
            const style = canvas.attributes && canvas.attributes.style;
            if (typeof style == "string") {
                const re = /([A-Za-z-]+)\s*:/g;
                let m;
                while ((m = re.exec(style))) {
                    const n = camelCase(m[1]);
                    if (names.indexOf(n) == -1) names.push(n);
                }
            }
            this.inlineStyles.set(nodeId, names);
        }
        return this.inlineStyles.get(nodeId);
    }

    cssStyle(props, styleSheetId) {
        let text = "";
        const cssProperties = [];

        for (const [name, value] of props) {
            const decl = `${name}: ${value};`;
            const p = { name, value, text: decl, disabled: false, implicit: false, parsedOk: true };
            if (styleSheetId) {
                p.range = { startLine: 0, startColumn: text.length, endLine: 0, endColumn: text.length + decl.length };
            }
            cssProperties.push(p);
            text += decl + " ";
        }
        text = text.trim();

        const style = { cssProperties, shorthandEntries: [] };
        if (styleSheetId) {
            style.styleSheetId = styleSheetId;
            style.cssText = text;
            style.range = { startLine: 0, startColumn: 0, endLine: 0, endColumn: text.length };
        }
        return style;
    }

    inlineStyle(client, canvas) {
        if (!canvas.style) return undefined;
        const nodeId = this.nodeId(canvas);
        const styleSheetId = "inline-" + nodeId;
        const props = this.inlineNames(canvas).map(n => [hyphen(n), formatStyleValue(canvas.style[n])]);

        if (client && !client.styleSheets) client.styleSheets = new Set();
        if (client && !client.styleSheets.has(styleSheetId)) {
            client.styleSheets.add(styleSheetId);
            this.emitTo(client, "CSS.styleSheetAdded", {
                header: {
                    styleSheetId, frameId: FRAME_ID, sourceURL: "", origin: "regular", title: "",
                    ownerNode: nodeId, disabled: false, isInline: true, isMutable: true, isConstructed: false,
                    startLine: 0, startColumn: 0, length: 0, endLine: 0, endColumn: 0, loadingFailed: false
                }
            });
        }

        return this.cssStyle(props, styleSheetId);
    }

    /* The NSS classes of the node, as rules that can't be edited */
    nssRules(canvas) {
        const rules = [];
        const cls = canvas.attributes && canvas.attributes.class;
        if (typeof cls != "string" || !cls.trim()) return rules;

        let nss = null;
        try {
            const s_ShadowRoot = require("../Symbols.js").ElementShadowRoot;
            const root = canvas.shadowRoot && canvas.getParent() ? canvas.getParent()[s_ShadowRoot] : canvas[s_ShadowRoot];
            nss = root && root.getNSS();
        } catch (e) {}
        if (!nss) return rules;

        for (const c of cls.trim().split(/\s+/)) {
            const def = nss[c];
            if (!def || typeof def != "object") continue;
            const props = Object.keys(def).map(k => [hyphen(k), formatStyleValue(def[k])]);
            rules.push({
                rule: {
                    selectorList: { selectors: [{ text: c }], text: c },
                    origin: "regular",
                    style: this.cssStyle(props, null)
                },
                matchingSelectors: [0]
            });
        }

        /* The last class wins : DevTools lists the strongest first */
        return rules;
    }

    computedStyle(canvas) {
        const out = [];
        const seen = new Set();
        const add = (name, value) => {
            if (seen.has(name)) return;
            seen.add(name);
            out.push({ name, value: String(value) });
        };

        try {
            const { w, h, pad, mar } = this.boxModel(canvas);
            add("width", w + "px");
            add("height", h + "px");
            ["top", "right", "bottom", "left"].forEach((side, i) => {
                add(`padding-${side}`, pad[i] + "px");
                add(`margin-${side}`, mar[i] + "px");
                add(`border-${side}-width`, "0px");
                add(`border-${side}-style`, "none");
            });
            add("box-sizing", "border-box");
            add("display", canvas.visible === false ? "none" : "flex");
        } catch (e) {}

        for (const n of this.styleNames(canvas)) {
            let v;
            try {
                v = canvas.style[n];
            } catch (e) {
                continue;
            }
            if (v === undefined || v === null || typeof v == "function") continue;
            add(hyphen(n), formatStyleValue(v));
        }

        return out;
    }

    setStyleText(client, styleSheetId, text) {
        const m = /^inline-(\d+)$/.exec(styleSheetId);
        if (!m) throw new Error("This style can't be edited");

        const canvas = this.canvasFor({ nodeId: parseInt(m[1]) });
        const names = [];
        for (const [name, value] of parseDeclarations(text)) {
            const prop = camelCase(name);
            if (names.indexOf(prop) == -1) names.push(prop);
            try {
                canvas.style[prop] = styleValue(value);
            } catch (e) {
                nativeConsole.log(`[DevTools] ${name}: ${value} : ${e.message}`);
            }
        }

        this.inlineStyles.set(this.nodeId(canvas), names);
        if (typeof canvas.requestPaint == "function") canvas.requestPaint();

        return this.inlineStyle(client, canvas);
    }
    // }}}
}

RemoteDebug.NO_REPLY = {};

const remoteDebug = new RemoteDebug();

// {{{ Protocol
const empty = () => ({});

function frameInfo() {
    const url = remoteDebug.appURL();
    return {
        id: FRAME_ID,
        loaderId: LOADER_ID,
        url,
        domainAndRegistry: "",
        securityOrigin: url.replace(/^(\w+:\/\/[^\/]*).*$/, "$1"),
        mimeType: "text/html",
        secureContextType: "Secure",
        crossOriginIsolatedContextType: "NotIsolated",
        gatedAPIFeatures: [],
        adFrameStatus: { adFrameType: "none" }
    };
}

function targetInfo() {
    let title = "nidium";
    try {
        title = window.title || title;
    } catch (e) {}
    return {
        targetId: FRAME_ID,
        type: "page",
        title,
        url: remoteDebug.appURL(),
        attached: true,
        canAccessOpener: false,
        browserContextId: "nidium"
    };
}

remoteDebug.handle("Runtime.enable", function(params, client) {
    const url = this.appURL();
    this.emitTo(client, "Runtime.executionContextCreated", {
        context: {
            id: CONTEXT_ID,
            origin: url,
            name: "",
            uniqueId: "nidium-context-1",
            auxData: { isDefault: true, type: "default", frameId: FRAME_ID }
        }
    });

    this.drainDebugger();
    for (const entry of this.messages) this.sendMessage(client, entry);
    this.startPolling();

    return {};
});

remoteDebug.handle("Runtime.evaluate", function(params) {
    return this.evaluate(params);
});

remoteDebug.handle("Runtime.callFunctionOn", function(params) {
    return this.callFunctionOn(params);
});

remoteDebug.handle("Runtime.getProperties", function(params) {
    return this.properties(this.objects.get(params.objectId), params);
});

remoteDebug.handle("Runtime.releaseObject", function(params) {
    this.objects.release(params.objectId);
    return {};
});

remoteDebug.handle("Runtime.releaseObjectGroup", function(params) {
    this.objects.releaseGroup(params.objectGroup);
    return {};
});

remoteDebug.handle("Runtime.discardConsoleEntries", function() {
    this.messages = [];
    this.objects.releaseGroup("console");
    return {};
});

remoteDebug.handle("Runtime.compileScript", function(params) {
    try {
        new Function(params.expression);
    } catch (e) {
        if (e instanceof SyntaxError && !/\bawait\b/.test(params.expression)) {
            return { exceptionDetails: this.exceptionDetails(e, "default") };
        }
    }
    return {};
});

remoteDebug.handle("Runtime.awaitPromise", function(params) {
    const p = this.objects.get(params.promiseObjectId);
    return this.result(p, params, "default", true);
});

remoteDebug.handle("Runtime.globalLexicalScopeNames", () => ({ names: [] }));
remoteDebug.handle("Runtime.getIsolateId", () => ({ id: "nidium" }));
remoteDebug.handle("Runtime.getHeapUsage", () => ({ usedSize: 0, totalSize: 0, embedderHeapUsedSize: 0, backingStorageSize: 0 }));
remoteDebug.handle("Runtime.queryObjects", () => { throw new Error("Not supported by nidium"); });

remoteDebug.handle("Debugger.enable", function(params, client) {
    if (this.debuggerApi) {
        this.drainDebugger();
        if (!this.allSourcesFound) {
            /* The scripts that ran before the debugger existed (preload.js...) */
            this.allSourcesFound = true;
            for (const source of this.debuggerApi.allSources()) this.onNewSource(source);
        }
        for (const scriptId of this.scripts.keys()) this.sendScriptParsed(client, scriptId);
        if (this.debuggerApi.setActive) this.debuggerApi.setActive(true);
    }
    this.startPolling();
    return { debuggerId: "nidium-debugger" };
});

remoteDebug.handle("Debugger.getScriptSource", function(params) {
    const script = this.scripts.get(params.scriptId);
    if (!script) throw new Error("No script for id: " + params.scriptId);
    return { scriptSource: script.text || String(this.debuggerApi.text(script.source) || "") };
});

remoteDebug.handle("Debugger.disable", function(params, client) {
    client.enabled.delete("Debugger");
    if (![...this.clients].some(c => c.enabled.has("Debugger"))) {
        if (this.paused) this.paused.action = "resume";
        if (this.debuggerApi && this.debuggerApi.setActive) this.debuggerApi.setActive(false);
        this.breakpoints.clear();
    }
    return {};
});

/* Lines and columns : from 0 in the protocol, from 1 for the engine */
remoteDebug.handle(["Debugger.setBreakpointByUrl", "Debugger.setBreakpoint"], function(params) {
    if (!this.debuggerApi || !this.debuggerApi.setBreakpoint) throw new Error("Breakpoints aren't supported by this nidium");

    let spec;
    let breakpointId;
    if (params.location) {
        const script = this.scripts.get(params.location.scriptId);
        if (!script) throw new Error("No script for id: " + params.location.scriptId);
        // Generated handlers and SFCs may share a URL. An explicit scriptId
        // must never set breakpoints in all scripts compiled at that site.
        spec = { url: script.url, source: script.source, line: params.location.lineNumber + 1,
                 column: params.location.columnNumber != null ? params.location.columnNumber + 1 : null };
        breakpointId = "nidium-bp:" + this.nextBreakpointId++;
    } else {
        if (params.url == null && params.urlRegex == null) throw new Error("Either url or urlRegex must be specified.");
        spec = { url: params.url != null ? params.url : null, urlRegex: params.urlRegex != null ? params.urlRegex : null,
                 line: params.lineNumber + 1, column: params.columnNumber != null ? params.columnNumber + 1 : null };
        /* The id of Chrome : the same breakpoint twice is an error */
        breakpointId = `${params.lineNumber}:${params.columnNumber || 0}:${params.url != null ? params.url : params.urlRegex}`;
        if (this.breakpoints.has(breakpointId)) throw new Error("Breakpoint at specified location already exists.");
    }
    spec.id = breakpointId;
    spec.condition = params.condition || "";

    this.breakpoints.set(breakpointId, spec);
    const locations = this.breakpointLocations(this.debuggerApi.setBreakpoint(spec));
    return params.location ? { breakpointId, actualLocation: locations[0] || params.location } : { breakpointId, locations };
});

remoteDebug.handle("Debugger.removeBreakpoint", function(params) {
    if (this.debuggerApi && this.debuggerApi.removeBreakpoint) this.debuggerApi.removeBreakpoint(params.breakpointId);
    this.breakpoints.delete(params.breakpointId);
    return {};
});

remoteDebug.handle("Debugger.getPossibleBreakpoints", function(params) {
    const start = params.start;
    const script = start && this.scripts.get(start.scriptId);
    if (!script || !this.debuggerApi.possibleBreakpoints) return { locations: [] };

    const end = params.end && params.end.scriptId == start.scriptId ? params.end : null;
    const lastLine = end ? end.lineNumber : start.lineNumber;
    const locations = [];
    for (const p of this.debuggerApi.possibleBreakpoints(script.source, start.lineNumber + 1, lastLine + 1)) {
        const loc = { scriptId: start.scriptId, lineNumber: p.line - 1, columnNumber: Math.max(0, p.column - 1) };
        if (loc.lineNumber == start.lineNumber && loc.columnNumber < (start.columnNumber || 0)) continue;
        /* |end| is excluded */
        if (end && loc.lineNumber == end.lineNumber && loc.columnNumber >= (end.columnNumber || 0)) continue;
        if (!locations.some(l => l.lineNumber == loc.lineNumber && l.columnNumber == loc.columnNumber)) locations.push(loc);
    }
    locations.sort((a, b) => a.lineNumber - b.lineNumber || a.columnNumber - b.columnNumber);
    return { locations };
});

remoteDebug.handle("Debugger.setBreakpointsActive", function(params) {
    if (this.debuggerApi && this.debuggerApi.setBreakpointsActive) this.debuggerApi.setBreakpointsActive(!!params.active);
    return {};
});

remoteDebug.handle("Debugger.setSkipAllPauses", function(params) {
    if (this.debuggerApi && this.debuggerApi.setSkipAllPauses) this.debuggerApi.setSkipAllPauses(!!params.skip);
    return {};
});

remoteDebug.handle("Debugger.setPauseOnExceptions", function(params) {
    const state = ["none", "caught", "uncaught", "all"].includes(params.state) ? params.state : "none";
    /* "caught" alone (only the caught ones) : all of them */
    if (this.debuggerApi && this.debuggerApi.setPauseOnExceptions) {
        this.debuggerApi.setPauseOnExceptions(state == "caught" ? "all" : state);
    }
    return {};
});

remoteDebug.handle("Debugger.pause", function() {
    if (!this.debuggerApi || !this.debuggerApi.requestPause) throw new Error("Pausing isn't supported by this nidium");
    /* At the next JS that runs : nidium is waiting in its loop now */
    if (!this.paused) this.debuggerApi.requestPause();
    return {};
});

remoteDebug.handle("Debugger.resume", function() {
    return this.resumeWith("resume");
});
remoteDebug.handle("Debugger.stepOver", function() {
    return this.resumeWith("stepOver");
});
remoteDebug.handle("Debugger.stepInto", function() {
    return this.resumeWith("stepInto");
});
remoteDebug.handle("Debugger.stepOut", function() {
    return this.resumeWith("stepOut");
});

remoteDebug.handle("Debugger.continueToLocation", function(params) {
    if (!this.paused) throw new Error("Can only perform operation while paused.");
    const script = this.scripts.get(params.location.scriptId);
    if (!script) throw new Error("No script for id: " + params.location.scriptId);
    const id = "nidium-continue:" + this.nextBreakpointId++;
    this.debuggerApi.setBreakpoint({ id, url: script.url, line: params.location.lineNumber + 1,
                                     column: params.location.columnNumber != null ? params.location.columnNumber + 1 : null });
    this.continueBreakpoint = id;
    return this.resumeWith("resume");
});

remoteDebug.handle("Debugger.evaluateOnCallFrame", function(params) {
    const index = this.frameIndex(params.callFrameId);
    const group = params.objectGroup || "default";
    const expression = String(params.expression || "");

    if (params.throwOnSideEffect && !looksSideEffectFree(expression)) {
        const e = new EvalError("Possible side-effect in debug-evaluate");
        return { result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group) };
    }

    const run = () => this.debuggerApi.evalInFrame(index, expression, null);
    const completion = params.includeCommandLineAPI ? this.withCommandLineAPI(run) : run();
    if ("exception" in completion) {
        const e = completion.exception;
        return { result: this.remote(e, group), exceptionDetails: this.exceptionDetails(e, group) };
    }
    return this.result(completion.value, params, group, false);
});

remoteDebug.handle(["Debugger.setVariableValue", "Debugger.restartFrame", "Debugger.setScriptSource"], () => {
    throw new Error("Not supported by nidium");
});
remoteDebug.handle("Debugger.searchInContent", function(params) {
    const script = this.scripts.get(params.scriptId);
    const result = [];
    if (!script) return { result };
    const text = script.text || String(this.debuggerApi.text(script.source) || "");
    const query = params.isRegex ? new RegExp(params.query, params.caseSensitive ? "" : "i")
                                 : null;
    text.split("\n").forEach((line, i) => {
        const found = query ? query.test(line)
                            : (params.caseSensitive ? line.indexOf(params.query) != -1
                                                    : line.toLowerCase().indexOf(String(params.query).toLowerCase()) != -1);
        if (found) result.push({ lineNumber: i, lineContent: line });
    });
    return { result };
});

remoteDebug.handle("DOM.getDocument", function(params, client) {
    const depth = params.depth === undefined ? 2 : params.depth;
    return { root: this.getDocument(client, depth) };
});

remoteDebug.handle("DOM.getFlattenedDocument", function(params, client) {
    const nodes = [];
    const flat = (n) => {
        nodes.push(n);
        (n.children || []).forEach(flat);
    };
    flat(this.getDocument(client, -1));
    return { nodes };
});

remoteDebug.handle("DOM.requestChildNodes", function(params, client) {
    const canvas = params.nodeId == DOCUMENT_NODE_ID ? null : this.canvasFor(params);
    if (canvas) this.pushChildren(client, canvas, params.depth || 1);
    return {};
});

remoteDebug.handle("DOM.describeNode", function(params, client) {
    return { node: this.describeNode(null, this.canvasFor(params), params.depth || 0) };
});

remoteDebug.handle("DOM.resolveNode", function(params) {
    return { object: this.remote(this.canvasFor(params), params.objectGroup || "default") };
});

remoteDebug.handle("DOM.requestNode", function(params, client) {
    return { nodeId: this.pushPath(client, this.canvasFor(params)) };
});

remoteDebug.handle("DOM.pushNodesByBackendIdsToFrontend", function(params, client) {
    const nodeIds = (params.backendNodeIds || []).map(id => {
        try {
            return this.pushPath(client, this.canvasFor({ nodeId: id }));
        } catch (e) {
            return 0;
        }
    });
    return { nodeIds };
});

remoteDebug.handle("DOM.pushNodeByPathToFrontend", () => { throw new Error("Not supported"); });

remoteDebug.handle("DOM.setInspectedNode", function(params) {
    try {
        const canvas = this.canvasFor(params);
        this.inspectedNodes = [canvas, ...this.inspectedNodes.filter(c => c !== canvas)].slice(0, 5);
    } catch (e) {}
    return {};
});

remoteDebug.handle("DOM.getOuterHTML", function(params) {
    return { outerHTML: this.outerNML(this.canvasFor(params)) };
});

/*
    What the protocol gives and takes is in the window as Page.captureScreenshot shows it (as
    Input.dispatchMouseEvent, see RemoteInput.js) : with the title bar of the framework, which the
    application doesn't have in its coordinates (window.contentTop).
*/
function inWindow(model) {
    const top = Number(window.contentTop) || 0;
    if (!top) return model;
    const quad = (q) => q.map((v, i) => i % 2 ? v + top : v);
    return Object.assign({}, model, {
        content: quad(model.content), padding: quad(model.padding),
        border: quad(model.border), margin: quad(model.margin)
    });
}

remoteDebug.handle("DOM.getBoxModel", function(params) {
    return { model: inWindow(this.boxModel(this.canvasFor(params)).model) };
});

remoteDebug.handle("DOM.getContentQuads", function(params) {
    return { quads: [inWindow(this.boxModel(this.canvasFor(params)).model).border] };
});

remoteDebug.handle("DOM.getNodeForLocation", function(params, client) {
    const canvas = this.nodeAt(params.x, params.y - (Number(window.contentTop) || 0));
    const id = this.nodeId(canvas);
    return { backendNodeId: id, frameId: FRAME_ID, nodeId: this.pushPath(client, canvas) || undefined };
});

remoteDebug.handle("DOM.setAttributeValue", function(params) {
    this.setAttribute(this.canvasFor(params), params.name, params.value);
    return {};
});

remoteDebug.handle("DOM.setAttributesAsText", function(params) {
    const canvas = this.canvasFor(params);
    const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
    let m, found = false;
    while ((m = re.exec(params.text || ""))) {
        found = true;
        this.setAttribute(canvas, m[1], m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || "");
    }
    if (!found && params.name && canvas.attributes) {
        delete canvas.attributes[params.name];
        this.emit("DOM.attributeRemoved", { nodeId: this.nodeId(canvas), name: params.name }, "DOM");
    }
    return {};
});

remoteDebug.handle("DOM.removeAttribute", function(params) {
    const canvas = this.canvasFor(params);
    if (canvas.attributes) delete canvas.attributes[params.name];
    this.emit("DOM.attributeRemoved", { nodeId: this.nodeId(canvas), name: params.name }, "DOM");
    return {};
});

remoteDebug.handle("DOM.setNodeValue", function(params) {
    this.canvasFor(params).nodeValue = params.value;
    return {};
});

remoteDebug.handle("DOM.removeNode", function(params) {
    const canvas = this.canvasFor(params);
    if (canvas === document.canvas) throw new Error("Can't remove the root");
    canvas.removeFromParent();
    return {};
});

remoteDebug.handle("DOM.performSearch", function(params) {
    const results = this.search(params.query);
    const searchId = "search-" + this.nextSearchId++;
    this.searches.set(searchId, results);
    return { searchId, resultCount: results.length };
});

remoteDebug.handle("DOM.getSearchResults", function(params, client) {
    const results = this.searches.get(params.searchId) || [];
    return { nodeIds: results.slice(params.fromIndex, params.toIndex).map(c => this.pushPath(client, c)) };
});

remoteDebug.handle("DOM.discardSearchResults", function(params) {
    this.searches.delete(params.searchId);
    return {};
});

remoteDebug.handle(["DOM.highlightNode", "Overlay.highlightNode"], function(params) {
    const config = params.highlightConfig || {};
    this.drawHighlight(this.canvasFor(params), config);
    return {};
});

remoteDebug.handle(["DOM.hideHighlight", "Overlay.hideHighlight"], function() {
    this.hideHighlight();
    return {};
});

remoteDebug.handle("Overlay.highlightRect", function(params) {
    const ov = this.overlayCanvas();
    const ctx = ov.getContext("2d");
    const c = params.color;
    ctx.clearRect(0, 0, ov.width, ov.height);
    ctx.fillStyle = c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a === undefined ? 1 : c.a})` : "rgba(111, 168, 220, 0.66)";
    ctx.fillRect(params.x, params.y, params.width, params.height);
    ov.show();
    return {};
});

remoteDebug.handle("Overlay.setInspectMode", function(params) {
    this.setInspectMode(params.mode && params.mode != "none", params.highlightConfig);
    return {};
});

remoteDebug.handle("CSS.getMatchedStylesForNode", function(params, client) {
    const canvas = this.canvasFor(params);
    return {
        inlineStyle: this.inlineStyle(client, canvas),
        matchedCSSRules: this.nssRules(canvas),
        inherited: [],
        pseudoElements: [],
        cssKeyframesRules: [],
        cssPositionTryRules: [],
        cssPropertyRules: [],
        cssPropertyRegistrations: [],
        cssFunctionRules: [],
        parentLayoutNodeId: undefined
    };
});

remoteDebug.handle("CSS.getInlineStylesForNode", function(params, client) {
    return { inlineStyle: this.inlineStyle(client, this.canvasFor(params)) };
});

remoteDebug.handle("CSS.getComputedStyleForNode", function(params) {
    return { computedStyle: this.computedStyle(this.canvasFor(params)), extraFields: { isAppearanceSuppressed: false } };
});

remoteDebug.handle("CSS.setStyleTexts", function(params, client) {
    return { styles: (params.edits || []).map(e => this.setStyleText(client, e.styleSheetId, e.text)) };
});

remoteDebug.handle("CSS.getStyleSheetText", function(params, client) {
    const m = /^inline-(\d+)$/.exec(params.styleSheetId);
    if (!m) throw new Error("No style sheet with given id found");
    return { text: this.inlineStyle(client, this.canvasFor({ nodeId: parseInt(m[1]) })).cssText };
});

remoteDebug.handle("CSS.getPlatformFontsForNode", () => ({ fonts: [] }));
remoteDebug.handle("CSS.getBackgroundColors", () => ({ backgroundColors: [] }));
remoteDebug.handle("CSS.getEnvironmentVariables", () => ({ environmentVariables: {} }));
remoteDebug.handle("CSS.getLonghandProperties", () => ({ longhandProperties: [] }));
remoteDebug.handle("CSS.getMediaQueries", () => ({ medias: [] }));
remoteDebug.handle("CSS.getLayersForNode", () => ({ rootLayer: { name: "implicit outer layer", order: 0, subLayers: [] } }));
remoteDebug.handle("CSS.getAnimatedStylesForNode", () => ({ animationStyles: [], transitionsStyle: undefined, inherited: [] }));
/* Long polling in Chrome : answered when something changes, never here */
remoteDebug.handle("CSS.takeComputedStyleUpdates", () => RemoteDebug.NO_REPLY);

remoteDebug.handle("Page.getResourceTree", () => ({ frameTree: { frame: frameInfo(), resources: [] } }));
remoteDebug.handle("Page.getFrameTree", () => ({ frameTree: { frame: frameInfo() } }));
remoteDebug.handle("Page.getNavigationHistory", () => {
    const url = remoteDebug.appURL();
    return { currentIndex: 0, entries: [{ id: 0, url, userTypedURL: url, title: targetInfo().title, transitionType: "typed" }] };
});
remoteDebug.handle("Page.getResourceContent", function(params) {
    const path = fromURL(params.url);
    let content = "";
    try {
        content = File.readSync(path, { encoding: "utf-8" });
    } catch (e) {
        throw new Error("No resource with given URL found");
    }
    return { content, base64Encoded: false };
});
remoteDebug.handle("Page.getLayoutMetrics", () => {
    /* The window, as it's captured : with the title bar of the framework */
    const d = document.canvas.getDimensions(true);
    const width = d.width, height = d.height + (Number(window.contentTop) || 0);
    const viewport = { pageX: 0, pageY: 0, clientWidth: width, clientHeight: height };
    const visual = { offsetX: 0, offsetY: 0, pageX: 0, pageY: 0, clientWidth: width, clientHeight: height, scale: 1, zoom: 1 };
    const content = { x: 0, y: 0, width, height };
    return {
        layoutViewport: viewport, visualViewport: visual, contentSize: content,
        cssLayoutViewport: viewport, cssVisualViewport: visual, cssContentSize: content
    };
});
remoteDebug.handle("Page.addScriptToEvaluateOnNewDocument", () => ({ identifier: "1" }));
remoteDebug.handle("Page.getAppManifest", () => ({ url: "", errors: [] }));
remoteDebug.handle("Page.getInstallabilityErrors", () => ({ installabilityErrors: [] }));
remoteDebug.handle("Page.getPermissionsPolicyState", () => ({ states: [] }));
remoteDebug.handle("Page.getOriginTrials", () => ({ originTrials: [] }));
remoteDebug.handle("Page.reload", () => {
    /* The same application, from its file : DevTools reconnects */
    setTimeout(() => document.run(fromURL(remoteDebug.appURL())), 0);
    return {};
});

remoteDebug.handle("Target.getTargetInfo", () => ({ targetInfo: targetInfo() }));
remoteDebug.handle("Target.getTargets", () => ({ targetInfos: [targetInfo()] }));
remoteDebug.handle("Browser.getVersion", () => ({
    protocolVersion: "1.3", product: "nidium", revision: "", userAgent: "nidium", jsVersion: "SpiderMonkey"
}));

remoteDebug.handle("Storage.getStorageKeyForFrame", () => ({ storageKey: remoteDebug.appURL() }));
remoteDebug.handle("Storage.getStorageKey", () => ({ storageKey: remoteDebug.appURL() }));
remoteDebug.handle("Network.getResponseBody", () => { throw new Error("No resource with given identifier found"); });
/*
    What DevTools asks when it starts and reads the answer of without looking : a method that isn't known is
    answered an empty result (dispatch()), which is right for the ones that return nothing (enable, set...)
    and an exception in the frontend for these.
*/
remoteDebug.handle("Network.emulateNetworkConditionsByRule", () => ({ ruleIds: [] }));
/* Selectors aren't matched here : nothing is found (the search of the Elements panel is DOM.performSearch) */
remoteDebug.handle("DOM.querySelector", () => ({ nodeId: 0 }));
remoteDebug.handle("DOM.querySelectorAll", () => ({ nodeIds: [] }));
remoteDebug.handle("Profiler.takePreciseCoverage", () => ({ result: [], timestamp: 0 }));
remoteDebug.handle("HeapProfiler.getSamplingProfile", () => ({ profile: { head: { callFrame: {}, selfSize: 0, id: 1, children: [] }, samples: [] } }));
remoteDebug.handle("Rendering.setShowFPSCounter", (params) => {
    document.showFPS(!!params.show);
    return {};
});
// }}}

// {{{ Profiler (the JavaScript Profiler panel, console.profile())
/*
    The samples are taken by require("Profiler") (Binding/JSProfiler.cpp) : each
    one is the stack of SavedFrames where the JavaScript was, or "(program)",
    "(idle)", "(garbage collector)" when none ran. Their frames are the places
    where each function was : the function that contains it is found here, with
    the Debugger API, once the profile ends.
*/
let nativeProfiler;
function profilerModule() {
    if (nativeProfiler === undefined) {
        try {
            nativeProfiler = require("Profiler");
        } catch (e) {
            nativeProfiler = null;
        }
    }
    return nativeProfiler;
}

let samplingInterval = 1000;

/* The code of the debugger itself isn't in the profiles : its time goes to the caller */
const OWN_SCRIPT = /\/lib\/Remote(Debug|Input)\.js$/;

/* A raw profile of the native profiler -> a Profile of the protocol */
RemoteDebug.prototype.cpuProfile = function(raw) {
    this.drainDebugger();

    const api = this.debuggerApi || this.v8Functions;
    /* Kept from one take() to the next of a rolling profile */
    if (!this.profileFunctions) this.profileFunctions = new Map();
    const functions = this.profileFunctions;
    const functionOf = (frame) => {
        const key = `${frame.url}:${frame.lineNumber}:${frame.columnNumber}`;
        let fn = functions.get(key);
        if (fn) return fn;

        let start = null;
        if (api && api.functionAt && frame.url) {
            try {
                start = api.functionAt(frame.url, frame.lineNumber, frame.columnNumber);
            } catch (e) {
                start = null;
            }
        }
        const url = toURL(frame.url);
        const line = start ? start.line : frame.lineNumber;
        const column = start ? start.column : frame.columnNumber;
        fn = {
            key: `${url}:${line}:${column}`,
            functionName: frame.functionName || (start && start.name) || "",
            url,
            scriptId: this.scriptIdByURL.get(url) || "0",
            lineNumber: Math.max(0, line - 1),
            columnNumber: Math.max(0, column - 1)
        };
        functions.set(key, fn);
        return fn;
    };

    const nodes = [];
    const children = new Map();
    const newNode = (parent, callFrame, key) => {
        const node = { id: nodes.length + 1, callFrame, hitCount: 0, children: [], positionTicks: new Map() };
        nodes.push(node);
        if (parent) {
            parent.children.push(node.id);
            children.set(parent.id + "|" + key, node);
        }
        return node;
    };
    const special = (name) => ({ functionName: name, scriptId: "0", url: "", lineNumber: -1, columnNumber: -1 });
    const root = newNode(null, special("(root)"), "");
    const child = (parent, callFrame, key) => children.get(parent.id + "|" + key) || newNode(parent, callFrame, key);

    /* The nodes of the native profiler come after their parent */
    const out = new Array(raw.parents.length);
    out[0] = root;
    const leafLine = new Array(raw.parents.length).fill(0);
    for (let i = 1; i < raw.parents.length; i++) {
        const parent = out[raw.parents[i]];
        const frame = raw.frames[raw.nodeFrames[i]];
        if (raw.nodeFrames[i] < 4) {
            out[i] = child(parent, special(frame.functionName), frame.functionName);
            continue;
        }
        if (OWN_SCRIPT.test(frame.url)) {
            out[i] = parent;
            leafLine[i] = leafLine[raw.parents[i]];
            continue;
        }
        const fn = functionOf(frame);
        const { key, ...callFrame } = fn;
        out[i] = child(parent, callFrame, key);
        leafLine[i] = frame.lineNumber;
    }

    const program = child(root, special("(program)"), "(program)");
    const samples = [];
    const timeDeltas = [];
    let last = raw.startTime;
    for (let i = 0; i < raw.samples.length; i++) {
        let node = out[raw.samples[i]];
        /* Only the debugger ran */
        if (node === root) node = program;
        node.hitCount++;
        const line = leafLine[raw.samples[i]];
        if (line > 0) node.positionTicks.set(line, (node.positionTicks.get(line) || 0) + 1);
        samples.push(node.id);
        timeDeltas.push(Math.max(0, raw.timestamps[i] - last));
        last = raw.timestamps[i];
    }

    for (const node of nodes) {
        if (node.positionTicks.size) {
            node.positionTicks = [...node.positionTicks].map(([line, ticks]) => ({ line, ticks }));
        } else {
            delete node.positionTicks;
        }
        if (!node.children.length) delete node.children;
    }

    return { nodes, startTime: raw.startTime, endTime: raw.endTime, samples, timeDeltas };
};

remoteDebug.handle(["Profiler.enable", "Profiler.disable"], () => ({}));
remoteDebug.handle("Profiler.setSamplingInterval", (params) => {
    samplingInterval = Math.max(100, Number(params.interval) || 1000);
    return {};
});
remoteDebug.handle("Profiler.start", function() {
    const profiler = profilerModule();
    if (!profiler) throw new Error("This nidium has no profiler");
    if (!profiler.start(samplingInterval)) throw new Error("A profile is already being recorded");
    this.profileFunctions = null;
    return {};
});
remoteDebug.handle("Profiler.stop", function() {
    const profiler = profilerModule();
    const raw = profiler && profiler.stop();
    if (!raw) throw new Error("No recording has been started");
    const profile = this.cpuProfile(raw);
    this.profileFunctions = null;
    return { profile };
});

remoteDebug.handle("Nidium.attachInspector", function(params, client) {
    if (!client.inspector && this.hasInspector()) {
        this.openInspector();
        return { duplicate: true };
    }
    client.inspector = true;
    if (typeof window !== "undefined") window._inspectorSession?.("remember", this.port);
    return {};
});

/*
    A rolling profile, for the inspector of nidium : {interval (µs), ring (s)}
    starts one that keeps the samples of the last |ring| seconds, and
    profilerTake {since (µs)} gives a Profile of the samples after |since|
    without stopping it (Profiler.stop ends it). The times are the ones of
    performance.now(), in µs.
*/
remoteDebug.handle("Nidium.profilerStart", function(params = {}) {
    const profiler = profilerModule();
    if (!profiler) throw new Error("This nidium has no profiler");
    const interval = Math.max(100, Number(params.interval) || samplingInterval);
    const ring = Math.max(1, Number(params.ring) || 10);
    if (!profiler.start(interval, { ring })) throw new Error("A profile is already being recorded");
    this.profileFunctions = null;
    return {};
});
remoteDebug.handle("Nidium.profilerTake", function(params = {}) {
    const profiler = profilerModule();
    const raw = profiler && profiler.take(Number(params.since) || 0);
    if (!raw) throw new Error("No recording has been started");
    return { profile: this.cpuProfile(raw) };
});
// }}}


module.exports = remoteDebug;
