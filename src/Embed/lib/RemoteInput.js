/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The control channel : agents and tools drive the application (a virtual mouse and keyboard,
    captures of the window, the tree of its elements) over a WebSocket, without the real mouse nor
    the real keyboard of the machine.

        nidium.exe app.nml --control          127.0.0.1, a free port (9330 to 9429)
        nidium.exe app.nml --control=9400     that port
    prints "[control] ws://127.0.0.1:PORT" on stdout once it listens.

    Messages are JSON, as in the Chrome DevTools Protocol : { id, method, params } gives
    { id, result } or { id, error: { message } }.

    Chrome DevTools Protocol methods :
        Input.dispatchMouseEvent   { type: mouseMoved|mousePressed|mouseReleased|mouseWheel, x, y,
                                     button: left|middle|right, clickCount, deltaX, deltaY }
        Input.dispatchKeyEvent     { type: keyDown|rawKeyDown|keyUp|char, key, code,
                                     windowsVirtualKeyCode, text, modifiers (1 Alt, 2 Ctrl, 4 Meta,
                                     8 Shift), location, autoRepeat }
        Input.insertText           { text }
        Page.captureScreenshot     { } -> { data } (base64 PNG)
        Runtime.evaluate           { expression, awaitPromise } -> { result: { type, value } }
    Nidium methods (what tools/nidium-mcp uses) :
        Nidium.click    { x, y | selector, button, count }       a press and a release
        Nidium.move     { x, y | selector }
        Nidium.drag     { from: [x, y] | fromSelector, to: [x, y] | toSelector, steps }
        Nidium.wheel    { x, y | selector, deltaX, deltaY }
        Nidium.key      { key: "Enter" | "Ctrl+A" | "a"..., or keyCode, type: press|down|up }
        Nidium.type     { text }                                  typed text (focus an input first)
        Nidium.capture  { path? } -> { data } (base64 PNG), or { path }
        Nidium.eval     { js } -> { value }                       awaited when it's a promise
        Nidium.tree     { selector?, depth? } -> { tree }          { tag, id, class, rect, text, children }
        Nidium.find     { selector } -> { elements: [{ tag, id, rect, text }] }
        Nidium.waitFor  { selector | js, timeout } -> { ok, elapsed }
        Nidium.info     { } -> { title, width, height, pid? }
        Nidium.pointers { show? } -> { pointers: [{ name, x, y }] }   the virtual cursors
        Nidium.quit     { }
    The mouse methods take a "pointer" name (an agent) : the last position of each one is known,
    and with --show-pointers (or Nidium.pointers { show: true }) each is drawn over the window
    as a small labelled cursor (the canvases let the mouse through them). The application has
    one mouse : a pointer moves it, so a hover follows the last pointer that moved.

    Selectors : "#id", "tag", ".class", "tag.class", "text=Some text" (an element whose text, label
    or title contains it), and "tag:text=Save". The first visible match is used, its center for x, y.

    RemoteInput.register(handle) gives the methods to another server (handle(method, fn(params,
    session))), such as the DevTools server of lib/RemoteDebug.js.
*/

const RemoteInput = module.exports = {};

const s_Methods = new Map();

/* {{{ Helpers */

function wait(ms) {
    return new Promise(r => setTimeout(r, ms));
}

/* After |n| frames : what was changed is drawn */
function frames(n) {
    return new Promise((resolve) => {
        const step = () => (n-- <= 0 ? resolve() : window.requestAnimationFrame(step));
        step();
    });
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(buffer) {
    const bytes = new Uint8Array(buffer);
    const parts = [];
    let chunk = "";
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        chunk += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
        if (chunk.length > 8192) {
            parts.push(chunk);
            chunk = "";
        }
    }
    if (i < bytes.length) {
        const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8);
        chunk += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + "=";
    }
    parts.push(chunk);
    return parts.join("");
}

function children(el) {
    return el && el.getChildren ? el.getChildren() : [];
}

function isComment(el) {
    return el.tagName == "comment";
}

function textOf(el) {
    if (typeof el.nodeValue == "string") return el.nodeValue;
    for (const k of ["label", "title", "value", "content", "placeholder"]) {
        const v = el[k];
        if (typeof v == "string" && v) return v;
    }
    return "";
}

/* The text of |el| and of its text nodes (a <span>, a button of the kit) */
function fullText(el) {
    const own = textOf(el);
    if (own || typeof el.nodeValue == "string") return own;
    const parts = [];
    for (const c of children(el)) {
        if (typeof c.nodeValue == "string" && c.nodeValue.trim()) parts.push(c.nodeValue.trim());
    }
    return parts.join(" ");
}

/*
    What a client is given, and gives, is in the window as it's captured (Nidium.capture) : with the
    title bar of the framework when there is one, which the application doesn't have in its own
    coordinates (window.contentTop, 0 without such a bar).
*/
function barHeight() {
    return Number(window.contentTop) || 0;
}

function mouse(type, x, y, ...more) {
    window.simulateMouse(type, x, y - barHeight(), ...more);
}

function rectOf(el) {
    let w = NaN, h = NaN;
    try {
        const d = el.getDimensions ? el.getDimensions() : null;
        if (d) {
            w = d.width;
            h = d.height;
        }
    } catch (e) {
        /* nothing */
    }
    if (!(w >= 0)) w = el.width;
    if (!(h >= 0)) h = el.height;
    const x = el.__left, y = el.__top;
    return { x: Math.round(x || 0), y: Math.round(y || 0) + barHeight(), width: Math.round(w || 0), height: Math.round(h || 0) };
}

function isVisible(el) {
    if (el.__visible === false || el.visible === false) return false;
    const r = rectOf(el);
    return r.width > 0 && r.height > 0;
}

function classesOf(el) {
    const a = el.attributes || {};
    return String(a.class || el.className || "").split(/\s+/).filter(Boolean);
}

function tagOf(el) {
    return el.tagName || (typeof el.nodeValue == "string" ? "#text" : "canvas");
}

/* "#id", "tag", ".class", "tag.class", "text=...", "tag:text=..." */
function matcher(selector) {
    selector = String(selector).trim();
    let text = null, m;
    if ((m = /^(.*?):?text=(.*)$/.exec(selector))) {
        selector = m[1];
        text = m[2].replace(/^["']|["']$/g, "").toLowerCase();
    }
    let id = null, tag = null;
    const classes = [];
    const re = /([#.]?)([\w-]+)/g;
    while ((m = re.exec(selector))) {
        if (m[1] == "#") id = m[2];
        else if (m[1] == ".") classes.push(m[2]);
        else tag = m[2].toLowerCase();
    }
    return (el) => {
        if (isComment(el)) return false;
        if (id && el.id != id) return false;
        if (tag && tagOf(el).toLowerCase() != tag) return false;
        if (classes.length) {
            const own = classesOf(el);
            if (!classes.every(c => own.indexOf(c) >= 0)) return false;
        }
        if (text !== null) {
            if (typeof el.nodeValue == "string") return false;
            if (fullText(el).toLowerCase().indexOf(text) < 0) return false;
        }
        return true;
    };
}

/* The elements |selector| matches, the deepest first for a text (the button, not its page) */
function findAll(selector, root = document.canvas) {
    const match = matcher(selector);
    const out = [];
    (function walk(el) {
        for (const c of children(el)) walk(c);
        if (match(el)) out.push(el);
    })(root);
    return out;
}

function find(selector) {
    const all = findAll(selector);
    return all.find(isVisible) || all[0] || null;
}

/* x, y of params, or the center of params[key] (a selector) */
function point(params, key = "selector", xKey = "x", yKey = "y") {
    if (params && params[key]) {
        const el = find(params[key]);
        if (!el) {
            throw new Error(`Nothing matches "${params[key]}"`);
        }
        if (!isVisible(el)) {
            throw new Error(`"${params[key]}" only matches hidden elements (some are drawn by their parent, `
                            + `as the tabs of <ui-tabs>) : give x, y`);
        }
        const r = rectOf(el);
        return [r.x + r.width / 2, r.y + r.height / 2];
    }
    const x = Number(params[xKey]), y = Number(params[yKey]);
    if (!isFinite(x) || !isFinite(y)) {
        throw new Error(`${xKey}, ${yKey} or ${key} needed`);
    }
    return [x, y];
}

function describe(el, depth, maxDepth) {
    const node = { tag: tagOf(el) };
    if (el.id) node.id = el.id;
    const cls = classesOf(el);
    if (cls.length) node.class = cls.join(" ");
    if (typeof el.nodeValue == "string") {
        node.text = el.nodeValue;
        return node;
    }
    node.rect = rectOf(el);
    if (!isVisible(el)) node.hidden = true;
    const t = textOf(el);
    if (t) node.text = t;
    if (depth < maxDepth) {
        const kids = children(el).filter(c => !isComment(c) && !String(c.id || "").startsWith("__pointer-")).map(c => describe(c, depth + 1, maxDepth));
        if (kids.length) node.children = kids;
    }
    return node;
}

/* Key names : "Enter", "a", "F5", "Ctrl+Shift+Z" */
const KEYS = {
    backspace: 8, tab: 9, enter: 13, return: 13, shift: 16, control: 17, ctrl: 17, alt: 18,
    pause: 19, capslock: 20, escape: 27, esc: 27, space: 32, " ": 32, pageup: 33, pagedown: 34,
    end: 35, home: 36, arrowleft: 37, left: 37, arrowup: 38, up: 38, arrowright: 39, right: 39,
    arrowdown: 40, down: 40, insert: 45, delete: 46, del: 46, meta: 91, cmd: 91, win: 91,
    ";": 186, "=": 187, ",": 188, "-": 189, ".": 190, "/": 191, "`": 192, "[": 219, "\\": 220,
    "]": 221, "'": 222
};

function keyCodeOf(name) {
    const k = String(name);
    const low = k.toLowerCase();
    if (KEYS[low] !== undefined) return KEYS[low];
    if (/^f([1-9]|1[0-2])$/.test(low)) return 111 + Number(low.slice(1));
    if (k.length == 1) {
        const c = k.toUpperCase().charCodeAt(0);
        if ((c >= 65 && c <= 90) || (c >= 48 && c <= 57)) return c;
    }
    throw new Error(`Unknown key "${name}"`);
}

/* "Ctrl+Shift+Z" -> { keyCode, mods } */
function parseKey(spec) {
    const parts = String(spec).split("+").filter((p, i, all) => p !== "" || i == all.length - 1);
    const mods = { shift: false, ctrl: false, alt: false, meta: false };
    let key = parts.pop();
    if (key === "") key = "+";
    for (const p of parts) {
        const m = p.toLowerCase();
        if (m == "ctrl" || m == "control") mods.ctrl = true;
        else if (m == "shift") mods.shift = true;
        else if (m == "alt" || m == "option") mods.alt = true;
        else if (m == "meta" || m == "cmd" || m == "win" || m == "super") mods.meta = true;
        else throw new Error(`Unknown modifier "${p}"`);
    }
    return { keyCode: keyCodeOf(key), mods, char: key.length == 1 ? key : null };
}

const MOD_KEYS = [["ctrl", 17], ["shift", 16], ["alt", 18], ["meta", 91]];

/* A key with its modifiers, as a keyboard does it : the modifiers down, the key, the modifiers up */
function pressKey(spec, type = "press") {
    const { keyCode, mods } = typeof spec == "number" ? { keyCode: spec, mods: {} } : parseKey(spec);
    const held = MOD_KEYS.filter(([m]) => mods[m]);
    /* Each modifier key has the flags of the ones pressed before it (and its own) */
    const down = { shift: false, ctrl: false, alt: false, meta: false };
    if (type != "up") {
        for (const [m, code] of held) {
            down[m] = true;
            window.simulateKey("down", code, Object.assign({}, down));
        }
    }
    window.simulateKey(type, keyCode, mods);
    if (type != "down") {
        for (const [m, code] of held.reverse()) {
            window.simulateKey("up", code, Object.assign({}, mods));
            mods[m] = false;
        }
    }
}

function evaluate(js) {
    /* An expression, or statements (the value of the last one) */
    return (0, eval)(String(js));
}

function serializable(v) {
    if (v === undefined) return { type: "undefined" };
    if (typeof v == "function") return { type: "function", value: String(v).slice(0, 200) };
    try {
        return { type: typeof v, value: JSON.parse(JSON.stringify(v)) };
    } catch (e) {
        return { type: typeof v, value: String(v) };
    }
}

/* {{{ Virtual pointers */

const s_Pointers = new Map();
let s_ShowPointers = false;
const POINTER_COLORS = ["#e8590c", "#1c7ed6", "#2b8a3e", "#ae3ec9", "#f08c00", "#0c8599"];

function drawPointer(ptr) {
    const c = ptr.canvas;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = ptr.color;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(1, 1);
    ctx.lineTo(1, 17);
    ctx.lineTo(5.5, 13);
    ctx.lineTo(9, 20);
    ctx.lineTo(12, 18.5);
    ctx.lineTo(8.5, 12);
    ctx.lineTo(14, 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.font = "11px Arial";
    const w = Math.min(c.width - 16, Math.ceil(ctx.measureText(ptr.name).width) + 10);
    ctx.fillRect(14, 18, w, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(ptr.name, 19, 30);
}

function placePointer(ptr) {
    if (!s_ShowPointers) {
        if (ptr.canvas) {
            ptr.canvas.removeFromParent();
            ptr.canvas = null;
        }
        return;
    }
    if (!ptr.canvas) {
        const c = new Canvas(140, 36);
        c.id = "__pointer-" + ptr.name;
        c.position = "absolute";
        c.pointerEvents = false;
        document.canvas.add(c);
        ptr.canvas = c;
        drawPointer(ptr);
    }
    ptr.canvas.left = Math.round(ptr.x);
    ptr.canvas.top = Math.round(ptr.y) - barHeight();
    ptr.canvas.bringToFront();
}

/* The pointer |name| is at x, y */
function track(name, x, y) {
    name = String(name || "agent");
    let ptr = s_Pointers.get(name);
    if (!ptr) {
        ptr = { name, x, y, canvas: null, color: POINTER_COLORS[s_Pointers.size % POINTER_COLORS.length] };
        s_Pointers.set(name, ptr);
    }
    ptr.x = x;
    ptr.y = y;
    placePointer(ptr);
}

function pointerName(params, session) {
    return params.pointer || (session && session.id ? "client-" + session.id : "agent");
}

/* A client went away : its cursor too (the named pointers of agents stay) */
RemoteInput.dropPointer = function(name) {
    const ptr = s_Pointers.get(name);
    if (!ptr) return;
    if (ptr.canvas) ptr.canvas.removeFromParent();
    s_Pointers.delete(name);
};

RemoteInput.showPointers = function(show) {
    s_ShowPointers = !!show;
    for (const ptr of s_Pointers.values()) placePointer(ptr);
};

/* }}} */
/* {{{ Methods */

function define(name, fn) {
    s_Methods.set(name, fn);
}

define("Nidium.click", async (p, session) => {
    const [x, y] = point(p);
    track(pointerName(p, session), x, y);
    const button = p.button === undefined ? 1 : ({ left: 1, middle: 2, right: 3 }[p.button] || Number(p.button));
    mouse("move", x, y);
    if (Number(p.count) == 2) {
        mouse("dblclick", x, y, button);
    } else {
        mouse("down", x, y, button);
        mouse("up", x, y, button);
    }
    await frames(1);
    return { x, y };
});

define("Nidium.move", async (p, session) => {
    const [x, y] = point(p);
    track(pointerName(p, session), x, y);
    mouse("move", x, y);
    await frames(1);
    return { x, y };
});

define("Nidium.drag", async (p, session) => {
    const [x0, y0] = p.fromSelector ? point({ selector: p.fromSelector }) : p.from;
    const [x1, y1] = p.toSelector ? point({ selector: p.toSelector }) : p.to;
    const steps = Math.max(1, Number(p.steps) || 10);
    mouse("move", x0, y0);
    mouse("down", x0, y0, 1);
    await frames(1);
    for (let i = 1; i <= steps; i++) {
        const x = x0 + (x1 - x0) * i / steps, y = y0 + (y1 - y0) * i / steps;
        mouse("move", x, y);
        track(pointerName(p, session), x, y);
        await frames(1);
    }
    mouse("up", x1, y1, 1);
    await frames(1);
    return { from: [x0, y0], to: [x1, y1] };
});

define("Nidium.wheel", async (p, session) => {
    const [x, y] = point(p);
    track(pointerName(p, session), x, y);
    mouse("wheel", x, y, Number(p.deltaX) || 0, Number(p.deltaY) || 0);
    await frames(1);
    return { x, y };
});

define("Nidium.key", async (p) => {
    pressKey(p.keyCode !== undefined ? Number(p.keyCode) : p.key, p.type || "press");
    await frames(1);
    return {};
});

define("Nidium.type", async (p) => {
    for (const ch of String(p.text || "")) {
        if (ch == "\n") {
            pressKey("Enter");
        } else {
            window.simulateText(ch);
        }
    }
    await frames(1);
    return {};
});

define("Nidium.capture", async (p) => {
    await frames(3);
    if (p.path) {
        window.captureWindow(p.path);
        return { path: p.path };
    }
    return { data: base64(window.captureWindow()), mimeType: "image/png" };
});

define("Nidium.eval", async (p) => {
    let v = evaluate(p.js);
    if (v && typeof v.then == "function") v = await v;
    return serializable(v);
});

define("Nidium.tree", async (p) => {
    const root = p.selector ? find(p.selector) : document.canvas;
    if (!root) throw new Error(`Nothing matches "${p.selector}"`);
    return { tree: describe(root, 0, p.depth === undefined ? 64 : Number(p.depth)) };
});

define("Nidium.find", async (p) => {
    return {
        elements: findAll(p.selector).map(el => {
            const o = { tag: tagOf(el), rect: rectOf(el), visible: isVisible(el) };
            if (el.id) o.id = el.id;
            const t = fullText(el);
            if (t) o.text = t;
            return o;
        })
    };
});

define("Nidium.waitFor", async (p) => {
    const timeout = Number(p.timeout) || 5000;
    const start = Date.now();
    for (;;) {
        let ok = false;
        try {
            ok = p.selector ? !!(findAll(p.selector).find(isVisible)) : !!evaluate(p.js);
        } catch (e) {
            ok = false;
        }
        if (ok) return { ok: true, elapsed: Date.now() - start };
        if (Date.now() - start > timeout) {
            throw new Error(`waitFor : ${p.selector || p.js} not true after ${timeout} ms`);
        }
        await wait(50);
    }
});

define("Nidium.info", async () => ({
    title: window.title || "",
    width: window.innerWidth,
    height: window.innerHeight + barHeight(),
    pid: typeof process != "undefined" ? process.pid : undefined
}));

define("Nidium.pointers", async (p) => {
    if (p.show !== undefined) RemoteInput.showPointers(p.show);
    return { show: s_ShowPointers, pointers: Array.from(s_Pointers.values(), ({ name, x, y }) => ({ name, x, y })) };
});

define("Nidium.quit", async () => {
    setTimeout(() => window.quit(), 50);
    return {};
});

/* The Chrome DevTools Protocol ones */

const CDP_BUTTON = { left: 1, middle: 2, right: 3, none: 1 };

define("Input.dispatchMouseEvent", async (p, session) => {
    const x = Number(p.x) || 0, y = Number(p.y) || 0, b = CDP_BUTTON[p.button] || 1;
    if (p.type != "mouseWheel") track(pointerName(p, session), x, y);
    switch (p.type) {
        case "mouseMoved": mouse("move", x, y); break;
        case "mousePressed": mouse("down", x, y, b); break;
        case "mouseReleased":
            mouse("up", x, y, b);
            if (Number(p.clickCount) == 2) {
                mouse("dblclick", x, y, b);
            }
            break;
        case "mouseWheel": mouse("wheel", x, y, Number(p.deltaX) || 0, Number(p.deltaY) || 0); break;
        default: throw new Error(`Unknown mouse event type ${p.type}`);
    }
    return {};
});

define("Input.dispatchKeyEvent", async (p) => {
    const m = Number(p.modifiers) || 0;
    const mods = { alt: !!(m & 1), ctrl: !!(m & 2), meta: !!(m & 4), shift: !!(m & 8),
                   location: Number(p.location) || 0, repeat: !!p.autoRepeat };
    let code = Number(p.windowsVirtualKeyCode || p.nativeVirtualKeyCode || p.keyCode) || 0;
    if (!code && p.key) {
        try {
            code = keyCodeOf(p.key);
        } catch (e) {
            code = 0;
        }
    }
    if (p.type == "char") {
        if (p.text) window.simulateText(p.text);
        return {};
    }
    if (p.type == "keyDown" || p.type == "rawKeyDown") {
        if (code) window.simulateKey("down", code, mods);
        /* keyDown with a text types it (rawKeyDown doesn't) */
        if (p.type == "keyDown" && p.text && !mods.ctrl && !mods.meta) window.simulateText(p.text);
    } else if (p.type == "keyUp") {
        if (code) window.simulateKey("up", code, mods);
    } else {
        throw new Error(`Unknown key event type ${p.type}`);
    }
    return {};
});

define("Input.insertText", async (p) => {
    window.simulateText(String(p.text || ""));
    return {};
});

define("Page.captureScreenshot", async () => {
    await frames(3);
    return { data: base64(window.captureWindow()) };
});

define("Runtime.evaluate", async (p) => {
    try {
        let v = evaluate(p.expression);
        if (p.awaitPromise && v && typeof v.then == "function") v = await v;
        return { result: serializable(v) };
    } catch (e) {
        return {
            result: { type: "object", subtype: "error", description: String(e) },
            exceptionDetails: { text: String(e) }
        };
    }
});

/* }}} */
/* {{{ Servers */

RemoteInput.methods = () => Array.from(s_Methods.keys());

/* Runs |method| : a promise of its result */
RemoteInput.call = function(method, params = {}, session = null) {
    const fn = s_Methods.get(method);
    if (!fn) {
        return Promise.reject(new Error(`Unknown method ${method}`));
    }
    try {
        return Promise.resolve(fn(params || {}, session));
    } catch (e) {
        return Promise.reject(e);
    }
};

/* Gives the methods to another server : handle(method, fn(params, session)) */
RemoteInput.register = function(handle) {
    for (const [name, fn] of s_Methods) {
        handle(name, fn);
    }
};

/* The standalone server : { port } (0 or nothing : a free one), returns the port */
RemoteInput.start = function(options = {}) {
    if (RemoteInput.server) {
        return RemoteInput.port;
    }
    const host = options.host || "127.0.0.1";
    const ports = [];
    if (options.port) {
        ports.push(Number(options.port));
    } else {
        for (let p = 9330; p < 9430; p++) ports.push(p);
        /* Several instances start at the same time : don't all try the same ports first */
        for (let i = ports.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [ports[i], ports[j]] = [ports[j], ports[i]];
        }
    }
    let server = null, port = 0, error = null;
    for (const p of ports) {
        try {
            server = new WebSocketServer(`ws://${host}:${p}/`);
            port = p;
            break;
        } catch (e) {
            error = e;
        }
    }
    if (!server) {
        console.error(`[control] can't listen : ${error}`);
        return 0;
    }
    let sessions = 0;
    server.onopen = (client) => {
        client._session = { id: ++sessions };
    };
    server.onmessage = (client, ev) => {
        let msg;
        try {
            msg = JSON.parse(ev.data);
        } catch (e) {
            client.send(JSON.stringify({ error: { message: "Invalid JSON" } }));
            return;
        }
        RemoteInput.call(msg.method, msg.params, client._session).then(
            (result) => client.send(JSON.stringify({ id: msg.id, result: result === undefined ? {} : result })),
            (e) => client.send(JSON.stringify({ id: msg.id, error: { message: String(e && e.message || e) } })));
    };
    server.onclose = (client) => {
        if (client._session) RemoteInput.dropPointer("client-" + client._session.id);
    };
    RemoteInput.server = server;
    RemoteInput.port = port;
    console.log(`[control] ws://${host}:${port}`);
    return port;
};

/* --control or --control=PORT in the arguments of nidium */
RemoteInput.autoStart = function() {
    const argv = typeof process != "undefined" && process.argv ? process.argv : [];
    const arg = argv.find(a => a == "--control" || String(a).indexOf("--control=") == 0);
    if (!arg) {
        return 0;
    }
    const port = arg.indexOf("=") > 0 ? Number(arg.slice(arg.indexOf("=") + 1)) : 0;
    if (argv.indexOf("--show-pointers") >= 0) {
        s_ShowPointers = true;
    }
    return RemoteInput.start({ port });
};

/* }}} */
