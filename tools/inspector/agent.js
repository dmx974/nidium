/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The agent of the inspector : evaluated in the inspected application (CDP
    Runtime.evaluate), it defines globalThis.__nidiumAgent. Every call returns
    JSON text, so the inspector only needs Runtime.evaluate from the server.

    tree()                  the elements : { id, tag, name, cls, text, children }
    node(id)                an element : geometry, layout, style, props
    highlight(id, opts)     draws its box model over the application ; hideHighlight()
    layers()                the canvases in the order they are composed
    setStyle(id, k, v)      changes a style (NSS property) of an element
    evalRepl(code)          evaluates, keeps the result : a preview ({ ref })
    expand(ref)             the properties of a kept object
    complete(text)          the completions of an expression ("window.doc")
    drain()                 what happened since the last call : logs, repaints,
                            store events, frames (when recording), errors
    record(on)              samples every frame (rAF) while on
    stores(), restore(i)    the stores and their history : time travel
    spans(t0, t1)           what JS ran between two times (while recording) : the
                            callbacks of the timers, of requestAnimationFrame, the
                            events emitted and the paint() of the elements
    elementAt(x, y)         the deepest element under a point of the window
*/
(function() {
    const VERSION = 26;
    if (globalThis.__nidiumAgent && globalThis.__nidiumAgent.version === VERSION) {
        return "already";
    }
    const old = globalThis.__nidiumAgent;
    if (old && old.dispose) old.dispose();

    const Elements = require("Elements");
    const Template = require("Template");
    /* performance.now() when nidium has it (milliseconds, fractional), Date.now() otherwise */
    const pnow = globalThis.performance && typeof performance.now == "function" ? () => performance.now() : () => Date.now();
    const root = document.canvas;
    const ids = new WeakMap();
    const byId = new Map();
    let nextId = 1;
    const refs = new Map();
    let nextRef = 1;
    const MAX_LOGS = 500;
    const out = { logs: [], repaints: new Map(), store: [], frames: [], errors: [], events: [] };
    const restorers = [];

    function idOf(el) {
        let id = ids.get(el);
        if (!id) {
            id = nextId++;
            ids.set(el, id);
            byId.set(id, new WeakRef(el));
        }
        return id;
    }

    function get(id) {
        const w = byId.get(id);
        const el = w && w.deref();
        return el || null;
    }

    function isMine(el) {
        return el && el.__inspectorOwned;
    }

    function tagOf(el) {
        try {
            if (el.tagName) return String(el.tagName);
        } catch (e) {}
        return el.constructor && el.constructor.name ? el.constructor.name.toLowerCase() : "canvas";
    }

    function textOf(el) {
        try {
            if (el.nodeValue !== undefined && el.nodeValue !== null) return String(el.nodeValue).slice(0, 80);
        } catch (e) {}
        return "";
    }

    function dims(el) {
        try {
            const d = el.getDimensions();
            return { x: d.aleft, y: d.atop, w: d.width, h: d.height, left: d.left, top: d.top };
        } catch (e) {
            return { x: 0, y: 0, w: 0, h: 0, left: 0, top: 0 };
        }
    }

    /* The window as preview() captures it has the title bar of the framework above the application,
       which the application doesn't have in its coordinates (window.contentTop, 0 without such a
       bar) : what goes with the picture (layers(), info()) is in the captured window. */
    function barTop() {
        return Number(window.contentTop) || 0;
    }

    /* {{{ Elements */

    function tree(el, depth) {
        const id = idOf(el);
        const children = [];
        let kids = [];
        try { kids = el.getChildren(); } catch (e) {}
        for (const c of kids) {
            if (!isMine(c)) children.push(tree(c, depth + 1));
        }
        const d = dims(el);
        let cls = "";
        try { cls = el.attributes && el.attributes.class ? String(el.attributes.class) : ""; } catch (e) {}
        let name = "";
        try { name = el.id ? String(el.id) : ""; } catch (e) {}
        return {
            id, tag: el === root ? "document" : tagOf(el), name, cls, text: textOf(el),
            component: !!(el.constructor && el.constructor.definition),
            w: Math.round(d.w || 0), h: Math.round(d.h || 0),
            hidden: el.visible === false || (el.style && el.style.display == "none"),
            children
        };
    }

    const LAYOUT = ["position", "display", "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
        "left", "top", "right", "bottom", "marginLeft", "marginTop", "marginRight", "marginBottom",
        "paddingLeft", "paddingTop", "paddingRight", "paddingBottom", "flexDirection", "flexGrow", "flexShrink",
        "flexBasis", "flexWrap", "justifyContent", "alignItems", "alignSelf", "alignContent", "gap", "rowGap",
        "columnGap", "aspectRatio"];
    const PAINT = ["backgroundColor", "color", "borderColor", "borderWidth", "borderRadius",
        "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius",
        "opacity", "fontSize", "fontFamily", "fontWeight", "lineHeight", "textAlign",
        "boxShadow", "shadowBlur", "shadowColor", "shadowOffsetX", "shadowOffsetY",
        "transform", "overflow", "cursor", "zIndex"];

    function plain(v) {
        if (v === undefined || v === null) return null;
        if (typeof v == "number") return isFinite(v) ? Math.round(v * 100) / 100 : String(v);
        if (typeof v == "boolean" || typeof v == "string") return v;
        try { return String(v); } catch (e) { return "?"; }
    }

    function node(id) {
        const el = get(id);
        if (!el) return null;
        const d = dims(el);
        const style = {}, paint = {};
        const s = el.style || {};
        for (const k of LAYOUT) {
            let v;
            try { v = s[k]; } catch (e) {}
            if (v !== undefined && v !== "" && v !== null) style[k] = plain(v);
        }
        for (const k of PAINT) {
            let v;
            try { v = s[k]; } catch (e) {}
            if (v !== undefined && v !== "" && v !== null) paint[k] = plain(v);
        }
        const box = {};
        for (const k of ["margin", "padding"]) {
            box[k] = ["Top", "Right", "Bottom", "Left"].map((side) => {
                let v = 0;
                try { v = Number(s[k + side]) || 0; } catch (e) {}
                return v;
            });
        }
        let border = 0;
        try { border = Number(s.borderWidth) || 0; } catch (e) {}
        box.border = [border, border, border, border];
        /* The props of a component of the kit */
        const props = {};
        try {
            const cls = el.constructor;
            const defs = cls && (cls._uiProps || cls.definition && cls.definition.props || cls.props);
            if (defs) for (const k of Object.keys(defs)) props[k] = plain(el[k]);
        } catch (e) {}
        const canvas = {};
        for (const k of ["opacity", "visible", "overflow", "ownSurface", "pointerEvents", "scrollableX", "scrollableY",
                         "scrollLeft", "scrollTop", "coating", "scale", "rotate", "translateX", "translateY"]) {
            try {
                const v = el[k];
                if (v !== undefined) canvas[k] = plain(v);
            } catch (e) {}
        }
        let attrs = {};
        try {
            for (const k of Object.keys(el.attributes || {})) attrs[k] = plain(el.attributes[k]);
        } catch (e) {}
        /* Classify classes into NSS rules vs Tailwind utilities */
        const classes = [];
        const nssMatched = {};
        try {
            const rawCls = (el.attributes && el.attributes.class) ? String(el.attributes.class).trim() : "";
            const nss = root && typeof root.getNSS == "function" ? (root.getNSS() || {}) : {};
            if (rawCls) {
                for (const tok of rawCls.split(/\s+/)) {
                    if (!tok) continue;
                    const isNSS = Object.prototype.hasOwnProperty.call(nss, tok);
                    classes.push({ name: tok, kind: isNSS ? "nss" : "tw" });
                    if (isNSS && nss[tok]) {
                        const clean = {};
                        for (const rk of Object.keys(nss[tok])) clean[rk] = plain(nss[tok][rk]);
                        nssMatched[tok] = clean;
                    }
                }
            }
        } catch (e) {}
        const nativePaint = !!el.__nativeBox;
        const owner = Template.inspectComponent && Template.inspectComponent(el);
        const component = owner && { id: idOf(owner.element), name: owner.name, file: owner.file, signals: owner.signals };
        return { id, tag: tagOf(el), text: textOf(el), x: d.x, y: d.y, w: d.w, h: d.h, left: d.left, top: d.top,
                 style, paint, box, props, canvas, attrs, classes, nssMatched, nativePaint, component };
    }

    function setSignal(id, key, value) {
        return !!Template.inspectComponent(get(id), { key, value });
    }

    let signalTrap = null;
    function breakOnWrite(id, key) {
        if (signalTrap) signalTrap(true);
        signalTrap = id ? Template.breakOnWrite(get(id), key) : null;
        return !!signalTrap;
    }

    // Element.processClasses merges resolved declarations. Keep the previous
    // values of new utilities so removing an override actually undoes it.
    const classOverrides = new WeakMap();
    function setClasses(id, classStr) {
        const el = get(id);
        if (!el) return false;
        try {
            const next = String(classStr || "").trim();
            if (!el.attributes) el.attributes = {};
            const tw = require("Tailwind");
            const nss = el.getNSS?.() || root.getNSS?.() || {};
            const resolve = list => Object.assign({}, ...String(list || "").split(/\s+/).filter(Boolean)
                .map(c => Object.hasOwn(nss, c) ? nss[c] : tw.resolve(c)));
            const old = resolve(el.attributes.class), now = resolve(next);
            const saved = classOverrides.get(el) || new Map();
            classOverrides.set(el, saved);
            for (const key of Object.keys(now)) {
                if (!(key in old) && !saved.has(key)) saved.set(key, el.style[key]);
            }
            for (const key of Object.keys(old)) {
                if (key in now) continue;
                if (saved.has(key)) el.style[key] = saved.get(key);
                else if (String(el.style[key]) === String(old[key])) el.style[key] = undefined;
                saved.delete(key);
            }
            el.attributes.class = next;
            if (typeof el.processClasses == "function") {
                el.processClasses(next);
            } else if (typeof el.applyTailwind == "function") {
                el.applyTailwind(next);
            }
            el.requestPaint && el.requestPaint();
            return true;
        } catch (e) {
            return String(e);
        }
    }

    function tailwindStats() {
        try {
            if (root && typeof root.tailwindStats == "function") return root.tailwindStats();
        } catch (e) {}
        return null;
    }

    function nssSheet() {
        try {
            const nss = root && typeof root.getNSS == "function" ? root.getNSS() : null;
            if (!nss) return {};
            const outNss = {};
            for (const sel of Object.keys(nss)) {
                const def = nss[sel];
                if (!def || typeof def != "object") continue;
                outNss[sel] = {};
                for (const k of Object.keys(def)) outNss[sel][k] = plain(def[k]);
            }
            return outNss;
        } catch (e) {
            return {};
        }
    }

    function routerInfo() {
        try {
            const R = typeof require == "function" ? require("Router") : null;
            const r = R && typeof R.useRouter == "function" ? R.useRouter() : null;
            if (!r) return { active: false };
            const cur = r.current && r.current.value ? r.current.value : null;
            const routes = (r.routes || []).map((rt) => ({
                path: rt.path || "", name: rt.name || "", title: rt.title || "",
                component: typeof rt.component == "string" ? rt.component : (rt.component && rt.component.name) || ""
            }));
            const hist = Array.isArray(r.history && r.history.value ? r.history.value : r.history)
                ? (r.history.value || r.history).map((h) => typeof h == "string" ? h : (h && (h.fullPath || h.path)) || String(h))
                : [];
            return {
                active: true,
                path: r.path ? r.path.value : (cur && cur.path) || "/",
                fullPath: r.fullPath ? r.fullPath.value : (r.path ? r.path.value : "/"),
                name: (cur && cur.name) || "",
                params: (r.params && r.params.value) || (cur && cur.params) || {},
                query: (r.query && r.query.value) || (cur && cur.query) || {},
                meta: (cur && cur.meta) || {},
                canGoBack: !!(r.canGoBack && r.canGoBack.value),
                canGoForward: !!(r.canGoForward && r.canGoForward.value),
                routes, history: hist.slice(-40)
            };
        } catch (e) {
            return { active: false };
        }
    }

    function routerNav(action, arg) {
        try {
            const R = require("Router");
            const r = R && R.useRouter && R.useRouter();
            if (!r) return false;
            if (action == "push") r.push(String(arg || "/"));
            else if (action == "back") r.back && r.back();
            else if (action == "forward") r.forward && r.forward();
            return true;
        } catch (e) {
            return String(e);
        }
    }

    function perfSnapshot() {
        const st = document.getFrameStats ? document.getFrameStats() : null;
        let mem = null;
        try { mem = document.getMemoryStats ? document.getMemoryStats() : null; } catch (e) {}
        return {
            stats: st,
            tailwind: tailwindStats(),
            memory: memory(),
            memStats: mem ? { heap: mem.heap || 0, surfaceBytes: mem.surfaceBytes || 0, surfaces: mem.surfaces || 0, gcNumber: mem.gcNumber || 0 } : null,
            now: pnow()
        };
    }

    // Collect the more expensive breakdown only while the Nidium tab is open.
    function health(system) {
        const os = require("OS");
        const counters = os.stats ? os.stats() : {};
        const base = { now: pnow(), platform: os.platform, ...counters };
        if (system) return base;
        const stats = document.getFrameStats();
        const m = document.getMemoryStats();
        const groups = new Map();
        // Reuse the trace. Count outermost paint calls once even if a widget
        // calls the paint method of its superclass.
        const byCanvas = new Map();
        let lastPaint;
        if (recording) {
            for (let i = spanList.length - 1; i >= 0; i--) {
                const event = spanList[i];
                if (event[3] + event[4] < base.now - 500) break;
                if (event[0] !== "paint") continue;
                if (lastPaint && lastPaint[6] === event[6] && lastPaint[3] <= event[3] &&
                    lastPaint[3] + lastPaint[4] >= event[3] + event[4]) continue;
                lastPaint = event;
                const id = event[6];
                const entry = byCanvas.get(id) || { ms: 0, count: 0 };
                entry.count++;
                entry.ms += event[4];
                byCanvas.set(id, entry);
            }
        }
        let nodes = 0, boxes = 0, instances = 0;
        function visit(el) {
            if (isMine(el)) return;
            nodes++;
            if (el.__nativeBox) boxes++;
            const def = el.constructor && el.constructor.definition;
            if (def) instances++;
            const tag = def ? def.name : tagOf(el);
            if (!groups.has(tag)) groups.set(tag, { tag, id: idOf(el), count: 0, component: !!def, boxes: 0, paints: 0, ms: 0, peak: 0 });
            const g = groups.get(tag);
            g.count++;
            if (el.__nativeBox) g.boxes++;
            const paint = byCanvas.get(idOf(el));
            if (paint) {
                g.paints += paint.count;
                g.ms += paint.ms;
                if (paint.ms > g.peak) { g.peak = paint.ms; g.id = idOf(el); }
            }
            wrapPaint(el);
            for (const child of el.getChildren()) visit(child);
        }
        visit(root);
        let recorded = 0, webgl = 0, recordBytes = 0, cached = 0, glBytes = 0;
        for (const c of m.canvases) {
            if (c.recording) recorded++;
            if (c.type === "webgl") { webgl++; glBytes += c.surface; }
            recordBytes += c.record;
            cached += c.cached;
        }
        return { ...base, ...stats, heap: m.heap, collections: m.gcNumber, recorded, webgl,
            recordBytes, cached, glBytes, nodes, boxes, instances, groups: [...groups.values()], recording,
            contexts: m.canvases.length, stores: Store && Store.all ? Store.all().size : 0,
            moves: Template.stats.moves, inserts: Template.stats.inserts,
            audio: snd.mod && snd.mod.ready ? snd.mod.sampleRate : null, ...tailwindStats() };
    }

    function setStyle(id, name, value) {
        const el = get(id);
        if (!el) return false;
        const num = Number(value);
        const v = value === "" ? undefined : (value !== true && value !== false && !isNaN(num) && String(value).trim() !== "" ? num : value);
        try {
            el.style[name] = v;
            el.requestPaint && el.requestPaint();
        } catch (e) {
            return String(e);
        }
        return true;
    }

    function setProp(id, name, value) {
        const el = get(id);
        if (!el) return false;
        el[name] = value;
        el.requestPaint && el.requestPaint();
        return true;
    }

    /* The deepest element under a point */
    function elementAt(x, y) {
        let found = null;
        const walk = (el) => {
            if (isMine(el)) return;
            const d = dims(el);
            if (el.visible === false || el.style?.display === "none" || el.opacity === 0) return;
            if (x >= d.x && y >= d.y && x < d.x + d.w && y < d.y + d.h) found = el;
            else if (el.overflow === false) return;
            let kids = [];
            try { kids = el.getChildren(); } catch (e) {}
            for (const c of kids) walk(c);
        };
        walk(root);
        return found ? idOf(found) : 0;
    }

    /* }}} */
    /* {{{ Highlight : a canvas of its own over the application */

    /* Kept when it's hidden : a new one would be a new surface each time */
    let overlay = null;
    function ensureOverlay() {
        if (overlay && overlay.getParent()) return overlay;
        if (overlay) {
            root.add(overlay);
            return overlay;
        }
        const w = Math.round(dims(root).w) || 1, h = Math.round(dims(root).h) || 1;
        overlay = new Canvas(w, h);
        overlay.__inspectorOwned = true;
        overlay.position = "absolute";
        overlay.left = 0;
        overlay.top = 0;
        overlay.pointerEvents = pickOn;
        overlay.ctx2 = overlay.getContext("2d");
        root.add(overlay);
        return overlay;
    }

    /* The overlay shows the heat map (when on), then the highlighted element */
    let hlId = 0;
    function redrawOverlay() {
        if (!heatOn && !hlId && !pickOn) {
            if (overlay && overlay.getParent()) overlay.removeFromParent();
            return true;
        }
        const o = ensureOverlay();
        o.bringToFront();
        const ctx = o.ctx2;
        const W = Math.round(dims(root).w), H = Math.round(dims(root).h);
        if (o.width != W || o.height != H) {
            o.width = W;
            o.height = H;
        }
        ctx.clearRect(0, 0, W, H);
        if (heatOn) drawHeat(ctx, W, H);
        if (hlId) drawBox(ctx, hlId, W, H);
        return true;
    }

    /* Pick : the overlay takes the mouse, the element under it is highlighted, a click picks it */
    let pickOn = false, picked = 0;
    function setPick(on) {
        pickOn = !!on;
        if (pickOn) {
            const o = ensureOverlay();
            o.pointerEvents = true;
            o.bringToFront();
            if (!o.__pickBound) {
                o.__pickBound = true;
                o.addEventListener("mousemove", (e) => {
                    if (!pickOn) return;
                    const id = elementAt(e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y);
                    if (id !== hlId) highlight(id);
                });
                o.addEventListener("mousedown", (e) => {
                    if (!pickOn) return;
                    picked = elementAt(e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y);
                    hlId = 0;
                    setPick(false);
                });
            }
        } else if (overlay) {
            overlay.pointerEvents = false;
        }
        redrawOverlay();
        return pickOn;
    }

    function hideHighlight() {
        hlId = 0;
        return redrawOverlay();
    }

    function highlight(id) {
        hlId = get(id) ? id : 0;
        return redrawOverlay();
    }

    function drawBox(ctx, id, W, H) {
        const info = node(id);
        if (!info) return;
        const [mt, mr, mb, ml] = info.box.margin, [pt, pr, pb, pl] = info.box.padding;
        const x = info.x, y = info.y, w = info.w, h = info.h;
        /* Margin, padding, content : the colors of the box models */
        ctx.fillStyle = "rgba(246, 178, 107, 0.45)";
        ctx.fillRect(x - ml, y - mt, w + ml + mr, mt);
        ctx.fillRect(x - ml, y + h, w + ml + mr, mb);
        ctx.fillRect(x - ml, y, ml, h);
        ctx.fillRect(x + w, y, mr, h);
        ctx.fillStyle = "rgba(147, 196, 125, 0.45)";
        ctx.fillRect(x, y, w, pt);
        ctx.fillRect(x, y + h - pb, w, pb);
        ctx.fillRect(x, y + pt, pl, h - pt - pb);
        ctx.fillRect(x + w - pr, y + pt, pr, h - pt - pb);
        ctx.fillStyle = "rgba(111, 168, 220, 0.45)";
        ctx.fillRect(x + pl, y + pt, Math.max(0, w - pl - pr), Math.max(0, h - pt - pb));
        ctx.strokeStyle = "#4fe3ff";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        /* The label */
        const label = info.tag + (info.attrs && info.attrs.id ? "#" + info.attrs.id : "") + "  " +
                      Math.round(w) + " \u00d7 " + Math.round(h);
        ctx.font = "12px Consolas";
        const tw = ctx.measureText(label).width + 16;
        let ly = y + h + 6;
        if (ly + 24 > H) ly = Math.max(2, y - 30);
        const lx = Math.max(2, Math.min(x, W - tw - 2));
        ctx.fillStyle = "rgba(3, 12, 18, 0.94)";
        ctx.fillRect(lx, ly, tw, 24, 5);
        ctx.fillStyle = "#4fe3ff";
        ctx.textBaseline = "middle";
        ctx.fillText(label, lx + 8, ly + 12);
        return true;
    }

    /* }}} */
    /* {{{ Layers : the canvases in the order they are composed */

    function layers() {
        const list = [];
        const top = barTop();
        const walk = (el, depth, alpha, clip, parent) => {
            if (isMine(el)) return;
            const d = dims(el);
            let ov = true;
            try { ov = el.overflow !== false; } catch (e) {}
            let op = 1;
            try { op = el.opacity === undefined ? 1 : Number(el.opacity); } catch (e) {}
            const vis = el.visible !== false && !(el.style && el.style.display == "none");
            const a = alpha * op;
            const box = { x: d.x, y: d.y + top, w: d.w, h: d.h };
            let own = false, ctxType = "";
            try { own = !!el.ownSurface; } catch (e) {}
            try { ctxType = el.__nativeBox ? "box" : (el._ctx ? "2d" : ""); } catch (e) {}
            const id = idOf(el);
            list.push({ id, parent, clips: !ov, tag: el === root ? "document" : tagOf(el), depth, x: box.x, y: box.y, w: box.w, h: box.h,
                        opacity: Math.round(a * 1000) / 1000, visible: vis, clip, own, ctx: ctxType,
                        name: (() => { try { return el.id || ""; } catch (e) { return ""; } })() });
            if (!vis) return;
            let childClip = clip;
            if (!ov) {
                const c = clip || { x: -1e9, y: -1e9, w: 2e9, h: 2e9 };
                const x0 = Math.max(c.x, box.x), y0 = Math.max(c.y, box.y);
                const x1 = Math.min(c.x + c.w, box.x + box.w), y1 = Math.min(c.y + c.h, box.y + box.h);
                childClip = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
            }
            let kids = [];
            try { kids = el.getChildren(); } catch (e) {}
            for (const c of kids) walk(c, depth + 1, a, childClip, id);
        };
        walk(root, 0, 1, null, 0);
        return { width: dims(root).w, height: dims(root).h + top, layers: list };
    }

    // Both are read in one event-loop turn, after composition. An unchanged
    // window never incurs a GPU readback, tree walk or base64 transfer.
    function preview(previous, edge) {
        const drawn = document.getFrameStats().drawn;
        if (previous === drawn) return null;
        const start = pnow();
        const png = new Uint8Array(window.captureWindow(edge)).toBase64();
        const layout = layers();
        return { png, drawn, layout, cost: pnow() - start };
    }

    /* }}} */
    /* {{{ Console, REPL, previews */

    function describe(v, depth) {
        const t = typeof v;
        if (v === null) return { type: "null", text: "null" };
        if (t == "undefined") return { type: "undefined", text: "undefined" };
        if (t == "string") return { type: "string", text: v.length > 2000 ? v.slice(0, 2000) + "\u2026" : v };
        if (t == "number" || t == "boolean" || t == "bigint") return { type: t, text: String(v) };
        if (t == "symbol") return { type: "symbol", text: v.toString() };
        if (t == "function") {
            const ref = keep(v);
            return { type: "function", text: "\u0192 " + (v.name || "anonymous") + "()", ref };
        }
        /* An object : a preview of its first properties */
        const ref = keep(v);
        let cls = "Object";
        try { cls = v.constructor && v.constructor.name ? v.constructor.name : "Object"; } catch (e) {}
        if (Array.isArray(v)) cls = "Array(" + v.length + ")";
        if (v instanceof Error) return { type: "error", text: String(v) + (v.stack ? "\n" + v.stack : ""), ref, cls };
        const preview = [];
        if (depth < 1) {
            let keys = [];
            try { keys = Array.isArray(v) ? v.slice(0, 8).map((_, i) => String(i)) : Object.keys(v).slice(0, 8); } catch (e) {}
            for (const k of keys) {
                let x;
                try { x = v[k]; } catch (e) { x = "?"; }
                const d = describe(x, depth + 1);
                preview.push({ key: k, type: d.type, text: d.type == "object" ? d.cls : d.text });
            }
        }
        let size = 0;
        try { size = Array.isArray(v) ? v.length : Object.keys(v).length; } catch (e) {}
        return { type: "object", cls, ref, preview, size };
    }

    function keep(v) {
        const ref = nextRef++;
        refs.set(ref, v);
        if (refs.size > 2000) refs.delete(refs.keys().next().value);
        return ref;
    }

    function expand(ref) {
        const v = refs.get(ref);
        if (v === undefined || v === null) return [];
        const outp = [];
        let names = [];
        try {
            names = Object.getOwnPropertyNames(v);
        } catch (e) {}
        for (const k of names.slice(0, 300)) {
            let x;
            try { x = v[k]; } catch (e) { x = "(" + e + ")"; }
            const d = describe(x, 1);
            outp.push(Object.assign({ key: k }, d));
        }
        let proto = null;
        try { proto = Object.getPrototypeOf(v); } catch (e) {}
        if (proto && proto !== Object.prototype && proto !== Array.prototype && proto !== Function.prototype) {
            outp.push(Object.assign({ key: "[[Prototype]]" }, describe(proto, 1)));
        }
        return outp;
    }

    function evalRepl(code) {
        try {
            const v = (0, eval)(code);
            globalThis.$_ = v;
            return describe(v, 0);
        } catch (e) {
            return { type: "error", text: String(e) + (e && e.stack ? "\n" + e.stack : "") };
        }
    }

    function complete(text) {
        const m = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)?\.?([A-Za-z_$][\w$]*)?$/.exec(text);
        let base = globalThis, prefix = text, path = "";
        const dot = text.lastIndexOf(".");
        if (dot >= 0) {
            path = text.slice(0, dot);
            prefix = text.slice(dot + 1);
            try { base = (0, eval)(path); } catch (e) { return { items: [], prefix }; }
        } else {
            const mm = /([A-Za-z_$][\w$]*)$/.exec(text);
            prefix = mm ? mm[1] : "";
        }
        void m;
        if (base === null || base === undefined) return { items: [], prefix };
        const seen = new Set();
        const items = [];
        let o = Object(base), level = 0;
        while (o && level < 6) {
            let names = [];
            try { names = Object.getOwnPropertyNames(o); } catch (e) {}
            for (const n of names) {
                if (seen.has(n) || !n.startsWith(prefix) || /^\d/.test(n)) continue;
                seen.add(n);
                let kind = "property";
                try {
                    const desc = Object.getOwnPropertyDescriptor(o, n);
                    if (desc && typeof desc.value == "function") kind = "method";
                    else if (desc && desc.get) kind = "getter";
                } catch (e) {}
                items.push({ name: n, kind });
            }
            o = Object.getPrototypeOf(o);
            level++;
        }
        items.sort((a, b) => a.name.length - b.name.length || (a.name < b.name ? -1 : 1));
        return { items: items.slice(0, 60), prefix };
    }

    /* The console of the application is copied here */
    const consoleOriginal = {};
    for (const level of ["log", "info", "warn", "error", "debug"]) {
        const fn = console[level];
        if (typeof fn != "function") continue;
        consoleOriginal[level] = fn;
        console[level] = function(...args) {
            /* The trace of the old RemoteDebug.js ("got Runtime.evaluate true") isn't the application's */
            if (args.length == 3 && args[0] === "got" && typeof args[2] == "boolean") return fn.apply(this, args);
            out.logs.push({ level, time: Date.now(), args: args.map((a) => describe(a, 0)) });
            if (out.logs.length > MAX_LOGS) out.logs.shift();
            return fn.apply(this, args);
        };
    }
    restorers.push(() => Object.assign(console, consoleOriginal));

    /* Uncaught errors */
    const prevError = window.onerror;
    window.onerror = function(msg, file, line, col, err) {
        out.logs.push({ level: "error", time: Date.now(), args: [{ type: "error", text: String(msg) + (file ? "  " + file + ":" + line : "") }] });
        return prevError ? prevError.apply(this, arguments) : false;
    };
    restorers.push(() => { window.onerror = prevError; });

    /* }}} */
    /* {{{ Repaints, paint time, heat */

    const proto = Elements.Element.prototype;
    const requestPaint = proto.requestPaint;
    let frameRepaints = 0;
    proto.requestPaint = function() {
        if (!this.__inspectorOwned) {
            const id = idOf(this);
            out.repaints.set(id, (out.repaints.get(id) || 0) + 1);
            frameRepaints++;
            addHeat(this, id, 0.15);
        }
        return requestPaint.apply(this, arguments);
    };
    restorers.push(() => { proto.requestPaint = requestPaint; });

    /*
        Spans : each callback that runs while recording ([kind, name, where,
        start, duration, depth, element id]), kept for 6 seconds. Where a
        callback comes from is read once per function, from the stack of the
        call that gave it (setTimeout()...).
    */
    let spanList = [], spanDepth = 0, spanOn = false;
    const whereOf = new WeakMap();
    /*
        Where a callback was given : an Error made then (the stack is taken at
        once, cheap), turned into text only when the x-ray asks for the spans
        (formatting a stack costs ~10 µs, for each requestAnimationFrame()).
    */
    const whereText = new WeakMap();
    function where(err) {
        if (!err || typeof err == "string") return err || "";
        let s = whereText.get(err);
        if (s === undefined) {
            s = caller(err);
            whereText.set(err, s);
        }
        return s;
    }
    function caller(err) {
        let st = "";
        try { st = err.stack || ""; } catch (e) {}
        /* The first frame that isn't the agent (evaluated by RemoteDebug) */
        const line = st.split("\n").find((l) => l.trim() && !/RemoteDebug\.js line \d+ > eval/.test(l)) || "";
        const m = /^(.*)@(.*):(\d+):\d+$/.exec(line.trim());
        if (!m) return "";
        const file = m[2].replace(/^.*[\/]/, "");
        return (m[1] ? m[1].replace(/^.*\//, "") + " " : "") + file + ":" + m[3];
    }
    function noteWhere(fn) {
        if (spanOn && typeof fn == "function" && !whereOf.has(fn)) whereOf.set(fn, new Error());
    }
    function span(kind, name, where, id, fn, self, args) {
        if (!spanOn) return fn.apply(self, args);
        const t0 = pnow(), depth = spanDepth++;
        try {
            return fn.apply(self, args);
        } finally {
            spanDepth--;
            spanList.push([kind, name, where, t0, pnow() - t0, depth, id]);
            if (spanList.length > 20000) spanList.splice(0, 5000);
        }
    }
    function spans(a, b) {
        const limit = pnow() - 6000;
        let i = 0;
        while (i < spanList.length && spanList[i][3] < limit) i++;
        if (i) spanList.splice(0, i);
        const list = spanList.filter((s) => s[3] + s[4] >= a && s[3] <= b);
        for (const s of list) if (typeof s[2] != "string") s[2] = where(s[2]);
        return list;
    }

    /*
        The paint() of the classes that paint in JS (the components of the kit...)
        is timed. Never the one of Elements.Element : nidium compares it to know
        which elements it paints natively.
    */
    const wrapped = new Set();
    let paintAcc = 0;
    /* The start and the duration of each paint() while recording : given to the record of their frame */
    let paintTimes = [];
    function wrapPaint(el) {
        let p = Object.getPrototypeOf(el);
        while (p && p !== proto && p !== Object.prototype) {
            const desc = Object.getOwnPropertyDescriptor(p, "paint");
            if (desc && typeof desc.value == "function" && !wrapped.has(p)) {
                wrapped.add(p);
                const fn = desc.value, owner = p;
                owner.paint = function() {
                    const t0 = pnow();
                    try {
                        return span("paint", "paint() " + describeTarget(this), "", idOf(this), fn, this, arguments);
                    } finally {
                        const ms = pnow() - t0;
                        paintAcc += ms;
                        if (recording && native && paintTimes.length < 65536) paintTimes.push(t0, ms);
                        addHeat(this, idOf(this), ms);
                    }
                };
                restorers.push(() => { owner.paint = fn; });
            }
            p = Object.getPrototypeOf(p);
        }
    }

    /* Heat : the time spent on each element (ms, plus a share per repaint), halved every second */
    const heat = new Map();
    let heatOn = false, heatTimer = null, heatLast = Date.now();
    function addHeat(el, id, v) {
        if (!heatOn) return;
        const h = heat.get(id);
        if (h) h.v += v;
        else heat.set(id, { v, peak: 0 });
    }

    function drawHeat(ctx, W, H) {
        const now = Date.now(), k = Math.pow(0.5, (now - heatLast) / 1000);
        heatLast = now;
        ctx.fillStyle = "rgba(0, 6, 12, 0.35)";
        ctx.fillRect(0, 0, W, H);
        const list = [];
        for (const [id, h] of heat) {
            h.v *= k;
            const el = get(id);
            if (!el || h.v < 0.01) { heat.delete(id); continue; }
            const d = dims(el);
            if (d.w < 1 || d.h < 1) continue;
            list.push({ d, v: h.v });
        }
        list.sort((a, b) => b.d.w * b.d.h - a.d.w * a.d.h);
        ctx.font = "11px Consolas";
        ctx.textBaseline = "top";
        for (const { d, v } of list) {
            const f = Math.min(1, v / 4);
            const r = Math.round(40 + 215 * Math.min(1, f * 2)), g = Math.round(200 * (1 - f) + 60 * f), b = Math.round(255 * (1 - f));
            ctx.fillStyle = "rgba(" + r + "," + g + "," + b + "," + (0.12 + f * 0.45) + ")";
            ctx.fillRect(d.x, d.y, d.w, d.h);
            ctx.strokeStyle = "rgba(" + r + "," + g + "," + b + "," + (0.5 + f * 0.5) + ")";
            ctx.lineWidth = 1;
            ctx.strokeRect(d.x + 0.5, d.y + 0.5, d.w - 1, d.h - 1);
            ctx.fillStyle = "rgba(255,255,255," + (0.5 + f * 0.5) + ")";
            if (d.w > 60 && d.h > 14) ctx.fillText(v.toFixed(2) + " ms/s", d.x + 3, d.y + 2);
            else if (f > 0.05) ctx.fillText(v.toFixed(2), d.x + d.w + 3, d.y);
        }
        ctx.fillStyle = "rgba(255,177,59,0.95)";
        ctx.fillText("HEAT // time spent per element (paint + repaints, ms per second)", 8, H - 18);
    }

    function setHeat(on) {
        heatOn = !!on;
        if (heatTimer) { clearInterval(heatTimer); heatTimer = null; }
        if (heatOn) {
            walkWrap();
            heatTimer = rawInterval.call(globalThis, redrawOverlay, 100);
        }
        redrawOverlay();
        return heatOn;
    }
    restorers.push(() => heatTimer && clearInterval(heatTimer));

    function walkWrap() {
        const walk = (el) => {
            if (isMine(el)) return;
            wrapPaint(el);
            let kids = [];
            try { kids = el.getChildren(); } catch (e) {}
            for (const c of kids) walk(c);
        };
        walk(root);
    }
    walkWrap();

    /* }}} */
    /* {{{ JS time : the callbacks of the timers and of requestAnimationFrame */

    let jsAcc = 0;
    const timed = (fn, kind) => {
        if (typeof fn != "function") return fn;
        noteWhere(fn);
        return function() {
            const t0 = pnow();
            try {
                return span(kind, fn.name || "anonymous", whereOf.get(fn) || "", 0, fn, this, arguments);
            } finally {
                jsAcc += pnow() - t0;
                if (gpuState.active.length) glEndActive();
            }
        };
    };
    const rawRAF = globalThis.requestAnimationFrame;
    const rawTimeout = globalThis.setTimeout, rawInterval = globalThis.setInterval;
    globalThis.requestAnimationFrame = function(fn) { return rawRAF.call(this, timed(fn, "raf")); };
    globalThis.setTimeout = function(fn, ...rest) { return rawTimeout.call(this, timed(fn, "timeout"), ...rest); };
    globalThis.setInterval = function(fn, ...rest) { return rawInterval.call(this, timed(fn, "interval"), ...rest); };
    restorers.push(() => {
        globalThis.requestAnimationFrame = rawRAF;
        globalThis.setTimeout = rawTimeout;
        globalThis.setInterval = rawInterval;
    });

    /* }}} */
    /* {{{ Events and network */

    const t0 = pnow();
    function event(kind, name, detail, dur) {
        out.events.push({ t: pnow(), kind, name, detail: detail || "", dur: dur || 0 });
        if (out.events.length > 400) out.events.shift();
    }
    const describeTarget = (el) => {
        if (!el) return "";
        try { return tagOf(el) + (el.id ? "#" + el.id : ""); } catch (e) { return ""; }
    };
    const onRoot = [];
    for (const type of ["mousedown", "mouseup", "click", "dblclick", "wheel", "dragstart", "drop"]) {
        const fn = (e) => event("input", type, describeTarget(e && e.target) + (e && e.x !== undefined ? "  " + Math.round(e.x) + "," + Math.round(e.y) : ""));
        root.addEventListener(type, fn);
        onRoot.push([type, fn]);
    }
    restorers.push(() => { for (const [t, f] of onRoot) try { root.removeEventListener(t, f); } catch (e) {} });
    const onKey = (e) => event("input", "keydown", "keyCode " + e.keyCode + (e.ctrlKey ? " ctrl" : "") + (e.shiftKey ? " shift" : ""));
    window.addEventListener("keydown", onKey);
    restorers.push(() => { try { window.removeEventListener("keydown", onKey); } catch (e) {} });

    /* The events emitted by the elements (the "input" of a component...) */
    const CanvasProto = globalThis.Canvas && Canvas.prototype;
    if (CanvasProto && typeof CanvasProto.emit == "function") {
        const emit = CanvasProto.emit;
        const SKIP = new Set(["mouseenter", "mouseleave", "paint", "resize", "change", "load", "loaded"]);
        CanvasProto.emit = function(name) {
            if (this.__inspectorOwned) return emit.apply(this, arguments);
            if (!SKIP.has(name)) event("emit", name, describeTarget(this));
            return span("event", String(name) + " " + describeTarget(this), "", idOf(this), emit, this, arguments);
        };
        restorers.push(() => { CanvasProto.emit = emit; });
    }

    /* HTTP requests : a bar from the request to the response */
    if (globalThis.HTTP && HTTP.prototype && typeof HTTP.prototype.request == "function") {
        const request = HTTP.prototype.request;
        HTTP.prototype.request = function(opts) {
            const start = pnow();
            const ev = { t: start, kind: "net", name: (opts && opts.method || "GET"), detail: String(this.url || (opts && opts.path) || ""), dur: -1 };
            out.events.push(ev);
            const end = (status) => () => {
                out.events.push({ t: start, kind: "net", name: ev.name, detail: ev.detail + "  " + status, dur: pnow() - start, end: true });
            };
            try { this.on("response", (r) => end(r && r.statusCode !== undefined ? r.statusCode : "done")()); } catch (e) {}
            try { this.on("error", end("error")); } catch (e) {}
            return request.apply(this, arguments);
        };
        restorers.push(() => { HTTP.prototype.request = request; });
    }
    if (globalThis.WebSocket && WebSocket.prototype && typeof WebSocket.prototype.send == "function") {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function(data) {
            event("net", "ws send", (this.url || "") + "  " + (data && data.length !== undefined ? data.length + " B" : ""));
            return send.apply(this, arguments);
        };
        restorers.push(() => { WebSocket.prototype.send = send; });
    }

    /* }}} */
    /* {{{ Sound : the calls of require("Sound") and the reports of its engine (meter) */

    /*
        The module is the one of the application (the same cache) : its calls
        are wrapped, so what plays is known from now on. Loading it starts
        nothing : the engine starts at the first sound.
    */
    const snd = { mod: null, meters: [], events: [], loops: new Map(), amb: null, score: null, level: null, buses: {} };
    const pparams = (p) => {
        if (!p || typeof p != "object") return "";
        const out = [];
        for (const k of Object.keys(p)) {
            const v = p[k];
            if (typeof v == "number") out.push(k + " " + (Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(2)));
            else if (typeof v == "string" || typeof v == "boolean") out.push(k + " " + v);
            if (out.length >= 6) break;
        }
        return out.join("  ");
    };
    function soundEvent(op, name, p, bus) {
        snd.events.push({ t: pnow(), op, name: String(name === null || name === undefined ? "none" : name),
                          bus: bus || (p && p.bus) || (op == "ui" ? "ui" : op == "amb" ? "amb" : op == "score" || op == "note" ? "music" : "sfx"),
                          detail: pparams(p) });
        if (snd.events.length > 600) snd.events.splice(0, 100);
    }
    (function hookSound() {
        let S = null;
        try { S = typeof require == "function" ? require("Sound") : null; } catch (e) { S = null; }
        if (!S || typeof S.hit != "function") return;
        snd.mod = S;
        const orig = {};
        const wrap = (name, fn) => { orig[name] = S[name]; S[name] = fn(S[name]); };
        wrap("hit", (f) => function(name, p) { soundEvent("hit", name, p); return f.apply(this, arguments); });
        wrap("ui", (f) => function(name, p) { soundEvent("ui", name, p, "ui"); return f.apply(this, arguments); });
        wrap("note", (f) => function(patch, note, p) { soundEvent("note", patch + " " + note, p); return f.apply(this, arguments); });
        wrap("ambience", (f) => function(name, p) { snd.amb = name || null; soundEvent("amb", name, p, "amb"); return f.apply(this, arguments); });
        wrap("score", (f) => function(name, level, p) {
            if (name !== undefined) snd.score = name || null;
            if (level !== undefined) snd.level = level;
            soundEvent("score", name, Object.assign({ level }, p || {}), "music");
            return f.apply(this, arguments);
        });
        wrap("bus", (f) => function(name, gain) { snd.buses[name] = +gain; return f.apply(this, arguments); });
        wrap("stopAll", (f) => function() { snd.loops.clear(); soundEvent("stopAll", "all"); return f.apply(this, arguments); });
        wrap("loop", (f) => function(name, p) {
            const h = f.apply(this, arguments);
            if (!h || !h.id) return h;
            const info = { id: h.id, name: String(name), p: Object.assign({}, p || {}), t0: pnow(), sets: 0, bus: (p && p.bus) || "sfx" };
            snd.loops.set(h.id, info);
            soundEvent("loop", name, p, info.bus);
            const set = h.set, stop = h.stop;
            h.set = function(q) { if (q && typeof q == "object") { Object.assign(info.p, q); info.sets++; } return set.apply(this, arguments); };
            h.stop = function() { if (snd.loops.delete(h.id)) soundEvent("stop", name, null, info.bus); return stop.apply(this, arguments); };
            return h;
        });
        const off = typeof S.onmeter == "function" ? S.onmeter((m) => {
            const r = Object.assign({}, m);
            r.t = pnow();
            snd.meters.push(r);
            if (snd.meters.length > 400) snd.meters.splice(0, 100);
        }) : null;
        restorers.push(() => {
            for (const k of Object.keys(orig)) S[k] = orig[k];
            if (typeof off == "function") off();
        });
    })();

    /* What played and the reports after |since| (the clock of the agent) */
    function sound(since) {
        const S = snd.mod, now = pnow();
        since = since || 0;
        if (!S) return { loaded: false, now };
        return {
            loaded: true, now, available: !!S.available, ready: !!S.ready, error: S.error ? String(S.error) : null,
            sampleRate: S.sampleRate || 0, bufferSize: S.bufferSize || 0, latency: S.latency || 0,
            meters: snd.meters.filter((m) => m.t > since),
            events: snd.events.filter((e) => e.t > since),
            loops: Array.from(snd.loops.values()).map((l) => ({ id: l.id, name: l.name, bus: l.bus, age: (now - l.t0) / 1000, sets: l.sets, detail: pparams(l.p) })),
            amb: snd.amb, score: snd.score, level: snd.level, buses: snd.buses,
            names: S.names ? Object.keys(S.names).reduce((o, k) => (o[k] = (S.names[k] || []).length, o), {}) : {}
        };
    }

    /* }}} */
    /* {{{ GPU : the calls of the WebGL contexts, and their time on the GPU (WebGL 2), while asked */

    /*
        Installed only while the inspector shows its GPU view (gpu(true)) : the
        draw calls, vertices, uploads and compilations of each context. A
        WebGL 2 context also gets a TIME_ELAPSED query (EXT_disjoint_timer_query_webgl2)
        from its first call in a callback to the end of that callback ; the
        results are read later, when available, so nothing waits for the GPU.
    */
    const gpuState = { restore: null, list: [], active: [] };
    const GL2 = () => typeof WebGL2RenderingContext == "function" ? WebGL2RenderingContext.prototype : null;
    function glStat(gl) {
        let st = gl.__inspGpu;
        if (st) return st;
        let canvas = null;
        try { canvas = gl.canvas; } catch (e) {}
        st = {
            ctx: new WeakRef(gl), id: canvas ? idOf(canvas) : 0, label: canvas ? describeTarget(canvas) : "context",
            webgl2: !!(GL2() && Object.getPrototypeOf(gl) === GL2()),
            acc: { draws: 0, verts: 0, clears: 0, tex: 0, texBytes: 0, bufBytes: 0, compiles: 0, links: 0, programs: 0, calls: 0 },
            ext: undefined, query: null, pending: [], gpu: []
        };
        Object.defineProperty(gl, "__inspGpu", { value: st, configurable: true });
        gpuState.list.push(st);
        return st;
    }
    /* A query from the first call of a callback to its end (WebGL 2 only) */
    function glBegin(gl, st) {
        if (st.query || !st.webgl2) return;
        if (st.ext === undefined) {
            try { st.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") || null; } catch (e) { st.ext = null; }
        }
        if (!st.ext) return;
        try {
            const q = gl.createQuery();
            gl.beginQuery(st.ext.TIME_ELAPSED_EXT, q);
            st.query = { q, t: pnow() };
            gpuState.active.push(st);
        } catch (e) { st.ext = null; }
    }
    function glEndActive() {
        for (const st of gpuState.active) {
            const gl = st.ctx.deref();
            if (!gl || !st.query) continue;
            try {
                gl.endQuery(st.ext.TIME_ELAPSED_EXT);
                st.pending.push(st.query);
            } catch (e) {}
            st.query = null;
        }
        gpuState.active.length = 0;
    }
    function glCollect(st) {
        const gl = st.ctx.deref();
        if (!gl || !st.ext) return;
        let disjoint = false;
        try { disjoint = !!gl.getParameter(st.ext.GPU_DISJOINT_EXT); } catch (e) {}
        while (st.pending.length) {
            const { q, t } = st.pending[0];
            let ready = false;
            try { ready = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); } catch (e) { ready = true; }
            if (!ready) break;
            st.pending.shift();
            try {
                if (!disjoint) st.gpu.push([t, gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6]);
                gl.deleteQuery(q);
            } catch (e) {}
        }
        if (st.pending.length > 120) st.pending.splice(0, st.pending.length - 120);
        if (st.gpu.length > 2000) st.gpu.splice(0, 500);
    }
    function gpuHooks(on) {
        if (!on) {
            if (gpuState.restore) {
                glEndActive();
                gpuState.restore();
                gpuState.restore = null;
            }
            return false;
        }
        if (gpuState.restore) return true;
        const protos = [typeof WebGLRenderingContext == "function" ? WebGLRenderingContext.prototype : null, GL2()].filter(Boolean);
        const saved = [];
        const bytesOf = (d) => d && d.byteLength !== undefined ? d.byteLength : typeof d == "number" ? d : 0;
        const COUNT = {
            drawArrays: (a, st) => { st.acc.draws++; st.acc.verts += a[2] || 0; },
            drawElements: (a, st) => { st.acc.draws++; st.acc.verts += a[1] || 0; },
            drawArraysInstanced: (a, st) => { st.acc.draws++; st.acc.verts += (a[2] || 0) * (a[3] || 1); },
            drawElementsInstanced: (a, st) => { st.acc.draws++; st.acc.verts += (a[1] || 0) * (a[4] || 1); },
            drawRangeElements: (a, st) => { st.acc.draws++; st.acc.verts += a[3] || 0; },
            clear: (a, st) => { st.acc.clears++; },
            texImage2D: (a, st) => {
                st.acc.tex++;
                const src = a[a.length - 1];
                st.acc.texBytes += a.length >= 9 ? (a[3] || 0) * (a[4] || 0) * 4 : src && src.width ? src.width * src.height * 4 : 0;
            },
            texSubImage2D: (a, st) => {
                st.acc.tex++;
                const src = a[a.length - 1];
                st.acc.texBytes += a.length >= 9 ? (a[4] || 0) * (a[5] || 0) * 4 : src && src.width ? src.width * src.height * 4 : 0;
            },
            bufferData: (a, st) => { st.acc.bufBytes += bytesOf(a[1]); },
            bufferSubData: (a, st) => { st.acc.bufBytes += bytesOf(a[2]); },
            compileShader: (a, st) => { st.acc.compiles++; },
            linkProgram: (a, st) => { st.acc.links++; },
            useProgram: (a, st) => { st.acc.programs++; }
        };
        for (const proto of protos) {
            for (const name of Object.keys(COUNT)) {
                const fn = proto[name];
                if (typeof fn != "function") continue;
                const count = COUNT[name];
                saved.push([proto, name, fn]);
                proto[name] = function() {
                    const st = glStat(this);
                    st.acc.calls++;
                    if (name.startsWith("draw") || name == "clear") glBegin(this, st);
                    count(arguments, st);
                    return fn.apply(this, arguments);
                };
            }
        }
        gpuState.restore = () => { for (const [proto, name, fn] of saved) proto[name] = fn; };
        restorers.push(() => gpuHooks(false));
        return true;
    }

    /* The counts of each context since the last call, and its GPU times ; the renderer once */
    let gpuRenderer = null;
    function gpu(on) {
        const enabled = gpuHooks(on !== false);
        const now = pnow(), out = [];
        gpuState.list = gpuState.list.filter((st) => st.ctx.deref());
        for (const st of gpuState.list) {
            const gl = st.ctx.deref();
            glCollect(st);
            if (!gpuRenderer) {
                try { gpuRenderer = { renderer: String(gl.getParameter(gl.RENDERER)), version: String(gl.getParameter(gl.VERSION)), vendor: String(gl.getParameter(gl.VENDOR)) }; } catch (e) {}
            }
            let w = 0, h = 0;
            try { w = gl.drawingBufferWidth; h = gl.drawingBufferHeight; } catch (e) {}
            out.push({ id: st.id, label: st.label, webgl2: st.webgl2, timer: !!st.ext, w, h, acc: st.acc, gpu: st.gpu });
            st.acc = { draws: 0, verts: 0, clears: 0, tex: 0, texBytes: 0, bufBytes: 0, compiles: 0, links: 0, programs: 0, calls: 0 };
            st.gpu = [];
        }
        return { enabled, now, contexts: out, renderer: gpuRenderer };
    }

    /* }}} */
    /* {{{ Memory : the canvases and their surfaces (document.getMemoryStats()), the textures of WebGL */

    /*
        The textures and renderbuffers of each WebGL context, with their size
        and format : what the calls made since the agent was installed
        allocated (texImage2D, texStorage2D, renderbufferStorage...). These
        hooks stay while the inspector is linked : a texture created before
        is found when it's bound and uploaded again, one never touched since
        isn't seen (the view says so).
    */
    const SIZED = {
        0x8229: ["R8", 1], 0x822B: ["RG8", 2], 0x8051: ["RGB8", 3], 0x8058: ["RGBA8", 4], 0x8C43: ["SRGB8_A8", 4],
        0x822D: ["R16F", 2], 0x822F: ["RG16F", 4], 0x881B: ["RGB16F", 6], 0x881A: ["RGBA16F", 8],
        0x822E: ["R32F", 4], 0x8230: ["RG32F", 8], 0x8815: ["RGB32F", 12], 0x8814: ["RGBA32F", 16],
        0x8C3A: ["R11G11B10F", 4], 0x8059: ["RGB10_A2", 4], 0x8056: ["RGBA4", 2], 0x8057: ["RGB5_A1", 2], 0x8D62: ["RGB565", 2],
        0x8232: ["R8UI", 1], 0x8234: ["R16UI", 2], 0x8236: ["R32UI", 4], 0x8235: ["R32I", 4], 0x8D7C: ["RGBA8UI", 4],
        0x81A5: ["DEPTH16", 2], 0x81A6: ["DEPTH24", 4], 0x8CAC: ["DEPTH32F", 4], 0x88F0: ["DEPTH24_STENCIL8", 4],
        0x8CAD: ["DEPTH32F_STENCIL8", 8], 0x8D48: ["STENCIL8", 1]
    };
    const UNSIZED = { 0x1908: ["RGBA", 4], 0x1907: ["RGB", 3], 0x1906: ["ALPHA", 1], 0x1909: ["LUMINANCE", 1], 0x190A: ["LUMINANCE_ALPHA", 2],
                      0x1902: ["DEPTH", 1], 0x84F9: ["DEPTH_STENCIL", 1], 0x1903: ["RED", 1], 0x8227: ["RG", 2] };
    const TYPES = { 0x1401: ["", 1], 0x1406: ["/F32", 4], 0x140B: ["/F16", 2], 0x8D61: ["/F16", 2], 0x1403: ["/U16", 2], 0x1405: ["/U32", 4],
                    0x8363: ["/565", 0], 0x8033: ["/4444", 0], 0x8034: ["/5551", 0], 0x84FA: ["/24_8", 0] };
    /* [name, bytes per pixel] */
    function texFormat(ifmt, type) {
        if (SIZED[ifmt]) return SIZED[ifmt];
        const u = UNSIZED[ifmt], t = TYPES[type] || ["", 1];
        if (!u) return ["0x" + Number(ifmt || 0).toString(16), 4];
        return [u[0] + t[0], t[1] ? u[1] * t[1] : (type == 0x84FA ? 4 : 2)];
    }
    const TEX_TARGETS = { 0x0DE1: "2D", 0x8513: "CUBE", 0x806F: "3D", 0x8C1A: "2D ARRAY" };
    const bindTarget = (t) => t >= 0x8515 && t <= 0x851A ? 0x8513 : t;
    const memInfo = new WeakMap();
    const texState = { list: [], restore: null };
    function memStat(gl) {
        let st = gl.__inspMem;
        if (st) return st;
        let canvas = null;
        try { canvas = gl.canvas; } catch (e) {}
        st = { ctx: new WeakRef(gl), canvas: canvas ? new WeakRef(canvas) : null, unit: 0, bound: new Map(), rb: null, items: new Map() };
        Object.defineProperty(gl, "__inspMem", { value: st, configurable: true });
        texState.list.push(st);
        return st;
    }
    function memTrack(st, obj, kind, target) {
        if (!obj || typeof obj != "object") return null;
        let info = memInfo.get(obj);
        if (!info) {
            info = { kind, target: TEX_TARGETS[target] || (kind == "rb" ? "RENDERBUFFER" : "?"), w: 0, h: 0, d: 1, fmt: "", levels: new Map(), samples: 0, mips: false };
            memInfo.set(obj, info);
            st.items.set(info, new WeakRef(obj));
        }
        return info;
    }
    function memBound(gl, target) {
        const st = memStat(gl);
        const tex = st.bound.get(st.unit + ":" + bindTarget(target));
        return tex ? memTrack(st, tex, "tex", bindTarget(target)) : null;
    }
    function memSet(info, key, w, h, d, ifmt, type) {
        if (!info) return;
        const [fmt, bpp] = texFormat(ifmt, type);
        if (key == 0 || key.startsWith && key.startsWith("0:")) { info.w = w; info.h = h; info.d = d; info.fmt = fmt; }
        info.levels.set(String(key), Math.max(0, w * h * d * bpp));
    }
    function texHooks(on) {
        if (!on) {
            if (texState.restore) { texState.restore(); texState.restore = null; }
            return;
        }
        if (texState.restore) return;
        const protos = [typeof WebGLRenderingContext == "function" ? WebGLRenderingContext.prototype : null, GL2()].filter(Boolean);
        const saved = [];
        const size = (src) => {
            if (!src) return [0, 0];
            const w = src.videoWidth || src.naturalWidth || src.width || 0, h = src.videoHeight || src.naturalHeight || src.height || 0;
            return [w, h];
        };
        const face = (t) => t >= 0x8515 && t <= 0x851A ? ":" + (t - 0x8515) : "";
        const HOOK = {
            activeTexture(gl, a) { memStat(gl).unit = (a[0] || 0x84C0) - 0x84C0; },
            bindTexture(gl, a) {
                const st = memStat(gl);
                st.bound.set(st.unit + ":" + a[0], a[1] || null);
                if (a[1]) memTrack(st, a[1], "tex", a[0]);
            },
            deleteTexture(gl, a) { const info = a[0] && memInfo.get(a[0]); if (info) memStat(gl).items.delete(info); },
            texImage2D(gl, a) {
                const info = memBound(gl, a[0]), key = (a[1] || 0) + face(a[0]);
                if (a.length >= 8) memSet(info, key, a[3] || 0, a[4] || 0, 1, a[2], a[7]);
                else { const [w, h] = size(a[5]); memSet(info, key, w, h, 1, a[2], a[4]); }
            },
            texImage3D(gl, a) { memSet(memBound(gl, a[0]), String(a[1] || 0), a[3] || 0, a[4] || 0, a[5] || 1, a[2], a[8]); },
            copyTexImage2D(gl, a) { memSet(memBound(gl, a[0]), (a[1] || 0) + face(a[0]), a[5] || 0, a[6] || 0, 1, a[2], 0x1401); },
            compressedTexImage2D(gl, a) {
                const info = memBound(gl, a[0]);
                if (!info) return;
                const data = a[6];
                if ((a[1] || 0) == 0) { info.w = a[3] || 0; info.h = a[4] || 0; info.d = 1; info.fmt = "COMPRESSED"; }
                info.levels.set((a[1] || 0) + face(a[0]), data && data.byteLength ? data.byteLength : 0);
            },
            texStorage2D(gl, a) {
                const info = memBound(gl, a[0]);
                if (!info) return;
                const faces = bindTarget(a[0]) == 0x8513 ? 6 : 1;
                for (let l = 0, w = a[3], h = a[4]; l < (a[1] || 1); l++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
                    for (let f = 0; f < faces; f++) memSet(info, l + (faces > 1 ? ":" + f : ""), w, h, 1, a[2], 0);
                }
            },
            texStorage3D(gl, a) {
                const info = memBound(gl, a[0]);
                if (!info) return;
                const is3d = a[0] == 0x806F;
                for (let l = 0, w = a[3], h = a[4], d = a[5]; l < (a[1] || 1); l++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1), d = is3d ? Math.max(1, d >> 1) : d) {
                    memSet(info, String(l), w, h, d, a[2], 0);
                }
            },
            generateMipmap(gl, a) { const info = memBound(gl, a[0]); if (info) info.mips = true; },
            bindRenderbuffer(gl, a) {
                const st = memStat(gl);
                st.rb = a[1] || null;
                if (a[1]) memTrack(st, a[1], "rb", a[0]);
            },
            deleteRenderbuffer(gl, a) { const info = a[0] && memInfo.get(a[0]); if (info) memStat(gl).items.delete(info); },
            renderbufferStorage(gl, a) {
                const st = memStat(gl), info = st.rb && memTrack(st, st.rb, "rb", a[0]);
                memSet(info, "0", a[2] || 0, a[3] || 0, 1, a[1], 0x1401);
                if (info) info.samples = 0;
            },
            renderbufferStorageMultisample(gl, a) {
                const st = memStat(gl), info = st.rb && memTrack(st, st.rb, "rb", a[0]);
                memSet(info, "0", a[3] || 0, a[4] || 0, Math.max(1, a[1] || 1), a[2], 0x1401);
                if (info) { info.samples = a[1] || 0; info.d = 1; }
            }
        };
        for (const proto of protos) {
            for (const name of Object.keys(HOOK)) {
                const fn = proto[name];
                if (typeof fn != "function") continue;
                const hook = HOOK[name];
                saved.push([proto, name, fn]);
                proto[name] = function() {
                    try { hook(this, arguments); } catch (e) {}
                    return fn.apply(this, arguments);
                };
            }
        }
        texState.restore = () => { for (const [proto, name, fn] of saved) proto[name] = fn; };
        restorers.push(() => texHooks(false));
    }
    texHooks(true);

    /* The textures of each context, grouped by size and format */
    function textures() {
        const out = [];
        texState.list = texState.list.filter((st) => st.ctx.deref());
        for (const st of texState.list) {
            const canvas = st.canvas && st.canvas.deref();
            const groups = new Map();
            let count = 0, total = 0;
            for (const [info, ref] of st.items) {
                if (!ref.deref()) { st.items.delete(info); continue; }
                let b = 0;
                for (const v of info.levels.values()) b += v;
                const levels = new Set(Array.from(info.levels.keys(), (k) => k.split(":")[0])).size;
                if (info.mips && levels == 1) b = Math.round(b * 4 / 3);
                const key = info.kind + " " + info.target + " " + info.w + "x" + info.h + (info.d > 1 ? "x" + info.d : "") + " " + info.fmt + (info.samples ? " " + info.samples + "X" : "");
                let g = groups.get(key);
                if (!g) groups.set(key, g = { kind: info.kind, target: info.target, w: info.w, h: info.h, d: info.d, fmt: info.fmt || "EMPTY", samples: info.samples, mips: info.mips || levels > 1, count: 0, bytes: 0 });
                g.count++;
                g.bytes += b;
                count++;
                total += b;
            }
            out.push({ id: canvas ? idOf(canvas) : 0, label: canvas ? describeTarget(canvas) : "context", count, bytes: total,
                       groups: Array.from(groups.values()).sort((a, b) => b.bytes - a.bytes) });
        }
        return out;
    }

    /* The canvases, their surfaces and records (native), the JS heap and the textures */
    function memstats() {
        const now = pnow();
        let st = null;
        try { st = document.getMemoryStats ? document.getMemoryStats() : null; } catch (e) {}
        const out = { now, native: !!st, heap: 0, gcNumber: 0, surfaces: 0, surfacesUsed: 0, surfaceBytes: 0, canvases: [], textures: textures() };
        if (!st) {
            const m = memory();
            out.heap = m ? (m.heapUsed || 0) : 0;
            return out;
        }
        /* The elements by their canvas identifier : the ones of the tree, and the ones of the agent (null) */
        const byIdx = new Map();
        const walk = (el, mine) => {
            mine = mine || isMine(el);
            try { byIdx.set(el.idx, mine ? null : el); } catch (e) {}
            let kids = [];
            try { kids = el.getChildren(); } catch (e) {}
            for (const c of kids) walk(c, mine);
        };
        walk(root, false);
        Object.assign(out, { heap: st.heap, gcNumber: st.gcNumber, surfaces: st.surfaces, surfacesUsed: st.surfacesUsed, surfaceBytes: st.surfaceBytes });
        for (const c of st.canvases) {
            let el = byIdx.get(c.idx);
            if (el === null) continue;
            if (el === undefined) {
                /* Out of the tree : removed, or never added */
                try { el = document.getCanvasByIdx(c.idx); } catch (e) {}
                if (isMine(el)) continue;
                c.detached = true;
            }
            c.id = el && !c.detached ? idOf(el) : 0;
            c.label = c.reason == "window" ? "window" : (el ? describeTarget(el) : "canvas #" + c.idx) + (c.detached ? " (not in the tree)" : "");
            out.canvases.push(c);
        }
        return out;
    }

    /* }}} */
    /* {{{ Frames : the records of nidium (document.getFrameRecords()), or sampled */

    let recording = false, lastFrame = 0, lastStats = null, lastRecord = -1;
    const native = typeof document.getFrameRecords == "function";
    function frameStep() {
        if (!recording) return;
        const now = pnow();
        const stats = document.getFrameStats ? document.getFrameStats() : null;
        const f = { t: now, dt: lastFrame ? now - lastFrame : 0, js: jsAcc, paint: paintAcc, repaints: frameRepaints };
        jsAcc = 0;
        paintAcc = 0;
        frameRepaints = 0;
        if (stats && lastStats) {
            for (const k of Object.keys(stats)) {
                if (typeof stats[k] == "number") f[k] = stats[k] - (lastStats[k] || 0);
            }
        }
        lastStats = stats;
        lastFrame = now;
        out.frames.push(f);
        if (out.frames.length > 900) out.frames.shift();
        rawRAF(frameStep);
    }

    /*
        The records of nidium : their time (Utils::GetTick(), milliseconds) is
        brought to the clock of the agent. A record is read after its frame
        ended, so the smallest difference is the closest to the real one.
    */
    let recordOffset = null, prevRecord = null;
    function pullRecords() {
        if (!native || !recording) return;
        let list = [];
        try { list = document.getFrameRecords(lastRecord, true); } catch (e) { return; }
        if (!list.length) return;
        const newest = list[list.length - 1];
        const end = newest.t + newest.js + newest.layout + newest.layerize + newest.comp + newest.draw + newest.flush + newest.events;
        const off = pnow() - end;
        recordOffset = recordOffset === null ? off : Math.min(recordOffset, off);
        for (const r of list) {
            lastRecord = Math.max(lastRecord, r.frame);
            r.native = true;
            /* now : the start of the frame in the clock of performance.now() (exact), t : the monotonic clock */
            const exact = r.now !== undefined && typeof performance != "undefined";
            r.t = exact ? r.now : r.t + recordOffset;
            r.dt = prevRecord ? r.t - prevRecord.t : 0;
            prevRecord = r;
            r.repaints = frameRepaints;
            frameRepaints = 0;
            if (exact) {
                /* The paint() that ran during the frame (same clock) */
                const end = r.t + r.js + r.layout + r.layerize + r.comp + r.draw + r.flush + r.events;
                let sum = 0, keep = [];
                for (let i = 0; i < paintTimes.length; i += 2) {
                    if (paintTimes[i] >= r.t && paintTimes[i] <= end) sum += paintTimes[i + 1];
                    else if (paintTimes[i] > end) keep.push(paintTimes[i], paintTimes[i + 1]);
                }
                paintTimes = keep;
                r.paint = sum;
            } else {
                r.paint = paintAcc;
            }
            paintAcc = 0;
            out.frames.push(r);
        }
        if (out.frames.length > 900) out.frames.splice(0, out.frames.length - 900);
    }

    function record(on) {
        if (on && !recording) {
            recording = true;
            lastFrame = 0;
            lastStats = document.getFrameStats ? document.getFrameStats() : null;
            if (!native) rawRAF(frameStep);
            else {
                try {
                    const all = document.getFrameRecords(lastRecord, true);
                    if (all.length) lastRecord = all[Math.max(0, all.length - 240)].frame - 1;
                } catch (e) {}
            }
        }
        recording = !!on;
        spanOn = recording;
        if (!recording) spanList = [];
        return recording;
    }

    function changes(frame) {
        const rows = document.getFrameChanges && document.getFrameChanges(frame);
        if (!rows) return null;
        return rows.map(c => {
            const el = document.getCanvasByIdx(c.idx);
            if (!el || isMine(el)) return c;
            return { ...c, id: idOf(el), tag: tagOf(el) + (el.id ? "#" + el.id : "") };
        });
    }

    function memory() {
        try {
            if (typeof process != "undefined" && process.memoryUsage) return process.memoryUsage();
        } catch (e) {}
        return null;
    }

    /* }}} */
    /* {{{ Stores : every event, with the state after it (time travel) */

    let Store = null, history = [], stopStore = null;
    try { Store = require("Store"); } catch (e) {}
    function snapshot() {
        try { return Store.snapshot(); } catch (e) { return {}; }
    }
    if (Store && Store.onEvent) {
        history.push({ index: 0, kind: "initial", storeId: "", time: Date.now(), state: snapshot() });
        stopStore = Store.onEvent((ev) => {
            if (travelling) return;
            const e = { index: history.length, kind: ev.kind, storeId: ev.storeId, time: ev.time || Date.now(),
                        name: ev.name || ev.action || ev.type || "", changes: ev.changes || null, args: ev.args || null,
                        state: null };
            history.push(e);
            if (history.length > 1000) history.splice(1, 1);
            /* The state once the changes of this tick are applied */
            Promise.resolve().then(() => { e.state = snapshot(); });
            e.summary = ev.kind == "action" ? "(" + (ev.args || []).map(short).join(", ") + ")" : summarize(ev.changes);
            event("store", (ev.kind == "action" ? "" : "set ") + (e.name || ev.kind), e.storeId + "  " + e.summary);
            out.store.push({ index: e.index, kind: e.kind, storeId: e.storeId, time: e.time, name: e.name,
                             changes: e.changes ? JSON.parse(JSON.stringify(e.changes)) : null });
        });
        restorers.push(() => stopStore && stopStore());
    }

    /* "items: 2 -> 3 items" */
    function short(v) {
        if (Array.isArray(v)) return "[" + v.length + "]";
        if (v && typeof v == "object") return "{" + Object.keys(v).length + "}";
        const t = JSON.stringify(v);
        return t === undefined ? "undefined" : t.length > 24 ? t.slice(0, 24) + "\u2026" : t;
    }
    function summarize(changes) {
        if (!changes) return "";
        const list = Array.isArray(changes) ? changes : [changes];
        return list.map((c) => c && c.key !== undefined ? (Array.isArray(c.path) ? c.path.join(".") : c.key) + ": " +
            short(c.old) + " \u2192 " + short(c.value !== undefined ? c.value : c.new) : short(c)).join(", ");
    }

    let travelling = false;
    function stateAt(index) {
        const h = history.find((x) => x.index === index);
        return h ? h.state : null;
    }
    function stores() {
        if (!Store) return { stores: [], history: [] };
        const list = [];
        const snap = snapshot();
        const allMap = typeof Store.all == "function" ? Store.all() : new Map();
        for (const [id, state] of Object.entries(snap)) {
            const inst = allMap && allMap.get ? allMap.get(id) : null;
            const actions = [];
            if (inst) {
                for (const k of Object.keys(inst)) {
                    if (k[0] !== "$" && typeof inst[k] == "function") actions.push(k);
                }
            }
            list.push({ id, state, actions });
        }
        return { stores: list,
                 history: history.map((h) => ({ index: h.index, kind: h.kind, storeId: h.storeId, time: h.time,
                                                name: h.name, changes: h.changes, summary: h.summary || "" })) };
    }

    function patchStore(storeId, key, val) {
        if (!Store || typeof Store.all != "function") return false;
        const inst = Store.all().get(storeId);
        if (!inst) return false;
        try {
            if (typeof inst.$patch == "function") {
                const patch = {};
                patch[key] = val;
                inst.$patch(patch);
            } else {
                inst[key] = val;
            }
            return true;
        } catch (e) {
            return String(e);
        }
    }

    function resetStore(storeId) {
        if (!Store || typeof Store.all != "function") return false;
        const inst = Store.all().get(storeId);
        if (!inst || typeof inst.$reset != "function") return false;
        inst.$reset();
        return true;
    }

    /* Puts every store back in the state it had after the event |index| */
    function restore(index) {
        const h = history.find((x) => x.index === index);
        if (!h || !h.state) return false;
        travelling = true;
        try {
            for (const [id, store] of Store.all()) {
                if (h.state[id]) store.$patch(JSON.parse(JSON.stringify(h.state[id])));
            }
        } finally {
            Promise.resolve().then(() => { travelling = false; });
        }
        return true;
    }

    /* }}} */

    function drain() {
        pullRecords();
        if (signalTrap && !signalTrap(false)) signalTrap = null;
        const r = { logs: out.logs, store: out.store, frames: out.frames, events: out.events,
                    repaints: Array.from(out.repaints.entries()), armed: !!signalTrap, recording, native, now: pnow(), heat: heatOn, picked,
                    drawn: document.getFrameStats().drawn };
        picked = 0;
        out.logs = [];
        out.store = [];
        out.frames = [];
        out.events = [];
        out.repaints = new Map();
        return r;
    }

    function dispose() {
        record(false);
        breakOnWrite(0);
        setPick(false);
        setHeat(false);
        hideHighlight();
        /* The last hooks first : a wrapper restores the function it wrapped */
        for (let i = restorers.length - 1; i >= 0; i--) {
            try { restorers[i](); } catch (e) {}
        }
        restorers.length = 0;
        if (globalThis.__nidiumAgent === api) delete globalThis.__nidiumAgent;
    }

    const api = { version: VERSION, setHeat, setPick, stateAt, memory, tree: () => { walkWrap(); return tree(root, 0); }, node, setStyle, setProp, setClasses, tailwindStats, nssSheet, routerInfo, routerNav, perfSnapshot, highlight, hideHighlight, layers,
                  preview, evalRepl, expand, complete, drain, record, spans, changes, sound, gpu, memstats, stores, restore, patchStore, resetStore, elementAt, setSignal, breakOnWrite, health, dispose,
                  info: () => ({ title: window.title || "", width: Math.round(dims(root).w), height: Math.round(dims(root).h) + barTop(),
                                 url: (window.location && window.location.href) || "", pid: (typeof process != "undefined" && process.pid) || 0 }) };
    /* The calls of the inspector : the result as JSON */
    api.call = function(name, ...args) {
        try {
            return JSON.stringify({ ok: api[name](...args) });
        } catch (e) {
            return JSON.stringify({ error: String(e) + (e && e.stack ? "\n" + e.stack : "") });
        }
    };
    globalThis.__nidiumAgent = api;
    return "installed";
})()
